import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {fixture,defaultAuthor,call,reply} from './helpers/production-fixture.js'
import {RunProductionTool} from '../src/main_agent/tools/production_tools.js'

const gate=()=>{let open,enter;const opened=new Promise(r=>open=r),entered=new Promise(r=>enter=r);return {open,enter,opened,entered}}
const scene=body=>({location:'营帐',time:'日',interior_exterior:'内景',estimated_seconds:60,body})
/** 两集短剧，第1集做到提示词完成；可暂停视频，也可在指定文本步骤暂停。 */
async function twoEpisodes(t){
  const hold={stage:null,gate:null,revision:null}
  const f=await fixture(t,{author:async(body,context)=>{
    const catalog=JSON.parse(body.messages[1].content)
    if(hold.stage===catalog.stage){hold.gate.enter();await hold.gate.opened}
    if(catalog.stage==='script_adaptation'&&catalog.action!=='review'){
      if(catalog.action==='revise'&&hold.revision)return reply([call('submit_candidate',{output:hold.revision(body)})])
      if(catalog.action==='generate')return reply([call('submit_candidate',{output:{title:'对峙',episodes:[{title:'营帐',scenes:[scene('张飞说：“来战！”')]},{title:'再战',scenes:[scene('张飞又说：“来战！”')]}]}})])
    }
    return defaultAuthor(body,context)
  }})
  await f.models.save({video:{model:'MiniMax-H3'}})
  for(const stage of ['source_analysis','script_adaptation'])await f.run(stage)
  const [one,two]=(await f.project()).script_adaptation.data.episodes.map(row=>row.id)
  const start=(stage,input={},context={})=>f.production.run(stage,input,{...f.context,requestId:randomUUID(),...context})
  await f.run('shot_design',{unit_id:one});await f.run('asset_preparation')
  for(const stage of ['clip_arrangement','video_prompt'])await f.run(stage,{unit_id:one})
  const video=gate(),original=f.models.generateVideo.bind(f.models),sent=[]
  f.models.generateVideo=async args=>{sent.push(args);video.enter();await Promise.race([video.opened,new Promise((_,no)=>args.signal.addEventListener('abort',()=>no(args.signal.reason),{once:true}))]);return original(args)}
  const pause=stage=>{hold.stage=stage;hold.gate=gate();return hold.gate}
  const status=id=>f.projects.records.tasks.detail('drama',id).status
  return {...f,one,two,start,video,sent,pause,hold,status}
}

test('第1集生成视频时，第2集的资产、分镜、参考图、分片和提示词都能做完，视频可排队；第1集不受影响',async t=>{
  const f=await twoEpisodes(t),first=await f.start('video_render',{unit_id:f.one});await f.video.entered
  const before=await f.project()
  for(const stage of ['asset_design','shot_design'])await f.run(stage,{unit_id:f.two})
  await f.run('asset_preparation');for(const stage of ['clip_arrangement','video_prompt'])await f.run(stage,{unit_id:f.two})
  assert.equal(f.status(first.group_id),'running')
  const second=await f.start('video_render',{unit_id:f.two});assert.equal(second.status,'queued')
  f.video.open();for(const row of [first,second]){const detail=await f.production.wait(row.group_id);assert.equal(detail.status,'completed',detail.reason)}
  const p=await f.project();assert.equal(p.videos.length,p.clip_arrangement.clips.length);assert.ok(p.clip_arrangement.clips.length>before.clip_arrangement.clips.length)
  for(const clip of before.clip_arrangement.clips)assert.ok(p.clip_arrangement.clips.some(row=>row.id===clip.id))
})

