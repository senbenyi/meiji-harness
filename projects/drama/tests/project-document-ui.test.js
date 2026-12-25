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
// 剧集制作下的步骤是分集tab里的子tab：先进入“剧集制作”分类，再点对应步骤。
function openStep(root,stage){if(!root.querySelector(`.production-episode-steps [data-stage=${stage}]`))root.querySelector('[data-group=episodes]').click();root.querySelector(`.production-episode-steps [data-stage=${stage}]`).click()}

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
test('左侧三个一级分类（参考图并入资产设定），剧集制作下是分集tab和步骤子tab，键盘切换与内容对应',async t=>{
 const {dom,root}=fixture(t),p=createProjectDocument({id:'p_ui',name:'新流程'}),view=createProjectDocumentView(root,{project:p,save:async()=>p,request:async()=>({body:''})});t.after(()=>view.dispose())
 const design=JSON.parse(await readFile(new URL('../docs/data/a_drama_detail.json',import.meta.url),'utf8'))
 const tabs=()=>[...root.querySelectorAll('.production-step-nav [role=tab]')],steps=()=>[...root.querySelectorAll('.production-episode-steps [role=tab]')],selected=()=>root.querySelector('.production-step-nav [aria-selected=true]')
 assert.equal(root.querySelector('[role=tablist]').getAttribute('aria-orientation'),'vertical')
 assert.deepEqual(tabs().map(tab=>tab.dataset.group),['script_adaptation','asset_design','episodes'])
 assert.deepEqual(tabs().map(tab=>tab.querySelector('.production-step-title').textContent),['1. 剧本改编','2. 资产设定','3. 剧集制作'])
 assert.equal(root.querySelector('[data-stage=reference_binding]'),null)
 assert.equal(selected().dataset.stage,'script_adaptation');assert.equal(steps().length,0)
 assert.equal(root.querySelector('.production-workflow-heading span').textContent,'3 个分类')
 assert.deepEqual([...root.querySelector('.production-workflow').children].slice(0,3).map(node=>node.className),['production-project-nav-title','production-project-nav','production-workflow-heading'])
 for(const id of ['script_adaptation','asset_design']){
  root.querySelector(`[data-group=${id}]`).click()
  assert.equal(root.querySelector('.production-section').dataset.nodeType,id);assert.equal(root.querySelector('[role=tabpanel]').getAttribute('aria-labelledby'),'group-'+id)
  assert.ok([...root.querySelectorAll('button')].some(b=>b.textContent===(id==='script_adaptation'?'人工创建剧本':'人工编辑产物')))
 }
 assert.equal(root.querySelector('.production-section h3').textContent,'资产设定');assert.equal(root.querySelector('.production-reference-ops'),null,'资产设定不再出现参考图生成区');assert.equal([...root.querySelectorAll('button')].some(b=>b.textContent==='生成缺少的参考图'),false);assert.ok([...root.querySelectorAll('button')].some(b=>b.textContent==='生图规则'))
 root.querySelector('[data-group=episodes]').click()
 assert.deepEqual(steps().map(tab=>tab.textContent),['分镜','分片编排','视频提示词','视频生成','分集导出'])
 assert.deepEqual([...new Set([...tabs().map(tab=>tab.dataset.node).filter(Boolean),...steps().map(tab=>tab.dataset.node),'asset_preparation'])].sort(),Object.keys(design.data).filter(key=>key!=='video_editing').sort(),'视频剪辑已去掉')
 assert.match(root.querySelector('.production-episode-empty').textContent,/还没有剧本/);assert.equal(root.querySelector('.production-episode-tabs'),null)
 for(const tab of steps().map(tab=>tab.dataset.stage)){
  root.querySelector(`.production-episode-steps [data-stage=${tab}]`).click()
  assert.equal(root.querySelector('.production-section').dataset.nodeType,tab);assert.equal(root.querySelector('[role=tabpanel]').getAttribute('aria-labelledby'),'step-'+tab)
  assert.equal(root.querySelector('.production-episode-steps [aria-selected=true]').dataset.stage,tab)
 }
 const stepKey=value=>root.querySelector('.production-episode-steps [aria-selected=true]').dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:value,bubbles:true}))
 stepKey('Home');assert.equal(root.querySelector('.production-section').dataset.nodeType,'shot_design');assert.equal(root.querySelector('.production-section h3').textContent,'分镜')
 stepKey('ArrowRight');assert.equal(root.querySelector('.production-section').dataset.nodeType,'clip_arrangement')
 const key=value=>selected().dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:value,bubbles:true}))
 key('Home');assert.equal(selected().dataset.group,'script_adaptation')
 key('ArrowDown');assert.equal(selected().dataset.group,'asset_design')
 key('ArrowDown');assert.equal(selected().dataset.group,'episodes');assert.equal(root.querySelector('.production-section').dataset.nodeType,'clip_arrangement','回到剧集制作时停在上次的步骤')
 key('End');assert.equal(selected().dataset.group,'episodes')
 key('ArrowDown');assert.equal(selected().dataset.group,'script_adaptation')
 key('ArrowUp');assert.equal(selected().dataset.group,'episodes')
 assert.equal(document.activeElement,selected())
 root.querySelector('[data-stage=project]').click()
 assert.equal(selected(),null);assert.equal(root.querySelectorAll('[role=tab][tabindex="0"]').length,1)
 assert.equal(root.querySelector('[data-stage=project]').getAttribute('aria-pressed'),'true')
 assert.ok(root.querySelector('.project-script-import'))
})
test('文档剪辑导出节点映射原运行功能，未知选择回到首个tab',t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_alias',name:'节点映射'})
 for(const [key,id,title]of [['video_editing','script_adaptation','剧本改编'],['editing','script_adaptation','剧本改编'],['video_delivery','delivery','分集导出'],['reference_binding','script_adaptation','剧本改编'],['unknown','script_adaptation','剧本改编']]){
  const state={documentStage:key},view=createProjectDocumentView(root,{project:p,state})
  assert.equal(state.documentStage,id);assert.ok(root.querySelector(`[aria-selected=true][data-stage=${id}]`))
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
 for(const stage of ['script_adaptation','shot_design','video_prompt','video_render']){
  const media=createProjectDocumentView(root,{project:p,state:{documentStage:stage},request:async()=>({book:confirmedSettings(stage+'生成规则',stage+'审核规则').book,output_format:{internal:'不应显示的模型结构'}})});
  [...root.querySelectorAll('button')].find(b=>b.textContent==='规则管理').click();await tick();
  assert.equal(root.querySelector('textarea').value,'1. '+stage+'生成规则');assert.equal(root.querySelectorAll('[role=tab]').length,2);assert.doesNotMatch(root.textContent,/不应显示的模型结构|返回结构/);
  media.dispose();
 }
 const image=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_design'},request:async path=>{assert.equal(path,'production-rules?stage=asset_preparation');return {book:confirmedSettings('出图生成规则','不应显示的审核规则').book}}});
 [...root.querySelectorAll('button')].find(b=>b.textContent==='生图规则').click();await tick();
 assert.equal(root.querySelector('textarea').value,'1. 出图生成规则');assert.equal(root.querySelectorAll('[role=tab]').length,0);assert.doesNotMatch(root.textContent,/审核规则|不应显示的审核规则/);
 image.dispose();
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
 assert.equal(tab('project').dataset.tone,'complete');assert.equal(tab('script_adaptation').dataset.tone,'error');assert.equal(root.querySelector('[data-group=episodes]').dataset.tone,'error');openStep(root,'clip_arrangement');assert.equal(tab('clip_arrangement').dataset.tone,'error');assert.match(tab('shot_design').getAttribute('aria-label'),/已停止/);tab('script_adaptation').click();assert.match(root.querySelector('.production-progress').textContent,/0 \/ 8/);assert.equal(root.querySelector('.production-section').dataset.tone,'error');assert.match(root.querySelector('[role=status]').textContent,/模型连接失败/)
 const next=structuredClone(p);projectNodeStates(next).script_adaptation.status='confirmed';executionStates.script_adaptation.status='completed';view.update(next,{executionStates});assert.equal(tab('script_adaptation').dataset.tone,'complete');assert.match(root.querySelector('.production-section .node-data-tag').textContent,/已完成/);assert.match(root.querySelector('.production-progress').textContent,/1 \/ 8/)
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
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'clip_arrangement'},sessionId:'session',request:async()=>({project:p,execution_states,active_execution:{group:{id:'active'},task:{node_type:'clip_arrangement',metadata:{production:true}}}})});t.after(()=>view.dispose());await tick();const tab=root.querySelector('[data-stage=clip_arrangement]');assert.equal(tab.dataset.running,'true');assert.equal(tab.dataset.tone,'pending');assert.match(tab.getAttribute('aria-label'),/执行中/);assert.equal(root.querySelector('[data-group=episodes]').dataset.running,'true');assert.match(root.querySelector('.production-section .node-data-tag').textContent,/执行中/)
})

test('短剧信息在短剧与原稿编辑，删除在顶部工具末尾，版本和意见保留',async t=>{
 const {dom,root}=fixture(t);let p=createProjectDocument({id:'p_layout',name:'入口调整'}),saved,removed=0;const state={documentStage:'delivery'},view=createProjectDocumentView(root,{project:p,state,remove:()=>removed++,request:async()=>({}),save:async c=>{saved=c;p={...p,basic_info:{...p.basic_info,...c.value}};return p}});t.after(()=>view.dispose());const buttons=label=>[...root.querySelectorAll('button')].filter(b=>b.textContent===label),click=label=>buttons(label)[0].click()
 assert.equal(buttons('编辑短剧信息').length,0);assert.equal(buttons('删除短剧').length,1);assert.equal(root.querySelectorAll('.production-project-tools button').length,4);{const toggle=root.querySelector('.production-review-toggle');assert.equal(toggle.textContent,'AI审核：开');assert.equal(toggle.getAttribute('aria-checked'),'true');toggle.click();await tick();assert.deepEqual(saved,{kind:'review_setting',stage:'project',enabled:false});saved=undefined}assert.equal(root.querySelector('.production-project-tools').lastElementChild.textContent,'删除短剧');assert.equal(buttons('执行本步骤').length,0);assert.equal(buttons('按设置分集并导出').length,0);assert.equal(buttons('编辑输出规格').length,1)
 openStep(root,'clip_arrangement');assert.equal(root.querySelector('.node-ui-execution button').textContent,'执行本步骤');const opinion=root.querySelector('.node-ui-opinion');opinion.value='尊重原著，保留对白';opinion.dispatchEvent(new dom.window.Event('input'));root.querySelector('[data-stage=project]').click();assert.equal(buttons('编辑短剧信息').length,1);assert.equal(root.querySelector('.production-project-header').textContent.includes('编辑短剧信息'),false);click('编辑短剧信息');assert.equal(root.querySelector('dialog textarea'),null);const input=root.querySelector('dialog [name=title]');input.value='新标题';await root.querySelector('dialog form').onsubmit({preventDefault(){}});await tick();assert.equal(saved.kind,'basic_info');assert.equal(saved.expected_revision,0);assert.match(root.querySelector('.production-project-header h2').textContent,/新标题/);assert.equal(removed,0);click('删除短剧');assert.equal(removed,1);openStep(root,'clip_arrangement');assert.equal(root.querySelector('.node-ui-opinion').value,'尊重原著，保留对白')
})


