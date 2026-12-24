import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {fixture,defaultAuthor,reply,call} from './helpers/production-fixture.js'
import {projectNodeStates} from '../src/shared/production/production_stages.js'

const failed={status:'content_issue',issues:[{location:'全文',evidence:'张飞',reason:'仍需补充动作',suggestion:'补充动作'}],suggestions:[]}
/** blocked(catalog)为真时该次审核给出未通过；修订预算为0，未通过即停止。 */
async function setup(t,blocked,author=defaultAuthor){
 const f=await fixture(t,{author:async(body,context)=>{
  const message=await author(body,context),catalog=JSON.parse(body.messages[1].content)
  return message.tool_calls?.some(row=>row.function.name==='submit_review')&&blocked(catalog)?reply([call('submit_review',{output:failed})]):message
 }})
 f.production.textBudget={max_revisions:0}
 f.attempt=async(stage,input={})=>{const started=await f.production.run(stage,input,{...f.context,requestId:randomUUID()});return f.production.wait(started.group_id)}
 f.node=async stage=>projectNodeStates(await f.project())[stage]
 f.approve=async stage=>f.edit({kind:'approve_review',stage,expected_revision:(await f.node(stage)).product_revision})
 return f
}
async function twoEpisodes(body,context){
 const message=await defaultAuthor(body,context),catalog=JSON.parse(body.messages[1].content)
 if(catalog.stage==='script_adaptation'&&catalog.action==='generate')for(const tool of message.tool_calls||[])if(tool.function.name==='submit_candidate'){
  const {output}=JSON.parse(tool.function.arguments);output.episodes.push({...structuredClone(output.episodes[0]),title:'再战'});tool.function.arguments=JSON.stringify({output})
 }
 return message
}

test('四个AI节点审核未通过后都能人工通过，状态改为完成，后续步骤照常执行',async t=>{
 const f=await setup(t,()=>true)
 for(const stage of ['script_adaptation','asset_design','shot_design','clip_arrangement','video_prompt']){
  if(stage==='clip_arrangement'){await f.run(stage);continue}
  const detail=await f.attempt(stage);assert.equal(detail.status,'rejected',`${stage}: ${detail.reason}`)
  const before=await f.project(),node=projectNodeStates(before)[stage];assert.equal(node.status,'rejected')
  const result=await f.approve(stage),after=await f.project(),next=projectNodeStates(after)[stage]
  assert.equal(next.status,'confirmed');assert.match(next.reason,stage==='video_prompt'?/^AI审核未通过，已人工通过(；本次任务还有\d+个分片未执行)?$/:/^AI审核未通过，已人工通过$/);assert.equal(next.product_revision,node.product_revision)
  assert.equal(result.execution_states[stage].status,'completed')
  assert.deepEqual([after.script_adaptation.data,after.asset_library,after.shot_design,after.video_prompt],[before.script_adaptation.data,before.asset_library,before.shot_design,before.video_prompt])
  assert.equal(f.projects.records.tasks.detail(f.projects.records.scope,detail.group.id).status,'rejected','任务历史保留未通过结论')
 }
 // 视频提示词逐片执行：首片未通过即停止，人工通过后剩余分片再执行一次补齐（这里关闭审核）。
 await f.edit({kind:'review_setting',stage:'project',enabled:false});await f.run('video_prompt')
 assert.equal((await f.project()).video_prompt.items.length,(await f.project()).clip_arrangement.clips.length)
 await f.run('video_render')
})

test('不是审核未通过、已作废、没有AI审核或产物已变化时拒绝，状态不变',async t=>{
 let block=false;const f=await setup(t,()=>block)
 await f.run('script_adaptation');await assert.rejects(f.approve('script_adaptation'),/不是未通过或待核对/)
 await assert.rejects(f.approve('clip_arrangement'),/没有AI审核/)
 block=true;await f.attempt('shot_design');const {product_revision}=await f.node('shot_design')
 await assert.rejects(f.edit({kind:'approve_review',stage:'shot_design',expected_revision:product_revision-1}),/产物已变化/)
 await f.projects.documents.mutate(f.context.projectId,p=>{p.node_states.shot_design.reason='已作废：引用的资产已不再收录';return p})
 await assert.rejects(f.approve('shot_design'),/不是未通过或待核对/);assert.equal((await f.node('shot_design')).status,'rejected')
})

test('剧本人工通过覆盖全部集，旧审核意见不再带入；之后单集修改通过仍能完成',async t=>{
 let block=true;const f=await setup(t,()=>block,twoEpisodes)
 await f.attempt('script_adaptation');await f.approve('script_adaptation');block=false
 const p=await f.project(),[first]=p.script_adaptation.data.episodes
 assert.deepEqual(p.script_adaptation.state.episode_reviews,p.script_adaptation.data.episodes)
 f.calls.length=0;await f.run('script_adaptation',{revise:true})
 assert.doesNotMatch(f.calls.find(row=>row.action==='revise').messages[1].content,/仍需补充动作/)
 await f.run('script_adaptation',{revise:true,unit_id:first.id});assert.equal((await f.node('script_adaptation')).status,'confirmed')
})

