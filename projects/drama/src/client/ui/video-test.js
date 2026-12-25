import {element} from './panel-dom.js'

const ratios=['16:9','9:16','1:1','4:3','3:4','21:9']
const accepts={image:'image/png,image/jpeg,image/webp',video:'video/mp4,video/webm',audio:'audio/wav,audio/x-wav,audio/mpeg,audio/mp3'}
const formats={image:'PNG、JPG、WebP',video:'MP4、WebM',audio:'WAV、MP3'}
const FILE_LIMIT=20*1024*1024
/** 三种方式的表单差异都在这里；素材字段名与接口一致。 */
export const videoTestModes=[
  {id:'text',title:'文生视频',ratio:true,slots:[],
    hint:'必填，最长 7000 字。写清楚：谁或什么、在哪里、做什么动作、镜头怎么动、有什么声音。人物要说话时，把台词原文写进去。',
    placeholder:'例：雨夜的东京街头，霓虹灯倒映在湿润的路面上。一只橘猫从左侧慢慢走到右侧，镜头低机位缓慢跟随。只有雨声，没有音乐。'},
  {id:'first_last',title:'首尾帧',ratio:false,
    hint:'必填，最长 7000 字。图片里已有的内容不用重复，重点写从首帧开始发生什么、镜头怎么动；选了尾帧时，写清楚怎样变化到尾帧。',
    placeholder:'例：镜头平稳地向前推近，广场上的大屏幕画面缓慢变化，行人从左向右走过。远处有城市环境声，没有音乐。',
    slots:[{field:'first_frame',label:'首帧',kind:'image',max:1,required:true,hint:'必选。视频的第一个画面，视频画幅也由这张图决定。'},{field:'last_frame',label:'尾帧（可选）',kind:'image',max:1,hint:'视频的最后一个画面，建议和首帧同一画幅。不选则由提示词决定怎样结束。'}]},
  {id:'reference',title:'参考图',ratio:true,
    hint:'必填，最长 7000 字。用素材下方的编号说明每个素材的用途，例如 <Picture 1> 是人物、<Picture 2> 是场景，再写动作、镜头和声音。',
    placeholder:'例：<Picture 1> 中的女子站在 <Picture 2> 的车站广场上，慢慢转头看向镜头并微笑。中景，镜头固定。环境声自然，没有音乐。',
    slots:[{field:'images',label:'参考图',kind:'image',max:9,required:true,tag:'Picture',hint:'必选。放需要保持一致的人物、服装、道具或场景，每张图只放一个主体效果更清楚。'},{field:'videos',label:'参考视频（可选）',kind:'video',max:3,tag:'Video',hint:'放想参考的动作或镜头运动，在提示词里用 <Video 1> 指代。'},{field:'audios',label:'参考音频（可选）',kind:'audio',max:3,tag:'Audio',hint:'放想参考的人声音色，建议每段 2～15 秒，在提示词里用 <Audio 1> 指代。'}]},
]
const statusText={queued:'排队中',running:'生成中',succeeded:'已完成',failed:'失败',cancelled:'已取消'}
const pending=row=>['queued','running'].includes(row.status)
const button=(label,action,className)=>{const node=element('button',label,className);node.type='button';node.onclick=action;return node}
const clock=ms=>{const seconds=Math.max(0,Math.round(ms/1000));return seconds<60?`${seconds} 秒`:`${Math.floor(seconds/60)} 分 ${seconds%60} 秒`}
const dataUrl=(file,Reader)=>new Promise((resolve,reject)=>{const reader=new Reader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error(`读取“${file.name}”失败`));reader.readAsDataURL(file)})

