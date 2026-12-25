import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtemp,readdir,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {JSDOM} from 'jsdom'
import {createVideoTestService,parseVideoTest} from '../src/video_test/service.js'
import {createVideoTestRoutes} from '../src/harness_server/video_test_routes.js'
import {command,withTemporary} from '../src/shared/media/media.js'
import {renderVideoTest} from '../src/client/ui/video-test.js'
import {readFile} from 'node:fs/promises'

const png='data:image/png;base64,iVBORw0KGgo=',wav='data:audio/wav;base64,UklGRg=='
const tick=(ms=0)=>new Promise(resolve=>setTimeout(resolve,ms))
const until=async check=>{for(let i=0;i<400;i++){if(await check())return;await tick(10)}throw new Error('等待超时')}
const clip=await withTemporary(async root=>{const path=join(root,'a.mp4');await command('ffmpeg',['-v','error','-f','lavfi','-i','color=red:s=64x64:d=1','-pix_fmt','yuv420p',path]);return readFile(path)})

/** 模拟 llm-server 的异步任务协议。 */
async function gateway(t){
  const state={posts:[],stops:[],stopCode:202,status:'queued',error:null},json=(res,code,value)=>{res.writeHead(code,{'content-type':'application/json'});res.end(JSON.stringify(value))}
  const server=createServer(async(req,res)=>{
    if(req.method==='POST'&&req.url.endsWith('/stop')){state.stops.push(req.url);if(state.stopCode===202)state.status='cancelled';return json(res,state.stopCode,{})}
    if(req.method==='POST'){const chunks=[];for await(const chunk of req)chunks.push(chunk);state.posts.push({id:req.headers['x-task-id'],prefer:req.headers.prefer,url:req.url,body:JSON.parse(Buffer.concat(chunks))});return json(res,202,{status:'queued'})}
    if(req.url.endsWith('/result'))return json(res,200,{status:'succeeded',task_id:'x',url:'/v1/videos/files/a.mp4'})
    if(req.url.startsWith('/v1/tasks/'))return json(res,200,{status:state.status,error:state.error,started_at:Date.now()})
    res.writeHead(200,{'content-type':'video/mp4'});res.end(clip)
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close()})
  return {state,baseUrl:`http://127.0.0.1:${server.address().port}/v1`}
}
async function setup(t){
  const root=await mkdtemp(join(tmpdir(),'drama-video-test-')),remote=await gateway(t),services=[]
  const open=()=>{const service=createVideoTestService({root,models:{read:async()=>({baseUrl:remote.baseUrl})},record:async()=>{},pollIntervalMs:10});services.push(service);return service}
  t.after(async()=>{for(const service of services)await service.dispose();await rm(root,{recursive:true,force:true})})
  return {root,remote,open}
}
const text={mode:'text',prompt:'雨夜',duration:4,ratio:'16:9'}

test('三种方式按接口字段提交，固定 MiniMax-H3',async t=>{
  const {remote,open}=await setup(t),service=open();remote.state.status='succeeded'
  await service.submit(text,randomUUID())
  await service.submit({mode:'first_last',prompt:'走',duration:5,files:{first_frame:[{name:'a',data:png}],last_frame:[{name:'b',data:png}]}},randomUUID())
  await service.submit({mode:'reference',prompt:'跑',duration:6,ratio:'9:16',files:{images:[{name:'a',data:png},{name:'b',data:png}],audios:[{name:'c',data:wav}]}},randomUUID())
  await service.settled()
  const bodies=Object.fromEntries(remote.state.posts.map(post=>[post.body.mode,post.body])),common={model:'MiniMax-H3',resolution:'768P'}
  assert.deepEqual(bodies.文生,{...common,mode:'文生',prompt:'雨夜',duration:4,ratio:'16:9'})
  assert.deepEqual(bodies.首尾帧,{...common,mode:'首尾帧',prompt:'走',duration:5,ratio:'adaptive',first_frame:png,last_frame:png})
  assert.deepEqual(bodies.多模态,{...common,mode:'多模态',prompt:'跑',duration:6,ratio:'9:16',images:[png,png],audios:[wav]})
  assert.ok(remote.state.posts.every(post=>post.prefer==='respond-async'&&post.url==='/v1/videos/generations'))
  assert.deepEqual((await service.list()).map(row=>row.status),['succeeded','succeeded','succeeded'])
})

