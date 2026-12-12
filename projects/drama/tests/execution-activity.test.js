import test from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {executionActivities,stepExecutionName} from '../src/shared/agent/execution_activity.js'
import {createTaskOperation,groupTaskMessages} from '../src/client/ui/task-operation.js'
import {taskDisplayCard,createPanelTaskDisplay} from '../src/main_agent/session/panel_task_messages.js'
import {displayContext,compactDisplay} from '../src/main_agent/session/task_display_context.js'
import {fixture} from './helpers/production-fixture.js'
const call=(id,name,args)=>({id,function:{name,arguments:JSON.stringify(args)}})
const reply=(id,data)=>({role:'tool',tool_call_id:id,content:JSON.stringify(data)})
const trace={action:'generate',messages:[{role:'assistant',content:'不能把这段自由文本当成已完成操作',tool_calls:[call('a','read_skill',{}),call('b','read_source',{start:0,end:5933}),call('c','read_candidate',{start:0,end:100}),call('d','submit_candidate',{output:{goal:'<img src=x onerror=alert(1)>'}})]},reply('a',{content:'不泄露整份规则'}),reply('b',{body:'不要复制原著正文'}),reply('c',{error:'读取范围无效'}),reply('d',{accepted:true})]}

test('操作来自当轮工具返回，阶段/范围/错误中文展示且不包含正文或模型自由文本',()=>{
 const rows=executionActivities(trace);assert.deepEqual(rows.map(r=>r.status),['done','done','failed','done']);assert.equal(rows[0].title,'读取生成规则');assert.match(rows[1].detail,/1–5933/);assert.equal(rows[2].detail,'读取范围无效');assert.equal(rows[3].detail,'候选校验通过');assert.doesNotMatch(JSON.stringify(rows),/不要复制原著|不能把这段|不泄露整份|onerror/)
 assert.equal(stepExecutionName({kind:'review',name:'review'},{metadata:{document_version:4}}),'独立审核');assert.equal(stepExecutionName({kind:'review',name:'历史名称'},{metadata:{}}),'历史名称')
})

test('无工具返回和未接受提交不能显示完成，审核结论仅由实际提交确认',()=>{
 const pending=executionActivities({action:'review',messages:[{role:'assistant',tool_calls:[call('x','submit_review',{output:{status:'passed'}})]}]});assert.equal(pending[0].status,'pending')
 const passed=executionActivities({action:'review',messages:[{role:'assistant',tool_calls:[call('x','submit_review',{output:{status:'passed'}})]},reply('x',{accepted:true})]});assert.equal(passed[0].detail,'审核通过')
 const rejected=executionActivities({action:'review',messages:[{role:'assistant',tool_calls:[call('x','submit_review',{output:{status:'content_issue',issues:[{},{}]}})]},reply('x',{accepted:true})]});assert.equal(rejected[0].detail,'发现 2 项问题')
 const invalid=executionActivities({messages:[{role:'assistant',tool_calls:[call('x','submit_candidate',{})]},reply('x',{accepted:false})]});assert.equal(invalid[0].status,'pending')
 assert.deepEqual(executionActivities({messages:[{role:'assistant',content:'我已经读完原稿并审核通过'}]}),[])
})

test('时间线默认显示实际操作，详情保持折叠，用户折叠选择不被更新覆盖',t=>{
 const dom=new JSDOM('<main/>');t.after(()=>dom.window.close());const messages=[{id:'s',group_id:'g',phase:'step',seq:2,node_type:'script_adaptation',step_kind:'generate',step_name:'生成内容',execution_detail_version:1,status:'done',label:'已完成',operation_status:'completed',activities:executionActivities(trace)}]
 const ui=createTaskOperation(dom.window.document,{getMessage:()=>null,loadMessage:async()=>({input:{original:'完整输入'},result:{}}),copy:async()=>{},onNotify:()=>{}});t.after(()=>ui.dispose());dom.window.document.querySelector('main').append(ui.element);ui.update(groupTaskMessages(messages)[0]);const root=ui.element.shadowRoot
 assert.equal(root.querySelector('[data-expand=process]').open,true);assert.equal(root.querySelector('.step').open,false);assert.equal(root.querySelectorAll('.activity-event').length,4);assert.match(root.textContent,/读取生成规则|第 1–5933 字符|读取范围无效/);assert.equal(root.querySelector('img'),null)
 root.querySelector('[data-expand=process]').open=false;ui.update(groupTaskMessages(messages.map(m=>({...m,label:'更新'})))[0]);assert.equal(root.querySelector('[data-expand=process]').open,false)
})

