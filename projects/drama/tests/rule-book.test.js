import test from 'node:test'
import assert from 'node:assert/strict'
import {changeRuleBook,effectiveRules,assertRuleBook,ruleDocument} from '../src/drama_runtime/rule_book.js'
import {defaultRuleBook,freezeRuleSet,frozenRules} from '../src/node_box/shared/agent/rules.js'
import {freezeTaskBasis} from '../src/node_box/shared/agent/task_basis.js'
import {fixture,defaultAuthor} from './helpers/production-fixture.js'
import {confirmedSettings} from './helpers/rule-fixture.js'

const apply=(book,group,action,extra={})=>changeRuleBook(book,{group,action,expected_revision:book.revision,...extra})
const itemCommand=row=>({id:row.id,expected_item_revision:row.revision,expected_text:row.text})
const replace=(book,generate,review=ruleDocument(book.review))=>changeRuleBook(book,{action:'replace_groups',expected_revision:book.revision,documents:{generate,review},expected_documents:{generate:ruleDocument(book.generate),review:ruleDocument(book.review)}})

test('整份编辑两组一次保存，保留ID及旧发布版，不修改原对象且不自动生效',()=>{
 const book=confirmedSettings(['甲','乙'],'审核').book,before=structuredClone(book)
 const saved=replace(book,'1. 修改甲\n\n2. 乙\n\n3. 新增','1. 修改审核')
 assert.deepEqual(book,before);assert.equal(saved.revision,book.revision+1)
 assert.deepEqual(saved.generate.map(r=>r.text),['修改甲','乙','新增']);assert.equal(saved.review[0].text,'修改审核')
 assert.equal(saved.generate[0].id,book.generate[0].id);assert.equal(saved.generate[1].id,book.generate[1].id)
 assert.equal(saved.generate[1].revision,1);assert.equal(saved.generate[2].published,null)
 assert.deepEqual(effectiveRules(saved,'generate').map(r=>r.text),['甲','乙']);assert.equal(effectiveRules(saved,'review')[0].text,'审核')
})

test('整份排序只保存草稿顺序，原发布顺序保留到确认；删除生效项须再确认',()=>{
 let book=confirmedSettings(['甲','乙'],'审核').book
 book=replace(book,'1. 乙\n\n2. 甲');assert.deepEqual(book.generate.map(r=>r.text),['乙','甲']);assert.deepEqual(effectiveRules(book,'generate').map(r=>r.text),['甲','乙'])
 book=apply(book,'generate','confirm',itemCommand(book.generate[0]));assert.deepEqual(effectiveRules(book,'generate').map(r=>r.text),['乙','甲'])
 book=replace(book,'');assert.equal(ruleDocument(book.generate),'');assert.ok(book.generate.every(r=>r.removed));assert.deepEqual(effectiveRules(book,'generate').map(r=>r.text),['乙','甲'])
 assert.throws(()=>apply(book,'generate','confirm',itemCommand(book.generate[0])),/待删除/)
 for(const row of [...book.generate])book=apply(book,'generate','delete',itemCommand(row))
 assert.deepEqual(book.generate,[]);assert.deepEqual(effectiveRules(book,'generate'),[])
})

test('整份保存的任一分组无效、并发或所见正文变化时全部失败，不留下部分修改',()=>{
 const book=confirmedSettings('原生成','原审核').book,before=structuredClone(book)
 assert.throws(()=>replace(book,'1. 合法修改','1. '+'长'.repeat(10001)),/最多10000/);assert.deepEqual(book,before)
 const command={action:'replace_groups',expected_revision:book.revision,documents:{generate:'1. 新生成',review:'1. 新审核'},expected_documents:{generate:'不是原文',review:ruleDocument(book.review)}}
 assert.throws(()=>changeRuleBook(book,command),{code:'EDIT_CONFLICT'});assert.deepEqual(book,before)
 command.expected_documents.generate=ruleDocument(book.generate);const saved=changeRuleBook(book,command)
 assert.throws(()=>changeRuleBook(saved,command),{code:'EDIT_CONFLICT'})
})

