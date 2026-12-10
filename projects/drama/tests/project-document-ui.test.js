import {projectNodeStates} from '../src/shared/production/production_stages.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {readFile} from 'node:fs/promises'
import {projectDialog} from '../src/node_box/project/ui/panel/project-forms.js'
import {createProjectDocumentView} from '../src/client/project-document-view.js'
import {createProjectDocument,editProjectProduct} from '../src/drama_runtime/drama_document.js'
import {confirmedSettings} from './helpers/rule-fixture.js'
import {changeRuleBook,ruleDocument,effectiveRules} from '../src/drama_runtime/rule_book.js'
import {createRulesDetail} from '../src/client/ui/rules-detail.js'
import {defaultRuleBook} from '../src/node_box/shared/agent/rules.js'
const tick=()=>new Promise(r=>setImmediate(r))
test('剧本面板保留执行意见，并将当前输入作为本次需求提交',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_context_ui',name:'剧本'})
 p.script_adaptation.state.opinion='OLD_UI_OPINION'
 const sent=[]
 const view=createProjectDocumentView(root,{project:p,state:{documentOpinions:{script_adaptation:'DRAFT_UI_OPINION'}},request:async(path,options)=>{if(path==='production/script_adaptation'){sent.push(JSON.parse(options.body));return {group_id:'test'}}return {project:p,execution_states:{}}}})
 t.after(()=>view.dispose())
 assert.equal(root.querySelector('.node-ui-opinion').value,'DRAFT_UI_OPINION')
 ;[...root.querySelectorAll('button')].find(b=>b.textContent==='生成/重新生成').click()
 await tick()
 assert.equal(sent.length,1);assert.equal(sent[0].instruction,'DRAFT_UI_OPINION');assert.equal(sent[0].regenerate,true)
})
function fixture(t){const dom=new JSDOM('<main/>'),previous=globalThis.document;dom.window.HTMLDialogElement.prototype.show=function(){this.open=true};dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new dom.window.Event('close'))};globalThis.document=dom.window.document;t.after(()=>{globalThis.document=previous;dom.window.close()});return {dom,root:document.querySelector('main')}}
test('左侧九个制作tab对齐文档顺序，默认改编规划，键盘切换与内容对应',async t=>{
 const {dom,root}=fixture(t),p=createProjectDocument({id:'p_ui',name:'新流程'}),view=createProjectDocumentView(root,{project:p,save:async()=>p,request:async()=>({body:''})});t.after(()=>view.dispose())
 const design=JSON.parse(await readFile(new URL('../docs/data/a_drama_detail.json',import.meta.url),'utf8'))
 const tabs=()=>[...root.querySelectorAll('[role=tab]')],selected=()=>root.querySelector('[aria-selected=true]')
 assert.equal(root.querySelector('[role=tablist]').getAttribute('aria-orientation'),'vertical')
 assert.deepEqual(tabs().map(tab=>tab.dataset.node),Object.keys(design.data))
 assert.deepEqual(tabs().map(tab=>tab.dataset.stage),['script_adaptation','asset_design','shot_design','asset_preparation','clip_arrangement','video_prompt','video_render','editing','delivery'])
 assert.equal(tabs()[0].querySelector('.production-step-title').textContent,'1. 剧本改编')
 assert.equal(tabs()[1].querySelector('.production-step-title').textContent,'2. 资产设定')
 assert.equal(tabs()[2].querySelector('.production-step-title').textContent,'3. 分镜')
 assert.equal(tabs()[3].querySelector('.production-step-title').textContent,'4. 核心资产准备')
 assert.equal(tabs()[5].querySelector('.production-step-title').textContent,'6. 视频提示词')
 assert.equal(root.querySelector('[data-stage=reference_binding]'),null)
 assert.equal(selected().dataset.stage,'script_adaptation')
 assert.equal(root.querySelector('.production-workflow-heading span').textContent,'9 个步骤')
 assert.deepEqual([...root.querySelector('.production-workflow').children].slice(0,3).map(node=>node.className),['production-project-nav-title','production-project-nav','production-workflow-heading'])
 for(const tab of tabs()){
  tab.click()
  assert.equal(root.querySelector('.production-section').dataset.nodeType,tab.dataset.stage)
  assert.equal(root.querySelector('[role=tabpanel]').getAttribute('aria-labelledby'),'step-'+tab.dataset.stage)
  assert.ok([...root.querySelectorAll('button')].some(b=>b.textContent===(tab.dataset.stage==='script_adaptation'?'人工创建剧本':'人工编辑产物')))
 }
 const key=value=>selected().dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:value,bubbles:true}))
 key('Home');assert.equal(selected().dataset.stage,'script_adaptation')
 key('ArrowDown');assert.equal(selected().dataset.stage,'asset_design')
 key('ArrowDown');assert.equal(selected().dataset.stage,'shot_design')
 key('ArrowDown');assert.equal(selected().dataset.stage,'asset_preparation')
 key('End');assert.equal(selected().dataset.stage,'delivery')
 key('ArrowDown');assert.equal(selected().dataset.stage,'script_adaptation')
 key('ArrowUp');assert.equal(selected().dataset.stage,'delivery')
 assert.equal(document.activeElement,selected())
 root.querySelector('[data-stage=project]').click()
 assert.equal(selected(),null);assert.equal(root.querySelectorAll('[role=tab][tabindex="0"]').length,1)
 assert.equal(root.querySelector('[data-stage=project]').getAttribute('aria-pressed'),'true')
 assert.ok(root.querySelector('.project-script-import'))
})
test('文档剪辑导出节点映射原运行功能，未知选择回到首个tab',t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_alias',name:'节点映射'})
 for(const [key,id,title]of [['video_editing','editing','视频剪辑'],['video_delivery','delivery','分集导出'],['reference_binding','script_adaptation','剧本改编'],['unknown','script_adaptation','剧本改编']]){
  const state={documentStage:key},view=createProjectDocumentView(root,{project:p,state})
  assert.equal(state.documentStage,id);assert.equal(root.querySelector('[aria-selected=true]').dataset.stage,id)
  assert.equal(root.querySelector('.production-section h3').textContent,title)
  view.dispose()
 }
})
test('产物编辑保存携带原版本，失败保留输入且不会修改只读规则',async t=>{
 const {root}=fixture(t);let p=createProjectDocument({id:'p_ui',name:'编辑'}),command,fail=true
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'video_prompt'},request:async()=>({}),save:async c=>{command=c;if(fail)throw new Error('编辑冲突');p=editProjectProduct(p,c.stage,c.value,{expectedRevision:c.expected_revision});return p}});t.after(()=>view.dispose())
 const click=text=>[...root.querySelectorAll('button')].find(b=>b.textContent===text).click()
 click('人工编辑产物');const input=root.querySelector('dialog textarea');input.value=JSON.stringify({items:[]});click('保存');await tick();assert.match(root.querySelector('dialog').textContent,/编辑冲突/);assert.equal(input.value,JSON.stringify({items:[]}))
 fail=false;click('保存');await tick();assert.equal(root.querySelector('dialog'),null);assert.equal(command.expected_revision,0);assert.match(root.textContent,/待核对/)
 click('规则管理');assert.equal(root.querySelector('dialog'),null);assert.ok(root.querySelector('.production-rules-detail'));assert.equal(root.querySelector('textarea'),null)
})