test('旧trace只从历史任务所属短剧恢复，compact保留摘要，缓存不改写历史',async()=>{
 const step={id:'step',task_id:'t',kind:'generate',name:'generate',seq:2,step_status:'done',result:{trace:{file_ref:'artifacts/trace.json'}}},task={id:'t',node_type:'script_adaptation',name:'联合改编',task_status:'completed',metadata:{document_version:4,project_id:'p_history'}},detail={group:{id:'g',source:'ui'},tasks:[task],steps:[step],status:'completed'},before=structuredClone(detail)
 let reads=0;const events=[{type:'command/run',seq:1,data:{commandId:'event',name:'盒子步骤',args:JSON.stringify({kind:'drama-task-display',phase:'step',group_id:'g',task_id:'t',step_id:'step',seq:2,label:'已完成',status:'done'})}},{type:'command/done',data:{commandId:'event',kind:'success'}}]
 const projects={records:{scope:'drama',tasks:{detail:()=>structuredClone(detail)}},documents:{readArtifact:async(id,ref)=>{assert.equal(id,'p_history');assert.equal(ref,'artifacts/trace.json');reads++;return Buffer.from(JSON.stringify(trace))}},snapshot:()=>{throw Error('不得读取当前短剧')}}
 const ui=createPanelTaskDisplay({sessionController:{resolveAgent:async()=>({agent:{session:{snapshotEvents:()=>events}}})}},projects)
 const cards=await ui.read('session',{compact:true});assert.equal(cards[0].step_name,'生成内容');assert.equal(cards[0].activities.length,4);assert.equal(cards[0].result,undefined);await ui.read('session',{eager:true});assert.equal(reads,1);assert.deepEqual(detail,before)
 projects.documents.readArtifact=async()=>{throw new Error('ENOENT')}
 const missing=createPanelTaskDisplay({sessionController:{resolveAgent:async()=>({agent:{session:{snapshotEvents:()=>events}}})}},projects)
 assert.match((await missing.read('session',{compact:true}))[0].activity_notice,/暂不可读取/)
})

test('运行中显示实际阶段及等待本轮结果，缺失历史文件如实提示',async()=>{
 const task={id:'t',node_type:'script_adaptation',name:'联合改编',task_status:'running',metadata:{document_version:4}},step={id:'s',task_id:'t',seq:1,name:'generate',kind:'generate',executor:'ai',step_status:'running'},detail={group:{id:'g'},tasks:[task],steps:[step],status:'running'}
 const context=displayContext(detail,task,step);assert.match(context.active_step.name,/生成内容，等待本轮调用结果/);assert.equal(compactDisplay(context).execution_detail_version,1)
})

test('模拟模型真实生成与独立审核步骤携带当轮动作，原trace可恢复同一摘要',async t=>{
 const f=await fixture(t);await f.run('source_analysis');const detail=await f.run('script_adaptation'),steps=detail.steps.filter(s=>s.result?.trace)
 assert.equal(steps.length,2);assert.ok(steps.every(s=>s.result.trace.activities.every(a=>a.title!=='读取原著')));assert.ok(steps.some(s=>s.result.trace.activities.some(a=>a.title==='提交审核结论'&&a.detail==='审核通过')))
 for(const step of steps){const stored=JSON.parse((await f.projects.documents.readArtifact(f.context.projectId,step.result.trace.file_ref)).toString());assert.deepEqual(step.result.trace.activities,executionActivities(stored))}
})


test('图片与视频execute按业务命名，历史卡片和运行提示一致，普通程序与旧记录保持原名',()=>{
 const task={id:'media_task',node_type:'asset_preparation',name:'素材与人物定妆',task_status:'running',metadata:{document_version:4}},step={id:'media_step',task_id:'media_task',seq:2,kind:'execute',name:'执行程序步骤',executor:'program',step_status:'running',round:0},detail={group:{id:'media_group'},tasks:[task],steps:[step],status:'running'},before=structuredClone(detail)
 assert.equal(stepExecutionName(step,task),'生成素材图片')
 const active=displayContext(detail,task,step);assert.equal(active.step_name,'生成素材图片');assert.equal(active.active_step.name,'生成素材图片')
 const card=taskDisplayCard({group_id:'media_group',task_id:task.id,status:'running'},'step',task.name,step,active);assert.match(card.title,/生成素材图片/);assert.doesNotMatch(card.title,/执行程序步骤/)
 const done=structuredClone(detail);done.steps[0].step_status='done';assert.match(displayContext(done,task,done.steps[0]).stopped_at,/生成素材图片/)
 assert.equal(stepExecutionName(step,{...task,node_type:'video_render'}),'生成视频分片')
 assert.equal(stepExecutionName(step,{...task,node_type:'source_analysis'}),'执行程序步骤')
 assert.equal(stepExecutionName(step,{...task,metadata:{}}),'执行程序步骤');assert.deepEqual(detail,before)
})