test('短剧编辑复用旧字段弹框，失败保留输入/自定义语言，取消和销毁清理遮罩',async t=>{
 const {root}=fixture(t);let p=createProjectDocument({id:'p_form',name:'旧标题',output_language:'fr'}),command,fail=true;projectNodeStates(p).project.product_revision=4
 const view=createProjectDocumentView(root,{project:p,save:async value=>{command=value;if(fail)throw new Error('版本冲突，请刷新');p={...p,basic_info:{...p.basic_info,...value.value}};return p}});t.after(()=>view.dispose());root.querySelector('[data-stage=project]').click();const edit=()=>[...root.querySelectorAll('button')].find(b=>b.textContent==='编辑短剧信息').click()
 edit();let dialog=root.querySelector('dialog');assert.ok(dialog.querySelector('form.create'));assert.equal(dialog.querySelector('textarea'),null);assert.equal(dialog.querySelector('[name=id]'),null);assert.equal(dialog.querySelector('[name=reference_episode_duration_seconds]'),null);assert.equal(dialog.querySelector('[name=output_language]'),null);dialog.querySelector('[name=title]').value='保留输入';dialog.querySelector('[name=aspect]').value='16:9';dialog.querySelector('[name=mode]').value='free';await dialog.querySelector('form').onsubmit({preventDefault(){}});assert.equal(dialog.open,true);assert.match(dialog.querySelector('[role=alert]').textContent,/版本冲突/);assert.equal(dialog.querySelector('[name=title]').value,'保留输入');assert.equal(command.expected_revision,4)
 fail=false;await dialog.querySelector('form').onsubmit({preventDefault(){}});assert.equal(root.querySelector('dialog'),null);assert.equal(p.basic_info.output_language,'fr');assert.equal(p.basic_info.id,'p_form');assert.equal(p.basic_info.creation_mode,'自由创作');assert.equal(p.basic_info.aspect_ratio,'16:9');assert.equal(root.querySelector('.panel-dialog-overlay'),null)
 edit();[...root.querySelectorAll('dialog button')].find(b=>b.textContent==='取消').click();assert.equal(root.querySelector('.panel-dialog-overlay'),null);edit();view.dispose();assert.equal(root.querySelectorAll('dialog,.panel-dialog-overlay').length,0)
})

test('添加短剧保持原创建弹框与导入字段，不要求填写JSON',async t=>{
 const {root}=fixture(t);let submitted;const dialog=projectDialog(root,async fields=>{submitted=fields},{maxScriptBytes:24*1024*1024});assert.ok(dialog.querySelector('form.create'));assert.equal(dialog.querySelector('textarea'),null);assert.equal(dialog.querySelector('#project-mode').value,'script');assert.equal(dialog.querySelector('#aspect').value,'16:9');assert.equal(dialog.querySelector('#episode-minutes').value,'3');dialog.querySelector('#title').value='新增短剧';await dialog.querySelector('form').onsubmit({preventDefault(){}});assert.match(dialog.querySelector('[role=alert]').textContent,/导入或选择剧本/);assert.equal(submitted,undefined)
 const file=dialog.querySelector('input[type=file]');Object.defineProperty(file,'files',{value:[{name:'原稿.txt',size:12,text:async()=> '第一集：张飞进入营帐。'}],configurable:true});await file.onchange();dialog.querySelector('#aspect').value='16:9';dialog.querySelector('#episode-minutes').value='2';await dialog.querySelector('form').onsubmit({preventDefault(){}});assert.equal(submitted.basic_info.name,'新增短剧');assert.equal(submitted.basic_info.aspect_ratio,'16:9');assert.equal(submitted.basic_info.episode_minutes,2);assert.equal(submitted.basic_info.original_script_filename,'原稿.txt');assert.equal(submitted.basic_info.original_script,'第一集：张飞进入营帐。');assert.equal(root.querySelectorAll('dialog,.panel-dialog-overlay').length,0)
})

test('编辑与添加共用创建表单，回填当前原稿且不读正文，换稿随资料一次提交',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_shared',name:'已有短剧',output_language:'fr'});p.source={current_revision_id:'src_old',revisions:[{id:'src_old',file_ref:'sources/old.txt',original_name:'旧稿.txt',character_count:10000000}]};let command;const requests=[]
 const view=createProjectDocumentView(root,{project:p,request:async path=>{requests.push(path);if(path==='library')return {assets:[{id:'script_one',category:'scripts',originalName:'素材新稿.txt'}]};if(path==='library/scripts/script_one')return {body:'新的完整原稿'};throw Error('不应读取旧原稿')},save:async value=>{command=value;return p}});t.after(()=>view.dispose());root.querySelector('[data-stage=project]').click();[...root.querySelectorAll('button')].find(b=>b.textContent==='编辑短剧信息').click();const dialog=root.querySelector('dialog');assert.ok(dialog.querySelector('form.create'));assert.equal(dialog.querySelector('[name=title]').value,'已有短剧');assert.match(dialog.querySelector('.script-selected').textContent,/旧稿.txt/);assert.equal(requests.length,0);assert.equal(dialog.querySelector('textarea'),null)
 await dialog.querySelector('.script-choose').onclick();const picker=dialog.querySelector('.script-picker');picker.value='script_one';await picker.onchange();dialog.querySelector('[name=title]').value='新资料';await dialog.querySelector('form').onsubmit({preventDefault(){}});assert.equal(command.kind,'basic_info');assert.equal(command.value.output_language,'fr');assert.equal(command.value.name,'新资料');assert.deepEqual(command.source,{text:'新的完整原稿',original_name:'素材新稿.txt'});assert.equal(command.expected_revision,0);assert.equal(root.querySelector('dialog'),null)
})

test('原稿页仅本地与素材库导入，库导入带版本；切换后迟到读取不提交',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_imports',name:'双入口'});let command,release,held=false;const state={documentStage:'project'};const view=createProjectDocumentView(root,{project:p,state,request:async path=>path==='library'?{assets:[{id:'script',category:'scripts',originalName:'素材.txt'}]}:held?new Promise(resolve=>{release=()=>resolve({body:'迟到原稿'})}):{body:'库原稿'},save:async value=>{command=value;return p}});t.after(()=>view.dispose());assert.equal([...root.querySelectorAll('button')].some(b=>b.textContent==='导入/修改原稿'),false);assert.equal(root.querySelector('textarea'),null)
 let choose=root.querySelector('.project-script-import .script-choose');assert.equal(choose.textContent,'素材库导入');assert.equal(root.querySelector('.project-script-import .script-import').textContent,'本地导入');await choose.onclick();let picker=root.querySelector('.script-picker');picker.value='script';await picker.onchange();assert.equal(command.kind,'import_script');assert.equal(command.originalName,'素材.txt');assert.equal(command.value,'库原稿');assert.equal(command.expected_revision,0)
 command=null;held=true;await root.querySelector('.script-choose').onclick();picker=root.querySelector('.script-picker');picker.value='script';const reading=picker.onchange();openStep(root,'clip_arrangement');release();await reading;assert.equal(command,null)
})

test('活动任务冲突只属于触发节点，任务结束后轮询清理且未开始节点不受影响',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_conflict',name:'冲突清理'});projectNodeStates(p).clip_arrangement.status='confirmed';let poll,active={group:{id:'busy'},task:{node_type:'shot_design',metadata:{production:true}}}
 t.mock.method(globalThis,'setInterval',callback=>{poll=callback;return {}});t.mock.method(globalThis,'clearInterval',()=>{})
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'clip_arrangement'},request:async path=>{if(path==='project')return {project:p,active_execution:active};throw new Error('短剧已有执行任务')}});t.after(()=>view.dispose())
 const notice=()=>root.querySelector('.node-ui-failure'),generate=()=>[...root.querySelectorAll('button')].find(b=>/^(生成\/重新生成|执行本步骤)$/.test(b.textContent)).onclick()
 await generate();assert.equal(notice().textContent,'短剧已有执行任务');assert.match(root.querySelector('.node-data-tag').textContent,/已完成/)
 root.querySelector('[data-stage=script_adaptation]').click();assert.equal(notice().hidden,true);openStep(root,'clip_arrangement');assert.equal(notice().textContent,'短剧已有执行任务')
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
 openStep(root,'clip_arrangement');assert.equal(root.querySelector('.node-ui-failure').textContent,'模型连接失败');view.update(structuredClone(p));assert.equal(root.querySelector('.node-ui-failure').textContent,'模型连接失败')
 fail=false;await generate();assert.equal(root.querySelector('.node-ui-failure').hidden,true)
 const failed=structuredClone(p);view.update(failed,{executionStates:{clip_arrangement:{task_id:'failed',status:'failed',reason:'供应商返回真实失败'}}});assert.equal(root.querySelector('.node-ui-failure').textContent,'供应商返回真实失败')
})

test('仅真实执行中的当前节点显示加载圆环，结束隐藏受理提示并保留失败原因',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_spinner',name:'加载状态'});projectNodeStates(p).clip_arrangement.status='partial';projectNodeStates(p).clip_arrangement.reason='任务已受理';let poll,active={group:{id:'working'},task:{node_type:'clip_arrangement',metadata:{production:true}}}
 t.mock.method(globalThis,'setInterval',callback=>{poll=callback;return {}});t.mock.method(globalThis,'clearInterval',()=>{})
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'clip_arrangement'},sessionId:'session',request:async()=>({project:p,active_execution:active})});t.after(()=>view.dispose());await tick()
 const notice=()=>root.querySelector('.node-ui-failure');assert.equal(notice().getAttribute('aria-label'),'执行中');assert.equal(notice().getAttribute('aria-busy'),'true');assert.ok(notice().querySelector('.original-summary-loading'));assert.equal(notice().textContent,'');assert.equal(notice().hidden,false)
 root.querySelector('[data-stage=script_adaptation]').click();assert.equal(root.querySelector('.original-summary-loading'),null);assert.equal(notice().hidden,true);openStep(root,'clip_arrangement');assert.ok(notice().querySelector('.original-summary-loading'))
 active=null;projectNodeStates(p).clip_arrangement.status='confirmed';poll();await tick();assert.equal(root.querySelector('.original-summary-loading'),null);assert.equal(notice().hidden,true);assert.equal(notice().hasAttribute('aria-busy'),false)
 view.update(p,{executionStates:{clip_arrangement:{task_id:'failed',status:'failed',reason:'审核未通过'}}});assert.equal(notice().textContent,'审核未通过');assert.equal(notice().hidden,false)
})