test('规则管理仅整体编辑与保存，无逐条清单或复杂说明，支持键盘返回',async t=>{
 const {dom,root}=fixture(t),p=createProjectDocument({id:'p_rules',name:'规则项目'}),state={documentStage:'script_adaptation'};
 const book=confirmedSettings(['完整生成规则\n<script>只作文本</script>','第二条生成规则'],'独立审核规则').book;let reads=0;
 const view=createProjectDocumentView(root,{project:p,state,request:async path=>{assert.equal(path,'production-rules?stage=script_adaptation');reads++;return {book}}});t.after(()=>view.dispose());
 [...root.querySelectorAll('button')].find(b=>b.textContent==='规则管理').click();await tick();
 assert.equal(root.querySelector('dialog'),null);assert.equal(view.isShowingRecords,true);
 const tabs=[...root.querySelectorAll('[role=tab]')];assert.deepEqual(tabs.map(b=>b.textContent),['生成规则','审核规则']);
 assert.equal(root.querySelectorAll('textarea').length,1);assert.equal(root.querySelector('textarea').value,ruleDocument(book.generate));assert.equal(root.querySelector('article textarea'),null);
 assert.equal(root.querySelector('article'),null);assert.doesNotMatch(root.textContent,/确认|条已生效|草稿|正文版本/);
 assert.doesNotMatch(root.textContent,/返回结构|技术详情/);
 tabs[0].dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));assert.equal(document.activeElement,tabs[1]);
 assert.equal(root.querySelector('textarea').value,'1. 独立审核规则');
 tabs[1].dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Home',bubbles:true}));assert.equal(document.activeElement,tabs[0]);
 assert.equal(root.querySelector('script'),null);assert.equal(reads,1);
 root.querySelector('[aria-label=返回制作步骤]').click();assert.equal(view.isShowingRecords,false);assert.equal(state.documentStage,'script_adaptation');assert.equal(root.querySelector('[aria-selected=true]').dataset.stage,'script_adaptation');
});

test('整份保存直接生效，修改与清空无需逐条确认，保持安全文本展示',async t=>{
 const {dom,root}=fixture(t);let book=confirmedSettings('旧版','审核独立').book;const commands=[];
 const view=createRulesDetail({title:'规则管理',load:async()=>({book}),change:async command=>{commands.push(command);book=changeRuleBook(book,command);return {book}},onBack:()=>{}});root.append(view.element);t.after(()=>view.dispose());await tick();
 const click=(label,scope=root)=>[...scope.querySelectorAll('button')].find(b=>b.textContent===label).click();
 const type=(input,value)=>{input.value=value;input.dispatchEvent(new dom.window.Event('input',{bubbles:true}))};
 type(root.querySelector('textarea'),'1. 新版<script>文本</script>');click('保存规则');await tick();
 assert.equal(commands.length,1);assert.equal(commands[0].action,'save_documents');assert.equal(effectiveRules(book,'generate')[0].text,'新版<script>文本</script>');assert.equal(root.querySelector('script'),null);assert.match(root.textContent,/已保存/);
 type(root.querySelector('textarea'),'');click('保存规则');await tick();assert.deepEqual(book.generate,[]);assert.deepEqual(effectiveRules(book,'generate'),[]);assert.equal(root.querySelector('textarea').value,'');
 type(root.querySelector('textarea'),'1. 人工新规则');click('保存规则');await tick();assert.equal(effectiveRules(book,'generate')[0].text,'人工新规则');assert.equal(effectiveRules(book,'review')[0].text,'审核独立');
});

test('默认规则无须保存即生效，未编辑时保存不可点，编辑后可整份保存',async t=>{
 const {root}=fixture(t);let book=await defaultRuleBook('script_adaptation'),calls=0;
 const view=createRulesDetail({title:'规则管理',load:async()=>({book,saved:false}),change:async command=>{calls++;book=changeRuleBook(book,command);return {book,saved:true}},onBack:()=>{}});root.append(view.element);t.after(()=>view.dispose());await tick();
 assert.ok(root.querySelector('textarea').value.length<800);assert.doesNotMatch(root.querySelector('textarea').value,/冻结|upstream_issue|output_contract/);
 assert.equal(effectiveRules(book,'generate').length,book.generate.length);
 let save=[...root.querySelectorAll('button')].find(b=>b.textContent==='保存规则');assert.equal(save.disabled,true);
 const input=root.querySelector('textarea');input.value=input.value+'\n\n'+(book.generate.length+1)+'. 新增规则';input.dispatchEvent(new root.ownerDocument.defaultView.Event('input'));
 save=[...root.querySelectorAll('button')].find(b=>b.textContent==='保存规则');assert.equal(save.disabled,false);save.click();await tick();
 assert.equal(calls,1);assert.equal(effectiveRules(book,'generate').length,book.generate.length);assert.equal(effectiveRules(book,'review').length,book.review.length);assert.equal(root.querySelector('article'),null);
});

test('规则保存失败保留输入，分组切换保留未保存草稿，重复提交与迟到返回被抑制',async t=>{
 const {dom,root}=fixture(t);let book=confirmedSettings('原文','审核').book,fail=true,resolve,calls=0;
 const view=createRulesDetail({title:'管理',load:async()=>({book}),change:async command=>{calls++;if(fail)throw new Error('规则冲突，输入保留');await new Promise(done=>{resolve=done});book=changeRuleBook(book,command);return {book}},onBack:()=>{}});root.append(view.element);t.after(()=>view.dispose());await tick();
 const input=root.querySelector('textarea');input.value='1. 未保存正文';input.dispatchEvent(new dom.window.Event('input'));
 const tabs=[...root.querySelectorAll('[role=tab]')];tabs[1].click();tabs[0].click();assert.equal(root.querySelector('textarea').value,'1. 未保存正文');
 const clickSave=()=>[...root.querySelectorAll('button')].find(b=>b.textContent==='保存规则').click();clickSave();await tick();assert.match(root.querySelector('[role=alert]').textContent,/规则冲突/);assert.equal(root.querySelector('textarea').value,'1. 未保存正文');
 fail=false;clickSave();clickSave();await tick();assert.equal(calls,2);assert.equal(root.querySelector('textarea').disabled,true);
 view.dispose();root.replaceChildren(document.createTextNode('已经返回'));resolve();await tick();assert.equal(root.textContent,'已经返回');
});

test('两组整份编辑后一次请求保存并一起生效',async t=>{
 const {dom,root}=fixture(t);let book=confirmedSettings(['甲','乙'],'原审核').book,calls=0;
 const view=createRulesDetail({title:'管理',load:async()=>({book}),change:async command=>{calls++;return {book:book=changeRuleBook(book,command)}},onBack:()=>{}});root.append(view.element);t.after(()=>view.dispose());await tick();
 const type=value=>{const input=root.querySelector('textarea');input.value=value;input.dispatchEvent(new dom.window.Event('input'))};
 type('1. 修改甲\n\n2. 乙');[...root.querySelectorAll('[role=tab]')][1].click();type('1. 修改审核');
 [...root.querySelectorAll('button')].find(b=>b.textContent==='保存规则').click();await tick();
 assert.equal(calls,1);assert.equal(book.generate[0].text,'修改甲');assert.equal(book.review[0].text,'修改审核');assert.equal(effectiveRules(book,'generate')[0].text,'修改甲');assert.equal(effectiveRules(book,'review')[0].text,'修改审核');
});

test('规则管理加载失败可重试，不能以旧补充规则冒充已确认规则',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_rules_error',name:'规则重试'});let attempt=0;
 const view=createProjectDocumentView(root,{project:p,request:async()=>{if(++attempt===1)throw new Error('加载失败');return {book:confirmedSettings('完整生成','完整审核').book}}});t.after(()=>view.dispose());
 [...root.querySelectorAll('button')].find(b=>b.textContent==='规则管理').click();await tick();
 assert.match(root.querySelector('[role=alert]').textContent,/加载失败/);assert.doesNotMatch(root.textContent,/仅补充规则/);
 [...root.querySelectorAll('button')].find(b=>b.textContent==='重试').click();await tick();
 assert.equal(root.querySelector('textarea').value,'1. 完整生成');assert.equal(attempt,2);
});

