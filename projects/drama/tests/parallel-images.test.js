import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {fixture,defaultAuthor} from './helpers/production-fixture.js'

const gate=()=>{let open,enter;const opened=new Promise(r=>open=r),entered=new Promise(r=>enter=r);return {open,enter,opened,entered}}
/** 可在指定文本步骤的模型请求处暂停。 */
async function held(t){
  const hold={stage:null,gate:null}
  const f=await fixture(t,{author:async(body,context)=>{
    if(hold.stage&&JSON.parse(body.messages[1].content).stage===hold.stage){hold.gate.enter();await hold.gate.opened}
    return defaultAuthor(body,context)
  }})
  const start=(stage,input={})=>f.production.run(stage,input,{...f.context,requestId:randomUUID()})
  const pause=stage=>{hold.stage=stage;hold.gate=gate();return hold.gate}
  return {...f,start,pause}
}

test('分镜的文本模型执行中即可生成资产图：图片先完成，两边结果都保留；其他步骤仍被拒绝',async t=>{
  const f=await held(t);for(const stage of ['source_analysis','script_adaptation'])await f.run(stage)
  await f.projects.documents.mutate(f.context.projectId,p=>{p.node_states.asset_design.status='empty';return p});await assert.rejects(f.run('asset_preparation'),/请先完成资产设定/)
  await f.projects.documents.mutate(f.context.projectId,p=>{p.node_states.asset_design.status='confirmed';return p})
  const text=f.pause('shot_design'),shots=await f.start('shot_design');await text.entered
  const images=await f.start('asset_preparation'),done=await f.production.wait(images.group_id)
  assert.equal(done.status,'completed',done.reason)
  assert.equal(f.projects.records.tasks.detail('drama',shots.group_id).status,'running','文本任务仍在执行')
  let p=await f.project();const scene=p.asset_library.scenes[0].image_ids,person=p.asset_library.characters[0].image_ids
  assert.equal(scene.length,1);assert.equal(person.length,1,'人物参考图不依赖造型，可以先出')
  assert.equal(p.node_states.asset_preparation.status,'partial','没有分镜时不提前判定素材齐全')
  await assert.rejects(f.start('clip_arrangement'),error=>error.code==='PROJECT_ACTIVE')
  await assert.rejects(f.start('script_adaptation',{regenerate:true}),error=>error.code==='PROJECT_ACTIVE','文本任务之间仍然一次一个')
  text.open();assert.equal((await f.production.wait(shots.group_id)).status,'completed')
  p=await f.project();assert.deepEqual(p.asset_library.scenes[0].image_ids,scene);assert.deepEqual(p.asset_library.characters[0].image_ids,person);assert.equal(p.shot_design.shots.length,2)
})

test('资产设定完成、还没做分镜时就能出图；重新生成后分片编排自动用最新一张',async t=>{
  const f=await held(t);for(const stage of ['source_analysis','script_adaptation','asset_preparation'])await f.run(stage)
  let p=await f.project();const scene=p.asset_library.scenes[0];assert.equal(p.shot_design.shots.length,0);assert.equal(scene.image_ids.length,1);assert.equal(p.asset_library.characters[0].image_ids.length,1)
  await f.run('asset_preparation',{target_id:scene.id,regenerate:true});const images=(await f.project()).asset_library.scenes[0].image_ids;assert.equal(images.length,2)
  await f.run('shot_design');await f.run('clip_arrangement');p=await f.project()
  assert.equal(p.asset_library.scenes[0].selected_image_id,images[1]);assert.ok(p.shot_design.shots.every(shot=>shot.reference_images.some(row=>row.image_id===images[1])&&!shot.reference_images.some(row=>row.image_id===images[0])))
})

test('图片生成中可提交文本任务；分别停止互不影响',async t=>{
  const f=await held(t);for(const stage of ['source_analysis','script_adaptation','shot_design'])await f.run(stage)
  const slow=gate();f.models.generateImage=async({signal})=>{slow.enter();await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))}
  const images=await f.start('asset_preparation');await slow.entered
  const text=f.pause('shot_design'),shots=await f.start('shot_design',{revise:true});await text.entered
  assert.equal(f.projects.activeExecutions(f.context.projectId).filter(({task})=>task.task_status==='running').length,2)
  await f.production.cancel(images.group_id,f.context);assert.equal((await f.production.wait(images.group_id)).status,'cancelled')
  text.open();assert.equal((await f.production.wait(shots.group_id)).status,'completed')
})

