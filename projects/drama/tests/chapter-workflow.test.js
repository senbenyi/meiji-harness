import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture,defaultAuthor,reply,call,submittedChapters} from './helpers/production-fixture.js'
import {freezeTaskBasis} from '../src/node_box/shared/agent/task_basis.js'
import {confirmedSettings} from './helpers/rule-fixture.js'
import {parseCandidate} from '../src/node_box/shared/agent/contracts.js'

async function chaptersAuthor(body,context){
 const message=await defaultAuthor(body,context),catalog=JSON.parse(body.messages[1].content)
 if(catalog.stage==='script_adaptation')for(const tool of message.tool_calls||[]){
  if(tool.function.name!=='submit_candidate')continue
  const output=catalog.unit.chapter_id?{title:'追寻',scenes:[{location:'山道',time:'日',interior_exterior:'外景',body:'中章：张飞停步，确认路线。'},{location:'山道',time:'黄昏',interior_exterior:'外景',body:'张飞继续向北，傍晚抵达归来地点。'}]}:{title:'旅程',chapters:[{title:'出发',scenes:[{location:'城门',time:'日',interior_exterior:'外景',body:'前章：张飞向北出发，手持地图。'}]},{title:'追寻',scenes:[{location:'山道',time:'日',interior_exterior:'外景',body:'中章：张飞看地图，继续向北。'}]},{title:'归来',scenes:[{location:'营帐',time:'日',interior_exterior:'外景',body:'后章：傍晚，张飞带着地图归来。'}]}]}
  tool.function.arguments=JSON.stringify({output})
 }
 return message
}

test('三章完整生成，定向修改中章保持其他章、顺序及稳定ID，审阅读入相邻章',async t=>{
 const f=await fixture(t,{author:chaptersAuthor});await f.run('script_adaptation')
 const before=await f.project(),[first,middle,last]=before.script_adaptation.data.chapters
 const detail=await f.run('script_adaptation',{revise:true,unit_id:middle.id,instruction:'补清中章停步确认路线的动作'})
 const after=await f.project(),chapters=after.script_adaptation.data.chapters
 assert.equal(after.script_adaptation.data.title,'旅程')
 assert.deepEqual(chapters.map(ch=>ch.id),[first.id,middle.id,last.id])
 assert.deepEqual(chapters[0],first);assert.deepEqual(chapters[2],last)
 assert.notDeepEqual(chapters[1].scenes,middle.scenes)
 assert.deepEqual(chapters[1].scenes.map(sc=>[sc.scene_number,sc.location,sc.time,sc.interior_exterior]),[[1,'山道','日','外景'],[2,'山道','黄昏','外景']])
 assert.match((await f.projects.documents.readArtifact(f.context.projectId,chapters[1].scenes[0].body)).toString(),/确认路线/)
 assert.equal(after.script_adaptation.state.status,'confirmed')
 assert.equal(detail.steps.filter(s=>s.result?.review).length,1)
 const calls=f.calls.filter(c=>JSON.parse(c.messages[1].content).unit.chapter_id===middle.id)
 assert.ok(calls.some(c=>c.action==='revise'));assert.ok(calls.some(c=>c.action==='review'))
 for(const action of ['revise','review']){
  const current=calls.filter(c=>c.action===action)
  assert.ok(current.every(c=>JSON.parse(c.messages[1].content).input.related_chapters.some(row=>row.scenes[0].body.includes('前章：')&&row.scenes[0].location==='城门'&&row.scenes[0].scene_number===1)))
  assert.ok(current.every(c=>JSON.parse(c.messages[1].content).input.related_chapters.some(row=>row.scenes[0].body.includes('后章：'))))
 }
 const response=await fetch(`${f.api}/production-script?session_id=${f.context.sessionId}`),text=await response.text()
 assert.equal(response.status,200);assert.match(response.headers.get('content-disposition'),/attachment/)
 assert.ok(text.indexOf('第1章 出发')<text.indexOf('第2章 追寻'));assert.ok(text.indexOf('第2章 追寻')<text.indexOf('第3章 归来'))
 assert.match(text,/确认路线/);assert.match(text,/第1场 山道／日／外景\n\n中章：张飞停步/);assert.match(text,/第2场 山道／黄昏／外景/);assert.equal(Object.hasOwn(after.script_adaptation.data,'body'),false)
})