test('文本及媒体步骤均可分组管理规则，不显示模型返回结构',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_format',name:'格式'});
 for(const stage of ['script_adaptation','shot_design','video_prompt','asset_preparation','video_render']){
  const media=createProjectDocumentView(root,{project:p,state:{documentStage:stage},request:async()=>({book:confirmedSettings(stage+'生成规则',stage+'审核规则').book,output_format:{internal:'不应显示的模型结构'}})});
  [...root.querySelectorAll('button')].find(b=>b.textContent==='规则管理').click();await tick();
  assert.equal(root.querySelector('textarea').value,'1. '+stage+'生成规则');assert.equal(root.querySelectorAll('[role=tab]').length,2);assert.doesNotMatch(root.textContent,/不应显示的模型结构|返回结构/);
  media.dispose();
 }
});

test('详情页不会被项目刷新打断，返回后迟到规则响应不覆盖制作页面',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_rules_late',name:'旧标题'});let resolve;
 const view=createProjectDocumentView(root,{project:p,request:()=>new Promise(done=>{resolve=done})});t.after(()=>view.dispose());
 [...root.querySelectorAll('button')].find(b=>b.textContent==='规则管理').click();assert.equal(root.querySelector('.production-rules-panel').getAttribute('aria-busy'),'true');
 const next=structuredClone(p);next.basic_info.name='更新后的标题';view.update(next);assert.ok(root.querySelector('.production-rules-detail'));
 root.querySelector('[aria-label=返回制作步骤]').click();assert.match(root.textContent,/更新后的标题/);resolve({book:confirmedSettings('迟到规则').book});await tick();
 assert.equal(root.querySelector('.production-rules-detail'),null);assert.doesNotMatch(root.textContent,/迟到规则/);
});

test('流程状态依据完成、未通过和真实失败，候选/取消不当完成，更新同步导航与标题',t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_flow',name:'流程状态'});projectNodeStates(p).project.status='confirmed';projectNodeStates(p).clip_arrangement.status='rejected';projectNodeStates(p).script_adaptation.status='draft';projectNodeStates(p).script_adaptation.status='confirmed';const executionStates={script_adaptation:{task_id:'failed',status:'failed',reason:'模型连接失败'},shot_design:{task_id:'cancelled',status:'cancelled',reason:'用户停止'}}
 const state={documentStage:'script_adaptation'},view=createProjectDocumentView(root,{project:p,state,executionStates});t.after(()=>view.dispose());const tab=id=>root.querySelector(`[data-stage=${id}]`)
 assert.equal(tab('project').dataset.tone,'complete');assert.equal(tab('clip_arrangement').dataset.tone,'error');assert.equal(tab('script_adaptation').dataset.tone,'error');assert.match(tab('shot_design').textContent,/已停止/);assert.match(root.querySelector('.production-progress').textContent,/0 \/ 9/);assert.equal(root.querySelector('.production-section').dataset.tone,'error');assert.match(root.querySelector('[role=status]').textContent,/模型连接失败/)
 const next=structuredClone(p);projectNodeStates(next).script_adaptation.status='confirmed';executionStates.script_adaptation.status='completed';view.update(next,{executionStates});assert.equal(tab('script_adaptation').dataset.tone,'complete');assert.match(root.querySelector('.production-section .node-data-tag').textContent,/已完成/);assert.match(root.querySelector('.production-progress').textContent,/1 \/ 9/)
})

test('续接按钮直接使用独立任务状态的group，不再查询历史或依赖JSON缓存',async t=>{
 const {root}=fixture(t),project=createProjectDocument({id:'p_resume',name:'续接'}),requests=[],executionStates={script_adaptation:{task_id:'failed',group_id:'g_actual',status:'failed',reason:'执行中断'}}
 const view=createProjectDocumentView(root,{project,executionStates,state:{documentStage:'script_adaptation'},request:async(path,options)=>{
  requests.push({path,body:options?.body?JSON.parse(options.body):null})
  if(path==='project')return {project,execution_states:executionStates}
  if(path==='production/script_adaptation')return {group_id:'g_next'}
  throw Error('不应查询额外历史：'+path)
 }});t.after(()=>view.dispose())
 await [...root.querySelectorAll('button')].find(b=>b.textContent==='从检查点继续').onclick();await tick()
 assert.equal(requests.find(r=>r.path==='production/script_adaptation').body.resume_of,'g_actual');assert.equal(requests.some(r=>r.path.startsWith('task-history')),false)
 assert.equal(Object.hasOwn(projectNodeStates(project).script_adaptation,'last_execution'),false)
})

test('活动执行优先于旧失败，不把执行中染为完成或错误',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_active',name:'运行状态'});projectNodeStates(p).clip_arrangement.status='partial';const execution_states={clip_arrangement:{task_id:'old',status:'failed',reason:'上次失败'}}
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'clip_arrangement'},sessionId:'session',request:async()=>({project:p,execution_states,active_execution:{group:{id:'active'},task:{node_type:'clip_arrangement',metadata:{production:true}}}})});t.after(()=>view.dispose());await tick();const tab=root.querySelector('[data-stage=clip_arrangement]');assert.equal(tab.dataset.running,'true');assert.equal(tab.dataset.tone,'pending');assert.match(tab.textContent,/执行中/);assert.match(root.querySelector('.production-section .node-data-tag').textContent,/执行中/)
})

test('短剧信息在短剧与原稿编辑，删除在顶部工具末尾，版本和意见保留',async t=>{
 const {dom,root}=fixture(t);let p=createProjectDocument({id:'p_layout',name:'入口调整'}),saved,removed=0;const state={documentStage:'delivery'},view=createProjectDocumentView(root,{project:p,state,remove:()=>removed++,request:async()=>({}),save:async c=>{saved=c;p={...p,basic_info:{...p.basic_info,...c.value}};return p}});t.after(()=>view.dispose());const buttons=label=>[...root.querySelectorAll('button')].filter(b=>b.textContent===label),click=label=>buttons(label)[0].click()
 assert.equal(buttons('编辑短剧信息').length,0);assert.equal(buttons('删除短剧').length,1);assert.equal(root.querySelectorAll('.production-project-tools button').length,3);assert.equal(root.querySelector('.production-project-tools').lastElementChild.textContent,'删除短剧');assert.equal(buttons('执行本步骤').length,0);assert.equal(buttons('按设置分集并导出').length,1)
 root.querySelector('[data-stage=clip_arrangement]').click();assert.equal(root.querySelector('.node-ui-execution button').textContent,'执行本步骤');const opinion=root.querySelector('.node-ui-opinion');opinion.value='尊重原著，保留对白';opinion.dispatchEvent(new dom.window.Event('input'));root.querySelector('[data-stage=project]').click();assert.equal(buttons('编辑短剧信息').length,1);assert.equal(root.querySelector('.production-project-header').textContent.includes('编辑短剧信息'),false);click('编辑短剧信息');assert.equal(root.querySelector('dialog textarea'),null);const input=root.querySelector('dialog [name=title]');input.value='新标题';await root.querySelector('dialog form').onsubmit({preventDefault(){}});await tick();assert.equal(saved.kind,'basic_info');assert.equal(saved.expected_revision,0);assert.match(root.querySelector('.production-project-header h2').textContent,/新标题/);assert.equal(removed,0);click('删除短剧');assert.equal(removed,1);root.querySelector('[data-stage=clip_arrangement]').click();assert.equal(root.querySelector('.node-ui-opinion').value,'尊重原著，保留对白')
})