test('各节点本地默认规则启动即生效，既有补充只导入草稿，清空不恢复默认',async()=>{
 for(const stage of ['script_adaptation','shot_design','video_prompt','asset_preparation','video_render']){
  const book=await defaultRuleBook(stage,'用户原补充')
  assert.ok(book.generate.length>1);assert.ok(book.review.length>1)
  assert.ok([...book.generate.slice(0,-1),...book.review.slice(0,-1)].every(row=>row.published?.enabled))
  assert.equal(book.generate.at(-1).text,'用户原补充');assert.equal(book.review.at(-1).text,'用户原补充')
  assert.equal(book.generate.at(-1).published,null);assert.equal(book.review.at(-1).published,null)
  const unsaved=await frozenRules(stage,{spec:'用户原补充'}),defaults=await frozenRules(stage,{spec:''})
  assert.equal(unsaved.rule_set.generate.length,book.generate.length-1);assert.doesNotMatch(unsaved.action_rules.generate,/用户原补充/)
  assert.ok(defaults.action_rules.generate.length>0);assert.ok(defaults.action_rules.review.length>0)
  assert.deepEqual(freezeRuleSet({book}).rule_set,unsaved.rule_set)
 }
 const settings={spec:'也不能恢复',book:{revision:1,generate:[],review:[]}}
 assert.deepEqual(freezeRuleSet(settings).rule_set,{generate:[],review:[]})
})

test('默认规格与既有编号/列表规则分别成条，不把整段列表放进一个编辑框',async()=>{
 const book=await defaultRuleBook('video_prompt','1. 用户第一条\n2. 用户第二条\n\n- 用户第三条\n- 用户第四条')
 assert.deepEqual(book.generate.slice(-4).map(r=>r.text),['用户第一条','用户第二条','用户第三条','用户第四条'])
 assert.deepEqual(book.review.slice(-4).map(r=>r.text),book.generate.slice(-4).map(r=>r.text))
 for(const key of ['subject_definitions','summary以','retention_analysis','detailed_description'])assert.ok(book.generate.some(r=>r.text.startsWith(key)))
 assert.ok([...book.generate,...book.review].filter(r=>r.text.startsWith('用户')).every(r=>r.published===null))
 assert.ok([...book.generate,...book.review].filter(r=>!r.text.startsWith('用户')).every(r=>r.published?.enabled))
})

test('保存只是草稿，确认绑定正文版本，编辑生效规则保留旧版直到重新确认',()=>{
 let book=apply({revision:0,generate:[],review:[]},'generate','add',{text:'第一版'})
 const original=structuredClone(book);assert.deepEqual(effectiveRules(book,'generate'),[])
 book=apply(book,'generate','confirm',itemCommand(book.generate[0]))
 assert.equal(effectiveRules(book,'generate')[0].text,'第一版');assert.equal(original.generate[0].published,null)
 const oldRow=structuredClone(book.generate[0]);book=apply(book,'generate','edit',{...itemCommand(oldRow),text:'第二版'})
 assert.equal(book.generate[0].revision,2);assert.equal(effectiveRules(book,'generate')[0].text,'第一版')
 assert.throws(()=>apply(book,'generate','confirm',itemCommand(oldRow)),{code:'EDIT_CONFLICT'})
 assert.throws(()=>apply(book,'generate','confirm',{...itemCommand(book.generate[0]),expected_text:'不是所见正文'}),{code:'EDIT_CONFLICT'})
 book=apply(book,'generate','confirm',itemCommand(book.generate[0]));assert.equal(effectiveRules(book,'generate')[0].text,'第二版')
 assert.equal(effectiveRules(book,'generate')[0].revision,2)
})

test('启停、删除、排序逐条操作且分组隔离，并发版本/越界ID被拒绝',()=>{
 let book=confirmedSettings(['甲','乙'],'审核独立').book
 const first=book.generate[0],before=structuredClone(book)
 book=apply(book,'generate','disable',itemCommand(first));assert.deepEqual(effectiveRules(book,'generate').map(r=>r.text),['乙'])
 assert.throws(()=>changeRuleBook(book,{group:'generate',action:'enable',expected_revision:before.revision,...itemCommand(first)}),{code:'EDIT_CONFLICT'})
 book=apply(book,'generate','enable',itemCommand(first))
 book=apply(book,'generate','move',{...itemCommand(first),direction:'down'});assert.deepEqual(effectiveRules(book,'generate').map(r=>r.text),['乙','甲'])
 assert.deepEqual(book.review,before.review)
 assert.throws(()=>apply(book,'review','confirm',itemCommand(first)),/不属于当前分组/)
 for(const row of [...book.generate])book=apply(book,'generate','delete',itemCommand(row))
 assert.deepEqual(book.generate,[]);assert.deepEqual(effectiveRules(book,'generate'),[])
})

test('空确认、超长正文、重复ID和伪造发布版本被拒绝，不污染原对象',()=>{
 const book=confirmedSettings('甲','乙').book,before=structuredClone(book)
 assert.throws(()=>apply(book,'generate','add',{text:'长'.repeat(10001)}),/最多10000/)
 assert.deepEqual(book,before)
 const empty=apply({revision:0,generate:[],review:[]},'generate','add',{text:''})
 assert.throws(()=>apply(empty,'generate','confirm',itemCommand(empty.generate[0])),/空规则/)
 const forged=structuredClone(book);forged.generate[0].published.text='伪造正文';assert.throws(()=>assertRuleBook(forged),/不一致/)
 const duplicate=structuredClone(book);duplicate.review[0].id=duplicate.generate[0].id;assert.throws(()=>assertRuleBook(duplicate),/ID重复/)
})