test('旧原著解析选择回到改编规划，移除入口且保留后台解析产物',t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_legacy_stage',name:'旧选择'}),state={documentStage:'source_analysis'}
 p.source_analysis.chapters=[{id:'episode',sequence:1,title:'原稿',body:'完整正文',summary:''}]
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
 assert.equal(root.querySelector('.production-progress').textContent,'已完成 0 / 8')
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
 p.script_adaptation.data={title:'完整剧本',episodes:[{id:'episode_one',title:'开场',scenes:[{scene_number:1,location:'营帐',time:'日',interior_exterior:'内景',estimated_seconds:60,body:'artifacts/story.txt'}]}]}
 let command
 const request=async path=>{const url=new URL(path,'http://test/');requests.push(url);const start=Number(url.searchParams.get('start')),end=Number(url.searchParams.get('end'));return {body:text.slice(start,end),characters:text.length,end:Math.min(end,text.length)}}
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'script_adaptation'},request,save:async value=>{command=value;return p}});t.after(()=>view.dispose())
 await tick();assert.equal(root.querySelector('.production-section .production-text').textContent,text);assert.equal(requests.length,2)
 assert.doesNotMatch(root.textContent,/artifacts\/|body|continuity_ref/);assert.equal(root.querySelector('.production-section script'),null)
 const before=requests.length;view.update(p);await tick();assert.equal(requests.length,before,'相同不可变正文不重复请求')
 assert.equal(root.querySelector('.production-scene-title').textContent,'第1场');assert.equal(root.querySelector('.production-scene-fields').textContent,'地点：营帐　时间：日　内外景：内景　估算时长：60 秒');assert.doesNotMatch(root.textContent,/第几场/)
 const edit=[...root.querySelectorAll('button')].find(b=>b.textContent==='编辑本场正文');edit.click();await tick();assert.equal(root.querySelector('dialog textarea').value,text)
 root.querySelector('dialog textarea').value='修改后的完整正文';await [...root.querySelectorAll('dialog button')].find(b=>b.textContent==='保存').onclick()
 assert.equal(command.kind,'artifact_text');assert.equal(command.ref,'artifacts/story.txt');assert.equal(command.value,'修改后的完整正文')
 await tick();[...root.querySelectorAll('button')].find(b=>b.textContent==='修改场景信息').click();await tick()
 const select=root.querySelector('dialog select');assert.deepEqual([...select.options].map(o=>o.value),['内景','外景']);select.value='外景'
 await [...root.querySelectorAll('dialog button')].find(b=>b.textContent==='保存').onclick()
 assert.equal(command.kind,'product');assert.deepEqual(command.value.episodes[0].scenes[0],{scene_number:1,location:'营帐',time:'日',interior_exterior:'外景',estimated_seconds:60,body:'artifacts/story.txt'})
})

test('故事正文更新引用后显示新文字，迟到的旧请求不覆盖当前卡片',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_story',name:'实时更新'})
 p.script_adaptation.data={title:'完整剧本',episodes:[{id:'episode_one',title:'开场',scenes:[{scene_number:1,location:'营帐',time:'日',interior_exterior:'内景',estimated_seconds:60,body:'artifacts/old.txt'}]}]}
 let oldResponse
 const request=async path=>new URL(path,'http://test/').searchParams.get('ref')==='artifacts/old.txt'?await new Promise(resolve=>{oldResponse=resolve}):{body:'新改编正文\n新结局',characters:10}
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'script_adaptation'},request});t.after(()=>view.dispose())
 const next=structuredClone(p);next.script_adaptation.data.episodes[0].scenes[0].body='artifacts/new.txt';view.update(next);await tick();assert.match(root.textContent,/新改编正文\n新结局/)
 oldResponse({body:'旧正文',characters:3});await tick();assert.doesNotMatch(root.textContent,/旧正文/);assert.match(root.textContent,/新结局/)
})

test('故事正文读取失败可直接重试，不暴露底层路径',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_story',name:'失败重试'});let attempts=0
 p.script_adaptation.data={title:'完整剧本',episodes:[{id:'episode_one',title:'开场',scenes:[{scene_number:1,location:'营帐',time:'日',interior_exterior:'内景',estimated_seconds:60,body:'artifacts/story.txt'}]}]}
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'script_adaptation'},request:async()=>{if(!attempts++)throw new Error('ENOENT /private/storage/artifacts/story.txt');return {body:'重试取得的完整正文',characters:10}}});t.after(()=>view.dispose())
 await tick();assert.match(root.textContent,/正文加载失败/);assert.doesNotMatch(root.textContent,/private\/|artifacts\//)
 const retry=[...root.querySelectorAll('button')].find(b=>b.textContent==='重试加载正文');await retry.onclick();assert.match(root.textContent,/重试取得的完整正文/);assert.doesNotMatch(root.textContent,/正文加载失败/)
})

function shotListProject(){
 const p=createProjectDocument({id:'p_shot_list',name:'分镜列表'})
 p.script_adaptation.data={title:'准备出发与平原集结',episodes:[{id:'episode_one',title:'开场',scenes:[{scene_number:1,location:'营帐',time:'日',interior_exterior:'内景',estimated_seconds:60,body:'artifacts/script.txt'}]}]}
 const asset=(id,name)=>({id,name,description:'用于故事的稳定定义',image_ids:[],selected_image_id:null})
 p.asset_library.characters=[{...asset('character_private','巴比堪'),voice_profile:{description:'低沉',reference_audio_ref:null,revision:0}}]
 p.asset_library.scenes=[{...asset('scene_private_one','炮旁准备区'),layout:'开阔',entrances:'栅门',landmarks:'炮口'},{...asset('scene_private_two','发射地平原与临时观礼城'),layout:'平原',entrances:'道路',landmarks:'观礼台'}]
 const shot=(sequence,segment,scene)=>({id:'shot_private_'+sequence,episode_id:'episode_one',sequence,revision:1,script_revision:1,scene_id:scene,area:'',background:'',lighting:'',camera_side:'',extras:'',characters:[{character_id:'character_private',look_id:null,presence:'on_screen',position:'',facing:'',opening_state:'站在场中',ending_state:''}],props:[],reference_images:[],beats:[{id:'beat_private_'+sequence,duration_seconds:6,action:'巴比堪走向炮口。',shot_size:'',camera:'缓慢推进的近景',camera_movement:'',composition:'',scene_changes:'人群退开',effects:'扬尘',dialogues:[{id:'line_private_'+sequence,speaker_id:'character_private',text:'准备出发！',delivery:{emotion:'坚定',volume:'低',pace:'平稳',breath:'均匀'}}],soundscape:'风声',music:'低弦乐'}]})
 p.shot_design.shots=[shot(2,'seg_private_two','scene_private_two'),shot(1,'seg_private_one','scene_private_one')]
 return p
}

test('分片编排面板显示总数与总时长，每张卡片写明时长、场景、镜头、人物、完整分镜信息和模式原因',t=>{
 const {root}=fixture(t),p=shotListProject()
 p.clip_arrangement.clips=[{id:'clip_a',sequence:1,duration_seconds:6,sources:[{shot_id:'shot_private_1',beat_ids:['beat_private_1']}],mode:'text',first_image_id:null,last_image_id:null},{id:'clip_b',sequence:2,duration_seconds:6,sources:[{shot_id:'shot_private_2',beat_ids:['beat_private_2']}],mode:'text',first_image_id:null,last_image_id:null}]
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'clip_arrangement'}});t.after(()=>view.dispose())
 assert.equal(root.querySelector('.production-clip-summary').textContent,'共 2 个分片，总时长 12 秒，平均每段 6.0 秒；每段最长 15 秒。')
 const card=root.querySelector('[data-clip-id=clip_a]');assert.equal(card.querySelector('h4').textContent,'分片 1 · 6秒')
 assert.equal(card.querySelector('.production-clip-source').textContent,'场景：炮旁准备区；镜头 1；1 个节拍；人物：巴比堪');const detail=card.querySelector('.production-clip-shot[data-shot-id=shot_private_1]');assert.equal(detail.querySelector('.production-clip-shot-title').textContent,'镜头 01 · 炮旁准备区')
 const fields=[...detail.querySelectorAll('.production-shot-field')].map(row=>row.textContent)
 for(const text of ['场景：炮旁准备区','人物：巴比堪；开场：站在场中','动作：巴比堪走向炮口。','机位与角度：缓慢推进的近景','场景变化：人群退开','特效：扬尘','巴比堪：准备出发！','表演：情绪：坚定 · 音量：低 · 语速：平稳 · 气息：均匀','环境声：风声','配乐：低弦乐'])assert.ok(fields.includes(text),text)
 assert.equal(detail.querySelector('.production-shot-beat h5').textContent,'节拍 1 · 6 秒');assert.equal(detail.querySelectorAll('button').length,0,'分片卡片里的分镜详情只读')
 assert.equal(card.querySelectorAll('.production-clip-shot').length,1)
 assert.equal(card.querySelector('.production-clip-mode').textContent,'模式：文生视频（所含镜头没有素材图）')
})