const settle=async()=>{for(let i=0;i<10;i++)await new Promise(resolve=>setTimeout(resolve,0))}
test('出图步骤分成模型输入和模型输出两条：英文字段的JSON，引用读出内容，标识换名称，图片写名字并在下方单独展示',async t=>{
 const dom=new JSDOM('<!doctype html><body></body>');t.after(()=>dom.window.close())
 const unit='unit_55d41cbd-4534-4d72-9aa6-d2bb51f3c40c',asset='asset_4fdb8dff-8926-4811-8c1a-a03c69a6237d'
 const files={'artifacts/input.json':{memory_snapshot_ref:null,prompt:'单人全身像。\n这个人是：武大郎',reference_image_ids:['img_ref-1'],model:'grok-image'}},loaded=[]
 const input={input_ref:'artifacts/input.json',target_id:asset,reference_image_ids:['img_ref-1']}
 const result={saved:true,image_id:'img_new-3',target_id:asset,input_ref:'artifacts/input.json',accepted_ref:'artifacts/accepted.json',unit_ref:'artifacts/unit.json',unit_id:unit,log_ref:'artifacts/missing.txt'}
 const view=createTaskOperation(dom.window.document,{copy:async()=>{},onNotify(){},imageUrl:id=>`/api/drama/images/${id}`,loadNames:async()=>new Map([[asset,'武大郎·炊饼小贩'],['img_ref-1','武大郎 的人工参考图']]),
  loadFile:async ref=>{loaded.push(ref);if(!files[ref])throw new Error('文件不存在');return JSON.stringify(files[ref])},getMessage:()=>({input,result})})
 dom.window.document.body.append(view.element)
 view.update(groupTaskMessages([{id:'start',group_id:'g',phase:'start',title:'面板操作：生成素材图片',node_type:'asset_preparation'},{id:'s1',group_id:'g',phase:'step',seq:2,node_type:'asset_preparation',step_kind:'execute',step_name:'生成素材图片',status:'done',label:'已完成'},{id:'end',group_id:'g',phase:'result',status:'completed',operation_status:'completed',node_type:'asset_preparation'}])[0])
 const root=view.element.shadowRoot,rows=[...root.querySelectorAll('[data-expand=process] > .body > details')]
 assert.deepEqual(rows.map(el=>el.querySelector('summary .line').textContent),['2. 模型输入 · 生成素材图片','模型输出 · 生成素材图片'])
 for(const row of rows){row.open=true;await row.ontoggle()}await settle()
 const [shownInput,shownOutput]=rows.map(el=>JSON.parse(el.querySelector('.record-json').textContent.replace(/\n(?=这个人是)/,'\\n')))
 assert.deepEqual(shownInput,{input:{prompt:'单人全身像。\n这个人是：武大郎',reference_image_ids:['武大郎 的人工参考图'],model:'grok-image'},target_id:'武大郎·炊饼小贩',reference_image_ids:['武大郎 的人工参考图']})
 assert.deepEqual(shownOutput,{saved:true,image_id:'image_1',target_id:'武大郎·炊饼小贩',log:'读取失败：文件不存在'},'输出不重复展开输入、执行单元和已保存副本')
 assert.match(rows[0].querySelector('.record-json').textContent,/单人全身像。\n这个人是：武大郎/,'长文字按原换行显示')
 const figures=el=>[...el.querySelectorAll('.record-gallery figure')].map(f=>[f.querySelector('img').getAttribute('src'),f.querySelector('figcaption').textContent])
 assert.deepEqual(figures(rows[0]),[['/api/drama/images/img_ref-1','武大郎 的人工参考图']]);assert.deepEqual(figures(rows[1]),[['/api/drama/images/img_new-3','image_1']])
 rows[1].querySelector('.record-gallery img').onerror();assert.equal(rows[1].querySelector('.record-gallery figcaption').textContent,'image_1（尚未生成或已删除）')
 assert.deepEqual(loaded.sort(),['artifacts/input.json','artifacts/missing.txt']);assert.equal(root.querySelectorAll('[data-expand=process] > .body > details details').length,0,'没有另外折叠的原始记录')
 assert.deepEqual([...root.querySelectorAll('[data-expand=process] button')].filter(b=>!b.hidden).map(b=>b.textContent),['复制模型输入','复制模型输出'])
})

