import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {fixture} from './helpers/production-fixture.js'

// 跑到视频提示词确认，后续用例在视频生成上验证排队与重启续接。
async function readyForVideo(t){
  const f=await fixture(t)
  for(const stage of ['source_analysis','script_adaptation','shot_design','asset_preparation'])await f.run(stage)
  let p=await f.project();for(const key of ['scenes','character_looks'])for(const asset of p.asset_library[key])await f.edit({kind:'image_select',stage:'asset_preparation',target_id:asset.id,image_id:asset.image_ids[0]})
  for(const stage of ['reference_binding','clip_arrangement','video_prompt'])await f.run(stage)
  p=await f.project();await f.edit({kind:'confirm_stage',stage:'video_prompt',expected_revision:p.node_states.video_prompt.product_revision}).catch(()=>{})
  return f
}
const videoRequests=f=>f.requests.filter(r=>r.path==='/videos/generations').length
// 模拟进程崩溃：已结束记录不可经事务改写，直接把库里该组任务改回执行中；再走服务启动时的恢复与续接两步。
function setStatus(f,groupId,status,reason=''){const {tasks,scope}=f.projects.records;tasks.store.database.prepare(`UPDATE agent_tasks SET data=json_set(data,'$.task_status',?,'$.end_reason',?) WHERE scope=? AND group_id=?`).run(status,reason,scope,groupId)}
const markRunning=(f,groupId)=>setStatus(f,groupId,'running')

test('视频任务执行中可再提交同阶段任务排队，轮到时只生成仍缺少的分片；其他阶段仍被拒绝',async t=>{
  const f=await readyForVideo(t),service=f.production,original=f.models.generateVideo
  let release;const gate=new Promise(r=>{release=r});f.models.generateVideo=async args=>{await gate;return original(args)}
  const first=await service.run('video_render',{},{...f.context,requestId:randomUUID()})
  const second=await service.run('video_render',{},{...f.context,requestId:randomUUID()})
  assert.equal(second.status,'queued')
  assert.equal(f.projects.activeExecutions(f.context.projectId).length,2)
  await assert.rejects(service.run('video_prompt',{},{...f.context,requestId:randomUUID()}),error=>error.code==='PROJECT_ACTIVE')
  release()
  assert.equal((await service.wait(first.group_id)).status,'completed')
  await service.wait(second.group_id)
  const p=await f.project()
  assert.equal(p.videos.length,p.clip_arrangement.clips.length)
  assert.equal(videoRequests(f),p.clip_arrangement.clips.length,'排队任务不重复生成已完成分片')
})

test('服务启动时自动续接被中断的视频任务，沿用原清单只补未完成分片；文本任务不续接',async t=>{
  const f=await readyForVideo(t),service=f.production,original=f.models.generateVideo
  let calls=0;f.models.generateVideo=async args=>{if(++calls===2)throw new Error('模拟中断');return original(args)}
  const started=await service.run('video_render',{},{...f.context,requestId:randomUUID()});assert.equal((await service.wait(started.group_id)).status,'failed')
  f.models.generateVideo=original
  const before=videoRequests(f),done=(await f.project()).videos.length
  markRunning(f,started.group_id)
  const restarted=service,resumed=await service.resumeInterrupted(service.recoverInterrupted())
  assert.equal(resumed.length,1)
  assert.equal(f.projects.records.tasks.detail(f.projects.records.scope,started.group_id).tasks[0].task_status,'failed')
  const detail=await restarted.wait(resumed[0].group_id)
  assert.equal(detail.status,'completed',detail.reason)
  assert.equal(detail.tasks[0].action,'continue')
  const p=await f.project()
  assert.equal(p.videos.length,p.clip_arrangement.clips.length)
  assert.equal(videoRequests(f)-before,p.clip_arrangement.clips.length-done,'只补未完成分片')

  // 文本任务被中断：启动后保持中断，不自动续接
  const text=f.projects.records.tasks.store.read(f.projects.records.scope,{steps:false}).tasks.filter(task=>task.node_type==='video_prompt').at(-1)
  markRunning(f,text.group_id)
  assert.deepEqual(await service.resumeInterrupted(service.recoverInterrupted()),[])
  const after=f.projects.records.tasks.detail(f.projects.records.scope,text.group_id).tasks[0]
  assert.equal(after.task_status,'failed');assert.match(after.end_reason,/执行中断/)
})

test('正常关停被任务管理器取消的视频任务启动后自动续接；用户停止的不续接',async t=>{
  const f=await readyForVideo(t),service=f.production,original=f.models.generateVideo
  let calls=0;f.models.generateVideo=async args=>{if(++calls===2)throw new Error('模拟中断');return original(args)}
  const started=await service.run('video_render',{},{...f.context,requestId:randomUUID()});await service.wait(started.group_id)
  f.models.generateVideo=original
  setStatus(f,started.group_id,'cancelled','用户停止')
  assert.deepEqual(await service.resumeInterrupted(service.recoverInterrupted()),[],'用户停止的任务不续接')
  setStatus(f,started.group_id,'cancelled','任务管理器关闭')
  const resumed=await service.resumeInterrupted(service.recoverInterrupted())
  assert.equal(resumed.length,1)
  assert.equal((await service.wait(resumed[0].group_id)).status,'completed')
  const p=await f.project();assert.equal(p.videos.length,p.clip_arrangement.clips.length)
  // 续接任务成为最后一个任务后，再次启动不会重复续接旧任务
  assert.deepEqual(await service.resumeInterrupted(service.recoverInterrupted()),[])
})