test('文字分镜按故事段及镜头排序，直接展示声画和人物名称且不混入素材需求',t=>{
 const {root}=fixture(t),p=shotListProject(),before=JSON.stringify(p),view=createProjectDocumentView(root,{project:p,state:{documentStage:'shot_design'}});t.after(()=>view.dispose())
 const groups=[...root.querySelectorAll('.production-shot-group')]
 assert.equal(groups.length,1)
 assert.match(root.querySelector('.production-shot-summary').textContent,/第1集 · 2 个镜头 · 预计 12 秒/)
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

// 列表打开详情，再按需取详情里的内容。
const assetRow=(root,id)=>root.querySelector(`.asset-row[data-asset-id=${id}]`),assetPage=root=>root.querySelector('.asset-detail'),namedButton=(node,text)=>[...node.querySelectorAll('button')].find(b=>b.textContent===text)

test('资产列表只显示结果图、名称和描述；详情页直接生成，不再弹出生图弹窗',async t=>{
 const {root}=fixture(t),p=shotListProject();let submitted
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_preparation',assetDesignKind:'scenes'},request:async(path,options)=>{if(path.startsWith('production/')){submitted=JSON.parse(options.body);return {group_id:'group_test'}}return {project:p}}});t.after(()=>view.dispose())
 assert.deepEqual([...root.querySelectorAll('.production-asset-group')].map(g=>g.dataset.assetKind),['scenes'],'只显示当前类型tab的内容')
 const rows=[...root.querySelectorAll('.asset-row')];assert.deepEqual(rows.map(row=>row.querySelector('strong').textContent),['炮旁准备区','发射地平原与临时观礼城'])
 assert.match(rows[1].textContent,/无图.*待生成.*用于故事的稳定定义/);assert.doesNotMatch(rows[1].textContent,/用于：|镜头|参考图/);assert.equal(rows[1].querySelector('button,input,textarea'),null,'列表行里没有别的操作')
 assert.doesNotMatch(root.textContent,/req_private|target_id|shot_private|pending|strategy/)
 rows[1].click();const page=assetPage(root);assert.equal(page.querySelector('h3').textContent,'发射地平原与临时观礼城');assert.equal(root.querySelector('.asset-row'),null);assert.equal(root.querySelector('.node-ui-opinion'),null,'详情页不显示整步操作')
 assert.match(page.textContent,/用于 1 个镜头/);assert.match(page.textContent,/固定布局平原/);assert.ok(namedButton(page,'添加参考图'));assert.ok(page.querySelector('[aria-label=图片要求]'))
 namedButton(page,'生成图片').click();await tick();assert.equal(root.querySelector('dialog'),null,'直接生成，不弹窗');assert.equal(submitted.target_id,'scene_private_two');assert.equal(submitted.regenerate,true);assert.equal(Object.hasOwn(submitted,'image_requirement'),false)
 const next=structuredClone(p);next.asset_library.scenes[1].image_ids=['img_selected'];next.asset_library.scenes[1].selected_image_id='img_selected';view.update(next)
 assert.equal(assetPage(root).querySelector('.asset-detail-result img').alt,'发射地平原与临时观礼城结果图','更新后仍停在详情页');assert.ok(namedButton(assetPage(root),'重新生成'))
 namedButton(assetPage(root),'上一个').click();assert.equal(assetPage(root).dataset.assetId,'scene_private_one');assert.equal(namedButton(assetPage(root),'上一个').disabled,true)
 namedButton(assetPage(root),'← 返回列表').click();assert.equal(assetPage(root),null);assert.equal(document.activeElement.dataset.assetId,'scene_private_one','返回后焦点回到刚看的资产');assert.match(assetRow(root,'scene_private_two').querySelector('img').src,/img_selected$/)
 assetRow(root,'scene_private_two').click();root.querySelector('[data-group=asset_design]').click();assert.equal(assetPage(root),null,'点左侧资产设定回到列表')
})

test('列表和详情显示出图任务的真实状态：生成中、排队中、生成失败及原因',async t=>{
 const {root}=fixture(t),p=shotListProject();p.asset_library.characters[0].image_ids=['img_old']
 const states={scene_private_one:{status:'running'},scene_private_two:{status:'queued'},character_private:{status:'failed',reason:'图片服务超时'}}
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_preparation',assetDesignKind:'scenes'},sessionId:'session',request:async()=>({project:p,execution_states:{},asset_image_states:states})});t.after(()=>view.dispose());await tick();await tick()
 const badge=id=>assetRow(root,id).querySelector('.asset-badge');assert.equal(badge('scene_private_one').textContent,'生成中');assert.equal(badge('scene_private_two').textContent,'排队中')
 assetRow(root,'scene_private_one').click();assert.equal(assetPage(root).querySelector('.production-primary').disabled,true);assert.equal(assetPage(root).querySelector('.production-primary').textContent,'生成中…');namedButton(root,'← 返回列表').click()
 root.querySelector('.production-asset-tabs [data-asset-kind=characters]').click();assert.equal(badge('character_private').textContent,'生成失败')
 assetRow(root,'character_private').click();assert.match(root.querySelector('.production-asset-failure').textContent,/失败原因：图片服务超时/);assert.equal(namedButton(root,'重新生成').disabled,false)
})

test('生图请求被拒绝时详情页显示原因，填写中的图片要求在重画后保留',async t=>{
 const {dom,root}=fixture(t),p=shotListProject()
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_design',assetDesignKind:'scenes'},request:async path=>{if(path.startsWith('production/'))throw new Error('请先完成分镜');return {project:p}}});t.after(()=>view.dispose())
 assetRow(root,'scene_private_one').click();const input=root.querySelector('.production-image-requirement');input.focus();input.value='雨后的地面';input.oninput()
 const renamed=structuredClone(p);renamed.basic_info.name+='（改）';view.update(renamed);const again=root.querySelector('.production-image-requirement');assert.notEqual(again,input);assert.equal(again.value,'雨后的地面');assert.equal(dom.window.document.activeElement,again)
 namedButton(root,'生成图片').click();await tick();await tick();const notice=assetPage(root).querySelector('[role=status]');assert.equal(notice.textContent,'请先完成分镜');assert.equal(notice.hidden,false)
})

test('分镜作废后：用于镜头注明按旧分镜统计，不再收录的资产排在最后并标出，也不再提示待生成',t=>{
 const {root}=fixture(t),p=shotListProject(),prop=(id,name)=>({id,name,description:name+'描述',image_ids:[],selected_image_id:null})
 p.asset_library.props=[prop('prop_old','旧道具'),prop('prop_now','现用道具')];p.asset_retention.ids=['prop_old'];p.shot_design.shots[1].props=[{prop_id:'prop_old',holder_character_id:null,opening_state:''}]
 const show=kind=>{const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_design',assetDesignKind:kind}});t.after(()=>view.dispose());return view}
 // 只有引用旧道具的镜头是旧分镜。
 show('characters').dispose();let view=show('characters');assetRow(root,'character_private').click();assert.match(assetPage(root).textContent,/用于 2 个镜头（其中 1 个是旧分镜）/);view.dispose()
 p.node_states.shot_design={...p.node_states.shot_design,status:'rejected',reason:'已作废：资产设定重新生成后，1个镜头引用的资产已不再收录'}
 view=show('characters');assetRow(root,'character_private').click();assert.match(assetPage(root).textContent,/用于 2 个镜头（按旧分镜统计）/);view.dispose()
 view=show('props');const rows=[...root.querySelectorAll('.asset-row')];assert.deepEqual(rows.map(row=>row.dataset.assetId),['prop_now','prop_old']);assert.match(root.querySelector('.production-asset-group-title').textContent,/不再收录/)
 assert.equal(rows[0].querySelector('[data-status=retired]'),null);assert.equal(rows[1].querySelector('[data-status=retired]').textContent,'不再收录');assert.equal(root.querySelector('[data-status=missing]'),null)
 rows[1].click();assert.match(assetPage(root).textContent,/只有旧分镜还在用/);assert.match(assetPage(root).textContent,/用于 1 个镜头（按旧分镜统计）/)
})

test('分片和提示词因换图过期时，写明保留内容会继续用哪些旧图；分镜和未换图时不写',t=>{
 const {root}=fixture(t),p=shotListProject(),scene=p.asset_library.scenes[0];Object.assign(scene,{image_ids:['img_old','img_new'],selected_image_id:'img_new'})
 p.shot_design.shots[1].reference_images=[{image_id:'img_old',role:'场景布局'}];p.stale_steps=['shot_design','clip_arrangement','video_prompt'].map(stage=>({episode_id:'episode_one',stage,reason:'参考素材已变化'}))
 const text=stage=>{const view=createProjectDocumentView(root,{project:p,state:{documentStage:stage}}),node=root.querySelector('.production-stale-images')?.textContent||'';assert.ok(root.querySelector('.production-stale'));view.dispose();return node}
 for(const stage of ['clip_arrangement','video_prompt'])assert.match(text(stage),/继续用原来的参考图出视频，不会换成新图：炮旁准备区。要用新图，请先重做本集的分片编排/)
 assert.equal(text('shot_design'),'');p.shot_design.shots[1].reference_images[0].image_id='img_new';assert.equal(text('video_prompt'),'')
})

test('分镜页提示没对上资产的场景和造型，写出分镜原来的名称；画外音和没有造型的人物不提示',t=>{
 const {root}=fixture(t),p=shotListProject(),[second,first]=p.shot_design.shots
 let view=createProjectDocumentView(root,{project:p,state:{documentStage:'shot_design'}});assert.equal(root.querySelector('.production-shot-unmatched'),null);view.dispose()
 p.asset_library.character_looks=[{id:'look_a',name:'礼服',description:'',image_ids:[],selected_image_id:null,character_id:'character_private',prop_ids:[],costume:'礼服'}]
 first.scene_id=null;first.area='旧仓库';first.characters[0].look_id='look_a';second.characters[0].opening_state='造型：军装，站在场中'
 view=createProjectDocumentView(root,{project:p,state:{documentStage:'shot_design'}});t.after(()=>view.dispose())
 const notes=[...root.querySelectorAll('.production-shot-unmatched')].map(node=>node.textContent);assert.equal(notes.length,3);assert.equal(notes[0],'2 个镜头的场景或造型没有关联到资产：镜头 01、02')
 assert.match(notes[1],/没有关联场景（分镜写的是“旧仓库”）/);assert.match(notes[2],/巴比堪没有关联造型（分镜写的是“军装”）/)
 const silent=structuredClone(p);for(const shot of silent.shot_design.shots){shot.scene_id='scene_private_one';shot.characters[0].look_id=null;shot.characters[0].presence='voice_only'}view.update(silent);assert.equal(root.querySelector('.production-shot-unmatched'),null)
})

test('图片按旧描述生成时列表提示可以重出',t=>{
 const {root}=fixture(t),p=shotListProject(),scene=p.asset_library.scenes[0];scene.image_ids=['img_scene'];scene.selected_image_id='img_scene'
 p.image_basis.items=[{image_id:'img_scene',definition:'旧描述'}]
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_preparation',assetDesignKind:'scenes'}});t.after(()=>view.dispose())
 assert.equal(assetRow(root,'scene_private_one').querySelector('.asset-badge').textContent,'描述已改，可重出');assert.equal(assetRow(root,'scene_private_two').querySelector('.asset-badge').dataset.status,'missing')
})


test('素材候选点击放大、Escape关闭且不选图，切换步骤清理预览遮罩',async t=>{
 const {dom,root}=fixture(t),p=shotListProject();let commands=0
 p.asset_library.scenes[0].image_ids=['img_big']
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_preparation',assetDesignKind:'scenes'},save:async()=>{commands++;return p}});t.after(()=>view.dispose())
 assetRow(root,'scene_private_one').click();const preview=root.querySelector('.asset-detail-result .production-image-thumbnail');assert.equal(preview.tagName,'BUTTON');assert.match(preview.getAttribute('aria-label'),/放大查看/);preview.click();await tick()
 const dialog=root.querySelector('.production-image-preview');assert.ok(dialog.open);assert.match(dialog.querySelector('img').src,/\/api\/drama\/images\/img_big$/);assert.equal(dialog.querySelector('img').alt,'炮旁准备区结果图');assert.equal(dialog.querySelector('a').target,'_blank');assert.equal(commands,0)
 dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(root.querySelector('.production-image-preview'),null);assert.equal(root.querySelector('.panel-dialog-overlay'),null)
 preview.click();await tick();[...root.querySelectorAll('.production-image-preview button')].find(b=>b.textContent==='关闭').click();assert.equal(root.querySelector('.production-image-preview'),null)
 preview.click();await tick();openStep(root,'shot_design');assert.equal(root.querySelector('.production-image-preview'),null);assert.equal(root.querySelector('.panel-dialog-overlay'),null);assert.equal(commands,0)
})

test('选图库支持嵌套大图预览，关闭预览保留图库，只有选用按钮修改素材',async t=>{
 const {dom,root}=fixture(t),p=shotListProject();let command
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_preparation',assetDesignKind:'scenes'},request:async()=>({total:1,items:[{id:'img_library',url:'/api/drama/images/img_library'}]}),save:async value=>{command=value;return p}});t.after(()=>view.dispose())
 assetRow(root,'scene_private_one').click();namedButton(root,'导入图片').click();await tick()
 const source=root.querySelector('.production-import-source');assert.deepEqual([...source.querySelectorAll('button')].map(b=>b.textContent),['从本地导入','从素材库导入','取消'],'导入先选来源');[...source.querySelectorAll('button')].find(b=>b.textContent==='从素材库导入').click();await tick();assert.equal(root.querySelector('.production-import-source'),null)
 const gallery=root.querySelector('.production-gallery');gallery.querySelector('.production-image-thumbnail').click();await tick();assert.equal(root.querySelectorAll('.panel-dialog-overlay').length,2);assert.equal(command,undefined)
 dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(root.querySelector('.production-image-preview'),null);assert.ok(gallery.open);assert.equal(root.querySelectorAll('.panel-dialog-overlay').length,1)
 await [...gallery.querySelectorAll('button')].find(b=>b.textContent==='选用此图').onclick();assert.equal(command.kind,'image_select');assert.equal(command.target_id,'scene_private_one');assert.equal(command.image_id,'img_library');assert.equal(root.querySelector('.production-gallery'),null);assert.equal(root.querySelector('.panel-dialog-overlay'),null)
})

test('素材图片生成成功的阶段直接显示已通过，不再提供人工审核确认入口',t=>{
 const {root}=fixture(t),p=shotListProject();projectNodeStates(p).asset_preparation.status='confirmed';projectNodeStates(p).asset_preparation.reason='素材图片已准备完成'
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_preparation'}});t.after(()=>view.dispose())
 assert.equal(root.querySelector('.production-reference-ops'),null);assert.equal([...root.querySelectorAll('button')].some(button=>button.textContent==='生成缺少的参考图'),false)
 assert.equal([...root.querySelectorAll('button')].some(button=>button.textContent==='人工检查确认'),false)
 root.querySelector('[data-stage=script_adaptation]').click();assert.equal([...root.querySelectorAll('button')].some(button=>button.textContent==='人工检查确认'),false,'剧本改编只由审核确认')
 openStep(root,'shot_design');assert.equal([...root.querySelectorAll('button')].some(button=>button.textContent==='人工检查确认'),false,'分镜只由审核确认');assert.ok([...root.querySelectorAll('button')].some(button=>button.textContent==='审核分镜'),'分镜提供独立审核入口')
 openStep(root,'clip_arrangement');assert.equal([...root.querySelectorAll('button')].some(button=>button.textContent==='人工检查确认'),false,'分片编排由程序完成')
 openStep(root,'video_prompt');assert.ok([...root.querySelectorAll('button')].some(button=>button.textContent==='人工检查确认'),'其他阶段确认入口保持原样')
})

test('资产设定按人物/服装/道具/场景分tab展示，键盘切换且保留所选，不提供人工检查确认',t=>{
 const {dom,root}=fixture(t),p=createProjectDocument({id:'p_asset_tabs',name:'资产分组'}),state={documentStage:'asset_design'}
 const item=(id,name)=>({id,name,description:name+'描述',image_ids:[],selected_image_id:null})
 p.asset_library.characters=[{...item('c1','武松'),voice_profile:{description:'低沉',reference_audio_ref:null,revision:0}},{...item('c2','潘金莲'),voice_profile:{description:'柔和',reference_audio_ref:null,revision:0}}]
 p.asset_library.props=[item('p1','哨棒')];p.asset_library.scenes=[{...item('s1','武家堂屋'),layout:'',entrances:'',landmarks:''}]
 projectNodeStates(p).asset_design.status='confirmed';projectNodeStates(p).asset_design.product_revision=1
 const view=createProjectDocumentView(root,{project:p,state,request:async()=>({})});t.after(()=>view.dispose())
 const tabs=()=>[...root.querySelectorAll('.production-asset-tabs [role=tab]')],titles=()=>[...root.querySelectorAll('.asset-row strong')].map(node=>node.textContent)
 assert.deepEqual(tabs().map(tab=>tab.textContent),['人物（2）','群像（0）','道具（1）','场景（1）'])
 assert.equal(root.querySelector('.production-asset-tabs [aria-selected=true]').dataset.assetKind,'characters');assert.deepEqual(titles(),['武松','潘金莲'])
 tabs()[3].click();assert.deepEqual(titles(),['武家堂屋']);assert.equal(state.assetDesignKind,'scenes')
 root.querySelector('.production-asset-tabs [aria-selected=true]').dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))
 assert.equal(state.assetDesignKind,'characters');assert.equal(dom.window.document.activeElement.dataset.assetKind,'characters')
 tabs()[1].click();assert.deepEqual(titles(),[]);assert.match(root.querySelector('.production-empty').textContent,/暂无群像设定/)
 const grouped=structuredClone(p);grouped.asset_library.clothing=[{...item('w1','皂布衫'),group_key:'武松'},{...item('w2','宗门道袍'),group_key:'青云宗弟子'},{...item('w3','蓑衣'),group_key:''},{...item('w4','宗门礼服'),group_key:'青云宗弟子'}]
 view.update(grouped);assert.equal(tabs()[1].textContent,'群像（3）','个人服装不计入群像')
 assert.deepEqual([...root.querySelectorAll('.production-asset-group-title,.asset-row strong')].map(node=>node.textContent),['青云宗弟子','宗门道袍','宗门礼服','通用服装','蓑衣'])
 tabs()[0].click();assetRow(root,'c1').click();assert.match(root.querySelector('[data-clothing-id=w1]').textContent,/服装：皂布衫/,'个人服装放在所属人物详情里');namedButton(root,'← 返回列表').click();tabs()[1].click()
 view.update(structuredClone(p));assert.equal(root.querySelector('.production-asset-tabs [aria-selected=true]').dataset.assetKind,'clothing')
 assert.equal([...root.querySelectorAll('button')].some(b=>b.textContent==='人工检查确认'),false)
})

test('资产设定道具tab可人工新增道具',async t=>{
 const {root}=fixture(t);let p=createProjectDocument({id:'p_add_prop',name:'人工加道具'}),command
 const item=(id,name)=>({id,name,description:name+'描述',image_ids:[],selected_image_id:null})
 p.asset_library.characters=[{...item('c1','武松'),voice_profile:{description:'低沉',reference_audio_ref:null,revision:0}}]
 p.asset_library.props=[item('p1','哨棒')];p.asset_library.scenes=[{...item('s1','武家堂屋'),layout:'',entrances:'',landmarks:''}]
 projectNodeStates(p).asset_design.status='confirmed';projectNodeStates(p).asset_design.product_revision=1
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_design',assetDesignKind:'props'},request:async()=>({}),save:async value=>{command=value;p=editProjectProduct(p,value.stage,value.value,{expectedRevision:value.expected_revision});return p}})
 t.after(()=>view.dispose())
 assert.equal(root.querySelector('.production-asset-tabs [aria-selected=true]').dataset.assetKind,'props')
 const add=[...root.querySelectorAll('button')].find(b=>b.textContent==='新增道具');assert.ok(add)
 add.click();const dialog=root.querySelector('dialog');assert.equal(dialog.getAttribute('aria-label'),'新增道具')
 dialog.querySelector('[aria-label=名称]').value='手杖';dialog.querySelector('[aria-label=描述]').value='齐眉木杖'
 ;[...dialog.querySelectorAll('button')].find(b=>b.textContent==='保存').click();await tick()
 assert.equal(command.kind,'product');assert.equal(command.stage,'asset_preparation')
 assert.deepEqual(p.asset_library.props.map(row=>row.name),['哨棒','手杖']);assert.equal(p.asset_library.props[1].description,'齐眉木杖')
 view.update(p);assert.equal(root.querySelector('.production-asset-tabs [data-asset-kind=props]').textContent,'道具（2）');assert.ok([...root.querySelectorAll('.asset-row strong')].some(node=>node.textContent==='手杖'))
})

test('全剧只有一集：短剧本不提示低于参考范围，分镜时长与剧本估时比较',t=>{
 const {root}=fixture(t),p=shotListProject();p.script_adaptation.data.episodes.splice(1)
 const episode=p.script_adaptation.data.episodes[0],actual=p.shot_design.shots.flatMap(shot=>shot.beats).reduce((sum,beat)=>sum+beat.duration_seconds,0)
 episode.scenes=[{...episode.scenes[0],estimated_seconds:Math.round(actual)}];p.shot_design.shots.forEach(shot=>{shot.episode_id=episode.id})
 const script=createProjectDocumentView(root,{project:p,state:{documentStage:'script_adaptation'},request:async()=>({body:'正文',characters:2,end:2})})
 const note=root.querySelector('.production-episode-estimate');assert.equal(note.dataset.tone,'ok');assert.doesNotMatch(note.textContent,/参考范围/);assert.match(root.querySelector('.production-episode-plan').textContent,/需要分集时，每集参考 3 分钟.*只有一集，按实际时长/);script.dispose()
 const show=project=>{const view=createProjectDocumentView(root,{project,state:{documentStage:'shot_design'},request:async()=>({})}),node=root.querySelector('.production-episode-duration'),result=[node.dataset.tone,node.textContent];view.dispose();return result}
 const same=show(p);assert.equal(same[0],'ok');assert.doesNotMatch(same[1],/低于|超出|比剧本估时/)
 const longer=structuredClone(p);longer.script_adaptation.data.episodes[0].scenes[0].estimated_seconds=Math.round(actual*3);const off=show(longer);assert.equal(off[0],'warning');assert.match(off[1],/比剧本估时短/)
})

test('剧集制作按集展示和执行：切换分集tab只显示该集的镜头，执行请求带该集ID；资产设定大分类显示全剧',async t=>{
 const {root}=fixture(t),p=shotListProject(),requests=[],saved=[]
 p.script_adaptation.data.episodes.push({id:'episode_two',title:'集结',scenes:[{scene_number:1,location:'平原',time:'日',interior_exterior:'外景',estimated_seconds:60,body:'artifacts/script2.txt'}]})
 p.shot_design.shots.push({...structuredClone(p.shot_design.shots[0]),id:'shot_private_9',episode_id:'episode_two',sequence:p.shot_design.shots.length+1,beats:p.shot_design.shots[0].beats.map(beat=>({...beat,id:'beat_private_9',dialogues:[]}))})
 p.episode_assets=[{episode_id:'episode_two',asset_ids:['scene_private_two']}]
 p.stale_steps=[{episode_id:'episode_two',stage:'shot_design',reason:'资产设定已修改'}]
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'shot_design'},sessionId:'session',save:async command=>{saved.push(command);return p},request:async(path,options)=>{requests.push({path,body:options?.body?JSON.parse(options.body):null});return path==='project'?{project:p,execution_states:{}}:{group_id:'g'}}});t.after(()=>view.dispose());await tick()
 const episodes=()=>[...root.querySelectorAll('.production-episode-tabs [role=tab]')],cards=()=>root.querySelectorAll('.production-shot-card').length,click=label=>[...root.querySelectorAll('button')].find(b=>b.textContent===label).onclick()
 assert.deepEqual(episodes().map(tab=>tab.textContent),['第1集','第2集']);assert.equal(episodes()[0].getAttribute('aria-selected'),'true')
 assert.equal(root.querySelector('.production-section h3').textContent,'第1集 · 分镜');const first=cards();assert.equal(first,p.shot_design.shots.length-1)
 episodes()[1].click();assert.equal(root.querySelector('.production-section h3').textContent,'第2集 · 分镜');assert.equal(cards(),1);
 // 本集标题后显示剧本估时与分镜实际时长；分镜时长不在每集参考范围内时提示。
 {const duration=root.querySelector('.production-episode-duration'),actual=p.shot_design.shots.at(-1).beats.reduce((sum,beat)=>sum+beat.duration_seconds,0);assert.match(duration.textContent,/剧本估时 1 分 00 秒，分镜时长 /);assert.equal(duration.dataset.tone,actual<144||actual>216?'warning':'ok');assert.match(duration.textContent,/低于每集 2.4～3.6 分钟的范围/)}
