import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture,defaultAuthor,submittedEpisodes} from './helpers/production-fixture.js'
import {RunProductionTool} from '../src/main_agent/tools/production_tools.js'
import {requestContext} from '../src/node_box/script_adaptation/runtime/context.js'
import {confirmedSettings} from './helpers/rule-fixture.js'

test('自动修订仍未通过后，新需求修改最新稿；重新生成也参考最新稿和历史用户要求',async t=>{
 let draft=0
 const f=await fixture(t,{script:'ORIGINAL_SOURCE_TOKEN',author:async(body,context)=>{
  const catalog=JSON.parse(body.messages[1].content),message=await defaultAuthor(body,context)
  for(const tool of message.tool_calls||[]){
   const args=JSON.parse(tool.function.arguments)
   if(tool.function.name==='submit_candidate'){
    submittedEpisodes(args.output)[0].scenes[0].body=`DRAFT_${++draft}：根据用户需求创作的完整正文。`
    tool.function.arguments=JSON.stringify(args)
   }
   if(tool.function.name==='submit_review'&&catalog.input.user_requirements.current==='FIRST_REQUIREMENT'){
    args.output={status:'content_issue',issues:[{location:'episodes[0]',evidence:catalog.input.current_script.episodes[0].scenes[0].body,reason:'冲突动作仍不够清楚',suggestion:'补足冲突动作'}],suggestions:[]}
    tool.function.arguments=JSON.stringify(args)
   }
  }
  return message
 }})
 await f.projects.documents.mutate(f.context.projectId,p=>{p.script_adaptation.state.rules=confirmedSettings('GEN_RULE_ONLY','REVIEW_RULE_ONLY');return p})
 f.production.textBudget={max_revisions:1}
 const started=await f.production.run('script_adaptation',{instruction:'FIRST_REQUIREMENT'},{...f.context,requestId:'first-draft'}),failed=await f.production.wait(started.group_id)
 assert.equal(failed.status,'rejected');assert.ok(failed.steps.some(row=>row.kind==='revise'))
 let project=await f.project()
 const saved=(await f.projects.documents.readArtifact(f.context.projectId,project.script_adaptation.data.episodes[0].scenes[0].body)).toString()
 assert.match(saved,/DRAFT_2/)
 const offset=f.calls.length,second=await f.run('script_adaptation',{instruction:'SECOND_REQUIREMENT'})
 assert.equal(second.tasks[0].action,'revise')
 const modified=JSON.parse(f.calls[offset].messages[1].content)
 assert.equal(modified.action,'revise');assert.equal(modified.input.current_script.episodes[0].scenes[0].body,saved)
 assert.equal(modified.input.original_material[0].body,'ORIGINAL_SOURCE_TOKEN')
 assert.equal(modified.input.user_requirements.current,'SECOND_REQUIREMENT')
 assert.equal(modified.input.user_requirements.history[0].user_request,'FIRST_REQUIREMENT')
 assert.equal(modified.input.review_feedback.issues[0].evidence,saved)
 assert.equal(modified.input.rules,'1. GEN_RULE_ONLY')
 assert.doesNotMatch(JSON.stringify(modified.input.user_requirements),/DRAFT_|冲突动作/)
 project=await f.project()
 const latest=(await f.projects.documents.readArtifact(f.context.projectId,project.script_adaptation.data.episodes[0].scenes[0].body)).toString(),index=f.calls.length
 const regenerated=await f.run('script_adaptation',{instruction:'THIRD_REQUIREMENT',regenerate:true})
 assert.equal(regenerated.tasks[0].action,'generate')
 const next=JSON.parse(f.calls[index].messages[1].content)
 assert.equal(next.action,'generate');assert.equal(next.input.current_script.episodes[0].scenes[0].body,latest)
 assert.equal(next.input.original_material[0].body,'ORIGINAL_SOURCE_TOKEN')
 assert.deepEqual(next.input.user_requirements.history.map(row=>row.user_request),['FIRST_REQUIREMENT','SECOND_REQUIREMENT'])
 for(const item of f.calls){const cat=JSON.parse(item.messages[1].content);assert.equal(cat.input.rules,cat.action==='review'?'1. REVIEW_RULE_ONLY':'1. GEN_RULE_ONLY')}
})