test('资料准备只显示一份准备的资料：英文字段JSON加图片区，不显示执行清单和原始记录',async t=>{
 const dom=new JSDOM('<!doctype html><body></body>');t.after(()=>dom.window.close())
 const materials=[{target:{type:'人物造型',name:'武大郎·炊饼小贩'},definition:'人物造型「武大郎·炊饼小贩」',image_requirement:'（未填写）',reference_images:[{purpose:'原图（在它的基础上生成）',image_id:'img_base-2'}],missing:['服装「炊饼小贩装」还没有可用的图片'],image_model:'grok-image',supports_reference_images:true}]
 const result={manifest_ref:'artifacts/manifest.json',units:1,targets:{'artifacts/unit.json':'asset_x1'},materials}
 const view=createTaskOperation(dom.window.document,{copy:async()=>{},onNotify(){},imageUrl:id=>'/i/'+id,loadNames:async()=>new Map([['img_base-2','武大郎·炊饼小贩 的图片']]),loadFile:async()=>{throw new Error('不应读取清单')},getMessage:()=>({input:null,result})})
 dom.window.document.body.append(view.element)
 view.update(groupTaskMessages([{id:'start',group_id:'g',phase:'start',title:'面板操作：生成素材图片'},{id:'s1',group_id:'g',phase:'step',seq:1,step_kind:'prepare',step_name:'准备执行',status:'done',label:'已完成'},{id:'end',group_id:'g',phase:'result',status:'completed',operation_status:'completed'}])[0])
 const step=view.element.shadowRoot.querySelector('[data-expand="step:s1"]');assert.equal(step.querySelector('summary .line').textContent,'1. 资料准备');step.open=true;await step.ontoggle();await settle()
 assert.equal(step.querySelectorAll('.record-view').length,1);assert.equal(step.querySelectorAll('h4').length,0);assert.equal(step.querySelectorAll('details').length,0)
 const expected=structuredClone(materials);expected[0].reference_images[0].image_id='武大郎·炊饼小贩 的图片'
 assert.deepEqual(JSON.parse(step.querySelector('.record-json').textContent),{materials:expected})
 assert.deepEqual([...step.querySelectorAll('.record-gallery figcaption')].map(el=>el.textContent),['武大郎·炊饼小贩 的图片'])
})

test('文字任务的资料准备读出执行清单，逐个列出执行单元及其资料；其他程序步骤标为程序执行且只有一份记录',async t=>{
 const dom=new JSDOM('<!doctype html><body></body>');t.after(()=>dom.window.close())
 const files={'artifacts/manifest.json':{stage:'shot_design',units:[{id:'unit_1',ref:'artifacts/unit.json'}],completed:{},summary_frontier:null},'artifacts/unit.json':{id:'unit_1',kind:'shots',material:{script:{title:'武松',episodes:[{title:'一口井'}]},visual_style:''}}}
 const data={s1:{input:null,result:{manifest_ref:'artifacts/manifest.json',units:1}},s9:{input:{manifest_ref:'artifacts/manifest.json'},result:{saved:true,status:'confirmed'}}}
 const view=createTaskOperation(dom.window.document,{copy:async()=>{},onNotify(){},loadFile:async ref=>JSON.stringify(files[ref]),getMessage:row=>data[row?.id||row]})
 dom.window.document.body.append(view.element)
 view.update(groupTaskMessages([{id:'start',group_id:'g',phase:'start',title:'面板操作：生成分镜'},{id:'s1',group_id:'g',phase:'step',seq:1,step_kind:'prepare',step_name:'准备执行',status:'done',label:'已完成'},{id:'s9',group_id:'g',phase:'step',seq:9,step_kind:'finish',step_name:'保存结果',status:'done',label:'已完成'},{id:'end',group_id:'g',phase:'result',status:'completed',operation_status:'completed'}])[0])
 const root=view.element.shadowRoot,[prepare,finish]=['s1','s9'].map(id=>root.querySelector(`[data-expand="step:${id}"]`));for(const row of [prepare,finish]){row.open=true;await row.ontoggle()}await settle()
 assert.deepEqual(JSON.parse(prepare.querySelector('.record-json').textContent),{stage:'shot_design',materials:[{kind:'shots',material:{script:{title:'武松',episodes:[{title:'一口井'}]}}}]})
 assert.equal(finish.querySelector('summary .line').textContent,'9. 程序执行 · 保存结果');assert.equal(finish.querySelectorAll('.record-view').length,1)
 assert.deepEqual(JSON.parse(finish.querySelector('.record-json').textContent),{saved:true,status:'confirmed'})
})