assert.match(root.querySelector('.production-shot-summary').textContent,/第2集 · 1 个镜头/)
 // 过期提示：第2集tab和分镜步骤带过期标记，内容区有提示，可人工确认内容仍然有效；第1集没有
 assert.equal(episodes()[1].dataset.stale,'true');assert.equal(episodes()[0].dataset.stale,undefined);assert.equal(root.querySelector('.production-episode-steps [data-stage=shot_design]').dataset.stale,'true')
 assert.match(root.querySelector('.production-stale p').textContent,/资产设定已修改，这一步的内容已过期/)
 await click('内容仍然有效');await tick();assert.deepEqual(saved.at(-1),{kind:'clear_stale',stage:'shot_design',episode_id:'episode_two'})
 await click('生成/重新生成');await tick();assert.equal(requests.find(row=>row.path==='production/shot_design').body.unit_id,'episode_two')
 assert.equal(root.querySelector('.production-episode-steps [data-stage=asset_design]'),null)
 // 左侧“资产设定”显示全剧资产，执行不带集ID
 const counts=()=>[...root.querySelectorAll('.production-asset-tabs [role=tab]')].map(tab=>tab.textContent)
 root.querySelector('[data-group=asset_design]').click();assert.equal(root.querySelector('.production-section h3').textContent,'资产设定');assert.deepEqual(counts(),['人物（1）','群像（0）','道具（0）','场景（2）'])
 await click('生成/重新生成');await tick();assert.equal(requests.findLast(row=>row.path==='production/asset_design').body.unit_id,undefined);assert.equal(requests.findLast(row=>row.path==='production/asset_design').body.asset_kind,undefined)
 for(const [label,kind] of [['提取人物','characters'],['提取群像','clothing'],['提取道具','props'],['提取场景','scenes']]){root.querySelector(`.production-asset-tabs [data-asset-kind=${kind}]`).click();await click(label);await tick();assert.equal(requests.findLast(row=>row.path==='production/asset_design').body.asset_kind,kind);assert.equal(requests.findLast(row=>row.path==='production/asset_design').body.unit_id,undefined)}
})