/** 视频测试页。state 由外层持有，离开页面再回来时保留填写内容；结果始终从服务端读取。 */
export function renderVideoTest(root,{state,request,back,pollMs=3000}){
  const document=root.ownerDocument,window=document.defaultView
  state.tab||='text';state.forms||={}
  for(const mode of videoTestModes)state.forms[mode.id]||={prompt:'',duration:5,ratio:'16:9',files:{},busy:false,error:'',limit:10}
  let alive=true,items=null,loadError='',timer=null,formUrls=[],reading=false
  const cards=new Map()
  const page=element('section','','video-test'),heading=element('div','','library-heading'),backButton=button('←',()=>back(),'back')
  backButton.setAttribute('aria-label','返回上一页');backButton.title='返回上一页'
  heading.append(backButton,element('h2','视频测试'))
  const nav=element('div','','library-tabs');nav.setAttribute('role','tablist');nav.setAttribute('aria-label','视频生成方式')
  const tabs=videoTestModes.map((mode,index)=>{
    const tab=button(mode.title,()=>{state.tab=mode.id;paintForm();paintList()})
    tab.id=`video-test-tab-${mode.id}`;tab.setAttribute('role','tab');tab.setAttribute('aria-controls','video-test-panel')
    tab.onkeydown=event=>{
      const next={ArrowRight:(index+1)%tabs.length,ArrowLeft:(index+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1}[event.key]
      if(next===undefined)return
      event.preventDefault();tabs[next].click();tabs[next].focus()
    }
    nav.append(tab);return tab
  })
  const panel=element('div','','video-test-panel');panel.id='video-test-panel';panel.setAttribute('role','tabpanel')
  const form=element('form','','video-test-form'),results=element('section','','video-test-results')
  const resultError=element('p','','error'),list=element('div','','video-test-list'),more=button('显示更多',()=>{state.forms[state.tab].limit+=10;paintList()})
  resultError.setAttribute('role','alert')
  results.append(element('h3','生成结果'),resultError,list,more)
  panel.append(form,results);page.append(heading,nav,panel);root.replaceChildren(page)

  const current=()=>videoTestModes.find(mode=>mode.id===state.tab)
  // 填写说明显示在标题下方，并关联到输入框，输入内容后仍能看到。
  function field(label,control,hint){
    const node=element('div','','video-test-field'),title=element('label',label),note=element('p',hint,'video-test-hint')
    control.id=`video-test-${control.name}`;title.htmlFor=control.id;note.id=`${control.id}-hint`;control.setAttribute('aria-describedby',note.id)
    node.append(title,note,control);return node
  }
  function fileSlot(slot,values){
    const box=element('div','','video-test-slot'),files=values.files[slot.field]||=[],head=element('div','','video-test-slot-head')
    head.append(element('span',slot.label),element('small',`${formats[slot.kind]}，${slot.max>1?`最多 ${slot.max} 个，每个`:''}不超过 20MB`))
    const input=element('input');input.type='file';input.accept=accepts[slot.kind];input.multiple=slot.max>1;input.hidden=true;input.setAttribute('aria-label',slot.label)
    input.onchange=()=>{
      const chosen=[...input.files]
      const wrong=chosen.find(file=>!accepts[slot.kind].split(',').includes(file.type)),large=chosen.find(file=>file.size>FILE_LIMIT)
      if(wrong)values.error=`“${wrong.name}”格式不支持，请使用 ${formats[slot.kind]}`
      else if(large)values.error=`“${large.name}”超过 20MB`
      else if(slot.max>1&&files.length+chosen.length>slot.max)values.error=`${slot.label.replace('（可选）','')}最多 ${slot.max} 个`
      else{values.error='';if(slot.max===1)files.splice(0);files.push(...chosen)}
      paintForm()
    }
    const rows=element('div','','video-test-files')
    files.forEach((file,index)=>{
      const card=element('div','','video-test-file'),remove=button('×',()=>{files.splice(index,1);paintForm()},'video-test-remove')
      remove.setAttribute('aria-label',`移除 ${file.name}`);remove.disabled=values.busy
      if(slot.kind==='image'){const image=element('img'),url=window.URL.createObjectURL(file);formUrls.push(url);image.src=url;image.alt=file.name;card.append(image)}
      const name=element('span',slot.tag?`${slot.tag} ${index+1}`:file.name);name.title=file.name
      card.append(name,remove);rows.append(card)
    })
    if(files.length<slot.max||slot.max===1){const add=button(slot.max===1&&files.length?'更换':'选择文件',()=>input.click(),'video-test-add');add.setAttribute('aria-label',`${slot.max===1&&files.length?'更换':'选择'}${slot.label}`);add.disabled=values.busy;rows.append(add)}
    box.append(head,element('p',slot.hint,'video-test-hint'),rows,input);return box
  }
  function paintForm(){
    const mode=current(),values=state.forms[mode.id]
    formUrls.forEach(url=>window.URL.revokeObjectURL(url));formUrls=[]
    tabs.forEach((tab,index)=>{const selected=videoTestModes[index]===mode;tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1})
    panel.setAttribute('aria-labelledby',`video-test-tab-${mode.id}`)
    const prompt=element('textarea');prompt.name='prompt';prompt.maxLength=7000;prompt.placeholder=mode.placeholder;prompt.value=values.prompt;prompt.oninput=()=>{values.prompt=prompt.value}
    const duration=element('select');duration.name='duration'
    for(let seconds=4;seconds<=15;seconds++){const option=element('option',`${seconds} 秒`);option.value=String(seconds);duration.append(option)}
    duration.value=String(values.duration);duration.onchange=()=>{values.duration=Number(duration.value)}
    const options=element('div','','video-test-options');options.append(field('时长',duration,'成片长度，越长生成越慢，试效果建议 4～5 秒。'))
    let ratio
    if(mode.ratio){
      ratio=element('select');ratio.name='ratio'
      for(const value of ratios){const option=element('option',value);option.value=value;ratio.append(option)}
      ratio.value=values.ratio;ratio.onchange=()=>{values.ratio=ratio.value};options.append(field('画幅',ratio,'16:9 横屏，9:16 手机竖屏，1:1 方形。'))
    }
    const submit=element('button',values.busy?'正在提交…':'提交生成','primary');submit.type='submit'
    for(const control of [prompt,duration,ratio,submit])if(control)control.disabled=values.busy
    const error=element('p',values.error,'error');error.setAttribute('role','alert');error.hidden=!values.error
    form.replaceChildren(...mode.slots.map(slot=>fileSlot(slot,values)),field('提示词',prompt,mode.hint),options,
      element('p',`使用 MiniMax H3，768P。一次生成一条，通常需要几分钟。`,'meta'),error,submit)
  }
  form.onsubmit=async event=>{
    event.preventDefault()
    const mode=current(),values=state.forms[mode.id]
    if(values.busy)return
    const missing=mode.slots.find(slot=>slot.required&&!values.files[slot.field]?.length)
    values.error=missing?`请选择${missing.label}`:!values.prompt.trim()?'请填写提示词':''
    if(values.error){paintForm();return}
    values.busy=true;paintForm()
    try{
      const files={}
      for(const slot of mode.slots)if(values.files[slot.field]?.length)files[slot.field]=await Promise.all(values.files[slot.field].map(async file=>({name:file.name,data:await dataUrl(file,window.FileReader)})))
      // 结果不明时沿用同一标识重试，服务端不会重复生成；内容改动后换新标识。
      const content=JSON.stringify({mode:mode.id,prompt:values.prompt,duration:values.duration,ratio:values.ratio,files})
      if(values.sent?.content!==content)values.sent={content,id:window.crypto?.randomUUID?.()||globalThis.crypto.randomUUID()}
      const {item}=await request('video-tests',{method:'POST',headers:{'Content-Type':'application/json','X-Drama-Request':'1'},body:JSON.stringify({request_id:values.sent.id,...JSON.parse(content)})})
      values.sent=null
      if(alive)items=[item,...(items||[]).filter(row=>row.id!==item.id)]
    }catch(error){values.error=`提交失败：${error.message}`}
    finally{values.busy=false}
    if(!alive)return
    if(current()===mode)paintForm()
    paintList();schedule(pollMs)
  }

  // 只发出取消请求；状态以服务端确认的为准。
  const cancelErrors=new Map()
  async function cancelRow(row,control){
    control.disabled=true;control.textContent='正在取消…';cancelErrors.delete(row.id)
    try{
      const {item}=await request(`video-tests/${row.id}/cancel`,{method:'POST',headers:{'X-Drama-Request':'1'}})
      items=(items||[]).map(old=>old.id===item.id?item:old)
    }catch(error){cancelErrors.set(row.id,`取消失败：${error.message}`)}
    if(!alive)return
    cards.delete(row.id);paintList();schedule(pollMs)
  }
  const cardKey=row=>[row.status,row.cancellable,row.cancelling].join()
  const fileUrl=(row,name)=>`/api/drama/video-tests/${row.id}/${name}`
  function createCard(row){
    const node=element('article','','video-test-card'),head=element('div','','video-test-card-head')
    const status=element('strong',statusText[row.status],`video-test-status ${row.status}`),time=element('span','','meta')
    head.append(status,time);node.append(head)
    if(row.status==='succeeded'){
      const video=element('video');video.controls=true;video.playsInline=true;video.src=fileUrl(row,'video.mp4');video.setAttribute('aria-label',`视频结果：${row.prompt.slice(0,40)}`)
      if(row.video?.poster){video.poster=fileUrl(row,'poster.jpg');video.preload='none'}else video.preload='metadata'
      node.append(video)
    }
    if(row.status==='failed')node.append(element('p',row.error||'视频生成失败','error'))
    const images=row.files.filter(item=>item.mime.startsWith('image/')),others=row.files.filter(item=>!item.mime.startsWith('image/'))
    if(images.length){const strip=element('div','','video-test-thumbs');for(const item of images){const image=element('img');image.src=fileUrl(row,item.file);image.alt=image.title={first_frame:'首帧',last_frame:'尾帧'}[item.field]||item.name||'参考图';image.loading='lazy';strip.append(image)}node.append(strip)}
    if(others.length)node.append(element('p',`参考素材：${others.map(item=>item.name||item.file).join('、')}`,'meta'))
    const prompt=element('p',row.prompt,'video-test-prompt');prompt.title=row.prompt;node.append(prompt)
    const foot=element('div','','video-test-card-foot'),size=row.video?`${row.video.width}×${row.video.height}`:row.ratio
    foot.append(element('span',[`${row.duration} 秒`,size,new Date(row.created_at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})].filter(Boolean).join(' · '),'meta'))
    if(row.status==='succeeded'){const link=element('a','下载');link.href=`${fileUrl(row,'video.mp4')}?download=1`;link.download=`${row.id}.mp4`;foot.append(link)}
    // 服务端还不支持取消时（旧版本未重启）不返回 cancellable，也就不显示按钮。
    if(pending(row)&&row.cancellable){const cancel=button(row.cancelling?'正在取消…':'取消',()=>void cancelRow(row,cancel),'video-test-cancel');cancel.disabled=!!row.cancelling;foot.append(cancel)}
    node.append(foot)
    if(pending(row)&&cancelErrors.has(row.id)){const failed=element('p',cancelErrors.get(row.id),'error');failed.setAttribute('role','alert');node.append(failed)}
    return {node,time,key:cardKey(row)}
  }
  function paintTime(row,card){
    const from=Date.parse(row.status==='queued'?row.created_at:row.started_at||row.created_at)
    card.time.textContent=pending(row)?`已${row.status==='queued'?'等待':'用'} ${clock(Date.now()-from)}`:row.status==='succeeded'?`用时 ${clock(Date.parse(row.finished_at)-Date.parse(row.created_at))}`:''
  }
  // 只替换状态变化的卡片，轮询不会打断正在播放的视频。
  function paintList(){
    const values=state.forms[state.tab],rows=(items||[]).filter(row=>row.mode===state.tab),shown=rows.slice(0,values.limit)
    resultError.textContent=loadError;resultError.hidden=!loadError;more.hidden=rows.length<=shown.length
    const nodes=shown.map(row=>{
      let card=cards.get(row.id)
      if(!card||card.key!==cardKey(row)){card=createCard(row);cards.set(row.id,card)}
      paintTime(row,card);return card.node
    })
    if(!nodes.length)nodes.push(element('p',items?'还没有结果，提交后会显示在这里':loadError?'':'加载中…','meta'))
    if(nodes.length!==list.childNodes.length||nodes.some((node,index)=>list.childNodes[index]!==node))list.replaceChildren(...nodes)
  }
  const load=async()=>{
    if(!alive||reading)return
    reading=true
    try{const result=await request('video-tests');if(!alive)return;items=result.items;loadError=''}
    catch(error){if(!alive)return;loadError=`读取结果失败：${error.message}`}
    finally{reading=false}
    paintList()
    if(loadError||items?.some(pending))schedule(pollMs)
  }
  function schedule(ms){window.clearTimeout(timer);timer=window.setTimeout(()=>{if(document.visibilityState==='hidden')schedule(ms);else void load()},ms)}
  const ticker=window.setInterval(()=>{for(const row of items||[]){const card=cards.get(row.id);if(card&&pending(row))paintTime(row,card)}},1000)
  paintForm();paintList();void load()
  return {dispose(){alive=false;window.clearTimeout(timer);window.clearInterval(ticker);formUrls.forEach(url=>window.URL.revokeObjectURL(url));page.remove()}}
}