test('短剧编辑复用旧字段弹框，失败保留输入/自定义语言，取消和销毁清理遮罩',async t=>{
 const {root}=fixture(t);let p=createProjectDocument({id:'p_form',name:'旧标题',output_language:'fr'}),command,fail=true;projectNodeStates(p).project.product_revision=4
 const view=createProjectDocumentView(root,{project:p,save:async value=>{command=value;if(fail)throw new Error('版本冲突，请刷新');p={...p,basic_info:{...p.basic_info,...value.value}};return p}});t.after(()=>view.dispose());root.querySelector('[data-stage=project]').click();const edit=()=>[...root.querySelectorAll('button')].find(b=>b.textContent==='编辑短剧信息').click()
 edit();let dialog=root.querySelector('dialog');assert.ok(dialog.querySelector('form.create'));assert.equal(dialog.querySelector('textarea'),null);assert.equal(dialog.querySelector('[name=id]'),null);assert.equal(dialog.querySelector('[name=reference_episode_duration_seconds]'),null);assert.equal(dialog.querySelector('[name=output_language]'),null);dialog.querySelector('[name=title]').value='保留输入';dialog.querySelector('[name=aspect]').value='16:9';dialog.querySelector('[name=mode]').value='free';await dialog.querySelector('form').onsubmit({preventDefault(){}});assert.equal(dialog.open,true);assert.match(dialog.querySelector('[role=alert]').textContent,/版本冲突/);assert.equal(dialog.querySelector('[name=title]').value,'保留输入');assert.equal(command.expected_revision,4)
 fail=false;await dialog.querySelector('form').onsubmit({preventDefault(){}});assert.equal(root.querySelector('dialog'),null);assert.equal(p.basic_info.output_language,'fr');assert.equal(p.basic_info.id,'p_form');assert.equal(p.basic_info.creation_mode,'自由创作');assert.equal(p.basic_info.aspect_ratio,'16:9');assert.equal(root.querySelector('.panel-dialog-overlay'),null)
 edit();[...root.querySelectorAll('dialog button')].find(b=>b.textContent==='取消').click();assert.equal(root.querySelector('.panel-dialog-overlay'),null);edit();view.dispose();assert.equal(root.querySelectorAll('dialog,.panel-dialog-overlay').length,0)
})

test('添加短剧保持原创建弹框与导入字段，不要求填写JSON',async t=>{
 const {root}=fixture(t);let submitted;const dialog=projectDialog(root,async fields=>{submitted=fields},{maxScriptBytes:24*1024*1024});assert.ok(dialog.querySelector('form.create'));assert.equal(dialog.querySelector('textarea'),null);assert.equal(dialog.querySelector('#project-mode').value,'script');dialog.querySelector('#title').value='新增短剧';await dialog.querySelector('form').onsubmit({preventDefault(){}});assert.match(dialog.querySelector('[role=alert]').textContent,/导入或选择剧本/);assert.equal(submitted,undefined)
 const file=dialog.querySelector('input[type=file]');Object.defineProperty(file,'files',{value:[{name:'原稿.txt',size:12,text:async()=> '第一章：张飞进入营帐。'}],configurable:true});await file.onchange();dialog.querySelector('#aspect').value='16:9';await dialog.querySelector('form').onsubmit({preventDefault(){}});assert.equal(submitted.basic_info.name,'新增短剧');assert.equal(submitted.basic_info.aspect_ratio,'16:9');assert.equal(submitted.basic_info.original_script_filename,'原稿.txt');assert.equal(submitted.basic_info.original_script,'第一章：张飞进入营帐。');assert.equal(root.querySelectorAll('dialog,.panel-dialog-overlay').length,0)
})

test('编辑与添加共用创建表单，回填当前原稿且不读正文，换稿随资料一次提交',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_shared',name:'已有短剧',output_language:'fr'});p.source={current_revision_id:'src_old',revisions:[{id:'src_old',file_ref:'sources/old.txt',original_name:'旧稿.txt',character_count:10000000}]};let command;const requests=[]
 const view=createProjectDocumentView(root,{project:p,request:async path=>{requests.push(path);if(path==='library')return {assets:[{id:'script_one',category:'scripts',originalName:'素材新稿.txt'}]};if(path==='library/scripts/script_one')return {body:'新的完整原稿'};throw Error('不应读取旧原稿')},save:async value=>{command=value;return p}});t.after(()=>view.dispose());root.querySelector('[data-stage=project]').click();[...root.querySelectorAll('button')].find(b=>b.textContent==='编辑短剧信息').click();const dialog=root.querySelector('dialog');assert.ok(dialog.querySelector('form.create'));assert.equal(dialog.querySelector('[name=title]').value,'已有短剧');assert.match(dialog.querySelector('.script-selected').textContent,/旧稿.txt/);assert.equal(requests.length,0);assert.equal(dialog.querySelector('textarea'),null)
 await dialog.querySelector('.script-choose').onclick();const picker=dialog.querySelector('.script-picker');picker.value='script_one';await picker.onchange();dialog.querySelector('[name=title]').value='新资料';await dialog.querySelector('form').onsubmit({preventDefault(){}});assert.equal(command.kind,'basic_info');assert.equal(command.value.output_language,'fr');assert.equal(command.value.name,'新资料');assert.deepEqual(command.source,{text:'新的完整原稿',original_name:'素材新稿.txt'});assert.equal(command.expected_revision,0);assert.equal(root.querySelector('dialog'),null)
})

test('原稿页仅本地与素材库导入，库导入带版本；切换后迟到读取不提交',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_imports',name:'双入口'});let command,release,held=false;const state={documentStage:'project'};const view=createProjectDocumentView(root,{project:p,state,request:async path=>path==='library'?{assets:[{id:'script',category:'scripts',originalName:'素材.txt'}]}:held?new Promise(resolve=>{release=()=>resolve({body:'迟到原稿'})}):{body:'库原稿'},save:async value=>{command=value;return p}});t.after(()=>view.dispose());assert.equal([...root.querySelectorAll('button')].some(b=>b.textContent==='导入/修改原稿'),false);assert.equal(root.querySelector('textarea'),null)
 let choose=root.querySelector('.project-script-import .script-choose');assert.equal(choose.textContent,'素材库导入');assert.equal(root.querySelector('.project-script-import .script-import').textContent,'本地导入');await choose.onclick();let picker=root.querySelector('.script-picker');picker.value='script';await picker.onchange();assert.equal(command.kind,'import_script');assert.equal(command.originalName,'素材.txt');assert.equal(command.value,'库原稿');assert.equal(command.expected_revision,0)
 command=null;held=true;await root.querySelector('.script-choose').onclick();picker=root.querySelector('.script-picker');picker.value='script';const reading=picker.onchange();root.querySelector('[data-stage=clip_arrangement]').click();release();await reading;assert.equal(command,null)
})

test('活动任务冲突只属于触发节点，任务结束后轮询清理且未开始节点不受影响',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_conflict',name:'冲突清理'});projectNodeStates(p).clip_arrangement.status='confirmed';let poll,active={group:{id:'busy'},task:{node_type:'shot_design',metadata:{production:true}}}
 t.mock.method(globalThis,'setInterval',callback=>{poll=callback;return {}});t.mock.method(globalThis,'clearInterval',()=>{})
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'clip_arrangement'},request:async path=>{if(path==='project')return {project:p,active_execution:active};throw new Error('短剧已有执行任务')}});t.after(()=>view.dispose())
 const notice=()=>root.querySelector('.node-ui-failure'),generate=()=>[...root.querySelectorAll('button')].find(b=>/^(生成\/重新生成|执行本步骤)$/.test(b.textContent)).onclick()
 await generate();assert.equal(notice().textContent,'短剧已有执行任务');assert.match(root.querySelector('.node-data-tag').textContent,/已完成/)
 root.querySelector('[data-stage=script_adaptation]').click();assert.equal(notice().hidden,true);root.querySelector('[data-stage=clip_arrangement]').click();assert.equal(notice().textContent,'短剧已有执行任务')
 active=null;poll();await tick();assert.equal(notice().hidden,true);assert.match(root.querySelector('.node-data-tag').textContent,/已完成/);root.querySelector('[data-stage=script_adaptation]').click();assert.equal(notice().hidden,true)
})

test('冲突响应迟到但刷新已无活动任务时立即清理，不依赖partial状态',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_done',name:'已结束'});projectNodeStates(p).clip_arrangement.status='confirmed';let reads=0
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'clip_arrangement'},request:async path=>{if(path==='project'){reads++;return {project:p,active_execution:null}}throw new Error('短剧已有执行任务')}});t.after(()=>view.dispose())
 await [...root.querySelectorAll('button')].find(b=>/^(生成\/重新生成|执行本步骤)$/.test(b.textContent)).onclick();assert.equal(reads,1);assert.equal(root.querySelector('.node-ui-failure').hidden,true)
})