test('显示排队与生成中，重启后继续查询且不重复提交，重复提交返回同一条',async t=>{
  const {root,remote,open}=await setup(t),first=open(),id=randomUUID()
  const row=await first.submit(text,id);assert.equal(row.status,'queued')
  assert.equal((await first.submit(text,id)).id,row.id)
  await until(()=>remote.state.posts.length===1)
  remote.state.status='running';await until(async()=>(await first.list())[0].status==='running')
  await first.dispose()
  const second=open();assert.equal((await second.list())[0].status,'running')
  remote.state.status='succeeded';await second.settled()
  const [done]=await second.list();assert.equal(done.status,'succeeded');assert.equal(done.video.width,64);assert.equal(remote.state.posts.length,1)
  assert.deepEqual((await readdir(root)),['video-tests'])
})

test('取消排队中和生成中的任务，确认停止后才显示已取消，重复取消不再发请求',async t=>{
  for(const status of ['queued','running']){
    const {remote,open}=await setup(t),service=open(),{id}=await service.submit(text,randomUUID())
    remote.state.status=status;await until(async()=>remote.state.posts.length===1&&(await service.list())[0].status===status)
    assert.equal((await service.list())[0].cancellable,true)
    const row=await service.cancel(id);assert.equal(row.status,status);assert.equal(row.cancelling,true)
    await service.settled();const [done]=await service.list()
    assert.equal(done.status,'cancelled');assert.equal(done.cancellable,false);assert.equal(done.error,'')
    assert.deepEqual(remote.state.stops,[`/v1/tasks/${id}/stop`]);await service.cancel(id);assert.equal(remote.state.stops.length,1)
  }
})

test('停止请求没送达时自动重发，重启后也继续；恰好先完成的保留结果；提交前取消不会提交',async t=>{
  const {remote,open}=await setup(t),first=open(),{id}=await first.submit(text,randomUUID())
  await until(()=>remote.state.posts.length===1);remote.state.stopCode=404
  await first.cancel(id);await until(()=>remote.state.stops.length>1);await first.dispose()
  const second=open();assert.equal((await second.list())[0].cancelling,true)
  remote.state.stopCode=202;await second.settled();assert.equal((await second.list())[0].status,'cancelled')
  remote.state.stopCode=404;remote.state.status='running';const other=await second.submit(text,randomUUID())
  await until(()=>remote.state.posts.length===2);await second.cancel(other.id);remote.state.status='succeeded';await second.settled()
  assert.equal((await second.list())[0].status,'succeeded')
  const early=await second.submit(text,randomUUID());await second.cancel(early.id);await second.settled()
  assert.equal((await second.list())[0].status,'cancelled');assert.equal(remote.state.posts.length,2)
  await assert.rejects(second.cancel('vt_none'),{code:'ENOENT'})
})

test('失败保留原因；不合格的内容不创建记录',async t=>{
  const {remote,open}=await setup(t),service=open();Object.assign(remote.state,{status:'failed',error:'ComfyUI：显存不足'})
  await service.submit(text,randomUUID());await service.settled()
  assert.equal((await service.list())[0].error,'ComfyUI：显存不足')
  for(const [patch,message] of [[{mode:'x'},/请选择/],[{prompt:' '},/提示词/],[{duration:3},/时长/],[{ratio:'2:1'},/画幅/],[{mode:'first_last'},/请选择首帧/],[{mode:'reference'},/请选择参考图/],
    [{mode:'reference',files:{images:[{data:wav}]}},/PNG/],[{mode:'reference',files:{images:Array(10).fill({data:png})}},/最多 9/]])
    assert.throws(()=>parseVideoTest({...text,...patch}),message)
  await assert.rejects(service.submit(text,'../x'),/标识/);assert.equal((await service.list()).length,1)
})

test('接口需要面板标识，只读取登记的文件并支持分段播放',async t=>{
  const {remote,open}=await setup(t),service=open();remote.state.status='succeeded'
  const json=(res,code,value)=>{res.writeHead(code,{'content-type':'application/json'});res.end(JSON.stringify(value))},route=createVideoTestRoutes(service,json)
  const server=createServer((req,res)=>route(req,res,new URL(req.url,'http://localhost')).catch(error=>json(res,error.code==='ENOENT'?404:422,{message:error.message})))
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close()})
  const base=`http://127.0.0.1:${server.address().port}/api/drama/video-tests`,body=JSON.stringify({...text,request_id:randomUUID()})
  assert.equal((await fetch(base,{method:'POST',body})).status,403)
  assert.equal((await fetch(`${base}/vt_${randomUUID()}/cancel`,{method:'POST'})).status,403)
  assert.equal((await fetch(`${base}/vt_${randomUUID()}/cancel`,{method:'POST',headers:{'x-drama-request':'1'}})).status,404)
  const created=await fetch(base,{method:'POST',headers:{'x-drama-request':'1'},body});assert.equal(created.status,202)
  const {item}=await created.json();await service.settled()
  const part=await fetch(`${base}/${item.id}/video.mp4`,{headers:{range:'bytes=0-9'}});assert.equal(part.status,206);assert.equal((await part.arrayBuffer()).byteLength,10)
  const whole=await fetch(`${base}/${item.id}/video.mp4`);assert.equal((await whole.arrayBuffer()).byteLength,clip.length)
  assert.equal((await fetch(`${base}/${item.id}/record.json`)).status,404)
})

