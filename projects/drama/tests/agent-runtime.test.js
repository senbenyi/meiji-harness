import test from 'node:test'
import assert from 'node:assert/strict'
import {modelTurn} from '../src/node_box/shared/agent/model_loop.js'
import {call,reply} from './helpers/production-fixture.js'
import {confirmedSettings} from './helpers/rule-fixture.js'
import {freezeTaskBasis} from '../src/node_box/shared/agent/task_basis.js'

const candidate={title:'营帐',episodes:[{title:'开场',scenes:[{location:'营帐',time:'日',interior_exterior:'内景',estimated_seconds:60,body:'保留冲突与关系，强化因果。'}]}]}
const partial={title:'营帐',episode_updates:[{episode_number:1,episode:candidate.episodes[0]}],episode_additions:[],episode_removals:[],episode_order:[]}
test('剧本全文模式一次提供超过分页限制的原件和候选，不再暴露分页工具',async()=>{
 const body='原稿\r\n对白😀。'.repeat(5000),f=runtime({body}),largeCandidate={title:'完整候选',episodes:[{title:'开场',scenes:[{location:'营帐',time:'日',interior_exterior:'内景',estimated_seconds:60,body:'候选正文。'.repeat(14000)}]}]}
 f.unit.context_mode='complete'
 f.files.set('artifacts/candidate.json',JSON.stringify(largeCandidate))
 for(const action of ['generate','review','revise']){
  const r=await f.turn([call(action==='review'?'submit_review':'submit_candidate',{output:action==='review'?{status:'passed',issues:[],suggestions:[]}:action==='revise'?partial:candidate})],{action,...(action==='generate'?{}:{candidateRef:'artifacts/candidate.json'})})
  assert.equal(r.pending,false)
  const catalog=JSON.parse(r.request.messages[1].content)
  assert.equal(catalog.input.original_material[0].body,body)
  assert.deepEqual(Object.keys(catalog),['stage','action','unit','task','input'],'全文模式只保留动作、单元、目标和资料')
  if(action!=='generate')assert.deepEqual(catalog.input.current_script,largeCandidate)
  assert.ok(r.request.tools.every(tool=>!tool.function.name.startsWith('read_')))
  assert.doesNotMatch(r.request.messages[0].content,/最多16000|最多32000/)
  assert.equal(r.request.messages.length,2)
  assert.deepEqual(r.stored.source_ranges,[{source_revision_id:'source_current',start:0,end:body.length}])
 }
})

test('全文读取仍校验原稿版本和实际长度，资料缺失不提交候选',async()=>{
 const f=runtime();f.unit.context_mode='complete';f.unit.source_spans[0].end+=100
 await assert.rejects(f.turn([call('submit_candidate',{output:candidate})]),/原稿长度/)
 f.unit.source_spans[0].source_revision_id='missing_version'
 await assert.rejects(f.turn([call('submit_candidate',{output:candidate})]),/原稿版本不存在/)
})
function runtime({body='张飞走进营帐，说：“来战！”',material={goal:'保留对白'},required=true}={}){
  const files=new Map(),prompts=[],sourceId='source_current'
  const snapshot={basic_info:{output_language:'zh'},script_adaptation:{state:{opinion:'',rules:confirmedSettings('本短剧规则：保留营帐。','审核须完整读取当前候选，按已确认规则核对。')}},source:{revisions:[{id:sourceId,file_ref:'sources/original.txt'}]},source_analysis:{source_revision_id:sourceId,chapters:[{id:'episode_one',sequence:1,title:'营帐',body,summary:'人物对峙'}]}}
  const unit={id:'unit_one',kind:'guidance',source_spans:[{source_revision_id:sourceId,start:0,end:body.length}],material}
  files.set('sources/original.txt',body);files.set('artifacts/snapshot.json',JSON.stringify(snapshot));files.set('artifacts/unit.json',JSON.stringify(unit));files.set('artifacts/candidate.json',JSON.stringify(candidate))
  const projects={documents:{readArtifact:async(_id,ref,range)=>{assert.ok(files.has(ref),ref);return range?files.get(ref).slice(range.start,range.end):files.get(ref)},writeArtifact:async(_id,text)=>{const ref=`artifacts/trace_${files.size}.json`;files.set(ref,text);return ref}},records:{http:{record:async()=>{}}}}
  const ctx={signal:new AbortController().signal,task:{metadata:{project_id:'project_one',snapshot_ref:'artifacts/snapshot.json'}},step:{id:'step_one',metadata:{phase:'generate_phase'}},previousResults:[],recordPrompt:p=>prompts.push(p),recordHttp:()=>{}}
  const models={read:async()=>({baseUrl:'http://model.invalid',apiKey:'test',text:{model:'mock'}})}
  let number=0
  const turn=async(calls,{action='generate',candidateRef,...options}={})=>{
    ctx.step={id:`step_${++number}`,metadata:{phase:action+'_phase'}}
    let request
    const result=await modelTurn({ctx,projects,models,unit,unitRef:'artifacts/unit.json',snapshot,snapshotRef:'artifacts/snapshot.json',stage:'script_adaptation',action,candidateRef,requireSourceCoverage:required,validate:async()=>{},client:{turn:async input=>{request=input;return reply(calls)}},...options})
    ctx.previousResults.push({id:ctx.step.id,result:{trace:result.trace}})
    return {...result,request,stored:JSON.parse(files.get(result.trace.file_ref))}
  }
  return {turn,ctx,files,prompts,unit,snapshot}
}