test('迟到执行错误归原节点，普通错误刷新不丢，重试成功后清理并保留真实历史失败',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_late',name:'迟到错误'});let reject,fail=true
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'clip_arrangement'},request:async path=>path==='project'?{project:p,active_execution:null}:fail?new Promise((_,no)=>{reject=no}):{group_id:'success'}});t.after(()=>view.dispose())
 const generate=()=>[...root.querySelectorAll('button')].find(b=>/^(生成\/重新生成|执行本步骤)$/.test(b.textContent)).onclick(),pending=generate();await tick();root.querySelector('[data-stage=script_adaptation]').click();reject(new Error('模型连接失败'));await pending;assert.equal(root.querySelector('.node-ui-failure').hidden,true)
 root.querySelector('[data-stage=clip_arrangement]').click();assert.equal(root.querySelector('.node-ui-failure').textContent,'模型连接失败');view.update(structuredClone(p));assert.equal(root.querySelector('.node-ui-failure').textContent,'模型连接失败')
 fail=false;await generate();assert.equal(root.querySelector('.node-ui-failure').hidden,true)
 const failed=structuredClone(p);view.update(failed,{executionStates:{clip_arrangement:{task_id:'failed',status:'failed',reason:'供应商返回真实失败'}}});assert.equal(root.querySelector('.node-ui-failure').textContent,'供应商返回真实失败')
})

test('仅真实执行中的当前节点显示加载圆环，结束隐藏受理提示并保留失败原因',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_spinner',name:'加载状态'});projectNodeStates(p).clip_arrangement.status='partial';projectNodeStates(p).clip_arrangement.reason='任务已受理';let poll,active={group:{id:'working'},task:{node_type:'clip_arrangement',metadata:{production:true}}}
 t.mock.method(globalThis,'setInterval',callback=>{poll=callback;return {}});t.mock.method(globalThis,'clearInterval',()=>{})
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'clip_arrangement'},sessionId:'session',request:async()=>({project:p,active_execution:active})});t.after(()=>view.dispose());await tick()
 const notice=()=>root.querySelector('.node-ui-failure');assert.equal(notice().getAttribute('aria-label'),'执行中');assert.equal(notice().getAttribute('aria-busy'),'true');assert.ok(notice().querySelector('.original-summary-loading'));assert.equal(notice().textContent,'');assert.equal(notice().hidden,false)
 root.querySelector('[data-stage=script_adaptation]').click();assert.equal(root.querySelector('.original-summary-loading'),null);assert.equal(notice().hidden,true);root.querySelector('[data-stage=clip_arrangement]').click();assert.ok(notice().querySelector('.original-summary-loading'))
 active=null;projectNodeStates(p).clip_arrangement.status='confirmed';poll();await tick();assert.equal(root.querySelector('.original-summary-loading'),null);assert.equal(notice().hidden,true);assert.equal(notice().hasAttribute('aria-busy'),false)
 view.update(p,{executionStates:{clip_arrangement:{task_id:'failed',status:'failed',reason:'审核未通过'}}});assert.equal(notice().textContent,'审核未通过');assert.equal(notice().hidden,false)
})

test('旧原著解析选择回到改编规划，移除入口且保留后台解析产物',t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_legacy_stage',name:'旧选择'}),state={documentStage:'source_analysis'}
 p.source_analysis.chapters=[{id:'chapter',sequence:1,title:'原稿',body:'完整正文',summary:''}]
 const before=JSON.stringify(p),view=createProjectDocumentView(root,{project:p,state});t.after(()=>view.dispose())
 assert.equal(state.documentStage,'script_adaptation')
 assert.equal(root.querySelector('[aria-selected=true]').dataset.stage,'script_adaptation')
 assert.equal(root.querySelector('[data-stage=source_analysis]'),null)
 assert.equal(root.querySelector('.production-project-nav').children.length,1)
 assert.equal(root.querySelector('.production-project-nav').firstElementChild.dataset.stage,'project')
 assert.equal(JSON.stringify(p),before)
})
test('隐藏解析的完成和失败不计入制作进度，原稿入口继续可用',t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_hidden_stage',name:'隐藏阶段'})
 projectNodeStates(p).source_analysis.status='confirmed'
 const view=createProjectDocumentView(root,{project:p,executionStates:{source_analysis:{status:'failed',reason:'后台解析失败'}}});t.after(()=>view.dispose())
 assert.equal(root.querySelector('.production-progress').textContent,'已完成 0 / 9')
 assert.equal(root.querySelector('[data-stage=source_analysis]'),null)
 root.querySelector('[data-stage=project]').click()
 assert.ok(root.querySelector('.project-script-import'))
 assert.ok([...root.querySelectorAll('button')].some(b=>b.textContent==='编辑短剧信息'))
})
test('分片编排展示程序执行按钮，隐藏AI规则和修订，保留人工编辑及历史',t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_program_ui',name:'程序原文'});projectNodeStates(p).clip_arrangement.product_revision=1
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'clip_arrangement'},request:async()=>({})});t.after(()=>view.dispose());const labels=[...root.querySelectorAll('button')].map(b=>b.textContent);assert.ok(labels.includes('执行本步骤'));assert.ok(labels.includes('人工编辑产物'));assert.ok(labels.includes('任务历史'));for(const text of ['查看规则','编辑补充规则','生成/重新生成','按意见修改现有产物'])assert.equal(labels.includes(text),false)
})

test('故事定稿卡直接展示分页后的完整正文与换行，隐藏路径并可编辑保存',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_story',name:'正文展示'}),text='甲：出发。\n'+ '完整剧情。'.repeat(4000)+'\n<script>仅作为剧本文字</script>\n故事结束。',requests=[]
 p.script_adaptation.data={title:'完整剧本',chapters:[{id:'chapter_one',title:'开场',scenes:[{scene_number:1,location:'营帐',time:'日',interior_exterior:'内景',body:'artifacts/story.txt'}]}]}
 let command
 const request=async path=>{const url=new URL(path,'http://test/');requests.push(url);const start=Number(url.searchParams.get('start')),end=Number(url.searchParams.get('end'));return {body:text.slice(start,end),characters:text.length,end:Math.min(end,text.length)}}
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'script_adaptation'},request,save:async value=>{command=value;return p}});t.after(()=>view.dispose())
 await tick();assert.equal(root.querySelector('.production-section .production-text').textContent,text);assert.equal(requests.length,2)
 assert.doesNotMatch(root.textContent,/artifacts\/|body|continuity_ref/);assert.equal(root.querySelector('.production-section script'),null)
 const before=requests.length;view.update(p);await tick();assert.equal(requests.length,before,'相同不可变正文不重复请求')
 assert.equal(root.querySelector('.production-scene-title').textContent,'第1场');assert.equal(root.querySelector('.production-scene-fields').textContent,'地点：营帐　时间：日　内外景：内景');assert.doesNotMatch(root.textContent,/第几场/)
 const edit=[...root.querySelectorAll('button')].find(b=>b.textContent==='编辑本场正文');edit.click();await tick();assert.equal(root.querySelector('dialog textarea').value,text)
 root.querySelector('dialog textarea').value='修改后的完整正文';await [...root.querySelectorAll('dialog button')].find(b=>b.textContent==='保存').onclick()
 assert.equal(command.kind,'artifact_text');assert.equal(command.ref,'artifacts/story.txt');assert.equal(command.value,'修改后的完整正文')
 await tick();[...root.querySelectorAll('button')].find(b=>b.textContent==='修改场景信息').click();await tick()
 const select=root.querySelector('dialog select');assert.deepEqual([...select.options].map(o=>o.value),['内景','外景']);select.value='外景'
 await [...root.querySelectorAll('dialog button')].find(b=>b.textContent==='保存').onclick()
 assert.equal(command.kind,'product');assert.deepEqual(command.value.chapters[0].scenes[0],{scene_number:1,location:'营帐',time:'日',interior_exterior:'外景',body:'artifacts/story.txt'})
})