test('视频提示词卡片直接显示正文：标题为分片序号、时长与模式，不列内部ID和文件路径',async t=>{
 const {root}=fixture(t),p=shotListProject(),asked=[]
 const shot=p.shot_design.shots[0]
 p.clip_arrangement.clips=[{id:'clip_one',sequence:1,mode:'text',duration_seconds:8,first_image_id:null,last_image_id:null,sources:[{shot_id:shot.id,beat_ids:shot.beats.map(b=>b.id)}]}]
 p.video_prompt.items=[{id:'prompt_one',clip_id:'clip_one',mode:'text',revision:1,prompt_ref:'artifacts/prompt_one.txt',reference_images:[],voice_references:[]}]
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'video_prompt'},request:async path=>{asked.push(path);return {body:'[Shot 1] 营帐内烛光摇曳。',characters:17,end:17}}});t.after(()=>view.dispose())
 await tick()
 const card=root.querySelector('[data-prompt-id=prompt_one]');assert.ok(card,'提示词卡片存在')
 assert.equal(card.querySelector('h4').textContent,'分片 1 · 8秒 · 文生视频');assert.equal(card.querySelector('.production-prompt-body').textContent,'[Shot 1] 营帐内烛光摇曳。')
 assert.doesNotMatch(card.textContent,/prompt_one|clip_one|artifacts\/|revision/);assert.ok(asked.some(path=>path.includes('prompt_one.txt')))
 assert.ok([...card.querySelectorAll('button')].some(b=>b.textContent==='编辑正文'))
 // 重画不重复读取，正文立即显示；产物版本变化后才重新读取。
 const reads=()=>asked.filter(path=>path.includes('prompt_one.txt')).length,before=reads()
 view.update(structuredClone(p));assert.equal(root.querySelector('[data-prompt-id=prompt_one] .production-prompt-body').textContent,'[Shot 1] 营帐内烛光摇曳。');await tick();assert.equal(reads(),before)
 const changed=structuredClone(p);changed.node_states.video_prompt.product_revision++;view.update(changed);await tick();assert.equal(reads(),before+1)
})

test('人物详情：人物图和每套造型可切换出图；参考图、资料和造型都在详情页编辑',async t=>{
 const {root}=fixture(t),p=shotListProject(),sent=[];let submitted
 const asset=(id,name)=>({id,name,description:name,image_ids:[],selected_image_id:null})
 p.asset_library.props=[asset('prop_a','手杖')]
 p.asset_library.character_looks=[{...asset('look_a','上朝'),image_ids:['img_1','img_2'],selected_image_id:'img_1',character_id:'character_private',prop_ids:['prop_a'],costume:'紫色官袍'},{...asset('look_b','居家'),character_id:'character_private',prop_ids:[],costume:'灰色外套'}]
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_preparation'},save:async value=>{sent.push(value);return p},request:async(path,options)=>{if(path.startsWith('production/')){submitted=JSON.parse(options.body);return {group_id:'group_test'}}return {project:p,total:1,items:[{id:'img_library',url:'/api/drama/images/img_library'}]}}});t.after(()=>view.dispose())
 const rows=[...root.querySelectorAll('.asset-row')];assert.deepEqual(rows.map(row=>row.dataset.assetId),['character_private'],'造型不单列');assert.match(rows[0].textContent,/造型待补充/);assert.match(rows[0].textContent,/造型：上朝、居家/)
 rows[0].click();const targets=()=>[...root.querySelectorAll('.asset-detail-targets [role=tab]')],pick=id=>targets().find(tab=>tab.dataset.target===id).click()
 assert.deepEqual(targets().map(tab=>tab.textContent),['人物图','造型1：上朝','造型2：居家']);assert.equal(targets()[0].getAttribute('aria-selected'),'true')
 pick('look_a');assert.match(root.querySelector('.asset-detail-result img').src,/img_1$/);assert.equal(root.querySelectorAll('.asset-detail-result img').length,1,'只显示当前使用的一张图')
 await namedButton(root,'移除图片').onclick();assert.deepEqual(sent.at(-1),{kind:'image_remove',stage:'asset_preparation',target_id:'look_a',image_id:'img_1'})
 namedButton(root,'重新生成').click();await tick();assert.equal(submitted.target_id,'look_a');assert.equal(Object.hasOwn(submitted,'image_requirement'),false,'未填写时不带图片要求')
 pick('look_b');assert.match(root.querySelector('.asset-detail-empty').textContent,/按造型文字换装/);const input=root.querySelector('.production-image-requirement');input.value=' 换成侧身站立 ';input.oninput()
 namedButton(root,'生成图片').click();await tick();assert.equal(submitted.target_id,'look_b');assert.equal(submitted.image_requirement,'换成侧身站立')
 pick('character_private');assert.equal(root.querySelector('.production-image-requirement').value,'','图片要求按人物图和造型分开保留')
 // 参考图：添加、造型沿用人物的参考图、移除。
 namedButton(root,'添加参考图').click();await tick();namedButton(root.querySelector('.production-import-source'),'从素材库导入').click();await tick()
 await namedButton(root.querySelector('.production-gallery'),'选用此图').onclick();assert.deepEqual(sent.at(-1),{kind:'reference_import',stage:'asset_preparation',target_id:'character_private',image_id:'img_library'})
 const withReference=structuredClone(p);withReference.asset_references=[{asset_id:'character_private',image_id:'img_ref'}];view.update(withReference)
 assert.match(root.querySelector('.asset-detail-reference img').src,/img_ref$/);pick('look_b');assert.match(root.querySelector('.asset-detail-work').textContent,/正在沿用人物的参考图/);assert.equal(namedButton(root,'移除参考图'),undefined);pick('character_private')
 await namedButton(root,'移除参考图').onclick();assert.deepEqual(sent.at(-1),{kind:'reference_remove',stage:'asset_preparation',target_id:'character_private'})
 // 编辑资料含声音特点；没改声音不提升声线版本。
 namedButton(root,'编辑资料').click();const form=root.querySelector('dialog');assert.match(form.textContent,/声音特点/);form.querySelector('[aria-label=描述]').value='改后的介绍';await namedButton(form,'保存').onclick()
 const person=sent.at(-1).value.characters.find(row=>row.id==='character_private');assert.equal(sent.at(-1).stage,'asset_preparation');assert.equal(person.description,'改后的介绍');assert.equal(person.voice_profile.revision,0)
 const page=assetPage(root).textContent;assert.match(page,/可选道具手杖/);assert.match(page,/衣服没写内搭、下装、鞋/);assert.doesNotMatch(page,/look_a|prop_a|character_private/)
 // 造型只含名称、基础特征、衣服、可选道具；道具逐个删除、下拉添加。
 root.querySelector('[data-look-id=look_a] button').click();await tick()
 const look=root.querySelector('.production-look-editor');assert.equal(look.querySelector('[aria-label=造型名称]').value,'上朝')
 assert.equal(look.querySelector('[aria-label=衣服]').value,'紫色官袍');assert.deepEqual([...look.querySelectorAll('.production-look-prop')].map(chip=>chip.firstChild.textContent),['手杖'])
 look.querySelector('[aria-label="删除道具：手杖"]').onclick();assert.equal(look.querySelectorAll('.production-look-prop').length,0)
 look.querySelector('[aria-label=造型名称]').value='早朝';look.querySelector('[aria-label=衣服]').value='绯色圆领官袍';look.querySelector('[aria-label="基础特征（外貌、身材、发型妆容）"]').value='束发，面容清瘦'
 await namedButton(look,'保存').onclick()
 const saved=sent.at(-1),edited=saved.value.character_looks.find(row=>row.id==='look_a');assert.equal(saved.kind,'product');assert.deepEqual(Object.keys(edited).sort(),['character_id','costume','description','id','image_ids','name','prop_ids','selected_image_id'])
 assert.deepEqual([edited.name,edited.character_id,edited.description,edited.costume,edited.prop_ids,edited.image_ids],['早朝','character_private','束发，面容清瘦','绯色圆领官袍',[],['img_1','img_2']]);assert.equal(saved.value.character_looks.length,2,'编辑不新增造型')
 namedButton(root,'新增造型').click();const added=root.querySelector('.production-look-editor');added.querySelector('[aria-label=造型名称]').value='出行';await namedButton(added,'保存').onclick();assert.equal(sent.at(-1).value.character_looks.length,3);assert.equal(sent.at(-1).value.character_looks[2].character_id,'character_private')
})

