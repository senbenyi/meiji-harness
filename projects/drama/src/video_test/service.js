import {mkdir,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {requestData,modelClient} from '@agent-modules/http-client'
import {remoteTaskHeaders,requestRemoteTask} from '@agent-modules/http-client/remote-task'
import {command,probeFile} from '../shared/media/media.js'

const MODEL='MiniMax-H3',RATIOS=['21:9','16:9','4:3','1:1','3:4','9:16']
const MB=1024*1024,FILE_LIMIT=20*MB,WAIT_LIMIT=24*60*60*1000
/** 每种方式可用的素材：接口字段、类型、数量。与 llm-server 的 /v1/videos/generations 一致。 */
const MODES={
  text:{api:'文生',slots:{}},
  first_last:{api:'首尾帧',slots:{first_frame:{label:'首帧',kind:'image',min:1,max:1},last_frame:{label:'尾帧',kind:'image',min:0,max:1}}},
  reference:{api:'多模态',slots:{images:{label:'参考图',kind:'image',min:1,max:9},videos:{label:'参考视频',kind:'video',min:0,max:3},audios:{label:'参考音频',kind:'audio',min:0,max:3}}},
}
const TYPES={
  'image/png':['image','png'],'image/jpeg':['image','jpg'],'image/webp':['image','webp'],
  'video/mp4':['video','mp4'],'video/webm':['video','webm'],
  'audio/wav':['audio','wav'],'audio/x-wav':['audio','wav'],'audio/mpeg':['audio','mp3'],'audio/mp3':['audio','mp3'],
}
const FORMATS={image:'PNG、JPG 或 WebP',video:'MP4 或 WebM',audio:'WAV 或 MP3'}
const idPattern=/^vt_[a-f0-9-]{36}$/
const finished=row=>['succeeded','failed','cancelled'].includes(row.status)

function parseFile(value,slot){
  const matched=/^data:([a-z0-9.+/-]+);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(typeof value?.data==='string'?value.data:'')
  const mime=matched?.[1].toLowerCase(),type=TYPES[mime]
  if(!type||type[0]!==slot.kind)throw new TypeError(`${slot.label}需为 ${FORMATS[slot.kind]} 文件`)
  const bytes=Buffer.from(matched[2],'base64')
  if(!bytes.length||bytes.length>FILE_LIMIT)throw new TypeError(`${slot.label}单个文件不能超过 20MB`)
  return {bytes,mime,extension:type[1],name:String(value.name||'').slice(0,200)}
}

/** 提交内容转成可保存的记录；不合格时抛出可直接展示的原因。 */
export function parseVideoTest(input){
  const mode=MODES[input?.mode]
  if(!mode)throw new TypeError('请选择文生视频、首尾帧或参考图')
  const prompt=typeof input.prompt==='string'?input.prompt.trim():''
  if(!prompt)throw new TypeError('请填写提示词')
  if(prompt.length>7000)throw new TypeError('提示词最长 7000 个字符')
  if(!Number.isInteger(input.duration)||input.duration<4||input.duration>15)throw new TypeError('时长需为 4～15 的整数秒')
  if(input.mode!=='first_last'&&!RATIOS.includes(input.ratio))throw new TypeError('请选择画幅')
  const files=[]
  for(const [field,slot] of Object.entries(mode.slots)){
    const rows=input.files?.[field]??[]
    if(!Array.isArray(rows)||rows.length>slot.max)throw new TypeError(`${slot.label}最多 ${slot.max} 个`)
    if(rows.length<slot.min)throw new TypeError(`请选择${slot.label}`)
    for(const row of rows)files.push({field,...parseFile(row,slot)})
  }
  return {mode:input.mode,prompt,duration:input.duration,ratio:input.mode==='first_last'?null:input.ratio,files}
}

/** 视频测试：记录和文件只放在 video-tests 目录，不属于任何短剧。 */
export function createVideoTestService({root,models,record,fetchImpl=fetch,pollIntervalMs=3000,onError=error=>console.warn('视频测试：%s',error.message)}){
  const directory=join(root,'video-tests'),rows=new Map(),running=new Map(),stop=new AbortController()
  const file=(id,name)=>join(directory,id,name)
  const persist=async(folder,row)=>{const temp=join(folder,'record.tmp');await writeFile(temp,JSON.stringify(row,null,2)+'\n',{mode:0o600});await rename(temp,join(folder,'record.json'))}
  // 同一记录的写入按顺序完成，避免较早的状态盖掉较晚的状态。
  const writes=new Map()
  const update=(row,patch)=>{
    Object.assign(row,patch)
    const snapshot=structuredClone(row),next=(writes.get(row.id)||Promise.resolve()).catch(()=>{}).then(()=>persist(join(directory,row.id),snapshot))
    writes.set(row.id,next)
    return next
  }
  const requestBody=async row=>{
    const body={model:MODEL,mode:MODES[row.mode].api,prompt:row.prompt,duration:row.duration,resolution:'768P',ratio:row.ratio||'adaptive'}
    for(const item of row.files){
      const data=`data:${item.mime};base64,${(await readFile(file(row.id,item.file))).toString('base64')}`
      if(MODES[row.mode].slots[item.field].max===1)body[item.field]=data
      else(body[item.field]||=[]).push(data)
    }
    return body
  }
  // 停止请求被受理后不再重发；404 表示服务端还没受理或已经结束，由下一次查询判断。
  const stops=new Map()
  function stopRemote(row){
    if(!row.url)return Promise.resolve()
    if(!stops.has(row.id))stops.set(row.id,(async()=>{
      let accepted=false
      try{
        const response=await fetchImpl(new URL(`../tasks/${row.id}/stop`,row.url),{method:'POST',headers:{Authorization:'Bearer ollama'},signal:AbortSignal.timeout(10000)})
        accepted=response.ok
        await response.body?.cancel()
      }finally{if(!accepted)stops.delete(row.id)}
    })())
    return stops.get(row.id)
  }
  async function generate(row,recovering,remote){
    const signal=stop.signal
    if(!recovering)await update(row,{url:`${(await models.read()).baseUrl.replace(/\/$/,'')}/videos/generations`})
    const headers=remoteTaskHeaders({Authorization:'Bearer ollama','Content-Type':'application/json'},row.id)
    const request={url:new URL(row.url),headers,body:recovering?{model:MODEL,mode:MODES[row.mode].api}:await requestBody(row)}
    if(row.cancel_requested&&!recovering){remote.cancelled=true;throw new Error('任务已取消')}
    // 轮询时顺带读取排队或执行状态，供页面显示；取消请求没送达时在这里重发。
    const watch=async(url,options)=>{
      const response=await fetchImpl(url,options)
      if(options.method!=='POST'&&response.ok&&!String(url).endsWith('/result')){
        const state=await response.clone().json().catch(()=>null)
        if(state?.status==='running'&&row.status==='queued')await update(row,{status:'running',started_at:new Date(state.started_at||Date.now()).toISOString()})
        remote.cancelled=state?.status==='cancelled'||(state?.status==='interrupted'&&!!row.cancel_requested)
        if(row.cancel_requested&&['queued','running'].includes(state?.status))await stopRemote(row).catch(onError)
      }
      return response
    }
    const {response,data}=await requestData({...request,method:'POST',title:'视频测试'},{signal,record,timeoutMs:WAIT_LIMIT,
      fetchResponse:(active,dispatcher)=>requestRemoteTask(request,{fetchImpl:watch,signal:active,id:row.id,recovering,resumeFrom:row.url,pollIntervalMs},dispatcher)})
    if(!response.ok)throw new Error(data?.error?.message||`视频生成失败：HTTP ${response.status}`)
    if(data?.status!=='succeeded'||typeof data.url!=='string'||!data.url)throw new Error('视频服务没有返回视频')
    const bytes=await modelClient.downloadVideo({url:new URL(data.url,row.url).href,signal,record,fetchImpl})
    const path=file(row.id,'video.mp4');await writeFile(path,bytes,{mode:0o600})
    const media=await probeFile(path,{signal})
    if(!media.video)throw new Error('返回的文件不是可播放的视频')
    const poster=await command('ffmpeg',['-v','error','-i',path,'-frames:v','1','-vf','scale=640:-2','-y',file(row.id,'poster.jpg')],{signal}).then(()=>true,()=>false)
    signal.throwIfAborted()
    await update(row,{status:'succeeded',finished_at:new Date().toISOString(),video:{duration:media.duration,width:media.video.width,height:media.video.height,audio:!!media.audio,bytes:bytes.length,poster}})
  }
  const start=(row,recovering)=>{
    const remote={cancelled:false},work=generate(row,recovering,remote).catch(async error=>{
      // 面板服务关闭只停止查询，保留未完成状态，下次启动继续。
      if(stop.signal.aborted)return
      if(remote.cancelled)return update(row,{status:'cancelled',finished_at:new Date().toISOString()})
      await update(row,{status:'failed',finished_at:new Date().toISOString(),error:error.message||'视频生成失败'})
    }).catch(onError).finally(()=>running.delete(row.id))
    running.set(row.id,work)
  }
  const load=async()=>{
    let entries=[]
    try{entries=await readdir(directory,{withFileTypes:true})}catch(error){if(error.code!=='ENOENT')throw error}
    for(const entry of entries)if(entry.isDirectory()&&idPattern.test(entry.name)){
      try{rows.set(entry.name,JSON.parse(await readFile(file(entry.name,'record.json'),'utf8')))}catch(error){onError(new Error(`记录 ${entry.name} 无法读取：${error.message}`))}
    }
    for(const row of rows.values())if(!finished(row)&&!stop.signal.aborted){
      if(row.url)start(row,true)
      else if(row.cancel_requested)await update(row,{status:'cancelled',finished_at:new Date().toISOString()})
      else await update(row,{status:'failed',finished_at:new Date().toISOString(),error:'面板服务重启前还没有提交成功，请重新提交'})
    }
  }
  const ready=load();ready.catch(onError)
  const view=row=>({id:row.id,mode:row.mode,prompt:row.prompt,duration:row.duration,ratio:row.ratio,status:row.status,cancellable:!finished(row),cancelling:!finished(row)&&!!row.cancel_requested,error:row.error||'',created_at:row.created_at,started_at:row.started_at||null,finished_at:row.finished_at||null,
    files:row.files.map(({field,name,file:key,mime})=>({field,name,file:key,mime})),video:row.video||null})
  const creating=new Map()
  async function create(input,requestId){
    const id=`vt_${requestId}`
    if(!idPattern.test(id))throw new TypeError('提交标识无效')
    const parsed=parseVideoTest(input)
    const row={id,mode:parsed.mode,prompt:parsed.prompt,duration:parsed.duration,ratio:parsed.ratio,status:'queued',created_at:new Date().toISOString(),
      files:parsed.files.map((item,index)=>({field:item.field,name:item.name,mime:item.mime,file:`input-${index+1}.${item.extension}`}))}
    const temp=join(directory,`.${id}.tmp`)
    await mkdir(temp,{recursive:true,mode:0o700})
    try{
      for(const [index,item] of parsed.files.entries())await writeFile(join(temp,row.files[index].file),item.bytes,{mode:0o600})
      await persist(temp,row);await rename(temp,join(directory,id))
    }finally{await rm(temp,{recursive:true,force:true})}
    stop.signal.throwIfAborted()
    rows.set(id,row);start(row,false)
    return view(row)
  }
  return {
    async list(){await ready;return [...rows.values()].sort((a,b)=>b.created_at.localeCompare(a.created_at)).map(view)},
    /** 同一 requestId 重复提交时返回已有记录，不会重复生成。 */
    async submit(input,requestId){
      await ready
      const id=`vt_${requestId}`
      if(rows.has(id))return view(rows.get(id))
      if(!creating.has(id))creating.set(id,create(input,requestId).finally(()=>creating.delete(id)))
      return creating.get(id)
    },
    /** 停止远端任务。状态由轮询确认后才变为已取消；恰好先完成的仍保留结果。 */
    async cancel(id){
      await ready
      const row=rows.get(id)
      if(!row)throw Object.assign(new Error('任务不存在'),{code:'ENOENT'})
      if(finished(row))return view(row)
      if(!row.cancel_requested)await update(row,{cancel_requested:true})
      await stopRemote(row).catch(onError)
      return view(row)
    },
    /** 只允许读取记录里登记过的文件。 */
    async file(id,name){
      await ready
      const row=rows.get(id),input=row?.files.find(item=>item.file===name)
      const mime=input?.mime||(row?.video&&{'video.mp4':'video/mp4','poster.jpg':row.video.poster&&'image/jpeg'}[name])
      if(!mime)throw Object.assign(new Error('文件不存在'),{code:'ENOENT'})
      return {path:file(id,name),mime}
    },
    /** 等待当前任务结束，供测试使用。 */
    async settled(){await ready;await Promise.all(running.values())},
    async dispose(){stop.abort(new Error('面板服务已关闭'));await ready.catch(()=>{});await Promise.all(running.values());await Promise.allSettled(writes.values())},
  }
}