test('故事正文更新引用后显示新文字，迟到的旧请求不覆盖当前卡片',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_story',name:'实时更新'})
 p.script_adaptation.data={title:'完整剧本',chapters:[{id:'chapter_one',title:'开场',scenes:[{scene_number:1,location:'营帐',time:'日',interior_exterior:'内景',body:'artifacts/old.txt'}]}]}
 let oldResponse
 const request=async path=>new URL(path,'http://test/').searchParams.get('ref')==='artifacts/old.txt'?await new Promise(resolve=>{oldResponse=resolve}):{body:'新改编正文\n新结局',characters:10}
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'script_adaptation'},request});t.after(()=>view.dispose())
 const next=structuredClone(p);next.script_adaptation.data.chapters[0].scenes[0].body='artifacts/new.txt';view.update(next);await tick();assert.match(root.textContent,/新改编正文\n新结局/)
 oldResponse({body:'旧正文',characters:3});await tick();assert.doesNotMatch(root.textContent,/旧正文/);assert.match(root.textContent,/新结局/)
})

test('故事正文读取失败可直接重试，不暴露底层路径',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_story',name:'失败重试'});let attempts=0
 p.script_adaptation.data={title:'完整剧本',chapters:[{id:'chapter_one',title:'开场',scenes:[{scene_number:1,location:'营帐',time:'日',interior_exterior:'内景',body:'artifacts/story.txt'}]}]}
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'script_adaptation'},request:async()=>{if(!attempts++)throw new Error('ENOENT /private/storage/artifacts/story.txt');return {body:'重试取得的完整正文',characters:10}}});t.after(()=>view.dispose())
 await tick();assert.match(root.textContent,/正文加载失败/);assert.doesNotMatch(root.textContent,/private\/|artifacts\//)
 const retry=[...root.querySelectorAll('button')].find(b=>b.textContent==='重试加载正文');await retry.onclick();assert.match(root.textContent,/重试取得的完整正文/);assert.doesNotMatch(root.textContent,/正文加载失败/)
})

function shotListProject(){
 const p=createProjectDocument({id:'p_shot_list',name:'分镜列表'})
 p.script_adaptation.data={title:'准备出发与平原集结',chapters:[{id:'chapter_one',title:'开场',scenes:[{scene_number:1,location:'营帐',time:'日',interior_exterior:'内景',body:'artifacts/script.txt'}]}]}
 const asset=(id,name)=>({id,name,description:'用于故事的稳定定义',image_ids:[],selected_image_id:null})
 p.asset_library.characters=[{...asset('character_private','巴比堪'),voice_profile:{description:'低沉',reference_audio_ref:null,revision:0}}]
 p.asset_library.scenes=[{...asset('scene_private_one','炮旁准备区'),layout:'开阔',entrances:'栅门',landmarks:'炮口'},{...asset('scene_private_two','发射地平原与临时观礼城'),layout:'平原',entrances:'道路',landmarks:'观礼台'}]
 const shot=(sequence,segment,scene)=>({id:'shot_private_'+sequence,sequence,revision:1,script_revision:1,scene_id:scene,characters:[{character_id:'character_private',look_id:null,opening_state:'站在场中'}],props:[],reference_images:[],beats:[{id:'beat_private_'+sequence,duration_seconds:6,action:'巴比堪走向炮口。',camera:'缓慢推进的近景',scene_changes:'人群退开',effects:'扬尘',dialogues:[{id:'line_private_'+sequence,speaker_id:'character_private',text:'准备出发！',delivery:{emotion:'坚定',volume:'低',pace:'平稳',breath:'均匀'}}],soundscape:'风声',music:'低弦乐'}]})
 p.shot_design.shots=[shot(2,'seg_private_two','scene_private_two'),shot(1,'seg_private_one','scene_private_one')]
 return p
}

test('文字分镜按故事段及镜头排序，直接展示声画和人物名称且不混入素材需求',t=>{
 const {root}=fixture(t),p=shotListProject(),before=JSON.stringify(p),view=createProjectDocumentView(root,{project:p,state:{documentStage:'shot_design'}});t.after(()=>view.dispose())
 const groups=[...root.querySelectorAll('.production-shot-group')]
 assert.equal(groups.length,1)
 assert.match(root.querySelector('.production-shot-summary').textContent,/完整剧本 · 2 个镜头 · 预计 12 秒/)
 const cards=[...groups[0].querySelectorAll('.production-shot-card')];assert.match(cards[0].textContent,/镜头 01 · 炮旁准备区/);assert.match(cards[1].textContent,/镜头 02 · 发射地平原与临时观礼城/)
 for(const text of ['巴比堪','准备出发！','缓慢推进的近景','风声','低弦乐','情绪：坚定'])assert.ok(root.textContent.includes(text))
 assert.doesNotMatch(root.textContent,/req_private|scene_private|shot_private|character_private|beat_private|line_private|revision|target_id|pending|artifacts\//)
 assert.equal(root.querySelectorAll('.production-shot-card').length,2);assert.equal(root.querySelectorAll('.production-asset-status').length,0);assert.equal(JSON.stringify(p),before,'展示不修改数据排序或内容')
})

test('分镜列表可按名称编辑场景、开场状态、节拍和对白，保存保留稳定ID及版本检查',async t=>{
 const {root}=fixture(t);let p=shotListProject(),command
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'shot_design'},save:async value=>{command=value;p=editProjectProduct(p,value.stage,value.value,{expectedRevision:value.expected_revision});return p}});t.after(()=>view.dispose())
 const click=label=>[...root.querySelectorAll('button')].find(b=>b.textContent===label).click()
 const save=async()=>[...root.querySelectorAll('dialog button')].find(b=>b.textContent==='保存').onclick()
 click('编辑镜头');const select=root.querySelector('dialog [aria-label=场景]');assert.equal(select.tagName,'SELECT');assert.match(select.textContent,/炮旁准备区/);select.value='scene_private_two';root.querySelector('dialog [aria-label="人物 1（巴比堪）开场状态"]').value='转向观礼台';await save()
 assert.equal(command.expected_revision,0);assert.equal(command.value.shots.find(s=>s.sequence===1).scene_id,'scene_private_two');assert.equal(command.value.shots.find(s=>s.sequence===1).characters[0].opening_state,'转向观礼台')
 click('编辑动作与声画');root.querySelector('dialog [aria-label=动作]').value='巴比堪停步，望向观礼台。';root.querySelector('dialog [aria-label="时长（秒）"]').value='8';await save()
 assert.equal(command.expected_revision,1);const beat=command.value.shots.find(s=>s.sequence===1).beats[0];assert.equal(beat.id,'beat_private_1');assert.equal(beat.duration_seconds,8);assert.equal(beat.action,'巴比堪停步，望向观礼台。')
 click('编辑对白');root.querySelector('dialog [aria-label=对白原文]').value='我们准备好了。';root.querySelector('dialog [aria-label=情绪]').value='平静';await save()
 assert.equal(command.expected_revision,2);const line=command.value.shots.find(s=>s.sequence===1).beats[0].dialogues[0];assert.equal(line.id,'line_private_1');assert.equal(line.text,'我们准备好了。');assert.equal(line.delivery.emotion,'平静')
})