test('其他章也被人工改过时，仅审核一章不能把整稿标记通过；全稿审核后才通过',async t=>{
 const f=await fixture(t,{author:chaptersAuthor});await f.run('script_adaptation')
 for(const index of [0,2]){
  const p=await f.project(),chapter=p.script_adaptation.data.chapters[index]
  await f.edit({kind:'artifact_text',stage:'script_adaptation',ref:chapter.scenes[0].body,value:'人工更新后的章节正文。',expected_revision:p.script_adaptation.state.product_revision})
 }
 const p=await f.project()
 await f.run('script_adaptation',{review:true,unit_id:p.script_adaptation.data.chapters[0].id})
 assert.equal((await f.project()).script_adaptation.state.status,'draft')
 await f.run('script_adaptation',{review:true})
 assert.equal((await f.project()).script_adaptation.state.status,'confirmed')
})

test('任务内规格跨生成审核修改不漂移；审核独立，报告关联候选',async t=>{
 let blocked=false
 const f=await fixture(t,{author:async(body,context)=>{
  const message=await defaultAuthor(body,context),catalog=JSON.parse(body.messages[1].content)
  const review=message.tool_calls?.find(c=>c.function.name==='submit_review')
  if(catalog.stage==='script_adaptation'&&review&&!blocked){blocked=true;return reply([call('submit_review',{output:{status:'content_issue',issues:[{location:'chapters[0]',evidence:'张飞走进营帐',reason:'按用户要求补清停步',suggestion:'补充停步动作'}],suggestions:[]}})])}
  return message
 }})
 await f.projects.documents.mutate(f.context.projectId,p=>{p.script_adaptation.state.rules=confirmedSettings('生成规格GEN_TOKEN_123','审核规格REVIEW_TOKEN_123');return p})
 const detail=await f.run('script_adaptation'),calls=f.calls.filter(c=>c.stage==='script_adaptation')
 const specs=calls.map(c=>JSON.parse(c.messages[1].content).input.rules)
 assert.equal(new Set(specs).size,2)
 for(const c of calls){const spec=JSON.parse(c.messages[1].content).input.rules;assert.match(spec,c.action==='review'?/REVIEW_TOKEN_123/:/GEN_TOKEN_123/);assert.doesNotMatch(spec,c.action==='review'?/GEN_TOKEN_123/:/REVIEW_TOKEN_123/)}
 for(const action of ['generate','review','revise'])assert.ok(calls.some(c=>c.action===action))
 for(const c of calls.filter(c=>c.action==='revise')){
  const catalog=JSON.parse(c.messages[1].content)
  assert.ok(catalog.input.current_script)
  assert.equal(catalog.input.review_feedback.issues[0].evidence,'张飞走进营帐')
  assert.ok(catalog.input.original_material[0].body)
 }
 for(const c of calls.filter(c=>c.action==='review'))assert.equal(JSON.parse(c.messages[1].content).execution_index,undefined)
 for(const step of detail.steps.filter(s=>s.result?.review))assert.ok(step.result.reviewed_candidate_ref)
 assert.ok(detail.tasks[0].metadata.rule_snapshot_ref)
 const snapshot=JSON.parse((await f.projects.documents.readArtifact(f.context.projectId,detail.tasks[0].metadata.rule_snapshot_ref)).toString())
 assert.match(snapshot.action_rules.generate,/GEN_TOKEN_123/);assert.match(snapshot.action_rules.review,/REVIEW_TOKEN_123/);assert.equal(snapshot.budget.max_revisions,5)
 const frozen=await freezeTaskBasis('script_adaptation','冻结规格')
 const contract=structuredClone(frozen.contracts.generate)
 assert.deepEqual(parseCandidate('script_adaptation',{}, {title:'标题',chapters:[{title:'章',scenes:[{location:'营帐',time:'夜',interior_exterior:'内景',body:'正文'}]}]},'generate',contract),{title:'标题',chapters:[{title:'章',scenes:[{location:'营帐',time:'夜',interior_exterior:'内景',body:'正文'}]}]})
})

