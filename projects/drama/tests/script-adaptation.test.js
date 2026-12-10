import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture,defaultAuthor,call,reply} from './helpers/production-fixture.js'
import {createProjectDocument,assertProjectDocument} from '../src/drama_runtime/drama_document.js'
import {parseCandidate} from '../src/node_box/shared/agent/contracts.js'
import {prepareText as prepareScript} from '../src/node_box/script_adaptation/runtime/pipeline.js'
import {prepareText as prepareShots} from '../src/node_box/shot_design/runtime/pipeline.js'
import {projectStages,projectNodeStates} from '../src/shared/production/production_stages.js'

test('新项目只有完整剧本改编节点，拒绝旧节点与数组产物',()=>{
 const p=createProjectDocument({id:'p_script',name:'新剧本'})
 assert.deepEqual(p.script_adaptation.data,{title:'',chapters:[]})
 assert.equal(Object.hasOwn(p.node_states,'script_adaptation'),false)
 assert.equal(projectNodeStates(p).script_adaptation,p.script_adaptation.state)
 for(const key of ['adaptation_plan','story_segments']){
  assert.equal(projectStages.some(stage=>stage.id===key),false)
  assert.throws(()=>assertProjectDocument({...p,[key]:{}}),/不允许字段/)
 }
 for(const action of ['generate','revise']){
  assert.deepEqual(parseCandidate('script_adaptation',{}, {title:'开场',chapters:[{title:'开场',scenes:[{location:'营帐',time:'日',interior_exterior:'内景',body:'甲走进来。'}]}]},action),{title:'开场',chapters:[{title:'开场',scenes:[{location:'营帐',time:'日',interior_exterior:'内景',body:'甲走进来。'}]}]})
  for(const output of [[],[{title:'段',body:'正文'}],{title:'标题',body:''},{title:'标题',body:'正文',segments:[]},{title:'标题',chapters:[{title:'章',body:'正文'}]},{title:'标题',chapters:[{title:'章',scenes:[{location:'营帐',time:'日',interior_exterior:'内',body:'正文'}]}]},{title:'标题',chapters:[{title:'章',scenes:[]}]}])assert.throws(()=>parseCandidate('script_adaptation',{},output,action))
 }
})

test('任务目标独立于素材单元，不使用旧意见，不需要规划和原著解析，缺原件时拒绝',async()=>{
 const p=createProjectDocument({id:'p_script',name:'原稿'})
 await assert.rejects(prepareScript({},p,{}),/导入原剧本/)
 p.source={current_revision_id:'source',revisions:[{id:'source',file_ref:'sources/input.txt',original_name:'原稿.txt',character_count:100}]}
 const units=await prepareScript({},p,{instruction:'三分钟，保留结局，减少场景'})
 assert.equal(units.length,1);assert.equal(units[0].kind,'script')
 assert.equal(units[0].material.goal,undefined)
 assert.deepEqual(units[0].source_spans,[{source_revision_id:'source',start:0,end:100}])
 assert.equal(units[0].material.guidance_ref,undefined)
 await assert.rejects(prepareScript({},p,{unit_id:'segment'}),/指定章节不存在/)
})

test('审核请求失败保留完整候选，续接只审核同一正文；人工修改阻止旧续接',async t=>{
 const f=await fixture(t),original=f.production.textClient
 f.production.textClient={turn:async args=>{if(JSON.parse(args.messages[1].content).action==='review')throw new Error('审核暂不可用');return original.turn(args)}}
 const run=await f.production.run('script_adaptation',{}, {...f.context,requestId:'review-failure'}),detail=await f.production.wait(run.group_id)
 assert.equal(detail.status,'failed')
 const p=await f.project(),ref=p.script_adaptation.data.chapters[0]?.scenes[0].body
 assert.ok(ref);assert.equal(p.script_adaptation.state.checkpoint.state,'saved')
 f.production.textClient=original
 const generated=f.calls.filter(c=>c.action==='generate').length
 await f.run('script_adaptation',{resume_of:run.group_id})
 assert.equal((await f.project()).script_adaptation.data.chapters[0]?.scenes[0].body,ref)
 assert.equal(f.calls.filter(c=>c.action==='generate').length,generated)
 const current=await f.project()
 await f.edit({kind:'artifact_text',stage:'script_adaptation',ref,value:'第一场 内景 日\n甲：回家。\n（完）',expected_revision:current.script_adaptation.state.product_revision})
 const edited=await f.project()
 assert.notEqual(edited.script_adaptation.data.chapters[0]?.scenes[0].body,ref)
 assert.equal(edited.script_adaptation.state.checkpoint,null)
 assert.match((await f.projects.documents.readArtifact(f.context.projectId,ref)).toString(),/来战/)
 await assert.rejects(f.production.run('script_adaptation',{resume_of:run.group_id},{...f.context,requestId:'stale'}),/人工改动/)
})