for(const action of ['generate','review','revise'])test(`${action}仅提供剧本相关素材与目标范围，不提供无关节点和程序状态`,async()=>{
 const f=runtime({required:false})
 f.snapshot.basic_info.name='冻结项目'
 f.snapshot.asset_library={characters:[{id:'character_existing',name:'张飞'}]}
 f.snapshot.video_prompt={items:[{id:'prompt_existing',prompt_ref:'artifacts/prompt.txt'}]}
 f.snapshot.node_states={shot_design:{checkpoint:{task_id:'author-only-checkpoint'}}}
 f.snapshot.script_adaptation.state.checkpoint={candidate_ref:'author-only-candidate'}
 const r=await f.turn([call('remember',{note:'已检查项目'})],{action,...(action!=='generate'?{candidateRef:'artifacts/candidate.json'}:{})})
 const catalog=JSON.parse(r.request.messages[1].content)
 assert.equal(catalog.project.basic_info,undefined)
 assert.equal(catalog.project.asset_library,undefined)
 assert.equal(catalog.project.video_prompt,undefined)
 assert.match(catalog.task.goal,/完整阅读原剧本/)
 assert.equal(catalog.memory_index,undefined)
 assert.ok(r.request.tools.every(t=>!['search_memory','read_memory'].includes(t.function.name)))
 assert.equal(catalog.project.node_states,undefined);assert.equal(catalog.project.script_adaptation.state,undefined)
 assert.equal(catalog.target.path,'/script_adaptation/data')
 assert.deepEqual(catalog.target.write_paths,action==='review'?[]:['/script_adaptation/data'])
 assert.equal(catalog.target.mode,action==='review'?'review':'node_data')
 assert.doesNotMatch(JSON.stringify(catalog.project),/author-only/)
 assert.equal(f.snapshot.script_adaptation.state.checkpoint.candidate_ref,'author-only-candidate')
})

test('模型提交越界字段与程序状态会失败，随后仅提交目标创作数据可成功',async()=>{
 const f=runtime({required:false}),before=structuredClone(f.snapshot)
 const rejected=await f.turn([call('submit_candidate',{output:{...candidate,state:{status:'confirmed'},video_prompt:{items:[]}}})])
 assert.equal(rejected.pending,true);assert.match(rejected.stored.validation_error,/不允许字段/)
 assert.deepEqual(f.snapshot,before)
 const accepted=await f.turn([call('submit_candidate',{output:candidate})])
 assert.equal(accepted.pending,false);assert.deepEqual(accepted.output,candidate);assert.deepEqual(f.snapshot,before)
})

test('上下文、JSON文件和全文读取使用同一项目业务视图，不能读取隐藏检查点',async()=>{
 const f=runtime({required:false})
 f.snapshot.node_states={shot_design:{checkpoint:'internal-checkpoint'}}
 f.snapshot.script_adaptation.state.checkpoint={task_id:'internal-author-task'}
 f.files.set('artifacts/snapshot.json',JSON.stringify(f.snapshot))
 const denied=await f.turn([call('read_context',{pointer:'/script_adaptation/state'})])
 assert.match(JSON.parse(denied.stored.messages.at(-1).content).error,/资料路径不存在/)
 const json=await f.turn([call('read_file_json',{ref:'artifacts/snapshot.json'})])
 const value=JSON.parse(json.stored.messages.at(-1).content)
 assert.equal(value.node_states,undefined);assert.equal(value.script_adaptation.state,undefined)
 const text=await f.turn([call('read_file',{ref:'artifacts/snapshot.json',start:0,end:16000})])
 const body=JSON.parse(text.stored.messages.at(-1).content).body
 assert.deepEqual(JSON.parse(body),value);assert.doesNotMatch(body,/internal-checkpoint|internal-author-task/)
})