test('规则HTTP需要面板标识，只能按条操作，GET不改写旧数据且并发确认被拒绝',async t=>{
 const f=await fixture(t),url=`${f.api}/production-rules?session_id=${f.context.sessionId}&stage=script_adaptation`
 const original=await f.project(),response=await fetch(url),initial=await response.json();assert.equal(response.status,200)
 assert.deepEqual(await f.project(),original);assert.equal(initial.effective.generate.length,initial.book.generate.length);assert.equal(initial.effective.review.length,initial.book.review.length)
 const row=initial.book.generate[0],command={group:'generate',action:'confirm',expected_revision:0,...itemCommand(row)}
 assert.equal((await fetch(url,{method:'POST',body:JSON.stringify(command)})).status,403)
 const post=async(input,target=url)=>fetch(target,{method:'POST',headers:{'content-type':'application/json','x-drama-request':'1'},body:JSON.stringify(input)})
 let res=await post(command);assert.equal(res.status,200);const saved=await res.json();assert.equal(saved.effective.generate.length,initial.book.generate.length);assert.equal(saved.effective.review.length,initial.book.review.length)
 assert.equal((await post(command)).status,409)
 const cross=`${f.api}/production-rules?session_id=${f.context.sessionId}&stage=shot_design`;assert.equal((await post(command,cross)).status,422)
 assert.equal((await f.project()).node_states.shot_design.rules.book,undefined)
 const beforeBulk=await f.project(),bulk={action:'replace_groups',expected_revision:saved.book.revision,documents:{generate:'1. 整份生成新稿',review:'1. 整份审核新稿'},expected_documents:{generate:ruleDocument(saved.book.generate),review:ruleDocument(saved.book.review)}}
 assert.equal((await post({...bulk,documents:{...bulk.documents,review:'1. '+'长'.repeat(10001)}})).status,422);assert.deepEqual(await f.project(),beforeBulk)
 const bulkResponse=await post(bulk);assert.equal(bulkResponse.status,200);const bulkSaved=await bulkResponse.json();assert.equal(bulkSaved.book.revision,saved.book.revision+1);assert.equal(bulkSaved.book.generate[0].text,'整份生成新稿');assert.equal(bulkSaved.book.review[0].text,'整份审核新稿');assert.equal(bulkSaved.effective.generate[0].text,row.text)
 const current=await f.project();await assert.rejects(f.projects.documents.saveRules(f.context.projectId,'script_adaptation',{spec:'覆盖'},{previous:current.script_adaptation.state.rules}),/按条管理/)
 const second=await f.projects.documents.create({name:'另一个短剧'});assert.equal(second.script_adaptation.state.rules.book,undefined)
})

test('整份保存HTTP一次生效，空组真正清空且不回填，非法正文不会部分写入',async t=>{
 const f=await fixture(t),url=`${f.api}/production-rules?session_id=${f.context.sessionId}&stage=script_adaptation`
 const initial=await (await fetch(url)).json();assert.equal(initial.saved,false)
 const command=(book,generate,review)=>({action:'save_documents',expected_revision:book.revision,documents:{generate,review},expected_documents:{generate:ruleDocument(book.generate),review:ruleDocument(book.review)}})
 const post=async body=>fetch(url,{method:'POST',headers:{'content-type':'application/json','x-drama-request':'1'},body:JSON.stringify(body)})
 const appliedResponse=await post(command(initial.book,'1. 整体生成规则','1. 整体审核规则'));assert.equal(appliedResponse.status,200);const applied=await appliedResponse.json();assert.equal(applied.saved,true);assert.equal(applied.effective.generate[0].text,'整体生成规则');assert.equal(applied.effective.review[0].text,'整体审核规则')
 const before=await f.project();assert.equal((await post(command(applied.book,'1. 不应部分保存','1. '+'长'.repeat(10001)))).status,422);assert.deepEqual(await f.project(),before)
 const clearedResponse=await post(command(applied.book,'',''));assert.equal(clearedResponse.status,200);const cleared=await clearedResponse.json();assert.deepEqual(cleared.effective,{generate:[],review:[]});assert.deepEqual(cleared.book.generate,[]);assert.deepEqual(cleared.book.review,[])
 const reloaded=await (await fetch(url)).json();assert.equal(reloaded.saved,true);assert.deepEqual(reloaded.book.generate,[]);assert.deepEqual(reloaded.book.review,[])
})