test('分镜页显示并可编辑场面调度、出镜方式、位置朝向、结束状态和分开的机位字段；视觉基调可查看和修改',async t=>{
 const {root}=fixture(t);let p=shotListProject(),command
 const first=p.shot_design.shots.find(s=>s.sequence===1);Object.assign(first,{area:'炮口左侧空地',background:'画面后方是观礼台',lighting:'正午顶光',camera_side:'炮身东侧',extras:'十余名炮兵列队'})
 first.characters[0]={...first.characters[0],position:'画左前景',facing:'面朝炮口',ending_state:'停在炮口前'}
 first.characters.push({character_id:'character_private',look_id:null,presence:'voice_only',position:'',facing:'',opening_state:'',ending_state:''})
 Object.assign(first.beats[0],{shot_size:'近景',camera_movement:'缓推',composition:'人物居中偏下'})
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'shot_design'},save:async value=>{command=value;if(value.kind==='product')p=editProjectProduct(p,value.stage,value.value,{expectedRevision:value.expected_revision});return p}});t.after(()=>view.dispose())
 const card=root.querySelector('.production-shot-card').textContent
 for(const text of ['炮旁准备区 · 炮口左侧空地','背景：画面后方是观礼台','光线：正午顶光','机位侧：炮身东侧','群众与次要人物：十余名炮兵列队','位置：画左前景','朝向：面朝炮口','结束：停在炮口前','画外音：巴比堪；不出现在画面里','景别：近景','机位与角度：缓慢推进的近景','运动：缓推','构图：人物居中偏下'])assert.ok(card.includes(text),text)
 const click=label=>[...root.querySelectorAll('button')].find(b=>b.textContent===label).click()
 const save=async()=>[...root.querySelectorAll('dialog button')].find(b=>b.textContent==='保存').onclick()
 click('编辑镜头');const presence=root.querySelector('dialog [aria-label="人物 2（巴比堪）出镜方式"]');assert.equal(presence.tagName,'SELECT');assert.equal(presence.value,'voice_only');presence.value='on_screen'
 root.querySelector('dialog [aria-label="人物 1（巴比堪）位置"]').value='画右中景';root.querySelector('dialog [aria-label=所在区域]').value='炮口右侧';await save()
 const saved=command.value.shots.find(s=>s.sequence===1);assert.equal(saved.area,'炮口右侧');assert.equal(saved.characters[0].position,'画右中景');assert.equal(saved.characters[0].ending_state,'停在炮口前');assert.equal(saved.characters[1].presence,'on_screen')
 click('编辑动作与声画');root.querySelector('dialog [aria-label=景别]').value='特写';await save();assert.equal(command.value.shots.find(s=>s.sequence===1).beats[0].shot_size,'特写')
 assert.match(root.querySelector('.production-episode-plan').textContent,/尚未设置视觉基调/);click('修改视觉基调');root.querySelector('dialog textarea').value=' 暖色低饱和，胶片颗粒 ';await save()
 assert.equal(command.kind,'basic_info');assert.equal(command.value.visual_style,'暖色低饱和，胶片颗粒');assert.equal(Object.hasOwn(command.value,'id'),false)
})
test('执行中轮询与事件刷新数据未变时不重建面板，数据变化时照常重绘',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_steady',name:'稳定刷新'})
 const view=createProjectDocumentView(root,{project:p,request:async()=>({project:p,execution_states:{}})});t.after(()=>view.dispose())
 const header=root.querySelector('.production-project-header')
 view.update(structuredClone(p),{executionStates:{}})
 await tick()
 assert.equal(root.querySelector('.production-project-header'),header)
 const next=structuredClone(p);next.basic_info.name='改名后'
 view.update(next,{executionStates:{}})
 assert.notEqual(root.querySelector('.production-project-header'),header)
 assert.equal(root.querySelector('.production-project-header h2').textContent,'改名后')
})
test('分集导出：合成视频按钮带本集ID，部分分片已生成即可合成，只列本集成片',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_compose',name:'合成'})
 p.script_adaptation.data.episodes=[{id:'ep_1',title:'第一集',scenes:[]},{id:'ep_2',title:'第二集',scenes:[]}]
 p.shot_design.shots=[{id:'shot_c1',episode_id:'ep_1',sequence:1,beats:[]},{id:'shot_c2',episode_id:'ep_2',sequence:2,beats:[]}]
 const clip=(id,sequence,shot)=>({id,sequence,duration_seconds:6,sources:[{shot_id:shot,beat_ids:[]}],mode:'text',first_image_id:null,last_image_id:null})
 p.clip_arrangement.clips=[clip('clip_c1',1,'shot_c1'),clip('clip_c2',2,'shot_c1'),clip('clip_c3',3,'shot_c2')]
 const take=(id,clip_id,status)=>({id,clip_id,mode:'text',prompt_id:'pr',prompt_revision:1,file_ref:`${id}.mp4`,duration_seconds:6,input_snapshot_ref:'s',reference_image_ids:[],voice_references:[],status})
 p.videos=[take('take_c1','clip_c1','candidate'),take('take_c3','clip_c3','rejected')]
 p.delivery.exports=[{id:'export_1',timeline_id:'tl_1',episode_id:'ep_1',input_snapshot_ref:'s',file_ref:'out1.mp4',subtitles_ref:null,validation_report_ref:'r1'},{id:'export_2',timeline_id:'tl_2',episode_id:'ep_2',input_snapshot_ref:'s',file_ref:'out2.mp4',subtitles_ref:null,validation_report_ref:'r2'}]
 const {productionControls}=await import('../src/client/production-controls.js'),runs=[]
 const render=episode=>{const section=document.createElement('section');root.replaceChildren(section);productionControls({root,section,project:p,stage:'delivery',episode,clipIds:new Set(p.clip_arrangement.clips.filter(c=>p.shot_design.shots.find(s=>s.id===c.sources[0].shot_id).episode_id===episode.id).map(c=>c.id)),command:async()=>{},request:async()=>({}),run:async(stage,input)=>runs.push([stage,input]),openEditor(){},openFields(){},openFile(){},fileUrl:ref=>`/f/${ref}`});return section}
 let section=render(p.script_adaptation.data.episodes[0]);const compose=[...section.querySelectorAll('button')].find(b=>b.textContent==='合成视频')
 assert.equal(compose.disabled,false);assert.match(section.querySelector('.production-compose-hint').textContent,/2 个分片，已生成 1 个/)
 compose.click();await tick();assert.deepEqual(runs,[['delivery',{unit_id:'ep_1'}]])
 assert.deepEqual([...section.querySelectorAll('.production-card h4')].map(h=>h.textContent),['第一集 · 合成视频'])
 // 第二集唯一的视频已拒绝：没有可合成的视频
 section=render(p.script_adaptation.data.episodes[1]);assert.equal([...section.querySelectorAll('button')].find(b=>b.textContent==='合成视频').disabled,true)
 assert.equal([...section.querySelectorAll('button')].some(b=>/剪辑|时间线/.test(b.textContent)),false)
})
test('视频生成：执行中的分片按钮显示生成中，重绘时已有视频元素复用不重新加载',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_video_busy',name:'视频'})
 p.shot_design.shots=[{id:'shot_v1',episode_id:'ep_1',sequence:1,beats:[]},{id:'shot_v2',episode_id:'ep_2',sequence:2,beats:[]}]
 const clip=(id,sequence,shot)=>({id,sequence,duration_seconds:6,sources:[{shot_id:shot,beat_ids:[]}],mode:'text',first_image_id:null,last_image_id:null})
 p.clip_arrangement.clips=[clip('clip_v1',1,'shot_v1'),clip('clip_v2',2,'shot_v1'),clip('clip_v3',3,'shot_v2')]
 p.videos=[{id:'take_v1',clip_id:'clip_v1',mode:'text',prompt_id:'pr',prompt_revision:1,file_ref:'ref_v1.mp4',duration_seconds:6,input_snapshot_ref:'s',reference_image_ids:[],voice_references:[],status:'candidate'}]
 const {productionControls}=await import('../src/client/production-controls.js')
 const render=(active,video)=>{const section=document.createElement('section');root.replaceChildren(section);productionControls({root,section,project:p,stage:'video_render',command:async()=>{},request:async()=>({}),run:async()=>{},openEditor(){},openFields(){},openFile(){},fileUrl:ref=>`/f/${ref}`,active,...(video?{video}:{})});return section}
 const busy=section=>[...section.querySelectorAll('.production-card')].map(card=>!!card.querySelector('button.production-generating[disabled][aria-busy=true]'))
 // 补缺：只有没有候选的分片在生成中
 assert.deepEqual(busy(render({task:{node_type:'video_render',metadata:{options:{}}}})),[false,true,true])
 // 指定集：只算该集分片
 assert.deepEqual(busy(render({task:{node_type:'video_render',metadata:{options:{unit_id:'ep_1'}}}})),[false,true,false])
 // 指定分片重生成：已有候选也算生成中
 assert.deepEqual(busy(render({task:{node_type:'video_render',metadata:{options:{unit_id:'clip_v1',regenerate:true}}}})),[true,false,false])
 assert.deepEqual(busy(render(null)),[false,false,false])
 // 排队中的任务也算：正在执行指定分片，排队补缺第2集
 {const section=document.createElement('section');root.replaceChildren(section);productionControls({root,section,project:p,stage:'video_render',command:async()=>{},request:async()=>({}),run:async()=>{},openEditor(){},openFields(){},openFile(){},fileUrl:ref=>`/f/${ref}`,active:{task:{node_type:'video_render',metadata:{options:{unit_id:'clip_v1',regenerate:true}}}},actives:[{task:{node_type:'video_render',metadata:{options:{unit_id:'clip_v1',regenerate:true}}}},{task:{node_type:'video_render',metadata:{options:{unit_id:'ep_2'}}}}]});assert.deepEqual(busy(section),[true,false,true])}
 // 传入的视频工厂被用于候选视频，同一地址拿到同一元素
 const cache=new Map(),video=src=>{if(!cache.has(src)){const v=document.createElement('video');v.src=src;cache.set(src,v)}return cache.get(src)}
 const first=render(null,video).querySelector('video'),second=render(null,video).querySelector('video')
 assert.equal(first,second);assert.equal(first.getAttribute('src'),'/f/ref_v1.mp4')
})
test('视图重绘时同一视频地址复用同一元素',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_video_keep',name:'视频复用'})
 p.shot_design.shots=[{id:'shot_k1',episode_id:p.script_adaptation.data.episodes[0]?.id??'ep_k',sequence:1,beats:[]}]
 p.clip_arrangement.clips=[{id:'clip_k1',sequence:1,duration_seconds:6,sources:[{shot_id:'shot_k1',beat_ids:[]}],mode:'text',first_image_id:null,last_image_id:null}]
 p.videos=[{id:'take_k1',clip_id:'clip_k1',mode:'text',prompt_id:'pr',prompt_revision:1,file_ref:'ref_k1.mp4',duration_seconds:6,input_snapshot_ref:'s',reference_image_ids:[],voice_references:[],status:'candidate'}]
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'video_render'}});t.after(()=>view.dispose())
 openStep(root,'video_render')
 const before=root.querySelector('video')
 assert.ok(before,'视频生成步骤应显示候选视频')
 const next=structuredClone(p);next.basic_info.name='重绘'
 view.update(next)
 assert.equal(root.querySelector('video'),before)
})