test('已有任务按自己冻结的规则执行，不替换为之后的新规则',async()=>{
 const f=runtime({required:false}),current=await freezeTaskBasis('script_adaptation',confirmedSettings('NEW_GENERATE','NEW_REVIEW'))
 const frozen=await freezeTaskBasis('script_adaptation',confirmedSettings('OLD_GENERATE','OLD_REVIEW'))
 f.files.set('artifacts/old-rules.json',JSON.stringify(frozen));f.ctx.task.metadata.rule_snapshot_ref='artifacts/old-rules.json'
 f.snapshot.script_adaptation.state.rules=confirmedSettings('NEW_GENERATE','NEW_REVIEW');assert.notDeepEqual(current.action_rules,frozen.action_rules)
 const generated=await f.turn([call('remember',{note:'查看冻结任务'})]);assert.match(generated.request.messages[0].content,/OLD_GENERATE/);assert.doesNotMatch(generated.request.messages[0].content,/NEW_GENERATE|NEW_REVIEW/)
 const reviewed=await f.turn([call('remember',{note:'旧审核'})],{action:'review',candidateRef:'artifacts/candidate.json'});assert.match(reviewed.request.messages[0].content,/OLD_REVIEW/);assert.doesNotMatch(reviewed.request.messages[0].content,/OLD_GENERATE|NEW_REVIEW/)
})

test('首轮提供当前动作规则、短单元与契约，固定资料不再通过工具读取',async()=>{
  const f=runtime({required:false}),r=await f.turn([call('submit_candidate',{output:candidate})])
  assert.equal(r.pending,false)
  const [system,user]=r.request.messages,catalog=JSON.parse(user.content)
  assert.equal(r.request.messages.length,2);assert.match(system.content,/本短剧规则：保留营帐/)
  assert.doesNotMatch(system.content,/审核须完整读取当前候选/)
  assert.deepEqual(catalog.unit.material,{goal:'保留对白'});assert.ok(catalog.output_contract.properties.episodes)
  assert.equal(catalog.unit_material_included,true);assert.equal('skill_index' in catalog,false)
  assert.ok(r.request.tools.every(t=>!['read_skill','read_contract','read_unit'].includes(t.function.name)))
  assert.deepEqual(JSON.parse(f.files.get(f.prompts[0].input.messages_ref)),r.request.messages)
})

for(const [language,label]of [['zh-CN','简体中文（zh-CN）'],['en','英语（en）'],['fr','fr']]){
  for(const action of ['generate','review','revise'])test(`${action}发送明确的项目输出语言：${language}`,async()=>{
    const f=runtime({required:false})
    f.snapshot.basic_info.output_language=language
    const r=await f.turn([],{action,candidateRef:action==='generate'?undefined:'artifacts/candidate.json'})
    assert.ok(r.request.messages[0].content.includes(`自然语言使用${label}；`))
    assert.doesNotMatch(r.request.messages[0].content,/自然语言使用output_language/)
    assert.match(r.request.messages[0].content,/明确锁定的标题与对白保留原文/)
    assert.equal(JSON.parse(r.request.messages[1].content).output_language,language)
  })
}

for(const [name,read]of [
  ['快照全部分段',call('read_context',{pointer:'/source_analysis/chapters'})],
  ['快照单段正文',call('read_context',{pointer:'/source_analysis/chapters/0/body'})],
  ['JSON快照文件',call('read_file_json',{ref:'artifacts/snapshot.json',pointer:'/source_analysis/chapters/0'})],
  ['完整快照文本',call('read_file',{ref:'artifacts/snapshot.json',start:0,end:16000})],
  ['原稿文件',call('read_file',{ref:'sources/original.txt',start:0,end:16000})]
])test(`${name}读取后按原件来源判定覆盖，工具历史完整续接`,async()=>{
  const f=runtime(),readResult=await f.turn([read]),r=await f.turn([call('submit_candidate',{output:candidate})])
  assert.equal(readResult.pending,true);assert.equal(r.pending,name!=='原稿文件')
  assert.equal(r.request.messages[2].tool_calls[0].id,read.id);assert.equal(r.request.messages[3].tool_call_id,read.id)
  if(name==='原稿文件')assert.equal(r.stored.source_ranges[0].source_revision_id,'source_current');else {assert.equal(r.stored.source_ranges.length,0);assert.match(r.stored.validation_error,/读完当前分段正文/)}
})