test('历史需求按原稿、项目、来源和会话隔离，并有界保留，不带审核意见',()=>{
 const project={basic_info:{id:'p'},source:{current_revision_id:'source'}},row=(order,extra={})=>({queue_order:order,node_type:'script_adaptation',metadata:{project_id:'p',source_revision_id:'source',session_id:'session',options:{},request_context:{source:'conversation',user_request:`USER_${order}`,requirements:'',history:[]},...extra}})
 const valid=row(1);valid.metadata.request_context.history=Array.from({length:9},(_,i)=>({source:'conversation',user_request:'OLD_'+i}))
 const tasks=[valid,row(2,{project_id:'other'}),row(3,{source_revision_id:'other-source'}),row(4,{session_id:'other-session'}),row(5,{request_context:{source:'ui',user_request:'UI_REQUEST'}})]
 const projects={records:{scope:'p',tasks:{store:{read:()=>({tasks})}}}}
 const frozen=requestContext({projects,project,input:{},context:{source:'conversation',sessionId:'session',userRequest:'NEW_USER'},instruction:'NEW_CONTEXT'})
 assert.equal(frozen.history.length,5)
 assert.deepEqual(frozen.history.map(item=>item.user_request),['OLD_5','OLD_6','OLD_7','OLD_8','USER_1'])
 assert.equal(frozen.user_request,'NEW_USER')
})

test('面板剧本任务使用规则和执行意见作为需求，不启动记忆整理或读取无关资料',async t=>{
 const f=await fixture(t)
 await f.projects.documents.mutate(f.context.projectId,p=>{p.script_adaptation.state.opinion='OLD_OPINION_TOKEN';p.video_prompt.items=[];p.basic_info.name='UNRELATED_PROJECT_TOKEN';return p})
 f.production.memoryMaintenance.ensure=async()=>{throw new Error('不应整理记忆')}
 f.projects.memories.capture=async()=>{throw new Error('不应读取长期记忆')}
 const detail=await f.run('script_adaptation',{instruction:'PANEL_INSTRUCTION_TOKEN'})
 assert.deepEqual(detail.tasks[0].metadata.request_context,{source:'ui',user_request:'PANEL_INSTRUCTION_TOKEN',history:[]})
 assert.equal(detail.tasks[0].metadata.memory_snapshot_ref,undefined)
 assert.match(detail.tasks[0].metadata.goal,/完整阅读原剧本/)
 for(const item of f.calls){
  const cat=JSON.parse(item.messages[1].content)
  assert.deepEqual(cat.task,{goal:detail.tasks[0].metadata.goal})
  assert.equal(cat.input.user_requirements.current,'PANEL_INSTRUCTION_TOKEN')
  assert.equal(cat.project,undefined);assert.equal(cat.task_basis,undefined)
  assert.equal(cat.memory_index,undefined);assert.equal(cat.execution_index,undefined)
  assert.doesNotMatch(JSON.stringify(item.messages),/OLD_OPINION_TOKEN|UNRELATED_PROJECT_TOKEN/)
 }
})

test('会话工具冻结真实用户原话和有关背景，面板续接仍使用原需求',async t=>{
 const f=await fixture(t),normal=f.production.textClient
 let interrupted=true
 f.production.textClient={turn:async args=>{if(interrupted&&JSON.parse(args.messages[1].content).action==='review')throw new Error('审核中断');return normal.turn(args)}}
 const tool=new RunProductionTool(f.production),userRequest='按刚才说的三分钟版本改编',requirements='三分钟，保留结局；此前用户要求对白自然'
 const events=[{type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:userRequest}]}},{type:'user/message',data:{source:{kind:'system'},content:[{type:'text',text:'UNTRUSTED_EVENT_TOKEN'}]}}]
 const started=JSON.parse(await tool.execute({stage:'script_adaptation',instruction:requirements},{callId:'conversation-start',agent:{session:{id:f.context.sessionId,snapshotEvents:()=>events}}}))
 assert.equal(started.status,'failed')
 const original=f.projects.records.tasks.detail(f.projects.records.scope,started.group_id).tasks[0].metadata.request_context
 assert.deepEqual(original,{source:'conversation',user_request:userRequest,requirements,history:[]})
 interrupted=false
 await assert.rejects(f.production.run('script_adaptation',{resume_of:started.group_id,instruction:'PANEL_CHANGED_REQUIREMENT'},{...f.context,requestId:'changed-goal'}),/更改目标请重新生成/)
 const offset=f.calls.length,resumed=await f.run('script_adaptation',{resume_of:started.group_id})
 assert.deepEqual(resumed.tasks[0].metadata.request_context,original)
 for(const row of f.calls){
  const cat=JSON.parse(row.messages[1].content)
  assert.equal(cat.input.user_requirements.current,userRequest);assert.equal(cat.input.user_requirements.context,requirements)
  assert.doesNotMatch(JSON.stringify(row.messages),/UNTRUSTED_EVENT_TOKEN|PANEL_CHANGED_REQUIREMENT/)
 }
 assert.ok(f.calls.slice(offset).every(row=>row.action==='review'))
 await f.run('script_adaptation',{instruction:''})
 const latest=JSON.parse(f.calls.at(-1).messages[1].content)
 assert.equal(latest.input.user_requirements.current,'');assert.equal(latest.input.user_requirements.context,'')
})

