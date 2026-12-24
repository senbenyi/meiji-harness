import {createRulesDetail} from './ui/rules-detail.js'
import {projectNodeStates,episodePlan,episodeLength,promptTitle,hasTextProduct} from '../shared/production/production_stages.js'
import {renderShotList} from '../node_box/shot_design/ui/shot-list.js'
import {scriptImport} from '../node_box/project/ui/panel/script-import.js'
import {projectDialog} from '../node_box/project/ui/panel/project-forms.js'
import {createMemoryPanel} from './memory-panel.js'
import {productionControls} from './production-controls.js'
import {element,showPanelDialog} from './ui/panel-dom.js'
import {readable} from './ui/readable.js'
import {personalClothing} from '../node_box/asset_preparation/ui/asset-definition.js'
import {projectStages,stageProduct} from '../shared/production/production_stages.js'
import {createTaskHistory} from '@agent-modules/task/ui'
import {taskHistoryPresentation} from './ui/task-presentation.js'
import {isMediaTask,coversEpisode} from '../shared/production/production_stages.js'

// 对齐a_drama_detail.json的data顺序；文档草案不作为运行时配置读取。
const panelStages=Object.freeze([
 ['script_adaptation','script_adaptation','剧本改编'],
 ['asset_design','asset_design','资产设定'],
 ['shot_design','shot_design','分镜'],
 ['asset_preparation','asset_preparation','参考图'],
 ['clip_arrangement','clip_arrangement','分片编排'],
 ['video_prompt','video_prompt','视频提示词'],
 ['video_render','video_render','视频生成'],
 ['video_delivery','delivery','分集导出'],
].map(([key,id,title])=>({...projectStages.find(stage=>stage.id===id),key,title})))