for(const action of ['generate','review','revise'])test(`${action}分页直读原件，派生正文不能替代且未读全不可提交`,async()=>{
 const body='原件\r\n对白😀'.repeat(1800),f=runtime({body}),options={action,...(action==='generate'?{}:{candidateRef:'artifacts/candidate.json'})}
 f.snapshot.source_analysis.chapters[0].body='派生内容'.repeat(100)
 const first=await f.turn([call('read_source',{start:0,end:10000})],options)
 assert.equal(JSON.parse(first.stored.messages.at(-1).content).body,body.slice(0,10000))
 if(action!=='generate')await f.turn([call('read_candidate',{start:0,end:JSON.stringify(candidate).length})],options)
 const output=action==='review'?{status:'passed',issues:[],suggestions:[]}:action==='revise'?partial:candidate
 const incomplete=await f.turn([call(action==='review'?'submit_review':'submit_candidate',{output})],options)
 assert.equal(incomplete.pending,true);assert.match(incomplete.stored.validation_error,/读完当前分段正文/)
 const last=await f.turn([call('read_source',{start:10000,end:body.length})],options)
 assert.equal(JSON.parse(last.stored.messages.at(-1).content).body,body.slice(10000))
 const result=await f.turn([call(action==='review'?'submit_review':'submit_candidate',{output})],options)
 assert.equal(result.pending,false)
})

test('故事分段与改编规划均直接读取原件，解析正文不能替代',async()=>{
 const f=runtime(),derived='解析中保存的正文';f.snapshot.source_analysis.chapters[0].body=derived
 f.unit.source_spans[0].end=derived.length
 f.snapshot.script_adaptation={state:{opinion:'',rules:confirmedSettings('本短剧规则：保留营帐。')}}
 const r=await f.turn([call('read_source',{start:0,end:derived.length})],{stage:'script_adaptation'})
 assert.equal(JSON.parse(r.stored.messages.at(-1).content).body,f.files.get('sources/original.txt').slice(0,derived.length))
})

for(const action of ['generate','review','revise'])test(`故事分段${action}必须完整读原件，解析快照不能替代`,async()=>{
 const f=runtime(),story={title:'营帐',episodes:[{title:'开场',scenes:[{location:'营帐',time:'日',interior_exterior:'内景',estimated_seconds:60,body:'张飞走入营帐，说：“来战！”'}]}]}
 f.snapshot.script_adaptation={state:{opinion:'',rules:confirmedSettings('本短剧规则：保留营帐。')}}
 f.files.set('artifacts/candidate.json',JSON.stringify(story))
 const options={stage:'script_adaptation',action,...(action==='generate'?{}:{candidateRef:'artifacts/candidate.json'})}
 await f.turn([call('read_context',{pointer:'/source_analysis/chapters'})],options)
 if(action!=='generate')await f.turn([call('read_candidate',{start:0,end:JSON.stringify(story).length})],options)
 const output=action==='review'?{status:'passed',issues:[],suggestions:[]}:action==='revise'?{...partial,title:story.title,episode_updates:[{episode_number:1,episode:story.episodes[0]}]}:story,submit=action==='review'?'submit_review':'submit_candidate'
 const denied=await f.turn([call(submit,{output})],options)
 assert.equal(denied.pending,true);assert.match(denied.stored.validation_error,/读完当前分段正文/)
 await f.turn([call('read_source',{start:0,end:f.files.get('sources/original.txt').length})],options)
 assert.equal((await f.turn([call(submit,{output})],options)).pending,false)
})

test('摘要与搜索片段不计作原著已读，来源版本不同也不能满足覆盖',async()=>{
  const f=runtime()
  await f.turn([call('read_context',{pointer:'/source_analysis/chapters/0/summary'}),call('search_source',{query:'张飞'})])
  let r=await f.turn([call('submit_candidate',{output:candidate})]);assert.equal(r.pending,true);assert.match(r.stored.validation_error,/读完当前分段正文/)
  await f.turn([call('read_context',{pointer:'/source_analysis/chapters'})]);f.unit.source_spans[0].source_revision_id='different_source'
  r=await f.turn([call('submit_candidate',{output:candidate})]);assert.equal(r.pending,true);assert.match(r.stored.validation_error,/读完当前分段正文/)
})