test('全剧分镜停在第1集时人工通过：提示剩余集数、只取消该集过期标记，续接只做剩余集',async t=>{
 let block=false;const f=await setup(t,()=>block,twoEpisodes)
 await f.run('script_adaptation');await f.run('shot_design')
 const [one,two]=(await f.project()).script_adaptation.data.episodes.map(row=>row.id)
 await f.projects.documents.mutate(f.context.projectId,p=>{p.stale_steps=[one,two].map(episode_id=>({episode_id,stage:'shot_design',reason:'资产设定已修改'}));return p})
 block=true;const detail=await f.attempt('shot_design');assert.equal(detail.status,'rejected')
 await f.approve('shot_design');const p=await f.project()
 assert.match(p.node_states.shot_design.reason,/还有1集未执行/);assert.deepEqual(p.stale_steps.filter(row=>row.stage==='shot_design').map(row=>row.episode_id),[two])
 const kept=p.shot_design.shots.filter(row=>row.episode_id===one)
 block=false;f.calls.length=0;const resumed=await f.run('shot_design',{resume_of:detail.group.id})
 assert.equal(resumed.steps.filter(row=>row.kind==='generate').length,1);assert.equal(resumed.steps.filter(row=>row.kind==='revise').length,0)
 const after=await f.project();assert.deepEqual(after.shot_design.shots.filter(row=>row.episode_id===one).map(row=>row.id),kept.map(row=>row.id))
 assert.deepEqual(after.stale_steps.filter(row=>row.stage==='shot_design'),[])
})

test('未通过后又人工编辑的剧本可以人工通过，整个节点完成，资产设定照常执行',async t=>{
 let block=true;const f=await setup(t,()=>block,twoEpisodes);await f.attempt('script_adaptation')
 const p=await f.project(),[first,second]=p.script_adaptation.data.episodes
 await f.edit({kind:'artifact_text',stage:'script_adaptation',ref:first.scenes[0].body,value:'张飞停步，改为正面对峙。',expected_revision:p.script_adaptation.state.product_revision})
 assert.equal((await f.node('script_adaptation')).status,'draft');block=false
 await assert.rejects(f.run('asset_design',{unit_id:second.id}),/剧本改编还没有通过.*人工通过/)
 await f.approve('script_adaptation');const after=await f.project()
 assert.equal(after.script_adaptation.state.status,'confirmed');assert.deepEqual(after.script_adaptation.state.episode_reviews,after.script_adaptation.data.episodes)
 for(const stage of ['asset_design','shot_design'])for(const unit_id of [first.id,second.id])await f.run(stage,{unit_id})
})

test('主动编辑、审核中途停止或审核出错后都能人工通过；没有内容时拒绝',async t=>{
 let mode='ok',entered;const f=await setup(t,()=>false,async(body,context)=>{
  const message=await defaultAuthor(body,context);if(mode==='ok'||!message.tool_calls?.some(row=>row.function.name==='submit_review'))return message
  if(mode==='hang'){entered();await new Promise(resolve=>setTimeout(resolve,300));return message}
  throw new Error('上游返回 500')
 })
 await f.projects.documents.mutate(f.context.projectId,p=>{p.script_adaptation.state.status='draft';return p})
 await assert.rejects(f.approve('script_adaptation'),/还没有内容/)
 const edit=async value=>{const p=await f.project();await f.edit({kind:'artifact_text',stage:'script_adaptation',ref:p.script_adaptation.data.episodes[0].scenes[0].body,value,expected_revision:p.script_adaptation.state.product_revision})}
 const passed=async()=>{assert.equal((await f.node('script_adaptation')).status,'draft');await f.approve('script_adaptation');const node=await f.node('script_adaptation');assert.equal(node.status,'confirmed');assert.equal(node.reason,'已人工通过');await f.run('asset_design')}
 await f.run('script_adaptation');await edit('张飞主动编辑后的正文。');await passed()
 await edit('张飞再次编辑。');mode='hang';const waiting=new Promise(resolve=>{entered=resolve}),started=await f.production.run('script_adaptation',{review:true},{...f.context,requestId:randomUUID()});await waiting
 await f.production.cancel(started.group_id,f.context);assert.equal((await f.production.wait(started.group_id)).status,'cancelled');mode='ok';await passed()
 mode='error';assert.equal((await f.attempt('script_adaptation',{review:true})).status,'failed');mode='ok';await passed()
})