// 左侧一级分类：剧集制作下按集展示各步骤，其余两项显示全剧内容。
// 资产设定分类同时承载资产设定（文字）与参考图（asset_preparation）两个节点：同一资产一张卡片，定义与图片放在一起。
const navGroups=Object.freeze([{id:'script_adaptation',title:'剧本改编'},{id:'episodes',title:'剧集制作'},{id:'asset_design',title:'资产设定'}])
const groupMembers={asset_design:['asset_design','asset_preparation']}
const episodeSteps=Object.freeze([['asset_design','资产提取'],['shot_design','分镜'],['clip_arrangement','分片编排'],['video_prompt','视频提示词'],['video_render','视频生成'],['delivery','分集导出']])
// 这些步骤可以只对一集执行。
const episodeUnitStages=['asset_design','shot_design','clip_arrangement','video_prompt','video_render']
const labels={empty:'未开始',partial:'未完成',draft:'待核对',confirmed:'已完成',rejected:'未通过'}
// 状态仅用于展示：有候选不等于完成，真实活动任务优先于历史终态。
function workflowStatus(node,stage,active,execution){
 if(active?.task?.node_type===stage)return {tone:'pending',label:'执行中',running:true}
 if(execution?.status==='failed')return {tone:'error',label:'执行失败'}
 if(node.status==='rejected'&&node.reason.startsWith('已作废'))return {tone:'error',label:'已作废'}
 if(node.status==='rejected'||execution?.status==='rejected')return {tone:'error',label:'未通过'}
 if(node.status==='confirmed')return {tone:'complete',label:stage==='asset_preparation'?'已通过':labels.confirmed}
 if(execution?.status==='cancelled')return {tone:'pending',label:'已停止'}
 return {tone:'pending',label:labels[node.status]||'未完成'}
}
export function createProjectDocumentView(root,{project:initial,executionStates:initialExecutions={},save,request,openTasks,remove,state={},sessionId}={}){
 let project=initial,alive=true,dialog=null,busy=false,recordView=null,active=null,actives=[],poll=null,opinionPending=null,mediaControls=null,sourceControlsDispose=null,painted=null
 const storyBodies=new Map()
 // 视频元素按地址复用：重绘时把同一个元素挂回去，正在播放或已缓冲的视频不重新加载。
 const videos=new Map();let usedVideos=new Set()
 const videoFor=src=>{usedVideos.add(src);let video=videos.get(src);if(!video){video=element('video');video.controls=true;video.preload='metadata';video.src=src;videos.set(src,video)}return video}
 let executionStates=initialExecutions,assetStates={}
 const errors=new Map()
 const isActiveConflict=cause=>cause.code==='PROJECT_ACTIVE'||['短剧已有执行任务','短剧任务正在执行'].includes(cause.message)
 const setError=(cause,stage=state.documentStage)=>errors.set(stage,{message:cause.message,activeConflict:isActiveConflict(cause)})
 const memoryPanel=createMemoryPanel(root,{request})
 state.documentStage=panelStages.find(stage=>stage.key===state.documentStage||stage.id===state.documentStage)?.id||(state.documentStage==='project'?'project':panelStages[0].id)
 const acceptProject=next=>{for(const key of Object.keys(projectNodeStates(next))){if(state.documentOpinions?.[key]===projectNodeStates(project)[key]?.opinion)state.documentOpinions[key]=projectNodeStates(next)[key].opinion}project=next}
 const button=(text,action,className='')=>{const b=element('button',text,className);b.type='button';b.onclick=action;b.disabled=!action;return b}
 const commit=async command=>{if(!save)throw new Error('保存接口不可用');const stage=command.stage||command.node_type||state.documentStage;busy=true;try{const result=await save(command);if(alive&&result?.basic_info)acceptProject(result);errors.delete(stage);return result}finally{busy=false}}
 const fileUrl=(ref,download=false,groupId)=>`/api/drama/production-file?${new URLSearchParams({session_id:sessionId||'',ref,...(download?{download:'1'}:{}),...(groupId?{group_id:groupId}:{})})}`
 const reload=async()=>{const data=await request('project');if(!alive)return;if(data.project)acceptProject(data.project);executionStates=data.execution_states||{};assetStates=data.asset_image_states||{};sessionId=data.session_id||sessionId;active=data.active_execution||null;actives=data.active_executions||(active?[active]:[]);{const live=new Set(actives.map(row=>row.group?.id));for(const [stage,cause]of errors)if(cause.activeConflict){cause.groups||=[...live];if(!active||cause.groups.some(id=>!live.has(id)))errors.delete(stage)}}if(!dialog&&!root.querySelector('dialog[open]')&&!root.getRootNode().activeElement?.classList.contains('node-ui-opinion'))repaint();return data}
 // 轮询与SSE刷新只在渲染输入变化时重绘；整块重建会销毁<video>，导致播放器反复加载。
 const signature=()=>JSON.stringify([project,executionStates,assetStates,active&&[active.group?.id,active.task?.id,active.task?.node_type,active.task?.task_status,!!active.task?.metadata?.production],actives.map(row=>[row.group?.id,row.task?.id,row.task?.task_status]),[...errors],state])
 const repaint=()=>{if(signature()!==painted)paint()}
 const follow=()=>{if(!alive||poll||!request)return;poll=setInterval(()=>{if(!alive||recordView||!active&&![...errors.values()].some(cause=>cause.activeConflict)&&!Object.values(projectNodeStates(project)).some(n=>n.status==='partial'))return;void reload().catch(()=>{})},2000)}
 const run=async(stage,input=stage==='script_adaptation'?{regenerate:true}:{})=>{if(busy)return;await opinionPending;errors.delete(stage);busy=true;try{const node=projectNodeStates(project)[stage],instruction=state.documentOpinions?.[stage]??node.opinion;const result=await request(`production/${stage}`,{method:'POST',headers:{'Content-Type':'application/json','X-Drama-Request':'1'},body:JSON.stringify({project_id:project.basic_info.id,request_id:crypto.randomUUID(),instruction,...input})});state.activeGroup=result.group_id;errors.delete(stage);await reload();follow()}catch(cause){setError(cause,stage);if(isActiveConflict(cause)){await reload().catch(()=>{});follow()}}finally{busy=false;if(alive)paint()}}
 const resume=async(stage)=>{const groupId=executionStates[stage]?.group_id;if(!groupId)throw new Error('找不到可续接任务');await run(stage,{resume_of:groupId})}
 const close=()=>{if(dialog?.open)dialog.close();dialog?.remove();dialog=null}
 const editor=(title,value,makeCommand,{text=false,readOnly=false,inlineRefs=true}={})=>{
  close();dialog=element('dialog','','details-dialog production-editor');dialog.setAttribute('aria-label',title);const owned=dialog;owned.addEventListener('close',()=>{owned.remove();if(dialog===owned)dialog=null},{once:true})
  const heading=element('h3',title),input=element('textarea','','production-editor-input'),failure=element('p','','error'),footer=element('div','','node-ui-buttons')
  input.setAttribute('aria-label',title);input.value=text?value:JSON.stringify(value,null,2);input.spellcheck=false;input.readOnly=readOnly
  const saveButton=button('保存',async()=>{if(busy)return;failure.textContent='';saveButton.disabled=true;try{const next=text?input.value:JSON.parse(input.value);await commit(makeCommand(next));if(alive){close();paint()}}catch(cause){failure.textContent=cause.message}finally{saveButton.disabled=false}})
  footer.append(button(readOnly?'关闭':'取消',close));if(!readOnly)footer.append(saveButton);dialog.append(heading,...(!text&&!readOnly&&inlineRefs?[element('p','正文引用可填写 {"$text":"正文","$format":"txt"}，保存时程序会创建文件。','meta')]:[]),input,failure,footer);root.append(dialog);showPanelDialog(dialog)
 }
 const scriptLibrary=request?{listScripts:async()=> (await request('library')).assets,readScript:async id=>(await request(`library/scripts/${encodeURIComponent(id)}`)).body}:{}
 const editProjectInfo=()=>{
  close();const snapshot=structuredClone(project),revision=snapshot.node_states.project.product_revision
  const owned=projectDialog(root,async fields=>{await commit({kind:'basic_info',value:{...fields.basic_info,output_language:snapshot.basic_info.output_language},...(fields.source?{source:fields.source}:{}),expected_revision:revision});if(alive&&dialog===owned){owned.close();paint()}},{project:snapshot,maxScriptBytes:24*1024*1024,...scriptLibrary})
  dialog=owned;owned.addEventListener('close',()=>{if(dialog===owned)dialog=null},{once:true})
 }
 const fieldNames={voice_description:'声音特点',group_key:'所属人物或人群',costume:'衣服',estimated_seconds:'估算时长（秒）',估算时长秒:'估算时长（秒）',episode_minutes:'每集参考时长（分钟）',tolerance_percent:'上下浮动（%）',location:'地点',time:'时间',interior_exterior:'内外景',social_role:'团队身份与职能',motivation:'人物动机',relationships:'人物关系',body:'正文',name:'名称',title:'标题',summary:'摘要',description:'描述',arc:'人物变化',function:'叙事作用',instruction:'改编指引',layout:'固定布局',entrances:'出入口',landmarks:'固定地标',hair_and_makeup:'发型与妆容',start:'原文起点（字符）',end:'原文终点（不含）',action:'动作',camera:'机位与角度',shot_size:'景别',camera_movement:'运动',composition:'构图',area:'所在区域',background:'背景与地标',lighting:'光线',camera_side:'机位侧',extras:'群众与次要人物',visual_style:'视觉基调（色调、光线质感、镜头风格）',scene_changes:'场景变化',effects:'特效',text:'对白原文',emotion:'情绪',volume:'音量',pace:'语速',breath:'气息',soundscape:'环境声',music:'配乐',duration_seconds:'时长（秒）',in_seconds:'入点（秒）',out_seconds:'出点（秒）',position_seconds:'时间线位置（秒）',fade_seconds:'淡入淡出时长（秒）',width:'输出宽度',height:'输出高度',fps:'每秒帧数',subtitle_mode:'字幕模式',normalize_audio:'统一响度'}
 const clock=seconds=>`${Math.floor(seconds/60)} 分 ${String(seconds%60).padStart(2,'0')} 秒`
 const openFields=(title,values,makeCommand,choices={})=>{
  close();dialog=element('dialog','','production-editor');dialog.setAttribute('aria-label',title);const owned=dialog;owned.addEventListener('close',()=>{owned.remove();if(dialog===owned)dialog=null},{once:true});const form=element('div','','production-field-form'),inputs={},failure=element('p','','error')
  dialog.append(element('h3',title))
  for(const [key,value]of Object.entries(values)){const label=element('label',fieldNames[key]||key),input=element(typeof value==='number'||typeof value==='boolean'?'input':choices[key]||key==='subtitle_mode'?'select':'textarea');input.setAttribute('aria-label',fieldNames[key]||key);if(typeof value==='number'){input.type='number';input.step='any'}if(typeof value==='boolean'){input.type='checkbox';input.checked=value}if(choices[key])for(const choice of choices[key]){const option=element('option',choice.label);option.value=choice.value;input.append(option)}if(key==='subtitle_mode'){for(const [v,t]of [['sidecar','外挂字幕SRT'],['burn','字幕烧入画面']]){const option=element('option',t);option.value=v;input.append(option)}}input.value=String(value);inputs[key]=input;label.append(input);form.append(label)}
  const footer=element('div','','node-ui-buttons');footer.append(button('取消',close),button('保存',async()=>{if(busy)return;try{const value=Object.fromEntries(Object.entries(inputs).map(([key,input])=>[key,typeof values[key]==='number'?Number(input.value):typeof values[key]==='boolean'?input.checked:input.value]));await commit(makeCommand(value));close();paint()}catch(cause){failure.textContent=cause.message}}));dialog.append(form,failure,footer);root.append(dialog);showPanelDialog(dialog)
 }
 const replaceEntity=(product,id,fields)=>{const next=structuredClone(product);let found=false;const walk=value=>{if(!value||typeof value!=='object')return;if(value.id===id){Object.assign(value,fields);found=true;return}for(const item of Object.values(value))if(item&&typeof item==='object')walk(item)};walk(next);if(!found)throw new Error('编辑对象不存在');return next}
 const promptTexts=new Map()
 const openFile=async(ref,stage,{readOnly=false,groupId}={})=>{
  try{
   const fetchPage=async start=>request(`production-file?${new URLSearchParams({ref,start:String(start),end:String(start+16000),...(groupId?{group_id:groupId}:{})})}`)
   const first=await fetchPage(0);let text=first.body;const length=first.characters
   if(length>240000){
    editor('完整记录文件（按页读取）',text,()=>({}),{text:true,readOnly:true});const owned=dialog,position=element('span',`0–${first.end} / ${length}`),bar=element('div','','node-ui-buttons');let offset=0
    const load=async value=>{try{offset=Math.max(0,Math.min(Math.floor((length-1)/16000)*16000,value));const page=await fetchPage(offset);if(dialog!==owned)return;owned.querySelector('textarea').value=page.body;position.textContent=`${offset}–${page.end} / ${length}`}catch(cause){position.textContent=cause.message}}
    bar.append(button('上一页',()=>load(offset-16000)),position,button('下一页',()=>load(offset+16000)));owned.append(bar)
   }else{for(let start=16000;start<length;start+=16000)text+=(await fetchPage(start)).body;editor('查看/编辑正文',text,value=>({kind:'artifact_text',stage,ref,value,expected_revision:projectNodeStates(project)[stage].product_revision}),{text:true,readOnly})}
   const link=element('a','下载完整文件');link.href=fileUrl(ref,true,groupId);dialog.append(link)
  }catch(cause){setError(cause,stage);paint()}
 }
 const showStoryBody=(card,ref)=>{
  const body=element('p','正在加载正文…','production-text');card.append(body)
  const key=project.basic_info.id+':'+ref
  const load=async()=>{
   body.setAttribute('aria-busy','true')
   try{
    if(!storyBodies.has(key))storyBodies.set(key,(async()=>{
     const page=async start=>request(`production-file?${new URLSearchParams({ref,start:String(start),end:String(start+16000)})}`)
     const first=await page(0);let text=first.body
     for(let start=16000;start<first.characters;start+=16000)text+=(await page(start)).body
     return text
    })().catch(cause=>{storyBodies.delete(key);throw cause}))
    const text=await storyBodies.get(key)
    if(alive&&body.isConnected)body.textContent=text
   }catch{
    if(alive&&body.isConnected){body.textContent='正文加载失败，请重试。';body.append(button('重试加载正文',load))}
   }finally{body.setAttribute('aria-busy','false')}
  }
  void load()
 }
 // 渲染过程会规范化界面状态，签名在渲染完成后记录。
 function paint(){if(!alive||recordView)return;usedVideos=new Set();render();for(const src of [...videos.keys()])if(!usedVideos.has(src))videos.delete(src);painted=signature()}
 function render(){const error=errors.get(state.documentStage)?.message||'';mediaControls?.dispose();sourceControlsDispose?.();sourceControlsDispose=null;root.replaceChildren();root.classList.add('project-production','production-workspace')
  // 图片、视频和导出执行时仍可编辑和切换设置；其余任务执行时需等待。
  const blocked=actives.some(row=>!isMediaTask(row.task))||active&&!actives.length
  const statuses=new Map(projectStages.map(stage=>[stage.id,workflowStatus(projectNodeStates(project)[stage.id],stage.id,actives.find(row=>row.task?.node_type===stage.id)||active,executionStates[stage.id])])),completed=panelStages.filter(stage=>statuses.get(stage.id).tone==='complete').length
  const head=element('header','','production-project-header'),identity=element('div','','production-project-identity'),tools=element('nav','','production-project-tools')
  identity.append(element('h2',project.basic_info.name),element('span',`已完成 ${completed} / ${panelStages.length}`,'production-progress'));tools.setAttribute('aria-label','短剧记忆工具');if(save){const reviewOn=project.basic_info.review_enabled!==false,toggle=button(`AI审核：${reviewOn?'开':'关'}`,blocked?null:async()=>{if(busy)return;try{await commit({kind:'review_setting',stage:'project',enabled:!reviewOn})}catch(cause){setError(cause)}paint()},'production-review-toggle');toggle.setAttribute('role','switch');toggle.setAttribute('aria-checked',String(reviewOn));toggle.title=blocked?'有任务在执行，结束后可切换':reviewOn?'开启：剧本、资产设定、分镜、视频提示词生成后先经AI独立审核':'关闭：AI节点生成后不再审核，直接完成';tools.append(toggle)}if(request)tools.append(button('短剧记忆',()=>memoryPanel.open('project')),button('Drama通用偏好',()=>memoryPanel.open('engineering')));if(remove)tools.append(button('删除短剧',remove,'production-danger'));head.append(identity,tools);root.append(head)
  const layout=element('div','','production-layout'),workflow=element('aside','','production-workflow'),nav=element('nav','','production-step-nav stage-overview'),body=element('section','','production-step-content session-body'),workflowHead=element('div','','production-workflow-heading'),legend=element('div','','production-workflow-legend')
  workflowHead.append(element('h3','制作流程'),element('span',`${navGroups.length} 个分类`));for(const [tone,text]of [['complete','完成'],['error','未通过 / 失败'],['pending','未完成']]){const item=element('span',text);item.dataset.tone=tone;legend.append(item)}workflow.append(workflowHead,legend,nav)
  nav.setAttribute('role','tablist');nav.setAttribute('aria-label','短剧制作步骤');nav.setAttribute('aria-orientation','vertical');body.setAttribute('role','tabpanel');body.id=`product-${project.basic_info.id}`
  // 分类与当前步骤保持一致：外部只设置了documentStage时按步骤推断分类。
  const stepIds=episodeSteps.map(([id])=>id)
  // 参考图已并入资产设定分类。
  if(state.documentStage==='asset_preparation'){state.documentStage='asset_design';state.documentGroup='asset_design'}
  if(state.documentStage==='project')state.documentGroup='project'
  else if(state.documentGroup==='episodes'?!stepIds.includes(state.documentStage):state.documentGroup!==state.documentStage)state.documentGroup=['script_adaptation','asset_design'].includes(state.documentStage)?state.documentStage:'episodes'
  const scriptEpisodes=project.script_adaptation.data.episodes,scoped=state.documentGroup==='episodes',episode=scoped?scriptEpisodes.find(row=>row.id===state.documentEpisode)||scriptEpisodes[0]||null:null
  if(scoped)state.documentEpisode=episode?.id
  // 分集视图只把覆盖本集的任务算作本集执行中；其他集的任务在操作行单独列出。
  const ownTask=(stageId,row)=>row.task?.node_type===stageId&&(!scoped||!episode||coversEpisode(row.task,episode.id))
  if(scoped)for(const id of stepIds)if(actives.some(row=>row.task?.node_type===id)&&!actives.some(row=>ownTask(id,row)))statuses.set(id,workflowStatus(projectNodeStates(project)[id],id,null,executionStates[id]))
  const openGroup=id=>{state.documentGroup=id;state.documentStage=id==='episodes'?(stepIds.includes(state.episodeStage)?state.episodeStage:stepIds[0]):id;paint();root.querySelector('.production-step-nav [aria-selected=true]')?.focus()}
  for(const [index,group]of navGroups.entries()){
   const members=group.id==='episodes'?stepIds:groupMembers[group.id]||[group.id],tones=members.map(id=>statuses.get(id)),running=tones.some(row=>row.running)
   const status=members.length===1?tones[0]:{tone:tones.some(row=>row.tone==='error')?'error':tones.every(row=>row.tone==='complete')?'complete':'pending',label:running?'执行中':tones.some(row=>row.tone==='error')?'有步骤未通过':tones.every(row=>row.tone==='complete')?'已完成':'未完成',running}
   const selected=group.id===state.documentGroup,b=button('',()=>openGroup(group.id),'stage')
   const marker=element('span','','production-step-marker'),copy=element('span','','production-step-copy');marker.setAttribute('aria-hidden','true');copy.append(element('span',`${index+1}. ${group.title}`,'production-step-title'));if(group.id==='episodes'&&scriptEpisodes.length)copy.append(element('small',`共 ${scriptEpisodes.length} 集`,'production-step-status'));else if(status.tone==='error'||status.running||['待核对','已停止'].includes(status.label))copy.append(element('small',status.label,'production-step-status'));b.append(marker,copy);b.dataset.tone=status.tone;b.dataset.running=String(!!status.running);b.setAttribute('aria-label',`${index+1}. ${group.title}，${status.label}`)
   b.id=`group-${group.id}`;b.dataset.group=group.id;if(group.id!=='episodes'){b.dataset.stage=group.id;b.dataset.node=panelStages.find(row=>row.id===group.id).key}b.setAttribute('role','tab');b.setAttribute('aria-selected',String(selected));b.setAttribute('aria-controls',body.id);b.tabIndex=selected||!navGroups.some(row=>row.id===state.documentGroup)&&index===0?0:-1
   b.onkeydown=event=>{const move={ArrowDown:1,ArrowUp:-1,ArrowRight:1,ArrowLeft:-1}[event.key];let target;if(move)target=(index+move+navGroups.length)%navGroups.length;else if(event.key==='Home')target=0;else if(event.key==='End')target=navGroups.length-1;if(target===undefined)return;event.preventDefault();openGroup(navGroups[target].id)}
   nav.append(b)
  }
  const resources=element('nav','','production-project-nav');resources.setAttribute('aria-label','剧本资料')
  for(const id of ['project']){
   const stage=projectStages.find(row=>row.id===id),status=statuses.get(id),selected=id===state.documentStage,b=button(stage.title,()=>{state.documentStage=id;paint();root.querySelector(`[data-stage=${id}]`)?.focus()},'production-project-link')
   b.id=`step-${id}`;b.dataset.stage=id;b.dataset.tone=status.tone;b.dataset.running=String(!!status.running);b.setAttribute('aria-label',`${stage.title}，${status.label}`);b.setAttribute('aria-pressed',String(selected));b.setAttribute('aria-controls',body.id);resources.append(b)
   if(status.tone==='error'||status.running||['待核对','已停止'].includes(status.label))b.append(element('small',status.label,'production-step-status'))
  }
  workflow.prepend(element('h4','剧本资料','production-project-nav-title'),resources)
  const stage=panelStages.find(row=>row.id===state.documentStage)||projectStages.find(row=>row.id===state.documentStage)||panelStages[0],node=projectNodeStates(project)[stage.id],section=element('section','','production-section script-node'),title=element('div','','section-head')
  const merged=!scoped&&stage.id==='asset_design';section.dataset.nodeType=stage.id;section.dataset.status=node.status;section.dataset.tone=statuses.get(stage.id).tone;const episodeNumber=episode?scriptEpisodes.indexOf(episode)+1:0,stepTitle=scoped?episodeSteps.find(([id])=>id===stage.id)?.[1]||stage.title:stage.title
  if(scoped)state.episodeStage=stage.id
  title.append(element('h3',scoped&&episode?`第${episodeNumber}集 · ${stepTitle}`:stepTitle),element('span',statuses.get(stage.id).label,'node-data-tag'));section.append(title)
  // 上级修改后本步已过期：提示重做，或由人确认内容仍然有效。
  {const stale=project.stale_steps.find(row=>row.stage===stage.id&&(row.episode_id===null||scoped&&episode&&row.episode_id===episode.id));if(stale){const notice=element('div','','production-stale');notice.append(element('p',`${stale.reason}，这一步的内容已过期。请重新生成或按意见修改；确认不受影响时可以保留。`),button('内容仍然有效',async()=>{await commit({kind:'clear_stale',stage:stage.id,episode_id:stale.episode_id});paint()}));section.append(notice)}}
  // 本集范围：镜头、分片和资产的ID集合，用于只展示这一集的内容。
  const unitInput=scoped&&episode&&episodeUnitStages.includes(stage.id)?{unit_id:episode.id}:undefined
  const episodeShots=episode?project.shot_design.shots.filter(shot=>shot.episode_id===episode.id):[],episodeShotIds=new Set(episodeShots.map(shot=>shot.id)),episodeClipIds=new Set(episode?project.clip_arrangement.clips.filter(clip=>episodeShotIds.has(clip.sources[0]?.shot_id)).map(clip=>clip.id):[])
  const episodeAssetIds=scoped&&episode&&stage.id==='asset_design'?new Set(project.episode_assets.find(row=>row.episode_id===episode.id)?.asset_ids||[]):null
  const ui=element('div','','node-ui'),toolbar=element('div','','node-ui-buttons'),records=element('nav','','node-ui-records'),actions=element('div','','node-ui-execution')
  records.append(button('任务历史',request?()=>showHistory(stage):undefined))
  if(['ai','image','video'].includes(stage.kind))records.append(button('规则管理',()=>showRules(stage)))
  const product=stageProduct(project,stage.id)
  if(!['project','script_adaptation'].includes(stage.id))actions.append(button('人工编辑产物',()=>editor(`编辑${stage.title}`,stage.id==='source_analysis'?{chapters:product.chapters}:product,value=>({kind:'product',stage:stage.id,value:stage.id==='source_analysis'?{...product,chapters:value.chapters}:value,expected_revision:node.product_revision}),{inlineRefs:stage.id!=='source_analysis'})))
  if(stage.id==='project'){
   const info=element('div','','production-project-info'),summary=element('p',`${project.basic_info.creation_mode} · ${project.basic_info.aspect_ratio} · ${({ 'zh-CN':'简体中文','zh-TW':'繁体中文','en':'英语','ja':'日语'})[project.basic_info.output_language]||project.basic_info.output_language}`,'production-project-meta');info.append(summary,button('编辑短剧信息',editProjectInfo));section.append(info)
   const imports=element('div','','production-source-import');sourceControlsDispose=scriptImport(imports,{...scriptLibrary,maxScriptBytes:24*1024*1024,importScript:async(value,originalName)=>{await commit({kind:'import_script',value,originalName,expected_revision:node.product_revision});if(alive)paint()}});imports.querySelector('.workflow-generation-row').append(...records.childNodes);actions.append(imports)
  }
  if(stage.id!=='project'){if(stage.id!=='delivery')actions.prepend(button(stage.kind==='image'?'生成缺少的素材':stage.kind==='video'?'生成缺少的分片':stage.kind==='ai'?'生成/重新生成':'执行本步骤',()=>unitInput?run(stage.id,unitInput):run(stage.id),'production-primary'));if(stage.id==='video_prompt'){actions.append(button(scoped&&episode?'重新生成本集全部提示词':'重新生成全部提示词',()=>run(stage.id,{...unitInput,regenerate:true})),button('审核提示词',()=>run(stage.id,{...unitInput,review:true})))};if(!['asset_preparation','script_adaptation','asset_design','shot_design','clip_arrangement','delivery'].includes(stage.id))actions.append(button('人工检查确认',()=>commit({kind:'confirm_stage',stage:stage.id,expected_revision:node.product_revision}).then(paint).catch(cause=>{setError(cause,stage.id);paint()})));if(stage.kind==='ai'&&node.product_revision>0)actions.append(button('按意见修改现有产物',()=>run(stage.id,{...unitInput,revise:true})));if(stage.id==='shot_design'&&project.shot_design.shots.length)actions.append(button('审核分镜',()=>run(stage.id,{...unitInput,review:true})));if(executionStates[stage.id]&&['failed','cancelled','rejected'].includes(executionStates[stage.id].status))actions.append(button('从检查点继续',()=>resume(stage.id).catch(cause=>{setError(cause,stage.id);paint()})))}
  // 多个任务可能同时执行：“停止当前任务”只停本步骤或正在执行的文本任务，其余任务各有写明名称和集数的按钮。
  const stopTask=row=>async()=>{await request(`production-tasks/${encodeURIComponent(row.group.id)}/cancel`,{method:'POST',headers:{'X-Drama-Request':'1'}});await reload()},isImage=row=>row.task?.node_type==='asset_preparation'
  const current=actives.find(row=>ownTask(stage.id,row))||actives.find(row=>!isMediaTask(row.task))
  if(current?.group?.id&&current.task?.metadata.production)actions.append(button('停止当前任务',stopTask(current)))
  const taskEpisodes=row=>{const ids=row.task.metadata.episode_ids;return ids?`（第${ids.map(id=>scriptEpisodes.findIndex(item=>item.id===id)+1).join('、')}集）`:''}
  for(const row of actives)if(row!==current&&row.group?.id&&row.task?.metadata?.production&&!(merged&&isImage(row)))actions.append(button(`${row.task.task_status==='queued'?'取消排队':'停止'}：${projectStages.find(item=>item.id===row.task.node_type)?.title||row.task.node_type}${taskEpisodes(row)}`,stopTask(row)))
  if(stage.id!=='project'){toolbar.append(records);ui.append(toolbar)}
  const opinion=element('input','','node-ui-opinion');opinion.placeholder=stage.id==='script_adaptation'?'改编要求，例如视频时长、风格、必须保留的情节':'本次执行意见';opinion.setAttribute('aria-label',`${stage.title}本次执行意见`);state.documentOpinions||={};opinion.value=state.documentOpinions[stage.id]??node.opinion;opinion.oninput=()=>{state.documentOpinions[stage.id]=opinion.value}
  opinion.onblur=async()=>{if(!save||opinion.value===node.opinion||busy)return;try{opinionPending=commit({kind:'node_opinion',node_type:stage.id,value:opinion.value,previousValue:node.opinion});await opinionPending;paint()}catch(cause){setError(cause,stage.id);paint()}}
  if(stage.id!=='project')ui.append(opinion);ui.append(actions);section.append(ui)
  const running=statuses.get(stage.id).running&&!error,reason=node.reason==='任务已受理'?'':node.reason
  const notice=element('p',running?'':error||(statuses.get(stage.id).tone==='error'&&executionStates[stage.id]?.reason)||reason,`${error||statuses.get(stage.id).tone==='error'?'error':'meta'} node-ui-failure`);notice.setAttribute('role','status')
  if(running){const spinner=element('span','','original-summary-loading');spinner.setAttribute('aria-hidden','true');notice.setAttribute('aria-label','执行中');notice.setAttribute('aria-busy','true');notice.append(spinner)}
  notice.hidden=!running&&!notice.textContent;section.append(notice)
  // 未通过或待核对（含人工编辑、任务失败或停止）且已有内容时，可由人认可当前内容；“已作废”只能重新生成。
  if(stage.kind==='ai'&&['rejected','draft'].includes(node.status)&&hasTextProduct(project,stage.id)&&!node.reason.startsWith('已作废')&&!blocked){const row=element('div','','production-review-approval');row.append(button('人工通过',()=>commit({kind:'approve_review',stage:stage.id,expected_revision:node.product_revision}).then(paint).catch(cause=>{setError(cause,stage.id);paint()})),element('span','认可当前内容时可直接通过，状态改为已完成，可继续后面的步骤。','meta'));section.append(row)}
  // 合并视图：参考图节点的操作行（批量生成缺少的参考图、规则、任务历史）；单个资产仍在卡片里单独生成。
  if(merged){
   const refStage=panelStages.find(row=>row.id==='asset_preparation'),refStatus=statuses.get(refStage.id),refNode=projectNodeStates(project)[refStage.id],refError=errors.get(refStage.id)?.message||'',refRow=element('div','','node-ui production-reference-ops'),refHead=element('div','','section-head'),refButtons=element('div','','node-ui-buttons')
   refRow.dataset.stage=refStage.id;refHead.append(element('h4','参考图'),element('span',refStatus.label,'node-data-tag'))
   refButtons.append(button('生成缺少的参考图',()=>run(refStage.id),'production-primary'),button('参考图规则管理',()=>showRules(refStage)),button('参考图任务历史',request?()=>showHistory(refStage):undefined))
   if(executionStates[refStage.id]&&['failed','cancelled','rejected'].includes(executionStates[refStage.id].status))refButtons.append(button('参考图从检查点继续',()=>resume(refStage.id).catch(cause=>{setError(cause,refStage.id);paint()})))
   {const image=actives.find(isImage);if(image?.group?.id&&image!==current&&image.task.metadata?.production)refButtons.append(button('停止参考图任务',stopTask(image)))}
   const refReason=refStatus.running?'':refError||(refStatus.tone==='error'&&executionStates[refStage.id]?.reason)||(refNode.reason==='任务已受理'?'':refNode.reason),refNotice=element('p',refReason,`${refError||refStatus.tone==='error'?'error':'meta'} node-ui-failure`);refNotice.setAttribute('role','status');refNotice.hidden=!refReason
   refRow.append(refHead,element('p','本步骤可选：每个人物、造型和素材也可在卡片里单独点“AI生成”。没有图片的镜头按文生视频生成。','meta production-asset-optional'),refButtons,refNotice);section.append(refRow)
  }
  const collectionTitles={chapters:'原稿分段',episodes:'集',characters:'人物',clothing:'服装',props:'道具',scenes:'场景',character_looks:'人物造型'}
  let rows=stage.id==='script_adaptation'?[]:Array.isArray(product)?product:Object.entries(product).filter(([key,value])=>Array.isArray(value)).flatMap(([key,value])=>value.length&&value.every(row=>typeof row==='string')?[{title:collectionTitles[key]||key,content:value,_collection:key,_textList:true}]:value.map(row=>({...row,_collection:key})))
  if(episodeAssetIds)rows=rows.filter(row=>episodeAssetIds.has(row.id))
  if(scoped&&episode&&stage.id==='video_prompt')rows=rows.filter(row=>episodeClipIds.has(row.clip_id))
  // 导出已保存的完整提示词；只有一集时“本集”与“全部”相同，不重复显示。
  if(stage.id==='video_prompt'&&project.video_prompt.items.length){
   const row=element('div','','production-prompt-export'),link=(text,unitId)=>{const a=element('a',text);a.href='/api/drama/production-prompts?'+new URLSearchParams({session_id:sessionId||'',...(unitId?{unit_id:unitId}:{})});a.download='';return a}
   if(episode&&scriptEpisodes.length>1&&rows.length)row.append(link('导出本集提示词 TXT',episode.id))
   row.append(link('导出全部提示词 TXT'));section.append(row)
   const comfy=element('div','','production-comfy-export'),lora=element('select'),comfyLink=(text,unitId)=>{const a=element('a',text);a.dataset.unitId=unitId||'';a.download='';return a}
   lora.setAttribute('aria-label','导出 LoRA');for(const [value,label] of [['turbo','官方 Turbo LoRA'],['none','不使用 LoRA']]){const option=element('option',label);option.value=value;lora.append(option)}
   const paintComfy=()=>{for(const a of comfy.querySelectorAll('a'))a.href='/api/drama/production-comfy?'+new URLSearchParams({session_id:sessionId||'',lora:lora.value,...(a.dataset.unitId?{unit_id:a.dataset.unitId}:{})})}
   lora.addEventListener('change',paintComfy);comfy.append(lora)
   if(episode&&scriptEpisodes.length>1&&rows.length)comfy.append(comfyLink('导出本集 ComfyUI',episode.id))
   comfy.append(comfyLink('导出全部 ComfyUI'));paintComfy();section.append(comfy)
  }
  if(stage.id!=='source_analysis'&&!Array.isArray(product))for(const [key,ref]of Object.entries(product))if(key.endsWith('_ref')&&typeof ref==='string')rows.push({title:({coverage_ref:'覆盖报告'})[key]||key,[key]:ref})
  if(!['shot_design','script_adaptation','asset_design'].includes(stage.id)&&!rows.length)section.append(element('p',stage.id==='project'?'尚未导入原稿，请从本地或素材库导入。':`暂无${stage.title}产物；支持人工创建和编辑。`,stage.id==='project'?'production-source-empty':'production-empty'))
  if(stage.id==='asset_design'){
   // 资产设定按类型分tab展示；全剧视图的卡片同时显示定义与参考图，人物造型放在所属人物卡片里。
   // 个人服装与造型跟着所属人物显示；“群像”只放人群统一服装和未归属的服装。
   const kinds=[['characters','人物'],['clothing','群像'],['props','道具'],['scenes','场景']],tabs=element('nav','','library-tabs production-asset-tabs'),personal=row=>personalClothing(project.asset_library,row)
   tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','资产类型')
   if(!kinds.some(([key])=>key===state.assetDesignKind))state.assetDesignKind='characters'
   const choose=key=>{state.assetDesignKind=key;paint();root.querySelector('.production-asset-tabs [aria-selected=true]')?.focus()}
   kinds.forEach(([key,label],index)=>{
    const selected=key===state.assetDesignKind,tab=button(`${label}（${product[key].filter(row=>(!episodeAssetIds||episodeAssetIds.has(row.id))&&(key!=='clothing'||!personal(row))).length}）`,()=>choose(key))
    tab.dataset.assetKind=key;tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1
    tab.onkeydown=event=>{const move={ArrowRight:1,ArrowLeft:-1}[event.key],target=move?(index+move+kinds.length)%kinds.length:event.key==='Home'?0:event.key==='End'?kinds.length-1:null;if(target===null)return;event.preventDefault();choose(kinds[target][0])}
    tabs.append(tab)
   })
   section.append(tabs)
   if(state.assetDesignKind==='characters'){
    // 人物tab：每个人物后面跟着他的个人服装和造型（造型按名称显示组成）。
    const nameOf=(list,id)=>list.find(row=>row.id===id)?.name||'已删除',belongs=(character,row)=>character.name.split(/[\/／]/).map(name=>name.trim()).concat(character.name).includes((row.group_key||'').trim())
    rows=rows.filter(row=>row._collection==='characters').flatMap(character=>[character,...rows.filter(row=>row._collection==='clothing'&&personal(row)&&belongs(character,row)).map(row=>({...row,_title:`服装：${row.name}`})),...rows.filter(row=>row._collection==='character_looks'&&row.character_id===character.id).map(({character_id,prop_ids,...look})=>({...look,_title:`造型：${look.name}`,可选道具:prop_ids.map(id=>nameOf(project.asset_library.props,id)).join('、')}))])
   }else rows=rows.filter(row=>row._collection===state.assetDesignKind&&(row._collection!=='clothing'||!personal(row)))
   // 服装按group（所属人物或群像人群）分组展示，未填写的归为通用服装。
   if(state.assetDesignKind==='clothing'){const order=[...new Set(rows.map(row=>row.group_key||''))];rows=order.flatMap(group=>[{_heading:group||'通用服装'},...rows.filter(row=>(row.group_key||'')===group)])}
   if(!rows.length)section.append(element('p',episodeAssetIds?(episodeAssetIds.size?`本集没有用到${kinds.find(([key])=>key===state.assetDesignKind)[1]}。`:'本集尚未提取资产。点击“生成/重新生成”从本集剧本提取：全剧已有的资产直接沿用，缺少的才新增。'):`暂无${kinds.find(([key])=>key===state.assetDesignKind)[1]}设定；可生成资产设定或人工编辑产物。`,'production-empty'))
  }
  if(stage.id==='script_adaptation'){
   {const plan=episodePlan(project.basic_info),setting=element('div','','production-episode-plan');setting.append(element('p',`需要分集时，每集参考 ${plan.reference_minutes} 分钟，上下浮动 ${Math.round(plan.tolerance*100)}%（${plan.min_minutes}～${plan.max_minutes} 分钟）；不需要分集的剧本只有一集，按实际时长。每集时长由各场的估算时长累加，不按字数计算。修改后对下一次生成或修改剧本生效。`,'meta'),button('修改分集设置',()=>openFields('修改分集设置',{episode_minutes:plan.reference_minutes,tolerance_percent:Math.round(plan.tolerance*100)},value=>{const {id,...basic}=project.basic_info;return {kind:'basic_info',value:{...basic,episode_minutes:value.episode_minutes,episode_tolerance:value.tolerance_percent/100},expected_revision:projectNodeStates(project).project.product_revision}})));section.append(setting)}
   if(product.episodes.length){
    section.append(element('h4',`${product.title}（共 ${product.episodes.length} 集）`))
    const download=element('a','下载完整剧本 TXT');download.href='/api/drama/production-script?'+new URLSearchParams({session_id:sessionId||''});download.download=product.title+'.txt';section.append(download)
    section.append(button('修改剧本标题',()=>openFields('修改剧本标题',{title:product.title},value=>({kind:'product',stage:stage.id,value:{...product,...value},expected_revision:node.product_revision}))),button('审核完整剧本',()=>run(stage.id,{review:true})))
    product.episodes.forEach((episode,index)=>{
     const card=element('article','','production-card');card.dataset.episodeId=episode.id;card.append(element('h4',`第${index+1}集 ${episode.title}`))
     {const plan=episodePlan(project.basic_info),seconds=episode.scenes.reduce((sum,scene)=>sum+scene.estimated_seconds,0),length=episodeLength(plan,seconds,product.episodes.length),over=length==='over',under=length==='under',note=element('p',`估算时长 ${clock(seconds)}${over?'，超出参考范围，建议拆分或删减':under?'，低于参考范围，建议合并或充实':''}`,'meta production-episode-estimate');note.dataset.tone=over||under?'warning':'ok';card.append(note)}
     const updateScene=(sceneIndex,value)=>({kind:'product',stage:stage.id,value:{...product,episodes:product.episodes.map(ch=>ch.id===episode.id?{...ch,scenes:ch.scenes.map((sc,i)=>i===sceneIndex?{...sc,...value}:sc)}:ch)},expected_revision:node.product_revision})
     episode.scenes.forEach((scene,sceneIndex)=>{
      const block=element('section','','production-scene');block.dataset.sceneNumber=scene.scene_number
      block.append(element('h5',`第${scene.scene_number}场`,'production-scene-title'),element('p',`地点：${scene.location}　时间：${scene.time}　内外景：${scene.interior_exterior}　估算时长：${scene.estimated_seconds} 秒`,'production-scene-fields'));showStoryBody(block,scene.body)
      block.append(button('编辑本场正文',()=>openFile(scene.body,stage.id)),button('修改场景信息',()=>openFields(`修改第${scene.scene_number}场场景信息`,{location:scene.location,time:scene.time,interior_exterior:scene.interior_exterior,estimated_seconds:scene.estimated_seconds},value=>updateScene(sceneIndex,{...value,estimated_seconds:Number(value.estimated_seconds)}),{interior_exterior:[{label:'内景',value:'内景'},{label:'外景',value:'外景'}]})))
      card.append(block)
     })
     card.append(button('修改集标题',()=>openFields('修改集标题',{title:episode.title},value=>({kind:'product',stage:stage.id,value:{...product,episodes:product.episodes.map(ch=>ch.id===episode.id?{...ch,...value}:ch)},expected_revision:node.product_revision}))),button('按意见修改本集',()=>run(stage.id,{revise:true,unit_id:episode.id})))
     section.append(card)
    })
   }else{
    section.append(element('p','导入原剧本并填写改编要求，生成一部明确分集的完整新剧本。','production-empty'))
    section.append(button('人工创建剧本',()=>openFields('创建集剧本',{title:project.basic_info.name,集标题:'第一集',地点:'',时间:'日',内外景:'内景',估算时长秒:60,body:''},value=>({kind:'product',stage:stage.id,value:{title:value.title,episodes:[{id:'episode_'+crypto.randomUUID(),title:value.集标题,scenes:[{scene_number:1,location:value.地点,time:value.时间,interior_exterior:value.内外景,estimated_seconds:Number(value.估算时长秒),body:{$text:value.body,$format:'txt'}}]}]},expected_revision:node.product_revision}),{内外景:[{label:'内景',value:'内景'},{label:'外景',value:'外景'}]})))
   }
  }
  if(stage.id==='project'&&rows.length)section.append(element('h4','原稿文件','production-source-heading'))
  for(const row of (merged||['shot_design','asset_preparation','video_render','clip_arrangement','delivery'].includes(stage.id)?[]:rows)){if(row._heading){section.append(element('h5',row._heading,'production-asset-group-title'));continue}
   // 视频提示词：标题为分片序号、时长和模式，正文直接显示，不列内部ID与文件路径。
   if(stage.id==='video_prompt'&&row.prompt_ref){
    const clip=project.clip_arrangement.clips.find(item=>item.id===row.clip_id),card=element('article','','production-card production-prompt-card'),body=element('pre','正在读取提示词…','production-text production-prompt-body')
    card.dataset.promptId=row.id;card.append(element('h4',promptTitle(clip,row.mode)),body,button('编辑正文',()=>openFile(row.prompt_ref,stage.id)))
    section.append(card)
    // 页面定时重画时不重复读取：正文按文件和产物版本缓存，已读过的直接显示。
    const cacheKey=row.prompt_ref+'@'+node.product_revision,cached=promptTexts.get(cacheKey)
    if(typeof cached==='string')body.textContent=cached
    else{
     const loading=cached||(async()=>{const page=async start=>request(`production-file?${new URLSearchParams({ref:row.prompt_ref,start:String(start),end:String(start+16000)})}`);const first=await page(0);let text=first.body;for(let start=16000;start<first.characters;start+=16000)text+=(await page(start)).body;return text})()
     if(!cached){for(const key of promptTexts.keys())if(key.startsWith(row.prompt_ref+'@'))promptTexts.delete(key);promptTexts.set(cacheKey,loading)}
     loading.then(text=>{if(promptTexts.get(cacheKey)===loading)promptTexts.set(cacheKey,text);body.textContent=text},cause=>{if(promptTexts.get(cacheKey)===loading)promptTexts.delete(cacheKey);body.textContent='提示词读取失败：'+cause.message;body.dataset.tone='error'})
    }
    continue
   }
   const card=element('article','',stage.id==='project'?'production-source-row':'production-card');card.append(element('h4',stage.id==='project'?`${row.original_name||'原稿'}${row.id===project.source.current_revision_id?' · 当前原稿':''}`:row._title||row.title||row.name||row.id||collectionTitles[row._collection]||row._collection||'产物'),...[element('p',stage.id==='project'?`${row.character_count.toLocaleString()} 字符`:readable(row._textList?row.content:Object.fromEntries(Object.entries(row).filter(([key])=>!key.startsWith('_')&&!(stage.id==='source_analysis'&&key==='body')))),'production-text')])
   for(const [key,ref]of Object.entries(row))if(stage.id!=='project'&&(key.endsWith('_ref'))&&typeof ref==='string'&&/\.(txt|json|srt)$/.test(ref))card.append(button('编辑正文',()=>openFile(ref,stage.id)))
   if(row.id&&stage.id!=='project'){
    const fields=Object.fromEntries(Object.entries(row).filter(([key,value])=>Object.hasOwn(fieldNames,key)&&(typeof value==='string'||typeof value==='number')))
    if(Object.keys(fields).length)card.append(button('编辑此项',()=>openFields(`编辑${row.title||row.name||stage.title}`,fields,value=>({kind:'product',stage:stage.id,value:replaceEntity(product,row.id,value),expected_revision:node.product_revision}))))
    if(stage.id==='source_analysis'&&typeof row.body==='string')card.append(button(`查看正文（${row.body.length.toLocaleString()} 字符）`,()=>editor(row.title+' · 原文',row.body,()=>({}),{text:true,readOnly:true})))

   }
   if(stage.id==='project'&&row.file_ref)card.append(button('分页查看原稿',()=>openFile(row.file_ref,'project',{readOnly:true})))
   section.append(card)
  }
  if(stage.id==='shot_design'){
   const shotCommand=(id,fields)=>({kind:'product',stage:stage.id,value:replaceEntity(product,id,fields),expected_revision:node.product_revision})
   {const style=project.basic_info.visual_style,setting=element('div','','production-episode-plan');setting.append(element('p',style?`视觉基调：${style}`:'尚未设置视觉基调。设置后全剧的分镜和视频提示词共用同一套色调、光线质感和镜头风格。','meta'),button('修改视觉基调',()=>openFields('修改视觉基调',{visual_style:style},value=>{const {id,...basic}=project.basic_info;return {kind:'basic_info',value:{...basic,visual_style:value.visual_style.trim()},expected_revision:projectNodeStates(project).project.product_revision}})));section.append(setting)}
   const propKey=(row,index)=>`道具 ${index+1}（${project.asset_library.props.find(p=>p.id===row.prop_id).name}）开场状态`
   renderShotList(section,project,{
    ...(scoped&&episode?{episodeId:episode.id,episodeLabel:`第${episodeNumber}集`}:{}),
    editShot:shot=>{
     const who=(row,index)=>`人物 ${index+1}（${project.asset_library.characters.find(c=>c.id===row.character_id).name}）`,parts=[['presence','出镜方式'],['position','位置'],['facing','朝向'],['opening_state','开场状态'],['ending_state','结束状态']]
     openFields(`编辑镜头 ${shot.sequence}`,{场景:shot.scene_id||'',area:shot.area,background:shot.background,lighting:shot.lighting,camera_side:shot.camera_side,extras:shot.extras,...Object.fromEntries(shot.characters.flatMap((row,index)=>parts.map(([key,label])=>[who(row,index)+label,row[key]]))),...Object.fromEntries(shot.props.map((row,index)=>[propKey(row,index),row.opening_state]))},
      value=>shotCommand(shot.id,{scene_id:value.场景||null,area:value.area,background:value.background,lighting:value.lighting,camera_side:value.camera_side,extras:value.extras,characters:shot.characters.map((row,index)=>({...row,...Object.fromEntries(parts.map(([key,label])=>[key,value[who(row,index)+label]]))})),props:shot.props.map((row,index)=>({...row,opening_state:value[propKey(row,index)]}))}),
      {场景:[{value:'',label:'未指定场景'},...project.asset_library.scenes.map(scene=>({value:scene.id,label:scene.name}))],...Object.fromEntries(shot.characters.map((row,index)=>[who(row,index)+'出镜方式',[{value:'on_screen',label:'出镜'},{value:'voice_only',label:'仅画外音'}]]))})
    },
    editBeat:(shot,beat)=>openFields(`编辑镜头 ${shot.sequence} 节拍`,{duration_seconds:beat.duration_seconds,action:beat.action,shot_size:beat.shot_size,camera:beat.camera,camera_movement:beat.camera_movement,composition:beat.composition,scene_changes:beat.scene_changes,effects:beat.effects,soundscape:beat.soundscape,music:beat.music},value=>shotCommand(beat.id,value)),
    editDialogue:(shot,line)=>openFields(`编辑镜头 ${shot.sequence} 对白`,{text:line.text,...line.delivery},value=>{const {text,...delivery}=value;return shotCommand(line.id,{text,delivery})})
   })
  }
  mediaControls=productionControls({video:videoFor,actives,assetKind:merged?state.assetDesignKind:null,root,section,project,stage:merged?'asset_preparation':stage.id,clipIds:scoped&&episode?episodeClipIds:null,episode:scoped?episode:null,command:async command=>{await commit(command);paint()},request,run,openEditor:editor,openFields,openFile,fileUrl,active,assetStates})
  if(scoped){
   // 剧集制作：顶部分集tab，下面是本集的步骤子tab。
   const episodeTabs=element('nav','','library-tabs production-episode-tabs'),stepTabs=element('nav','','library-tabs production-episode-steps')
   episodeTabs.setAttribute('role','tablist');episodeTabs.setAttribute('aria-label','分集');stepTabs.setAttribute('role','tablist');stepTabs.setAttribute('aria-label','本集制作步骤')
   const tabKeys=(tab,index,count,go)=>{tab.onkeydown=event=>{const move={ArrowRight:1,ArrowLeft:-1}[event.key],target=move?(index+move+count)%count:event.key==='Home'?0:event.key==='End'?count-1:null;if(target===null)return;event.preventDefault();go(target)}}
   const chooseEpisode=index=>{state.documentEpisode=scriptEpisodes[index].id;paint();root.querySelector('.production-episode-tabs [aria-selected=true]')?.focus()}
   const chooseStep=index=>{state.documentStage=stepIds[index];paint();root.querySelector('.production-episode-steps [aria-selected=true]')?.focus()}
   scriptEpisodes.forEach((row,index)=>{const selected=row.id===episode.id,tab=button(`第${index+1}集`,()=>chooseEpisode(index));tab.title=row.title;tab.dataset.episodeId=row.id;if(project.stale_steps.some(item=>item.episode_id===row.id))tab.dataset.stale='true';tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;tabKeys(tab,index,scriptEpisodes.length,chooseEpisode);episodeTabs.append(tab)})
   episodeSteps.forEach(([id,label],index)=>{const selected=id===stage.id,status=statuses.get(id),tab=button(label,()=>chooseStep(index));tab.id=`step-${id}`;tab.dataset.stage=id;tab.dataset.node=panelStages.find(item=>item.id===id).key;tab.dataset.tone=status.tone;tab.dataset.running=String(!!status.running);const stale=project.stale_steps.some(row=>row.stage===id&&(row.episode_id===null||row.episode_id===episode?.id));if(stale)tab.dataset.stale='true';tab.setAttribute('role','tab');tab.setAttribute('aria-label',`${label}，${stale?'已过期':status.label}`);tab.setAttribute('aria-selected',String(selected));tab.setAttribute('aria-controls',body.id);tab.tabIndex=selected?0:-1;tabKeys(tab,index,episodeSteps.length,chooseStep);stepTabs.append(tab)})
   if(scriptEpisodes.length){const plan=episodePlan(project.basic_info),estimate=episode.scenes.reduce((sum,scene)=>sum+scene.estimated_seconds,0),actual=project.shot_design.shots.filter(shot=>shot.episode_id===episode.id).reduce((sum,shot)=>sum+shot.beats.reduce((total,beat)=>total+beat.duration_seconds,0),0),single=scriptEpisodes.length===1,length=episodeLength(plan,actual,scriptEpisodes.length),off=actual&&(single?Math.abs(actual-estimate)>estimate*plan.tolerance:length!=='ok'),duration=element('span',`　·　剧本估时 ${clock(estimate)}${actual?`，分镜时长 ${clock(actual)}${!off?'':single?`，比剧本估时${actual>estimate?'长':'短'}，可修改分镜或剧本估时`:`，${length==='over'?'超出':'低于'}每集 ${plan.min_minutes}～${plan.max_minutes} 分钟的范围，可调整剧本分集后重做本集`}`:''}`,'production-episode-duration');duration.dataset.tone=off?'warning':'ok';const title=element('p',`${episode.title}`,'meta production-episode-title');title.append(duration);body.append(episodeTabs,title,stepTabs)}
   else body.append(element('p','还没有剧本。请先在“剧本改编”生成并确认剧本，再按集制作。','production-empty production-episode-empty'),stepTabs)
  }
  body.setAttribute('aria-labelledby',scoped||state.documentGroup==='project'?`step-${stage.id}`:`group-${stage.id}`);body.append(section);layout.append(workflow,body);root.append(layout)
 }
 function showRules(stage){
  close();mediaControls?.dispose();sourceControlsDispose?.();
  recordView=createRulesDetail({title:`${stage.title} · 规则管理`,load:()=>request?request(`production-rules?stage=${stage.id}`):Promise.reject(new Error('规则读取接口不可用')),change:request?command=>request(`production-rules?stage=${stage.id}`,{method:'POST',headers:{'content-type':'application/json','x-drama-request':'1'},body:JSON.stringify(command)}):undefined,onBack:()=>{recordView.dispose();recordView=null;paint()}});
  root.replaceChildren(recordView.element);
 }
 function showHistory(stage){
  close();const files=element('section','','production-record-files');const detail=async id=>{const data=(await request(`task-history?${new URLSearchParams({project_id:project.basic_info.id,node_type:stage.id,id})}`)).detail;const refs=new Set(),collect=value=>{if(value&&typeof value==='object')for(const [key,item]of Object.entries(value)){if(key.endsWith('_ref')&&typeof item==='string')refs.add(item);else if(item&&typeof item==='object')collect(item)}};collect(data);files.replaceChildren(element('h3','完整输入、提示词、候选与工具记录'));for(const ref of refs)files.append(button(ref,()=>openFile(ref,stage.id,{readOnly:true,groupId:id})));return data};const query=new URLSearchParams({project_id:project.basic_info.id,node_type:stage.id});recordView=createTaskHistory({document:root.ownerDocument,presentation:taskHistoryPresentation,title:`${stage.title} · 任务记录`,nodeTypes:[{type:stage.id,label:stage.title}],initialView:{node_type:stage.id},onBack:()=>{recordView.dispose();recordView=null;paint()},source:{history:filter=>request(`task-history?${new URLSearchParams({...filter,project_id:project.basic_info.id,node_type:stage.id})}`),detail}});root.replaceChildren(recordView.element,files)
 }
 paint();if(request&&sessionId){void reload().catch(()=>{});follow();}return {update(next,{executionStates:nextExecutions=executionStates}={}){if(!alive)return;acceptProject(next);executionStates=nextExecutions;if(!dialog&&!root.querySelector('dialog[open]')&&!root.getRootNode().activeElement?.classList.contains('node-ui-opinion'))repaint()},dispose(){alive=false;videos.clear();memoryPanel.dispose();clearInterval(poll);mediaControls?.dispose();sourceControlsDispose?.();close();recordView?.dispose();root.classList.remove('production-workspace','project-production')},get isShowingRecords(){return !!recordView}}
}