test('批量读取可在一轮完成，预算拒绝的正文不登记已读',async()=>{
  const body='原'.repeat(11900),f=runtime({body})
  const r=await f.turn(Array.from({length:3},()=>call('read_source',{start:0,end:body.length})))
  const results=r.stored.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content))
  assert.equal(results[0].body,body);assert.equal(results[1].body,body);assert.match(results[2].error,/读取预算/)
  assert.equal(r.stored.source_ranges.length,2)
  const rejected=runtime({body});rejected.files.set('artifacts/pad.json',JSON.stringify({x:'填'.repeat(15000)}));rejected.unit.read_refs=['artifacts/pad.json']
  const denied=await rejected.turn([call('read_file',{ref:'artifacts/pad.json',start:0,end:15000}),call('read_file',{ref:'artifacts/pad.json',start:0,end:15000}),call('read_source',{start:0,end:body.length})])
  assert.equal(denied.stored.source_ranges.length,0)
  const submit=await rejected.turn([call('submit_candidate',{output:candidate})]);assert.match(submit.stored.validation_error,/读完当前分段正文/)
})

test('长单元保持按需读取，未提供的资料不能直接提交',async()=>{
  const f=runtime({required:false,material:{detail:'长'.repeat(17000),goal:'保留对白'}})
  let r=await f.turn([call('submit_candidate',{output:candidate})])
  const catalog=JSON.parse(r.request.messages[1].content)
  assert.equal(catalog.unit_material_included,false);assert.equal('material' in catalog.unit,false);assert.ok(r.request.tools.some(t=>t.function.name==='read_unit'))
  assert.match(r.stored.validation_error,/单元资料/)
  r=await f.turn([call('read_unit',{pointer:'/goal'})]);assert.equal(r.stored.unit_read,false)
  r=await f.turn([call('read_unit',{pointer:'/detail'})]);assert.match(JSON.parse(r.stored.messages.at(-1).content).error,/资料过长/)
  const length=f.files.get('artifacts/unit.json').length
  await f.turn([call('read_file',{ref:'artifacts/unit.json',start:0,end:16000}),call('read_file',{ref:'artifacts/unit.json',start:16000,end:length})])
  r=await f.turn([call('submit_candidate',{output:candidate})]);assert.equal(r.pending,false)
})

test('审核使用独立规则和上下文，读完候选后才允许提交，修订不继承生成历史',async()=>{
  const f=runtime({required:false});await f.turn([call('submit_candidate',{output:candidate})])
  let r=await f.turn([call('submit_review',{output:{status:'passed',issues:[],suggestions:[]}})],{action:'review',candidateRef:'artifacts/candidate.json'})
  assert.equal(r.request.messages.length,2);assert.match(r.request.messages[0].content,/审核须完整读取当前候选/);assert.doesNotMatch(r.request.messages[0].content,/本短剧规则：保留营帐/)
  assert.match(r.stored.validation_error,/最新候选/)
  await f.turn([call('read_candidate')],{action:'review',candidateRef:'artifacts/candidate.json'})
  r=await f.turn([call('submit_review',{output:{status:'passed',issues:[],suggestions:[]}})],{action:'review',candidateRef:'artifacts/candidate.json'});assert.equal(r.pending,false)
  r=await f.turn([call('read_candidate')],{action:'revise',candidateRef:'artifacts/candidate.json'});assert.equal(r.request.messages.length,2);assert.match(r.request.messages[0].content,/本短剧规则：保留营帐/);assert.doesNotMatch(r.request.messages[0].content,/审核须完整读取当前候选/)
})

test('读取与提交仍须分轮；纯文本不冒充保存，取消不执行晚到工具',async()=>{
  const f=runtime(),r=await f.turn([call('read_source',{start:0,end:f.unit.source_spans[0].end}),call('submit_candidate',{output:candidate})])
  assert.equal(r.pending,true);assert.match(r.stored.validation_error,/唯一调用/)
  const text=await f.turn([]);assert.equal(text.pending,true);assert.equal(text.stored.messages.at(-1).role,'user')
  const controller=new AbortController();f.ctx.signal=controller.signal
  await assert.rejects(f.turn([],{client:{turn:async()=>{controller.abort();return reply([call('submit_candidate',{output:candidate})])}}}),/abort/i)
})

for(const read of [call('read_file_json',{ref:'artifacts/candidate.json'}),call('read_file',{ref:'artifacts/candidate.json',start:0,end:16000})])test(`${read.function.name}读完整候选后审核可提交，无须重复read_candidate`,async()=>{
  const f=runtime({required:false})
  await f.turn([read],{action:'review',candidateRef:'artifacts/candidate.json'})
  const r=await f.turn([call('submit_review',{output:{status:'passed',issues:[],suggestions:[]}})],{action:'review',candidateRef:'artifacts/candidate.json'})
  assert.equal(r.pending,false)
})