test('正在生成视频的集不能改上游内容；人工编辑也被拒绝，其他集可以人工编辑',async t=>{
  const f=await twoEpisodes(t);await f.run('shot_design',{unit_id:f.two})
  const first=await f.start('video_render',{unit_id:f.one});await f.video.entered
  for(const stage of ['asset_design','shot_design','clip_arrangement','video_prompt'])await assert.rejects(f.start(stage,{unit_id:f.one}),error=>error.code==='PROJECT_ACTIVE'&&/第1集正在生成视频/.test(error.message),stage)
  await assert.rejects(f.start('shot_design'),/第1集正在生成视频/)
  await assert.rejects(f.start('script_adaptation',{regenerate:true}),/第1集正在生成视频/)
  const edit=async change=>{const p=await f.project(),value=structuredClone(p.shot_design);change(value);return f.edit({kind:'product',stage:'shot_design',value,expected_revision:p.node_states.shot_design.product_revision})}
  await assert.rejects(edit(value=>{value.shots.find(shot=>shot.episode_id===f.one).beats[0].action='改动'}),/第1集正在生成视频/)
  await edit(value=>{value.shots.find(shot=>shot.episode_id===f.two).beats[0].action='改动'})
  assert.equal((await f.project()).shot_design.shots.find(shot=>shot.episode_id===f.two).beats[0].action,'改动')
  const p=await f.project();await f.edit({kind:'approve_review',stage:'shot_design',expected_revision:p.node_states.shot_design.product_revision})
  await assert.rejects(f.edit({kind:'basic_info',value:{},expected_revision:0}),error=>error.code==='PROJECT_ACTIVE')
  f.video.open();assert.equal((await f.production.wait(first.group_id)).status,'completed')
})

test('共用场景图重画并改选：已提交的视频继续用提交时的图片，之后标为过期',async t=>{
  const f=await twoEpisodes(t);await f.run('shot_design',{unit_id:f.two})
  const old=await f.project(),image=old.asset_library.scenes[0].image_ids[0]
  const first=await f.start('video_render',{unit_id:f.one});await f.video.entered
  await f.run('asset_preparation',{target_id:old.asset_library.scenes[0].id,regenerate:true})
  const fresh=(await f.project()).asset_library.scenes[0].image_ids.at(-1);assert.notEqual(fresh,image)
  await f.edit({kind:'image_select',stage:'asset_preparation',target_id:old.asset_library.scenes[0].id,image_id:fresh})
  await f.run('clip_arrangement',{unit_id:f.two})
  f.video.open();const detail=await f.production.wait(first.group_id);assert.equal(detail.status,'completed',detail.reason)
  const p=await f.project(),clips=old.clip_arrangement.clips
  assert.equal(p.videos.length,clips.length)
  for(const take of p.videos)assert.deepEqual(take.reference_image_ids,old.video_prompt.items.find(row=>row.clip_id===take.clip_id).reference_images.map(row=>row.image_id))
  assert.ok(p.stale_steps.some(row=>row.episode_id===f.one&&row.stage==='video_render'),'用旧图生成的视频标为过期')
})

test('文本、图片、视频同时执行，停止其中一个不影响其他',async t=>{
  const f=await twoEpisodes(t),video=await f.start('video_render',{unit_id:f.one});await f.video.entered
  const text=f.pause('shot_design'),shots=await f.start('shot_design',{unit_id:f.two});await text.entered
  const slow=gate();f.models.generateImage=async({signal})=>{slow.enter();await new Promise((_,no)=>signal.addEventListener('abort',()=>no(signal.reason),{once:true}))}
  const images=await f.start('asset_preparation',{target_id:'fixture_tent',regenerate:true});await slow.entered
  assert.deepEqual([video,shots,images].map(row=>f.status(row.group_id)),['running','running','running'])
  await assert.rejects(f.start('video_prompt',{unit_id:f.two}),error=>error.code==='PROJECT_ACTIVE','文本任务一次一个')
  await f.production.cancel(video.group_id,f.context);assert.equal((await f.production.wait(video.group_id)).status,'cancelled')
  assert.deepEqual([shots,images].map(row=>f.status(row.group_id)),['running','running'])
  await f.production.cancel(images.group_id,f.context);await f.production.wait(images.group_id)
  text.open();assert.equal((await f.production.wait(shots.group_id)).status,'completed')
})