test('会话工具缺少真实用户消息时不把模型自述当作用户要求',async()=>{
 const tool=new RunProductionTool({run:async()=>{throw new Error('不应提交')}})
 await assert.rejects(tool.execute({stage:'script_adaptation',instruction:'助手自行建议'},{callId:'missing-user',agent:{session:{id:'session',snapshotEvents:()=>[]}}}),/用户需求/)
})

test('按集规划：默认每集3分钟上下浮动1/5，模型输入给出时长范围和按各场估时累加的各集时长',async()=>{
 const {episodePlan}=await import('../src/shared/production/production_stages.js'),{modelInput}=await import('../src/node_box/script_adaptation/runtime/context.js'),{createProjectDocument}=await import('../src/drama_runtime/drama_document.js')
 const basic=createProjectDocument({id:'p_plan',name:'分集'}).basic_info;assert.equal(basic.episode_minutes,3);assert.equal(basic.episode_tolerance,0.2)
 assert.equal(episodePlan(basic).max_seconds,216)
 const plan=episodePlan({...basic,episode_minutes:5});assert.deepEqual(plan,{reference_minutes:5,tolerance:0.2,min_minutes:4,max_minutes:6,reference_seconds:300,min_seconds:240,max_seconds:360})
 const scene=(estimated_seconds,body='正文')=>({location:'堂屋',time:'日',interior_exterior:'内景',estimated_seconds,body}),candidate={title:'剧',episodes:[{title:'一',scenes:[scene(200),scene(100)]},{title:'二',scenes:[scene(125,'字'.repeat(3000))]}]}
 const input=modelInput({metadata:{},unit:{},action:'review',originalScript:'',relatedFiles:[],episodePlan:plan,candidate,rules:'',issues:[]})
 assert.deepEqual(input.episode_plan.current_episode_lengths,[{number:1,estimated_seconds:300,estimated_minutes:5,within_range:true},{number:2,estimated_seconds:125,estimated_minutes:2.1,within_range:false}])
 assert.equal(modelInput({metadata:{},unit:{},action:'generate',originalScript:'',relatedFiles:[],episodePlan:plan,candidate:null,rules:'',issues:[]}).episode_plan.current_episode_lengths,undefined)
})

test('只有一集时按实际时长：30秒不算偏短，超过上限仍提示；写明的时长优先于每集参考时长',async()=>{
 const {episodePlan,episodeLength}=await import('../src/shared/production/production_stages.js'),{modelInput,modelInstructions}=await import('../src/node_box/script_adaptation/runtime/context.js')
 const plan=episodePlan({episode_minutes:5,episode_tolerance:0.2})
 assert.deepEqual([[30,1],[360,1],[361,1],[30,2],[240,2],[361,2]].map(([seconds,count])=>episodeLength(plan,seconds,count)),['ok','ok','over','under','ok','over'])
 const candidate={title:'广告',episodes:[{title:'头等大事',scenes:[4,4,5,6,6,5].map(estimated_seconds=>({location:'楼船',time:'黄昏',interior_exterior:'外景',estimated_seconds,body:'正文'}))}]}
 const input=modelInput({metadata:{},unit:{},action:'review',originalScript:'时长：30秒',relatedFiles:[],episodePlan:plan,candidate,rules:'',issues:[]})
 assert.deepEqual(input.episode_plan.current_episode_lengths,[{number:1,estimated_seconds:30,estimated_minutes:0.5,within_range:true}])
 assert.match(modelInstructions({action:'generate',language:'简体中文'}),/写明了总时长时以写明的为准/)
})

test('剧本每场必须有估算秒数：缺失或非正整数时拒绝提交，合法时随场次保存',async()=>{
 const {applyCandidate}=await import('../src/node_box/script_adaptation/runtime/pipeline.js'),{createProjectDocument}=await import('../src/drama_runtime/drama_document.js')
 const scene=estimated_seconds=>({location:'堂屋',time:'日',interior_exterior:'内景',estimated_seconds,body:'正文'}),output=value=>({title:'剧',episodes:[{id:'episode_a',title:'一',scenes:[scene(value)]}]})
 for(const bad of [undefined,0,12.5,'30',2000])assert.throws(()=>applyCandidate(createProjectDocument({id:'p_est',name:'估时'}),{},output(bad)),/estimated_seconds/)
 const next=createProjectDocument({id:'p_est',name:'估时'});applyCandidate(next,{},output(45));assert.equal(next.script_adaptation.data.episodes[0].scenes[0].estimated_seconds,45)
})