test('生成审核分别冻结，执行中规则变化不影响当前任务，后续任务采用新版',async t=>{
 let updated=false
 const f=await fixture(t,{author:async(body,context)=>{
  const catalog=JSON.parse(body.messages[1].content)
  if(catalog.stage==='script_adaptation'&&!updated){updated=true;await context.projects.documents.mutate(catalog.project_id,p=>{p.script_adaptation.state.rules=confirmedSettings('GEN_NEW','REVIEW_NEW');return p})}
  return defaultAuthor(body,context)
 }})
 await f.projects.documents.mutate(f.context.projectId,p=>{p.script_adaptation.state.rules=confirmedSettings('GEN_OLD','REVIEW_OLD');return p})
 const old=await f.run('script_adaptation'),oldCalls=f.calls.filter(c=>c.stage==='script_adaptation')
 for(const call of oldCalls){const cat=JSON.parse(call.messages[1].content);assert.match(cat.input.rules,cat.action==='review'?/REVIEW_OLD/:/GEN_OLD/);assert.doesNotMatch(cat.input.rules,/NEW/)}
 const frozen=JSON.parse((await f.projects.documents.readArtifact(f.context.projectId,old.tasks[0].metadata.rule_snapshot_ref)).toString());assert.equal(frozen.rule_set.generate[0].text,'GEN_OLD');assert.equal(frozen.rule_set.review[0].text,'REVIEW_OLD')
 const offset=f.calls.length;await f.run('script_adaptation')
 for(const call of f.calls.slice(offset)){const cat=JSON.parse(call.messages[1].content);assert.match(cat.input.rules,cat.action==='review'?/REVIEW_NEW/:/GEN_NEW/)}
 const pending=confirmedSettings('PUBLISHED','AUDIT');pending.book.generate[0].text='UNCONFIRMED';pending.book.generate[0].revision++
 const snapshot=await freezeTaskBasis('script_adaptation',pending);assert.match(snapshot.action_rules.generate,/PUBLISHED/);assert.doesNotMatch(snapshot.action_rules.generate,/UNCONFIRMED|AUDIT/)
})

test('审核失败后续接仍沿用原任务已确认版本，规则编辑不使旧快照漂移',async t=>{
 const f=await fixture(t),client=f.production.textClient
 await f.projects.documents.mutate(f.context.projectId,p=>{p.script_adaptation.state.rules=confirmedSettings('RESUME_GENERATE_OLD','RESUME_REVIEW_OLD');return p})
 f.production.textClient={turn:async args=>{if(JSON.parse(args.messages[1].content).action==='review')throw new Error('模拟审核网络失败');return client.turn(args)}}
 const run=await f.production.run('script_adaptation',{}, {...f.context,requestId:'frozen-rule-failure'}),failed=await f.production.wait(run.group_id);assert.equal(failed.status,'failed')
 await f.projects.documents.mutate(f.context.projectId,p=>{p.script_adaptation.state.rules=confirmedSettings('RESUME_GENERATE_NEW','RESUME_REVIEW_NEW');return p})
 f.production.textClient=client;const offset=f.calls.length,resumed=await f.run('script_adaptation',{resume_of:run.group_id})
 assert.equal(resumed.tasks[0].metadata.rule_snapshot_ref,failed.tasks[0].metadata.rule_snapshot_ref)
 assert.ok(f.calls.slice(offset).every(c=>c.action==='review'))
 for(const call of f.calls.slice(offset))assert.match(JSON.parse(call.messages[1].content).input.rules,/RESUME_REVIEW_OLD/)
})

test('图片任务冻结已确认生成规则，处理中更新规则不影响本任务后续图片',async t=>{
 const f=await fixture(t);await f.run('script_adaptation');await f.run('shot_design')
 await f.projects.documents.mutate(f.context.projectId,p=>{p.node_states.asset_preparation.rules=confirmedSettings('IMAGE_OLD','人工核对');return p})
 const original=f.models.generateImage;let changed=false
 f.models.generateImage=async(...args)=>{if(!changed){changed=true;await f.projects.documents.mutate(f.context.projectId,p=>{p.node_states.asset_preparation.rules=confirmedSettings('IMAGE_NEW','人工核对');return p})}return original(...args)}
 await f.run('asset_preparation')
 const requests=f.requests.filter(r=>r.path==='/images/generations');assert.ok(requests.length>1)
 for(const request of requests){assert.match(request.body.prompt,/IMAGE_OLD/);assert.doesNotMatch(request.body.prompt,/IMAGE_NEW/)}
})