test('AI审核未通过的节点显示“人工通过”，点击提交后变为已完成；其他状态、已作废和执行中不显示',async t=>{
 const {root}=fixture(t),p=shotListProject(),saved=[],find=()=>[...root.querySelectorAll('button')].find(b=>b.textContent==='人工通过')
 const show=(stage,change,extra={})=>{const project=structuredClone(p);Object.assign(projectNodeStates(project)[stage],{status:'rejected',reason:'全文：仍需补充动作'},change);return createProjectDocumentView(root,{project,state:{documentStage:stage},...extra})}
 p.video_prompt.items=[{id:'prompt_a',clip_id:'clip_a',mode:'text',revision:1,prompt_ref:'artifacts/a.txt',reference_images:[],voice_references:[]}]
 for(const stage of ['script_adaptation','asset_design','shot_design','video_prompt']){const view=show(stage);assert.ok(find(),stage);view.dispose()}
 for(const [stage,change]of [['shot_design',{status:'confirmed'}],['shot_design',{reason:'已作废：引用的资产已不再收录'}],['clip_arrangement',{}]]){const view=show(stage,change);assert.equal(find(),undefined,stage+JSON.stringify(change));view.dispose()}
 {const view=show('script_adaptation',{status:'draft',reason:'人工修改，待重新核对'});assert.ok(find(),'人工编辑后可人工通过');view.dispose()}
 {const empty=createProjectDocument({id:'p_empty',name:'空'});empty.node_states.asset_design.status='draft';const view=createProjectDocumentView(root,{project:empty,state:{documentStage:'asset_design'}});assert.equal(find(),undefined,'没有内容时不显示');view.dispose()}
 const passed=structuredClone(p);Object.assign(projectNodeStates(passed).shot_design,{status:'confirmed',reason:'AI审核未通过，已人工通过'})
 const view=show('shot_design',{},{save:async command=>{saved.push(command);return passed}});t.after(()=>view.dispose())
 assert.equal(root.querySelector('.production-section .node-data-tag').textContent,'未通过')
 find().click();await tick()
 assert.deepEqual(saved,[{kind:'approve_review',stage:'shot_design',expected_revision:projectNodeStates(p).shot_design.product_revision}])
 assert.equal(find(),undefined);assert.match(root.querySelector('.node-ui-failure').textContent,/已人工通过/)
})

test('视频提示词导出链接：没有提示词时不显示，单集只有全部，多集另有本集并带集ID',t=>{
 const {root}=fixture(t),links=()=>[...root.querySelectorAll('.production-prompt-export a')],show=p=>createProjectDocumentView(root,{project:p,sessionId:'session',state:{documentStage:'video_prompt'},request:async()=>({body:'正文',characters:2,end:2})})
 const p=shotListProject(),shot=p.shot_design.shots[0],episode=p.script_adaptation.data.episodes[0]
 p.script_adaptation.data.episodes=[episode];let view=show(p);assert.equal(links().length,0);view.dispose()
 p.clip_arrangement.clips=[{id:'clip_one',sequence:1,mode:'text',duration_seconds:8,first_image_id:null,last_image_id:null,sources:[{shot_id:shot.id,beat_ids:shot.beats.map(b=>b.id)}]}]
 p.video_prompt.items=[{id:'prompt_one',clip_id:'clip_one',mode:'text',revision:1,prompt_ref:'artifacts/prompt_one.txt',reference_images:[],voice_references:[]}]
 view=show(p);assert.deepEqual(links().map(a=>[a.textContent,a.getAttribute('href')]),[['导出全部提示词 TXT','/api/drama/production-prompts?session_id=session']]);view.dispose()
 p.script_adaptation.data.episodes=[episode,{...structuredClone(episode),id:'episode_two',title:'集结'}]
 view=show(p);t.after(()=>view.dispose())
 assert.deepEqual(links().map(a=>a.textContent),['导出本集提示词 TXT','导出全部提示词 TXT']);assert.equal(new URL(links()[0].href,'http://x').searchParams.get('unit_id'),episode.id)
 root.querySelectorAll('.production-episode-tabs [role=tab]')[1].click();assert.deepEqual(links().map(a=>a.textContent),['导出全部提示词 TXT'],'本集没有提示词时只保留全部')
})

test('视频提示词可导出 ComfyUI：没有提示词时不显示，LoRA 默认官方 Turbo，切换后链接跟着变',t=>{
 const {root}=fixture(t),links=()=>[...root.querySelectorAll('.production-comfy-export a')],show=p=>createProjectDocumentView(root,{project:p,sessionId:'session',state:{documentStage:'video_prompt'},request:async()=>({body:'正文',characters:2,end:2})})
 const p=shotListProject(),shot=p.shot_design.shots[0],episode=p.script_adaptation.data.episodes[0]
 p.script_adaptation.data.episodes=[episode];let view=show(p);assert.equal(links().length,0);view.dispose()
 p.clip_arrangement.clips=[{id:'clip_one',sequence:1,mode:'text',duration_seconds:8,first_image_id:null,last_image_id:null,sources:[{shot_id:shot.id,beat_ids:shot.beats.map(b=>b.id)}]}]
 p.video_prompt.items=[{id:'prompt_one',clip_id:'clip_one',mode:'text',revision:1,prompt_ref:'artifacts/prompt_one.txt',reference_images:[],voice_references:[]}]
 view=show(p);assert.equal(root.querySelector('.production-comfy-export select').value,'turbo');assert.deepEqual(links().map(a=>[a.textContent,new URL(a.href,'http://x').searchParams.get('lora')]),[['导出全部 ComfyUI','turbo']]);view.dispose()
 p.script_adaptation.data.episodes=[episode,{...structuredClone(episode),id:'episode_two',title:'集结'}]
 view=show(p);t.after(()=>view.dispose())
 assert.deepEqual(links().map(a=>a.textContent),['导出本集 ComfyUI','导出全部 ComfyUI']);assert.equal(new URL(links()[0].href,'http://x').searchParams.get('unit_id'),episode.id)
 const select=root.querySelector('.production-comfy-export select');select.value='none';select.dispatchEvent(new root.ownerDocument.defaultView.Event('change'))
 assert.equal(new URL(links()[0].href,'http://x').searchParams.get('lora'),'none')
 root.querySelectorAll('.production-episode-tabs [role=tab]')[1].click();assert.deepEqual(links().map(a=>a.textContent),['导出全部 ComfyUI'],'本集没有提示词时只保留全部')
})

test('文本与参考图同时执行：两个步骤各自显示执行中，并可分别停止',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_parallel',name:'并行'}),row=(id,node_type)=>({group:{id},task:{id,node_type,task_status:'running',metadata:{production:true}}}),actives=[row('g_image','asset_preparation'),row('g_text','asset_design')],posts=[]
 t.mock.method(globalThis,'setInterval',()=>({}));t.mock.method(globalThis,'clearInterval',()=>{})
 const view=createProjectDocumentView(root,{project:p,state:{documentStage:'asset_design'},sessionId:'s',request:async(path,options)=>{if(options?.method==='POST')posts.push(path);return {project:p,active_execution:actives[0],active_executions:actives}}});t.after(()=>view.dispose());await tick()
 assert.equal(root.querySelector('.production-section .node-data-tag').textContent,'执行中');assert.ok([...root.querySelectorAll('button')].some(b=>b.textContent==='停止生图任务'))
 const press=text=>[...root.querySelectorAll('button')].find(b=>b.textContent===text).onclick()
 await press('停止当前任务');await press('停止生图任务')
 assert.deepEqual(posts,['production-tasks/g_text/cancel','production-tasks/g_image/cancel'])
})

test('多集多任务：分集视图只标出本集任务，其他任务按名称和集数分别停止，视频执行中仍可人工通过',async t=>{
 const {root}=fixture(t),p=createProjectDocument({id:'p_multi',name:'多集'}),posts=[]
 p.script_adaptation.data.episodes=[{id:'ep_1',title:'一',scenes:[]},{id:'ep_2',title:'二',scenes:[]}]
 p.shot_design.shots=[{id:'s2',episode_id:'ep_2',sequence:1,scene_id:null,characters:[],props:[],beats:[],reference_images:[]}];p.node_states.shot_design.status='draft'
 const row=(id,node_type,task_status,episode)=>({group:{id},task:{id,node_type,task_status,metadata:{production:true,episode_ids:[episode]}}}),actives=[row('g_1','video_render','running','ep_1'),row('g_2','video_render','queued','ep_2')]
 t.mock.method(globalThis,'setInterval',()=>({}));t.mock.method(globalThis,'clearInterval',()=>{})
 const view=createProjectDocumentView(root,{project:p,state:{documentGroup:'episodes',documentStage:'shot_design',documentEpisode:'ep_2'},sessionId:'s',save:async()=>p,request:async(path,options)=>{if(options?.method==='POST')posts.push(path);return {project:p,active_execution:actives[0],active_executions:actives}}});t.after(()=>view.dispose());await tick()
 const texts=()=>[...root.querySelectorAll('button')].map(b=>b.textContent),press=text=>[...root.querySelectorAll('button')].find(b=>b.textContent===text).onclick()
 assert.ok(texts().includes('人工通过'));assert.ok(!texts().includes('停止当前任务'))
 await press('停止：视频与声音（第1集）');await press('取消排队：视频与声音（第2集）')
 assert.deepEqual(posts,['production-tasks/g_1/cancel','production-tasks/g_2/cancel'])
})
