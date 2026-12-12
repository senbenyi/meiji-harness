import test from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {createPanelTaskDisplay} from '../src/main_agent/session/panel_task_messages.js'
import {createTaskOperation,groupTaskMessages} from '../src/client/ui/task-operation.js'
import {compactDisplay} from '../src/main_agent/session/task_display_context.js'
import {fixture} from './helpers/production-fixture.js'

const sent=[{role:'system',content:'当次完整规则'},{role:'user',content:'当次目标 <img src=x onerror=alert(1)>'},{role:'tool',tool_call_id:'previous',content:'上轮工具返回'}]
const call={id:'contract',type:'function',function:{name:'read_contract',arguments:'{}'}}
const trace={action:'generate',messages:[{role:'assistant',content:null,tool_calls:[call],reasoning_content:'不应展示的内部推理'}, {role:'tool',tool_call_id:'contract',content:'{"fields":["goal","plot_text"]}'}]}
function history({files={},noResponse=false}={}){
 const step={id:'step',task_id:'t',kind:'generate',executor:'ai',name:'generate',seq:2,step_status:noResponse?'failed':'done',prompt:{model:'codex-gpt',input:{messages_ref:'artifacts/messages.json'}},result:noResponse?null:{trace:{file_ref:'artifacts/trace.json'}}}
 const task={id:'t',node_type:'script_adaptation',name:'联合改编',task_status:'completed',metadata:{document_version:4,project_id:'p_history'}},detail={group:{id:'g',source:'ui'},tasks:[task],steps:[step],status:'completed'}
 const events=[{type:'command/run',seq:1,data:{commandId:'event',name:'盒子步骤',args:JSON.stringify({kind:'drama-task-display',phase:'step',group_id:'g',task_id:'t',step_id:'step',seq:2,status:step.step_status,label:'已结束'})}},{type:'command/done',data:{commandId:'event',kind:'success'}}],reads=[]
 const records={'artifacts/messages.json':sent,'artifacts/trace.json':trace,...files}
 const projects={records:{scope:'drama',tasks:{detail:()=>structuredClone(detail)}},documents:{readArtifact:async(project,ref)=>{assert.equal(project,'p_history');reads.push(ref);if(records[ref]===null)throw Error('ENOENT');return Buffer.from(JSON.stringify(records[ref]))}},snapshot:()=>{throw Error('不能读取当前短剧')}}
 const display=createPanelTaskDisplay({sessionController:{resolveAgent:async()=>({agent:{session:{snapshotEvents:()=>events}}})}},projects)
 return {display,reads,step,task,detail,projects}
}

test('模型交互按历史任务恢复完整消息，assistant与工具分离，轮询不载入正文',async()=>{
 const f=history(),before=structuredClone(f.detail)
 const compact=await f.display.read('session',{compact:true,eager:true})
 assert.equal(compact.messages[0].model_call.model,'codex-gpt');assert.equal(compact.details[0].model_exchange,undefined);assert.ok(!f.reads.includes('artifacts/messages.json'))
 const [card]=await f.display.read('session',{id:'event'})
 assert.deepEqual(card.model_exchange.request.messages,sent);assert.deepEqual(card.model_exchange.response.messages,[{role:'assistant',content:null,tool_calls:[call]}]);assert.equal(card.model_exchange.tools[0].result.content,trace.messages[1].content);assert.equal(card.model_exchange.tools[0].status,'done')
 assert.equal(compactDisplay(card).model_exchange,undefined);assert.deepEqual(f.detail,before)
})

test('缺文件、无模型返回、部分工具失败和无工具文本响应如实展示',async()=>{
 const missing=history({files:{'artifacts/messages.json':null}}),[broken]=await missing.display.read('session',{id:'event'})
 assert.match(broken.model_exchange.request.error,/暂不可读取/);assert.equal(broken.model_exchange.request.messages,null);assert.equal(broken.model_exchange.response.messages.length,1)
 const [failed]=await history({noResponse:true}).display.read('session',{id:'event'});assert.match(failed.model_exchange.response.error,/未保存/);assert.deepEqual(failed.model_exchange.tools,[])
 const t={...trace,messages:[trace.messages[0],{role:'tool',tool_call_id:'contract',content:'{"error":"输出契约暂不可读取"}'}]},[toolError]=await history({files:{'artifacts/trace.json':t}}).display.read('session',{id:'event'});assert.equal(toolError.model_exchange.tools[0].status,'failed')
 const [pending]=await history({files:{'artifacts/trace.json':{messages:[trace.messages[0]]}}}).display.read('session',{id:'event'});assert.equal(pending.model_exchange.tools[0].status,'pending')
 const [text]=await history({files:{'artifacts/trace.json':{messages:[{role:'assistant',content:'普通回复'},{role:'user',content:'请通过工具提交'}]}}}).display.read('session',{id:'event'});assert.equal(text.model_exchange.response.messages[0].content,'普通回复');assert.deepEqual(text.model_exchange.tools,[]);assert.equal(text.model_exchange.program_messages.length,1)
})