test('历史裁剪保留完整assistant/tool配对，已读范围恢复时不逐轮倍增',async()=>{
  const f=runtime({required:false})
  for(let i=0;i<4;i++){
    const c=call('read_context',{pointer:'/source_analysis/chapters/0/body'}),ref=`artifacts/history_${i}.json`
    f.files.set(ref,JSON.stringify({messages:[reply([c]),{role:'tool',tool_call_id:c.id,content:JSON.stringify({body:'长'.repeat(40000)})}],source_ranges:[{source_revision_id:'source_current',start:0,end:1}]}))
    f.ctx.previousResults.push({id:`history_${i}`,result:{trace:{phase:'generate_phase',file_ref:ref}}})
  }
  const r=await f.turn([call('remember',{note:'保留事实'})])
  assert.match(r.request.messages[2].content,/移出当前窗口/)
  const historical=r.request.messages.slice(3)
  assert.equal(historical.length,4)
  for(let i=0;i<historical.length;i+=2)assert.equal(historical[i].tool_calls[0].id,historical[i+1].tool_call_id)
  assert.equal(r.stored.source_ranges.length,1)
})

test('没有候选时不暴露候选读取工具；审核与修订仍提供并完整读取',async()=>{
 const f=runtime({required:false}),generate=await f.turn([call('submit_candidate',{output:candidate})])
 assert.equal(generate.request.tools.some(t=>t.function.name==='read_candidate'),false)
 for(const action of ['review','revise']){
  const r=await f.turn([call('read_candidate')],{action,candidateRef:'artifacts/candidate.json'})
  assert.equal(r.request.tools.some(t=>t.function.name==='read_candidate'),true)
  assert.equal(r.stored.candidate_read,true)
 }
})

test('连续三轮纯文本停止空转，正常读取和不同动作独立计数',async()=>{
 const f=runtime({required:false})
 for(let i=0;i<2;i++){
  const r=await f.turn([])
  assert.equal(r.stored.no_tool_calls,true)
 }
 await assert.rejects(f.turn([]),error=>error.code==='INVALID_MODEL_OUTPUT'&&/连续3轮/.test(error.message))
 const g=runtime({required:false})
 await g.turn([]);await g.turn([])
 await g.turn([call('read_context',{pointer:'/source_analysis/chapters/0/body'})])
 await g.turn([]);await g.turn([])
 const submitted=await g.turn([call('submit_candidate',{output:candidate})])
 assert.equal(submitted.pending,false)
 const review=await g.turn([],{action:'review',candidateRef:'artifacts/candidate.json'})
 assert.equal(review.pending,true)
})

test('审核证据格式错误提示修正连续原文，修正后仍可提交未通过结论',async()=>{
 const f=runtime({required:false}),options={action:'review',candidateRef:'artifacts/candidate.json'}
 await f.turn([call('read_candidate')],options)
 const issue={location:'plot_development',evidence:'原文：“保留冲突……强化因果。”',reason:'需要核对表达。',suggestion:'保留关系与因果。'}
 const rejected=await f.turn([call('submit_review',{output:{status:'content_issue',issues:[issue],suggestions:[]}})],options)
 assert.equal(rejected.pending,true)
 const feedback=JSON.parse(rejected.stored.messages.at(-1).content).error
 assert.match(feedback,/连续原文/);assert.match(feedback,/不代表候选通过/)
 const accepted=await f.turn([call('submit_review',{output:{status:'content_issue',issues:[{...issue,evidence:'保留冲突与关系，强化因果。'}],suggestions:[]}})],options)
 assert.equal(accepted.pending,false);assert.equal(accepted.output.status,'content_issue')
 assert.ok(accepted.request.messages.some(m=>m.role==='tool'&&m.content.includes('不代表候选通过')))
})