test('修订预算耗尽保持候选与失败事实，不标记完成',async t=>{
 let version=0
 const f=await fixture(t,{author:async(body,context)=>{
  const message=await defaultAuthor(body,context),catalog=JSON.parse(body.messages[1].content)
  if(catalog.stage!=='script_adaptation')return message
  for(const tool of message.tool_calls||[]){
   if(tool.function.name==='submit_review')return reply([call('submit_review',{output:{status:'content_issue',issues:[{location:'chapters[0]',evidence:'张飞走进营帐',reason:'仍缺少明确动作',suggestion:'继续补充动作'}],suggestions:[]}})])
   if(tool.function.name==='submit_candidate'){const args=JSON.parse(tool.function.arguments);submittedChapters(args.output)[0].scenes[0].body+='版本'+(++version);tool.function.arguments=JSON.stringify(args)}
  }
  return message
 }})
 f.production.textBudget={max_revisions:1}
 const started=await f.production.run('script_adaptation',{}, {...f.context,requestId:'bounded'}),detail=await f.production.wait(started.group_id)
 assert.equal(detail.status,'rejected');assert.equal(detail.steps.filter(s=>s.result?.review).length,2)
 const p=await f.project();assert.equal(p.script_adaptation.state.status,'rejected');assert.ok(p.script_adaptation.data.chapters[0].scenes[0].body)
})

test('定向修改误提交整稿先被校验拒绝，修复格式后只保存目标章',async t=>{
 let bad=false,before
 const f=await fixture(t,{author:async(body,context)=>{
  const message=await chaptersAuthor(body,context),catalog=JSON.parse(body.messages[1].content)
  if(catalog.unit.chapter_id)for(const tool of message.tool_calls||[]){
   if(tool.function.name!=='submit_candidate')continue
   if(!bad){bad=true;tool.function.arguments=JSON.stringify({output:{title:'越界整稿',chapters:[{title:'其他章',scenes:[{location:'营帐',time:'日',interior_exterior:'外景',body:'错误覆盖'}]}]}})}
   else assert.deepEqual((await context.projects.documents.read(f.context.projectId)).script_adaptation.data,before)
  }
  return message
 }})
 await f.run('script_adaptation');before=structuredClone((await f.project()).script_adaptation.data)
 const detail=await f.run('script_adaptation',{revise:true,unit_id:before.chapters[1].id})
 const after=(await f.project()).script_adaptation.data
 assert.equal(after.title,before.title);assert.deepEqual(after.chapters[0],before.chapters[0]);assert.deepEqual(after.chapters[2],before.chapters[2])
 assert.ok(detail.steps.some(step=>step.result?.trace?.activities.some(activity=>activity.status==='failed')))
})

test('剧本改编不提供人工检查确认，只能由审核覆盖全部章节后确认',async t=>{
 const f=await fixture(t,{author:chaptersAuthor});await f.run('script_adaptation')
 const p=await f.project()
 await f.projects.documents.mutate(f.context.projectId,doc=>{doc.script_adaptation.state.status='draft';return doc})
 await assert.rejects(f.edit({kind:'confirm_stage',stage:'script_adaptation',expected_revision:p.script_adaptation.state.product_revision}),/不提供人工确认/)
 assert.equal((await f.project()).script_adaptation.state.status,'draft')
})