test('第2集写提示词时可以开始第1集的视频，也能选用已有视频并导出',async t=>{
  const f=await twoEpisodes(t);f.video.open();await f.run('video_render',{unit_id:f.one})
  await f.run('shot_design',{unit_id:f.two});await f.run('clip_arrangement',{unit_id:f.two})
  const text=f.pause('video_prompt'),prompts=await f.start('video_prompt',{unit_id:f.two});await text.entered
  await assert.rejects(f.start('video_render',{unit_id:f.two}),/“视频提示词”正在处理第2集/)
  const take=(await f.project()).videos[0];await f.edit({kind:'video_select',stage:'video_render',take_id:take.id})
  assert.equal((await f.project()).videos.find(row=>row.id===take.id).status,'approved')
  await f.run('video_render',{unit_id:f.one,regenerate:true});await f.run('delivery',{unit_id:f.one})
  assert.equal(f.status(prompts.group_id),'running')
  text.open();assert.equal((await f.production.wait(prompts.group_id)).status,'completed')
})

test('生成第1集视频时可修改整部剧本：改到第1集会退回重写，第1集不会过期',async t=>{
  const f=await twoEpisodes(t),first=await f.start('video_render',{unit_id:f.one});await f.video.entered
  const update=number=>({title:'对峙',episode_updates:[{episode_number:number,episode:{title:'改后',scenes:[scene('张飞大喝：“来战！”')]}}],episode_additions:[],episode_removals:[],episode_order:[]})
  let tries=0,refusal='';f.hold.revision=body=>{refusal=JSON.stringify(body.messages.filter(row=>row.role==='tool'));return update(++tries===1?1:2)}
  await f.run('script_adaptation',{revise:true})
  assert.equal(tries,2);assert.match(refusal,/第1集正在生成视频/)
  const p=await f.project();assert.deepEqual(p.script_adaptation.data.episodes.map(row=>row.title),['营帐','改后'])
  assert.equal(p.stale_steps.some(row=>row.episode_id===f.one),false)
  f.video.open();assert.equal((await f.production.wait(first.group_id)).status,'completed')
})

test('重启：前一集的视频中断、后一集仍在排队时，仍会续接前一集',async t=>{
  const f=await twoEpisodes(t);for(const stage of ['shot_design','clip_arrangement','video_prompt'])await f.run(stage,{unit_id:f.two})
  const original=f.models.generateVideo;f.models.generateVideo=async()=>{throw new Error('模拟中断')}
  const first=await f.start('video_render',{unit_id:f.one});await f.production.wait(first.group_id)
  const {tasks}=f.projects.records
  tasks.store.database.prepare(`UPDATE agent_tasks SET data=json_set(data,'$.task_status','running') WHERE scope='drama' AND group_id=?`).run(first.group_id)
  const second=await f.production.run('video_render',{unit_id:f.two},{...f.context,requestId:randomUUID()}).catch(error=>error)
  tasks.store.database.prepare(`UPDATE agent_tasks SET data=json_set(data,'$.task_status','queued') WHERE scope='drama' AND group_id=?`).run(second.group_id)
  await tasks.idle('drama').catch(()=>{})
  const interrupted=f.production.recoverInterrupted();assert.deepEqual(interrupted.map(row=>row.group_id),[first.group_id])
  f.models.generateVideo=original;f.video.open();const resumed=await f.production.resumeInterrupted(interrupted);assert.equal(resumed.length,1)
  const detail=await f.production.wait(resumed[0].group_id);assert.equal(detail.status,'completed',detail.reason);assert.deepEqual(detail.tasks[0].metadata.episode_ids,[f.one])
})

test('主Agent可后台提交视频：立即返回并在结束后通知',async t=>{
  const f=await twoEpisodes(t),tool=new RunProductionTool(f.production),exec={callId:'call-1',agent:{session:{id:f.context.sessionId}}}
  const result=JSON.parse(await tool.execute({stage:'video_render',unit_id:f.one,background:true},exec));await f.video.entered
  assert.equal(f.status(result.group_id),'running');assert.equal(f.projects.records.tasks.detail('drama',result.group_id).group.metadata.notify_main,true)
  await assert.rejects(tool.execute({stage:'shot_design',background:true},exec),/只有图片和视频/)
  f.video.open();assert.equal((await f.production.wait(result.group_id)).status,'completed')
})