const limited=model=>({read:async()=>({baseUrl:'http://model.invalid',apiKey:'test',text:{model}})})
test('剧本全文模式按所选模型上限提示篇幅、强制提交并按动作说明审核口径',async()=>{
 const f=runtime({required:false});f.unit.context_mode='complete'
 const generated=await f.turn([call('submit_candidate',{output:candidate})],{models:limited('qwen3.5:27b')})
 assert.equal(generated.request.toolChoice,'required')
 assert.deepEqual(generated.request.tools.map(t=>t.function.name),['submit_candidate'])
 assert.match(generated.request.messages[0].content,/约29000字以内/)
 assert.match(generated.request.messages[0].content,/用户明确要求保留的标题与对白/)
 assert.doesNotMatch(generated.request.messages[0].content,/锁定|未配置已确认规则/)
 const catalog=JSON.parse(generated.request.messages[1].content)
 assert.deepEqual(Object.keys(catalog.input),['original_material','current_script','related_episodes','episode_plan','rules','user_requirements','review_feedback','scope','operation'])
 assert.deepEqual(catalog.input.scope,{target:'script',instruction:'按用户要求返回title与有序episodes；每集含title与有序scenes，每场写地点、时间、内外景与完整正文，不返回场次号、ID或文件路径。'})
 const reviewed=await f.turn([call('submit_review',{output:{status:'passed',issues:[],suggestions:[]}})],{action:'review',candidateRef:'artifacts/candidate.json',models:limited('claude-local')})
 assert.equal(reviewed.request.toolChoice,'required')
 assert.match(reviewed.request.messages[0].content,/upstream_issue表示/);assert.match(reviewed.request.messages[0].content,/evidence从current_script/)
 assert.doesNotMatch(reviewed.request.messages[0].content,/字以内/)
 assert.match(reviewed.request.messages[0].content,/关键物件或信息的来源、去向没有交代/);assert.match(reviewed.request.messages[0].content,/不能只放进suggestions/)
 const revised=await f.turn([call('submit_candidate',{output:partial})],{action:'revise',candidateRef:'artifacts/candidate.json'})
 const scope=JSON.parse(revised.request.messages[1].content).input.scope
 assert.equal(scope.target,'script');assert.match(scope.instruction,/只提交需要改动的集/);assert.doesNotMatch(scope.instruction,/按用户要求返回title与有序episodes/)
 assert.match(revised.request.messages[0].content,/整稿修改只提交改动的集/)
})

test('剧本指定集输入带集序号、目录与越界说明；规则保存为空时明确不得自补',async()=>{
 const material={episode_number:2,episode_index:[{number:1,title:'起'},{number:2,title:'承'}]}
 const f=runtime({required:false,material});f.unit.context_mode='complete';f.unit.episode_id='episode_two'
 f.snapshot.script_adaptation.state.rules={book:{revision:1,generate:[],review:[]}}
 const r=await f.turn([],{action:'revise',candidateRef:'artifacts/candidate.json'})
 const catalog=JSON.parse(r.request.messages[1].content)
 assert.deepEqual(catalog.input.scope,{target:'episode',episode_number:2,episode_index:material.episode_index,instruction:'只改当前集，返回当前集title与有序scenes完整正文；需要改变其他集时报告upstream_issue，不越界改写。'})
 assert.equal(catalog.input.rules,'');assert.match(r.request.messages[0].content,/未配置已确认规则，不得自行补充默认业务规则/)
 assert.equal(r.request.toolChoice,'required')
})

test('全文模式重试只带最近一轮记录，不固定带首轮提交',async()=>{
 const f=runtime({required:false});f.unit.context_mode='complete'
 await f.turn([]);await f.turn([])
 const r=await f.turn([call('submit_candidate',{output:candidate})])
 assert.equal(r.request.messages.length,5)
 assert.equal(r.request.messages[2].role,'system');assert.match(r.request.messages[2].content,/较早的提交尝试已省略/)
 assert.deepEqual(r.request.messages.slice(3),JSON.parse(f.files.get(f.ctx.previousResults.at(-2).result.trace.file_ref)).messages)
})

test('输入超过所选模型可用上限时调用前停止，输出超过单次上限时报错',async()=>{
 const f=runtime({required:false,body:'字'.repeat(200000)});f.unit.context_mode='complete'
 let called=false
 await assert.rejects(modelTurn({ctx:f.ctx,projects:{documents:{readArtifact:async(_i,ref)=>f.files.get(ref),writeArtifact:async()=>'artifacts/x.json'},records:{http:{record:async()=>{}}}},models:limited('qwen3.5:27b'),unit:f.unit,unitRef:'artifacts/unit.json',snapshot:f.snapshot,snapshotRef:'artifacts/snapshot.json',stage:'script_adaptation',action:'generate',validate:async()=>{},client:{turn:async()=>{called=true}}}),{code:'MODEL_INPUT_LIMIT'})
 assert.equal(called,false)
 const g=runtime({required:false});g.unit.context_mode='complete'
 const huge={title:'长稿',episodes:[{title:'一',scenes:[{location:'营帐',time:'日',interior_exterior:'内景',estimated_seconds:60,body:'字'.repeat(70000)}]}]}
 await assert.rejects(g.turn([call('submit_candidate',{output:huge})],{models:limited('qwen3.5:27b')}),{code:'MODEL_OUTPUT_LIMIT',message:/单次输出上限65536token/})
})