test('素材准备按类型展示用途和中文状态，图片占位与生成导入入口保持可用',async t=>{
 const {root}=fixture(t),p=shotListProject();let submitted
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_preparation'},request:async(path,options)=>{if(path.startsWith('production/')){submitted=JSON.parse(options.body);return {group_id:'group_test'}}return {project:p}}});t.after(()=>view.dispose())
 assert.deepEqual([...root.querySelectorAll('.production-asset-group')].map(g=>g.dataset.assetKind),['characters','scenes','clothing','props'])
 const scenes=[...root.querySelectorAll('[data-asset-kind=scenes] .asset-work-card')]
 assert.match(scenes[0].textContent,/场景图 · 待生成/);assert.match(scenes[0].textContent,/用于：镜头 01/);assert.match(scenes[1].textContent,/场景图 · 待生成/);assert.match(scenes[1].textContent,/用于：镜头 02/);assert.match(scenes[1].textContent,/暂无图片/)
 assert.doesNotMatch(root.textContent,/req_private|target_id|shot_private|pending|strategy/)
 assert.ok([...scenes[1].querySelectorAll('button')].some(b=>b.textContent==='导入并选用图片'));[...scenes[1].querySelectorAll('button')].find(b=>b.textContent==='AI生成此素材').click();await tick();assert.equal(submitted.target_id,'scene_private_two')
 const next=structuredClone(p);next.asset_library.scenes[1].image_ids=['img_selected'];next.asset_library.scenes[1].selected_image_id='img_selected';view.update(next)
 const selected=root.querySelector('[data-asset-id=scene_private_two]');assert.match(selected.textContent,/场景图 · 已选用/);assert.equal(selected.querySelector('img').alt,'发射地平原与临时观礼城候选');assert.doesNotMatch(selected.textContent,/暂无图片/)
})

test('素材卡片显示出图任务的真实状态：生成中、排队中、生成失败及原因',async t=>{
 const {root}=fixture(t),p=shotListProject();p.asset_library.characters[0].image_ids=['img_old']
 const states={scene_private_one:{status:'running'},scene_private_two:{status:'queued'},character_private:{status:'failed',reason:'图片服务超时'}}
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_preparation'},sessionId:'session',request:async()=>({project:p,execution_states:{},asset_image_states:states})});t.after(()=>view.dispose());await tick();await tick()
 const card=id=>root.querySelector(`[data-asset-id=${id}]`)
 assert.match(card('scene_private_one').textContent,/场景图 · 生成中/);assert.equal(card('scene_private_one').querySelector('.production-asset-status').dataset.generation,'running')
 assert.match(card('scene_private_two').textContent,/场景图 · 排队中/)
 assert.match(card('character_private').textContent,/人物图 · 待选图 · 上次生成失败/);assert.match(card('character_private').querySelector('.production-asset-failure').textContent,/失败原因：图片服务超时/)
})

test('素材面板说明本步骤可选；图片按旧描述生成时卡片提示可能需要重出',t=>{
 const {root}=fixture(t),p=shotListProject(),scene=p.asset_library.scenes[0];scene.image_ids=['img_scene'];scene.selected_image_id='img_scene'
 p.image_basis.items=[{image_id:'img_scene',definition:'旧描述'}]
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_preparation'}});t.after(()=>view.dispose())
 assert.match(root.querySelector('.production-asset-optional').textContent,/本步骤可选：没有图片的镜头按文生视频生成/)
 assert.match(root.querySelector('[data-asset-id=scene_private_one] .production-asset-outdated').textContent,/资产描述已修改/)
 assert.equal(root.querySelector('[data-asset-id=scene_private_two] .production-asset-outdated'),null)
})

test('人物造型紧跟所属人物展示并写明服装道具，人物卡片可一键生成基础图和全部造型',async t=>{
 const {root}=fixture(t),p=shotListProject();let submitted
 const asset=(id,name)=>({id,name,description:name,image_ids:[],selected_image_id:null})
 p.asset_library.clothing=[{...asset('cloth_a','官服'),group_key:''},{...asset('cloth_b','便服'),group_key:''}];p.asset_library.props=[asset('prop_a','手杖')]
 p.asset_library.character_looks=[{...asset('look_a','上朝'),character_id:'character_private',clothing_ids:['cloth_a'],prop_ids:['prop_a'],hair_and_makeup:''},{...asset('look_b','居家'),character_id:'character_private',clothing_ids:['cloth_b'],prop_ids:[],hair_and_makeup:''}]
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_preparation'},request:async(path,options)=>{if(path.startsWith('production/')){submitted=JSON.parse(options.body);return {group_id:'group_test'}}return {project:p}}});t.after(()=>view.dispose())
 const cards=[...root.querySelectorAll('[data-asset-kind=characters] .asset-work-card')]
 assert.deepEqual(cards.map(card=>[card.dataset.assetKind,card.dataset.assetId]),[['characters','character_private'],['character_looks','look_a'],['character_looks','look_b']])
 assert.match(cards[1].textContent,/造型：上朝/);assert.match(cards[1].querySelector('.production-look-parts').textContent,/所属人物：巴比堪；服装：官服；道具：手杖/);assert.match(cards[2].querySelector('.production-look-parts').textContent,/服装：便服$/)
 const lines=[...cards[0].querySelectorAll('.production-character-look-line')];assert.deepEqual(lines.map(line=>line.textContent),['造型1：上朝，上朝；服装：官服（cloth_a）；道具：手杖（prop_a）','造型2：居家，居家；服装：便服（cloth_b）']);assert.deepEqual(lines.map(line=>line.dataset.lookId),['look_a','look_b'])
 assert.equal(cards[0].children[1].textContent,'用于故事的稳定定义');assert.equal(cards[0].children[2],lines[0],'造型行紧跟在人物描述下方');assert.doesNotMatch(cards[0].textContent,/共 2 套造型/);assert.equal(cards[1].querySelector('.production-character-look-line'),null)
const gallery=cards[0].querySelector('.production-look-gallery');assert.equal(gallery.querySelector('h5').textContent,'巴比堪·造型图（2 套）')
 assert.deepEqual([...gallery.querySelectorAll('.production-look-row > figure')].map(f=>[f.dataset.lookId,f.querySelector('figcaption').textContent,!!f.querySelector('img')]),[['look_a','造型1：上朝',false],['look_b','造型2：居家',false]])
 assert.equal(cards[1].querySelector('.production-look-gallery'),null)
assert.ok([...cards[0].querySelectorAll('button')].some(b=>b.textContent==='AI生成基础图'))
 ;[...cards[0].querySelectorAll('button')].find(b=>b.textContent==='AI生成基础图和全部造型（3 张）').click();await tick()
 assert.equal(submitted.character_id,'character_private');assert.equal(submitted.regenerate,false);assert.equal(submitted.target_id,undefined)
 const single=structuredClone(p);single.asset_library.character_looks.pop();view.update(single)
 const buttons=[...root.querySelectorAll('[data-asset-id=character_private] button')].map(b=>b.textContent);assert.ok(buttons.includes('AI生成造型图（1 张）'));assert.ok(!buttons.some(text=>/基础图和全部造型/.test(text)))
})

test('素材候选点击放大、Escape关闭且不选图，切换步骤清理预览遮罩',async t=>{
 const {dom,root}=fixture(t),p=shotListProject();let commands=0
 p.asset_library.scenes[0].image_ids=['img_big']
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_preparation'},save:async()=>{commands++;return p}});t.after(()=>view.dispose())
 const preview=root.querySelector('[data-asset-id=scene_private_one] .production-image-thumbnail');assert.equal(preview.tagName,'BUTTON');assert.match(preview.getAttribute('aria-label'),/放大查看/);preview.click();await tick()
 const dialog=root.querySelector('.production-image-preview');assert.ok(dialog.open);assert.match(dialog.querySelector('img').src,/\/api\/drama\/images\/img_big$/);assert.equal(dialog.querySelector('img').alt,'炮旁准备区候选');assert.equal(dialog.querySelector('a').target,'_blank');assert.equal(commands,0)
 dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(root.querySelector('.production-image-preview'),null);assert.equal(root.querySelector('.panel-dialog-overlay'),null)
 preview.click();await tick();[...root.querySelectorAll('.production-image-preview button')].find(b=>b.textContent==='关闭').click();assert.equal(root.querySelector('.production-image-preview'),null)
 preview.click();await tick();root.querySelector('[data-stage=shot_design]').click();assert.equal(root.querySelector('.production-image-preview'),null);assert.equal(root.querySelector('.panel-dialog-overlay'),null);assert.equal(commands,0)
})