test('有据审核问题触发全文修改并重审，保存的是完整新稿',async t=>{
 let rejected=false
 const f=await fixture(t,{author:async(body,context)=>{
  const catalog=JSON.parse(body.messages[1].content),message=await defaultAuthor(body,context)
  const review=message.tool_calls?.find(c=>c.function.name==='submit_review')
  if(catalog.stage==='script_adaptation'&&review&&!rejected){
   rejected=true;return reply([call('submit_review',{output:{status:'content_issue',issues:[{location:'body',evidence:'张飞走进营帐',reason:'缺少进门后的明确停步动作',suggestion:'补充停步动作'}],suggestions:[]}})])
  }
  if(catalog.stage==='script_adaptation'&&catalog.action==='revise')for(const tool of message.tool_calls||[]){
   if(tool.function.name==='submit_candidate'){const args=JSON.parse(tool.function.arguments);args.output.chapters[0].scenes[0].body+='\n张飞站定，放下兵器。';tool.function.arguments=JSON.stringify(args)}
  }
  return message
 }})
 const detail=await f.run('script_adaptation'),p=await f.project()
 assert.ok(detail.steps.some(s=>s.kind==='revise'&&s.result?.saved))
 assert.equal(detail.steps.filter(s=>s.result?.review).length,2)
 const body=(await f.projects.documents.readArtifact(f.context.projectId,p.script_adaptation.data.chapters[0]?.scenes[0].body)).toString()
 assert.deepEqual(p.script_adaptation.data.chapters[0].scenes.map(sc=>[sc.scene_number,sc.location,sc.time,sc.interior_exterior]),[[1,'营帐','日','内景']]);assert.match(body,/来战/);assert.match(body,/放下兵器/)
 assert.equal(p.script_adaptation.state.status,'confirmed')
})

test('分镜只依赖已确认的完整剧本，一个单元覆盖全篇',async t=>{
 const f=await fixture(t)
 await assert.rejects(prepareShots(f.projects,await f.project(),{}),/确认完整改编剧本/)
 await f.run('script_adaptation')
 const p=await f.project(),units=await prepareShots(f.projects,p,{unit_id:'script'})
 assert.equal(units.length,1);assert.deepEqual(units[0].read_refs,[p.script_adaptation.data.chapters[0]?.scenes[0].body])
 assert.equal(units[0].segment_id,undefined)
 await f.run('shot_design')
 const result=await f.project()
 assert.ok(result.shot_design.shots.length)
 for(const shot of result.shot_design.shots){assert.equal(shot.script_revision,p.script_adaptation.state.product_revision);assert.equal(Object.hasOwn(shot,'story_segment_id'),false)}
})

test('正文保存校验真实文件、版本与非空内容，HTTP可下载完整TXT',async t=>{
 const f=await fixture(t),store=f.projects.documents,id=f.context.projectId
 for(const body of ['artifacts/missing.txt',{$text:'   '}])await assert.rejects(store.saveProduct(id,'script_adaptation',{title:'标题',chapters:[{id:'chapter_one',title:'开场',scenes:[{scene_number:1,location:'营帐',time:'日',interior_exterior:'内景',body}]}]},{expectedRevision:0}))
 await f.run('script_adaptation')
 const p=await f.project(),ref=p.script_adaptation.data.chapters[0]?.scenes[0].body
 const response=await fetch(`${f.api}/production-file?${new URLSearchParams({session_id:f.context.sessionId,ref,download:'1'})}`)
 assert.equal(response.status,200);assert.match(response.headers.get('content-disposition'),/attachment/)
 assert.equal(await response.text(),(await store.readArtifact(id,ref)).toString())
 await assert.rejects(f.production.run('adaptation_plan',{}, {...f.context,requestId:'retired-plan'}),/未知制作步骤/)
 await assert.rejects(f.production.run('story_segments',{}, {...f.context,requestId:'retired-story'}),/未知制作步骤/)
})