test('重新出图更换已选图片时，同时执行的分镜修改不会把选用图改回旧图',async t=>{
  const f=await held(t);for(const stage of ['source_analysis','script_adaptation','shot_design','asset_preparation'])await f.run(stage)
  const scene=(await f.project()).asset_library.scenes[0];await f.edit({kind:'image_select',stage:'asset_preparation',target_id:scene.id,image_id:scene.image_ids[0]})
  const text=f.pause('shot_design'),shots=await f.start('shot_design',{revise:true});await text.entered
  await f.run('asset_preparation',{target_id:scene.id,regenerate:true})
  const selected=(await f.project()).asset_library.scenes[0].selected_image_id;assert.notEqual(selected,scene.image_ids[0])
  text.open();assert.equal((await f.production.wait(shots.group_id)).status,'completed')
  assert.equal((await f.project()).asset_library.scenes[0].selected_image_id,selected)
})

test('写提示词期间本集参考图变化：完成后提示词仍标为过期，不会带旧参考去生成视频',async t=>{
  const f=await held(t);for(const stage of ['source_analysis','script_adaptation','shot_design','asset_preparation','clip_arrangement'])await f.run(stage)
  const scene=(await f.project()).asset_library.scenes[0],text=f.pause('video_prompt'),prompts=await f.start('video_prompt');await text.entered
  await f.run('asset_preparation',{target_id:scene.id,regenerate:true})
  text.open();assert.equal((await f.production.wait(prompts.group_id)).status,'completed')
  assert.deepEqual((await f.project()).stale_steps.map(row=>[row.stage,row.reason]),[['clip_arrangement','参考素材已变化'],['video_prompt','参考素材已变化']])
  await assert.rejects(f.start('video_render'),/视频提示词已过期/)
})

test('出图期间资产被文本任务移除：跳过该项，其余图片照常完成',async t=>{
  const f=await held(t);for(const stage of ['source_analysis','script_adaptation','shot_design'])await f.run(stage)
  await f.projects.documents.mutate(f.context.projectId,p=>{p.asset_library.props.push({id:'prop_gone',name:'旧灯',description:'铜灯',image_ids:[],selected_image_id:null});p.shot_design.shots[0].props=[{prop_id:'prop_gone',holder_character_id:null,opening_state:''}];return p})
  const original=f.models.generateImage.bind(f.models);let removed=false
  f.models.generateImage=async input=>{if(!removed){removed=true;assert.match(input.prompt,/营帐/,'场景先出图');await f.projects.documents.mutate(f.context.projectId,p=>{p.asset_library.props=p.asset_library.props.filter(row=>row.id!=='prop_gone');for(const shot of p.shot_design.shots)shot.props=[];return p})}return original(input)}
  const detail=await f.run('asset_preparation'),p=await f.project()
  assert.ok(detail.steps.some(step=>step.result?.skipped&&step.result.target_id==='prop_gone'),'被移除的道具应跳过')
  assert.equal(p.asset_library.scenes[0].image_ids.length,1);assert.equal(p.asset_library.characters[0].image_ids.length,1)
})

test('重启后被中断的图片任务会续接，即使同时还有更晚提交的文本任务',async t=>{
  const f=await held(t);for(const stage of ['source_analysis','script_adaptation','shot_design'])await f.run(stage)
  const original=f.models.generateImage;f.models.generateImage=async()=>{throw new Error('模拟中断')}
  const images=await f.start('asset_preparation');await f.production.wait(images.group_id);f.models.generateImage=original
  const text=await f.start('shot_design',{revise:true});await f.production.wait(text.group_id)
  const {tasks}=f.projects.records,set=(id,status,reason,ended)=>tasks.store.database.prepare(`UPDATE agent_tasks SET data=json_set(data,'$.task_status',?,'$.end_reason',?,'$.ended_at',?) WHERE scope='drama' AND group_id=?`).run(status,reason,ended,id)
  // 关停很久之后又做过别的任务：不再续接旧图片任务
  set(images.group_id,'cancelled','任务管理器关闭','2000-01-01T00:00:00.000Z');assert.deepEqual(f.production.recoverInterrupted(),[])
  // 关停时两个任务同时在执行：续接图片任务，文本任务不续接
  const now=new Date().toISOString();set(images.group_id,'cancelled','任务管理器关闭',now);set(text.group_id,'cancelled','任务管理器关闭',now)
  const resumed=await f.production.resumeInterrupted(f.production.recoverInterrupted());assert.equal(resumed.length,1)
  const detail=await f.production.wait(resumed[0].group_id);assert.equal(detail.tasks[0].node_type,'asset_preparation');assert.equal(detail.status,'completed',detail.reason)
})