test('选图库支持嵌套大图预览，关闭预览保留图库，只有选用按钮修改素材',async t=>{
 const {dom,root}=fixture(t),p=shotListProject();let command
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_preparation'},request:async()=>({total:1,items:[{id:'img_library',url:'/api/drama/images/img_library'}]}),save:async value=>{command=value;return p}});t.after(()=>view.dispose())
 const card=root.querySelector('[data-asset-id=scene_private_one]');[...card.querySelectorAll('button')].find(b=>b.textContent==='从图片库选用').click();await tick()
 const gallery=root.querySelector('.production-gallery');gallery.querySelector('.production-image-thumbnail').click();await tick();assert.equal(root.querySelectorAll('.panel-dialog-overlay').length,2);assert.equal(command,undefined)
 dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(root.querySelector('.production-image-preview'),null);assert.ok(gallery.open);assert.equal(root.querySelectorAll('.panel-dialog-overlay').length,1)
 await [...gallery.querySelectorAll('button')].find(b=>b.textContent==='选用此图').onclick();assert.equal(command.kind,'image_select');assert.equal(command.target_id,'scene_private_one');assert.equal(command.image_id,'img_library');assert.equal(root.querySelector('.production-gallery'),null);assert.equal(root.querySelector('.panel-dialog-overlay'),null)
})

test('素材图片生成成功的阶段直接显示已通过，不再提供人工审核确认入口',t=>{
 const {root}=fixture(t),p=shotListProject();projectNodeStates(p).asset_preparation.status='confirmed';projectNodeStates(p).asset_preparation.reason='素材图片已准备完成'
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_preparation'}});t.after(()=>view.dispose())
 assert.equal(root.querySelector('.production-section .node-data-tag').textContent,'已通过');assert.equal(root.querySelector('[data-stage=asset_preparation]').dataset.tone,'complete')
 assert.equal([...root.querySelectorAll('button')].some(button=>button.textContent==='人工检查确认'),false)
 root.querySelector('[data-stage=script_adaptation]').click();assert.equal([...root.querySelectorAll('button')].some(button=>button.textContent==='人工检查确认'),false,'剧本改编只由审核确认')
 root.querySelector('[data-stage=shot_design]').click();assert.equal([...root.querySelectorAll('button')].some(button=>button.textContent==='人工检查确认'),false,'分镜只由审核确认');assert.ok([...root.querySelectorAll('button')].some(button=>button.textContent==='审核分镜'),'分镜提供独立审核入口')
 root.querySelector('[data-stage=clip_arrangement]').click();assert.ok([...root.querySelectorAll('button')].some(button=>button.textContent==='人工检查确认'),'其他阶段确认入口保持原样')
})

test('资产设定按人物/服装/道具/场景分tab展示，键盘切换且保留所选，不提供人工检查确认',t=>{
 const {dom,root}=fixture(t),p=createProjectDocument({id:'p_asset_tabs',name:'资产分组'}),state={documentStage:'asset_design'}
 const item=(id,name)=>({id,name,description:name+'描述',image_ids:[],selected_image_id:null})
 p.asset_library.characters=[{...item('c1','武松'),voice_profile:{description:'低沉',reference_audio_ref:null,revision:0}},{...item('c2','潘金莲'),voice_profile:{description:'柔和',reference_audio_ref:null,revision:0}}]
 p.asset_library.props=[item('p1','哨棒')];p.asset_library.scenes=[{...item('s1','武家堂屋'),layout:'',entrances:'',landmarks:''}]
 projectNodeStates(p).asset_design.status='confirmed';projectNodeStates(p).asset_design.product_revision=1
 const view=createProjectDocumentView(root,{project:p,state,request:async()=>({})});t.after(()=>view.dispose())
 const tabs=()=>[...root.querySelectorAll('.production-asset-tabs [role=tab]')],titles=()=>[...root.querySelectorAll('.production-card h4')].map(node=>node.textContent)
 assert.deepEqual(tabs().map(tab=>tab.textContent),['人物（2）','服装 / 群像（0）','道具（1）','场景（1）'])
 assert.equal(root.querySelector('.production-asset-tabs [aria-selected=true]').dataset.assetKind,'characters');assert.deepEqual(titles(),['武松','潘金莲'])
 tabs()[3].click();assert.deepEqual(titles(),['武家堂屋']);assert.equal(state.assetDesignKind,'scenes')
 root.querySelector('.production-asset-tabs [aria-selected=true]').dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))
 assert.equal(state.assetDesignKind,'characters');assert.equal(dom.window.document.activeElement.dataset.assetKind,'characters')
 tabs()[1].click();assert.deepEqual(titles(),[]);assert.match(root.querySelector('.production-empty').textContent,/暂无服装 \/ 群像设定/)
 const grouped=structuredClone(p);grouped.asset_library.clothing=[{...item('w1','皂布衫'),group_key:'武松'},{...item('w2','宗门道袍'),group_key:'青云宗弟子'},{...item('w3','蓑衣'),group_key:''},{...item('w4','宗门礼服'),group_key:'青云宗弟子'}]
 view.update(grouped);assert.equal(tabs()[1].textContent,'服装 / 群像（4）')
 assert.deepEqual([...root.querySelectorAll('.production-asset-group-title,.production-card h4')].map(node=>node.textContent),['武松','皂布衫','青云宗弟子','宗门道袍','宗门礼服','通用服装','蓑衣'])
 view.update(structuredClone(p));assert.equal(root.querySelector('.production-asset-tabs [aria-selected=true]').dataset.assetKind,'clothing')
 assert.equal([...root.querySelectorAll('button')].some(b=>b.textContent==='人工检查确认'),false)
})

test('人物造型图一排：选用图优先，否则取最新候选并标注张数',async t=>{
 const {root}=fixture(t),p=shotListProject()
 const asset=(id,name,image_ids=[],selected_image_id=null)=>({id,name,description:name,image_ids,selected_image_id,character_id:'character_private',clothing_ids:[],prop_ids:[],hair_and_makeup:''})
 p.asset_library.character_looks=[asset('look_a','上朝',['img_1','img_2']),asset('look_b','居家',['img_3','img_4'],'img_3')]
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_preparation'}});t.after(()=>view.dispose())
 const figures=[...root.querySelectorAll('[data-asset-id=character_private] .production-look-figure')]
 assert.deepEqual(figures.map(f=>[f.querySelector('img').getAttribute('src').match(/img_\d/)[0],f.querySelector('figcaption').textContent]),[['img_2','造型1：上朝（2 张候选）'],['img_3','造型2：居家']])
})

test('素材候选图与人物造型图一排的图片右上角有删除图标，发送 image_remove',async t=>{
 const {root}=fixture(t),p=shotListProject(),sent=[]
 p.asset_library.character_looks=[{id:'look_a',name:'上朝',description:'上朝',image_ids:['img_1','img_2'],selected_image_id:'img_1',character_id:'character_private',clothing_ids:[],prop_ids:[],hair_and_makeup:''}]
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_preparation'},save:async value=>{sent.push(value);return p}});t.after(()=>view.dispose())
 const look=root.querySelector('[data-asset-id=look_a]'),removes=[...look.querySelectorAll('.production-image-strip .production-image-remove')]
 assert.deepEqual(removes.map(b=>[b.getAttribute('aria-label'),b.parentElement.className,!!b.querySelector('svg'),b.previousElementSibling.className]),[['删除图片','production-image-frame',true,'production-image-thumbnail'],['删除图片','production-image-frame',true,'production-image-thumbnail']])
 await removes[1].onclick();assert.deepEqual(sent.at(-1),{kind:'image_remove',stage:'asset_preparation',target_id:'look_a',image_id:'img_2'})
 await root.querySelector('[data-asset-id=character_private] .production-look-figure .production-image-remove').onclick();assert.deepEqual(sent.at(-1),{kind:'image_remove',stage:'asset_preparation',target_id:'look_a',image_id:'img_1'})
})