test('模型步骤按时间顺序分成模型输入、模型输出、工具结果三条，各自展开为JSON，HTML按文本展示',async t=>{
 const f=history(),[card]=await f.display.read('session',{id:'event'}),dom=new JSDOM('<main/>');t.after(()=>dom.window.close());let reads=0
 const ui=createTaskOperation(dom.window.document,{loadMessage:async()=>{reads++;return card},getMessage:()=>null,copy:async()=>{},onNotify:()=>{}});t.after(()=>ui.dispose());dom.window.document.querySelector('main').append(ui.element);ui.update(groupTaskMessages([compactDisplay(card)])[0]);const root=ui.element.shadowRoot
 const rows=[...root.querySelectorAll('[data-expand=process] > .body > details')];assert.deepEqual(rows.map(el=>el.className),['step','step-part','step-part'])
 assert.match(rows[0].querySelector('summary').textContent,/^2\. 模型输入 · /);assert.match(rows[1].querySelector('summary').textContent,/^模型输出 · .*tool_call：read_contract/);assert.match(rows[2].querySelector('summary').textContent,/^工具结果 · read_contract（已完成/)
 assert.equal(root.querySelector('.exchange-overview'),null);assert.equal(reads,0);assert.ok(rows.every(el=>!el.open))
 const open=async el=>{el.open=true;await el.ontoggle();return el.querySelector('.record-json')?.textContent}
 const sentText=JSON.parse(await open(rows[0]));assert.equal(reads,1);assert.equal(sentText.model,'codex-gpt');assert.deepEqual(sentText.messages.map(m=>[m.role,m.content]),[['system','当次完整规则'],['user','当次目标 <img src=x onerror=alert(1)>'],['tool','上轮工具返回']])
 assert.deepEqual(JSON.parse(await open(rows[1])),{tool_calls:[{name:'read_contract'}]});assert.equal(reads,1,'同一步骤的三条共用一次读取')
 assert.deepEqual(JSON.parse(await open(rows[2])),{fields:['goal','plot_text']});assert.match(rows[2].querySelector('h4').textContent,/read_contract · 已返回/)
 assert.doesNotMatch(root.textContent,/不应展示的内部推理|原始输入记录|原始输出记录/);assert.equal(root.querySelector('img'),null)
})

test('收起时的条目标题如实写出工具调用及其状态，失败和未返回不冒充完成',async t=>{
 const f=history();const [card]=await f.display.read('s',{compact:true})
 const dom=new JSDOM('<main/>');t.after(()=>dom.window.close());const ui=createTaskOperation(dom.window.document,{getMessage:()=>null,loadMessage:async()=>{throw Error('摘要不得读取详情')},copy:async()=>{},onNotify:()=>{}});t.after(()=>ui.dispose())
 const captions=()=>[...ui.element.shadowRoot.querySelectorAll('.step-part > summary')].map(el=>el.textContent)
 ui.update(groupTaskMessages([{...card,activities:[{tool:'read_skill',title:'读取生成规则',status:'failed',detail:'文件不可读取'},{tool:'read_unit',title:'查看本次任务资料',status:'pending',detail:'尚无工具返回记录'}]}])[0])
 assert.match(captions()[0],/tool_call：read_skill、read_unit/);assert.match(captions()[1],/read_skill（失败，文件不可读取）、read_unit（未确认返回，尚无工具返回记录）/);assert.doesNotMatch(captions()[1],/已完成/)
 ui.update(groupTaskMessages([{...card,activities:[]}])[0]);assert.equal(captions().length,1,'没有工具调用时不出现工具结果条目');assert.doesNotMatch(captions()[0],/tool_call/)
})

test('模型输出同时有文字和工具调用时两者都在JSON里，纯文本输出不出现tool_calls',async t=>{
 const dom=new JSDOM('<main/>');t.after(()=>dom.window.close());const f=history({files:{'artifacts/trace.json':{messages:[{role:'assistant',content:'先读取契约',tool_calls:[call]},trace.messages[1]]}}}),[card]=await f.display.read('s',{id:'event'})
 const ui=createTaskOperation(dom.window.document,{getMessage:()=>card,copy:async()=>{},onNotify:()=>{}});t.after(()=>ui.dispose());ui.update(groupTaskMessages([compactDisplay(card)])[0]);const root=ui.element.shadowRoot
 const output=async()=>{const row=root.querySelector('.step-part');row.open=true;await row.ontoggle();return JSON.parse(row.querySelector('.record-json').textContent)}
 assert.deepEqual(await output(),{content:'先读取契约',tool_calls:[{name:'read_contract'}]})
 card.model_exchange.response.messages=[{role:'assistant',content:'仅文本返回'}];ui.update(groupTaskMessages([{...compactDisplay(card),label:'更新'}])[0]);assert.deepEqual(await output(),{content:'仅文本返回'})
})