test('页面切换三种表单、缺少素材时提示、提交后显示结果且轮询不重建播放器',async t=>{
  const dom=new JSDOM('<main></main>',{url:'http://localhost'}),previous=globalThis.document;globalThis.document=dom.window.document
  const root=document.querySelector('main'),state={};let items=[],posted
  const request=async(path,options)=>{if(!options)return {items};posted=JSON.parse(options.body);const item={id:`vt_${posted.request_id}`,mode:posted.mode,prompt:posted.prompt,duration:posted.duration,ratio:posted.ratio,status:'queued',files:[],created_at:new Date().toISOString()};items=[item,...items];return {item}}
  let view=renderVideoTest(root,{state,request,back(){},pollMs:10});t.after(()=>{view.dispose();globalThis.document=previous;dom.window.close()})
  await tick(5);const tab=name=>[...root.querySelectorAll('[role=tab]')].find(node=>node.textContent===name).click(),submit=()=>root.querySelector('form').onsubmit({preventDefault(){}})
  assert.deepEqual([...root.querySelectorAll('[role=tab]')].map(node=>node.textContent),['文生视频','首尾帧','参考图'])
  for(const name of ['文生视频','首尾帧','参考图']){tab(name);for(const control of root.querySelectorAll('form :is(textarea,select)'))assert.ok(root.querySelector(`#${control.getAttribute('aria-describedby')}`).textContent);for(const slot of root.querySelectorAll('.video-test-slot'))assert.ok(slot.querySelector('.video-test-hint').textContent)}
  tab('首尾帧');assert.equal(root.querySelector('[name=ratio]'),null);await submit();assert.match(root.querySelector('form [role=alert]').textContent,/请选择首帧/)
  tab('参考图');assert.equal(root.querySelectorAll('input[type=file]').length,3)
  tab('文生视频');const prompt=root.querySelector('textarea');prompt.value='雨夜街道';prompt.oninput();await submit()
  assert.equal(posted.mode,'text');assert.equal(posted.duration,5);assert.match(root.querySelector('.video-test-card').textContent,/排队中/)
  items=[{...items[0],status:'succeeded',finished_at:new Date().toISOString(),video:{width:64,height:64,poster:true}}]
  await until(()=>root.querySelector('video'));const video=root.querySelector('video');assert.match(video.src,/video\.mp4$/)
  await submit();items=[{...items[0],status:'running'},...items.slice(1)];await until(()=>/生成中/.test(root.textContent));assert.equal(root.querySelectorAll('.video-test-card').length,2);assert.equal(root.querySelector('video'),video)
  view.dispose();view=renderVideoTest(root,{state,request,back(){}});assert.equal(root.querySelector('textarea').value,'雨夜街道')
})

test('取消按钮只在服务端支持且任务未结束时出现，失败可重试，确认后显示已取消',async t=>{
  const dom=new JSDOM('<main></main>',{url:'http://localhost'}),previous=globalThis.document;globalThis.document=dom.window.document
  const root=document.querySelector('main'),base={id:'vt_a',mode:'text',prompt:'雨夜',duration:4,ratio:'16:9',status:'running',files:[],created_at:new Date().toISOString()}
  let items=[base],fail=true;const calls=[]
  const request=async(path,options)=>{if(!options)return {items};calls.push([path,options.headers['X-Drama-Request']]);if(fail)throw new Error('网络中断');items=[{...items[0],cancelling:true}];return {item:items[0]}}
  const view=renderVideoTest(root,{state:{},request,back(){},pollMs:10});t.after(()=>{view.dispose();globalThis.document=previous;dom.window.close()})
  const cancel=()=>root.querySelector('.video-test-cancel')
  await until(()=>root.querySelector('.video-test-card'));assert.equal(cancel(),null)
  items=[{...base,cancellable:true}];await until(cancel);cancel().click();await until(()=>/取消失败：网络中断/.test(root.textContent));assert.equal(cancel().disabled,false)
  fail=false;cancel().click();await until(()=>cancel()?.disabled&&!/取消失败/.test(root.textContent));assert.equal(cancel().textContent,'正在取消…')
  assert.deepEqual(calls,[['video-tests/vt_a/cancel','1'],['video-tests/vt_a/cancel','1']])
  items=[{...base,status:'cancelled',cancellable:false}];await until(()=>/已取消/.test(root.textContent));assert.equal(cancel(),null)
})