test('从未保存规则的短剧直接使用本地默认规则',async()=>{
 const f=runtime({required:false});f.unit.context_mode='complete'
 f.snapshot.script_adaptation.state.rules={}
 const r=await f.turn([call('submit_candidate',{output:candidate})])
 const catalog=JSON.parse(r.request.messages[1].content)
 assert.match(catalog.input.rules,/按集组织全剧/);assert.doesNotMatch(r.request.messages[0].content,/未配置已确认规则/)
 const reviewed=await f.turn([call('submit_review',{output:{status:'passed',issues:[],suggestions:[]}})],{action:'review',candidateRef:'artifacts/candidate.json'})
 const review=JSON.parse(reviewed.request.messages[1].content)
 assert.match(review.input.rules,/检查分集：/);assert.equal(review.input.scope.instruction,'审核整稿。')
 for(const key of ['project_id','target','output_language','output_contract','candidate_characters','candidate_included','source_included'])assert.equal(key in review,false,key)
})

test('提交工具：结果字段直接作为参数；参数不是合法JSON时给出明确的格式说明',async()=>{
 let f=runtime({required:false}),r=await f.turn([call('submit_candidate',candidate)])
 assert.equal(r.pending,false,'结果字段直接作为参数即可提交')
 const submit=r.request.tools.find(t=>t.function.name==='submit_candidate');assert.deepEqual(Object.keys(submit.function.parameters.properties),['title','episodes'])
 // 通道无法解析参数：原文完整时指出出错位置附近的内容。
 const raw=JSON.stringify(candidate)+'}'
 f=runtime({required:false});r=await f.turn([call('submit_candidate',{__unparsedToolInput:{raw,len:raw.length}})])
 assert.equal(r.pending,true);assert.match(r.stored.validation_error,/不是合法JSON/);assert.match(r.stored.validation_error,/出错位置在第\d+个字符附近/);assert.match(r.stored.validation_error,/只修正格式后重新提交/);assert.doesNotMatch(r.stored.validation_error,/必须为普通对象/)
 // 原文被截断：不猜位置，仍说明是格式问题。
 f=runtime({required:false});r=await f.turn([call('submit_candidate',{__unparsedToolInput:{raw:raw.slice(0,40),len:raw.length}})])
 assert.match(r.stored.validation_error,/不是合法JSON/);assert.doesNotMatch(r.stored.validation_error,/出错位置/)
 // 参数本身不是JSON。
 f=runtime({required:false});r=await f.turn([{...call('submit_candidate'),function:{name:'submit_candidate',arguments:raw}}])
 assert.match(r.stored.validation_error,/不是合法JSON.*出错位置/)
})

test('弱模型容错：正文里的完整结果JSON当作一次提交，字符串化的数组参数解析后校验',async()=>{
 const text=content=>({client:{turn:async()=>({role:'assistant',content})}})
 // 带```json围栏的完整候选写在正文：按提交处理，不计空转。
 let f=runtime({required:false}),r=await f.turn([],text('```json\n'+JSON.stringify(candidate)+'\n```'))
 assert.equal(r.pending,false);assert.equal(r.stored.no_tool_calls,false);assert.equal(r.stored.validation_error,null)
 assert.equal(r.stored.messages[0].tool_calls[0].function.name,'submit_candidate');assert.equal(r.stored.messages[0].content,'')
 // 正文是分析文字：仍算空转，提示写明提交工具名。
 f=runtime({required:false});r=await f.turn([],text('我先分析一下剧本……'))
 assert.equal(r.pending,true);assert.equal(r.stored.no_tool_calls,true)
 assert.match(r.stored.messages.at(-1).content,/请调用submit_candidate工具提交结果/)
 // 数组字段被写成JSON字符串：解析回数组后通过校验。
 f=runtime({required:false});r=await f.turn([call('submit_candidate',{title:candidate.title,episodes:JSON.stringify(candidate.episodes)})])
 assert.equal(r.pending,false);assert.equal(r.stored.validation_error,null)
 // 审核问题数组被字符串化同样解析。
 f=runtime({required:false});await f.turn([call('read_candidate')],{action:'review',candidateRef:'artifacts/candidate.json'})
 r=await f.turn([call('submit_review',{status:'passed',issues:'[]',suggestions:'[]'})],{action:'review',candidateRef:'artifacts/candidate.json'})
 assert.equal(r.stored.validation_error,null);assert.equal(r.pending,false)
})