for(const [verdict,label,tone]of [['passed','审核通过','passed'],['content_issue','审核未通过','rejected'],['upstream_issue','审核未通过','rejected'],['rule_conflict','审核未通过','rejected'],[null,'待结论','pending'],['unknown','待结论','pending']])test(`审核步骤摘要独立展示真实结论：${verdict}`,async t=>{
 const f=history();f.step.kind='review';if(verdict)f.step.result.review={status:verdict,issues:[]}
 const before=structuredClone(f.detail),[card]=await f.display.read('s',{compact:true})
 assert.equal(card.review_status,verdict==='unknown'?null:verdict);assert.equal(card.result,undefined);assert.deepEqual(f.detail,before)
 const dom=new JSDOM('<main/>');t.after(()=>dom.window.close());let reads=0
 const ui=createTaskOperation(dom.window.document,{loadMessage:async()=>{reads++;return {...card,model_exchange:{request:{messages:[]},response:{messages:[]},tools:[],program_messages:[]}}},copy:async()=>{},onNotify:()=>{}});t.after(()=>ui.dispose())
 ui.update(groupTaskMessages([card])[0]);const item=ui.element.shadowRoot.querySelector('.step'),badge=item.querySelector('summary .review-status')
 assert.equal(badge.textContent,label);assert.equal(badge.dataset.verdict,tone);assert.equal(item.open,false);assert.equal(reads,0)
 assert.match(item.querySelector('summary').textContent,/已结束/)
 badge.click();await new Promise(resolve=>setTimeout(resolve,0));assert.equal(item.open,true);assert.equal(reads,1)
})

test('非审核步骤与失败审核不冒充已通过，审核摘要更新结论',async t=>{
 const f=history();f.step.result.review={status:'passed',issues:[]}
 const dom=new JSDOM('<main/>');t.after(()=>dom.window.close());const ui=createTaskOperation(dom.window.document,{copy:async()=>{},onNotify:()=>{}});t.after(()=>ui.dispose())
 let [card]=await f.display.read('s',{compact:true});assert.equal(card.review_status,null);ui.update(groupTaskMessages([card])[0]);assert.equal(ui.element.shadowRoot.querySelector('.review-status'),null)
 f.step.kind='review';f.step.step_status='failed';[card]=await f.display.read('s',{compact:true});assert.equal(card.review_status,null);ui.update(groupTaskMessages([card])[0]);assert.equal(ui.element.shadowRoot.querySelector('.review-status').textContent,'待结论')
 f.step.step_status='done';[card]=await f.display.read('s',{compact:true});ui.update(groupTaskMessages([card])[0]);assert.equal(ui.element.shadowRoot.querySelector('.review-status').textContent,'审核通过')
})

test('真实模拟调用保存的请求与当轮trace可按三个部分还原',async t=>{
 const f=await fixture(t);await f.run('source_analysis');const detail=await f.run('script_adaptation'),task=detail.tasks[0],steps=detail.steps.filter(step=>step.prompt?.input?.messages_ref)
 assert.equal(steps.length,2)
 for(const step of steps){
  const request=JSON.parse((await f.projects.documents.readArtifact(f.context.projectId,step.prompt.input.messages_ref)).toString()),trace=JSON.parse((await f.projects.documents.readArtifact(f.context.projectId,step.result.trace.file_ref)).toString())
  const events=[{type:'command/run',data:{commandId:step.id,name:'盒子步骤',args:JSON.stringify({kind:'drama-task-display',phase:'step',group_id:detail.group.id,task_id:task.id,step_id:step.id})}},{type:'command/done',data:{commandId:step.id}}]
  const display=createPanelTaskDisplay({sessionController:{resolveAgent:async()=>({agent:{session:{snapshotEvents:()=>events}}})}},f.projects),[card]=await display.read('s',{id:step.id})
  assert.deepEqual(card.model_exchange.request.messages,request);assert.equal(card.model_exchange.response.messages.length,trace.messages.filter(m=>m.role==='assistant').length);assert.equal(card.model_exchange.tools.length,trace.messages.filter(m=>m.role==='assistant').flatMap(m=>m.tool_calls||[]).length)
 }
})
