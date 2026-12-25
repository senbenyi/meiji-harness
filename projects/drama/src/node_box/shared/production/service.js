import {assertUpstreamFresh,clearStale} from '../../../drama_runtime/stale.js'
import {clipEpisodeId} from '../../clip_arrangement/runtime/pipeline.js'
import {readScript,scriptText} from '../../../shared/text/script.js'
import {promptsText,promptsFileName} from '../../video_prompt/runtime/export.js'
import {comfyExport} from '../../video_prompt/runtime/comfy_export.js'
import {projectNodeStates} from '../../../shared/production/production_stages.js'
import {nodeBoxes,manualStage} from '../../registry.js'
import {MemoryMaintenance} from '../../../memory/maintenance.js'
import {randomUUID} from 'node:crypto'
import {modelClient} from '@agent-modules/http-client'
import {projectStages,stageProduct,hasTextProduct} from '../../../shared/production/production_stages.js'
import {ImageStore} from '../../../library/image_store.js'
import {createProductionExecutors} from './executor_registry.js'
import {readJSON} from './execution_support.js'
import {stageLane,isMediaTask} from '../../../shared/production/production_stages.js'
import {defaultRuleBook,freezeRuleSet,frozenRules,textStages} from '../agent/rules.js'
import {freezeTaskBasis} from '../agent/task_basis.js'
import {requestIdentity} from '../../../drama_runtime/request-identity.js'
const terminal=status=>!['queued','running'].includes(status)
const queueableStages=['asset_preparation','video_render']
const stageTitle=stage=>projectStages.find(row=>row.id===stage)?.title||stage
const taskKey=task=>`${task.metadata.project_id}:${stageLane(task.node_type)}`
/** 两个任务覆盖的集是否重叠；null表示全部集。 */
const overlaps=(a,b)=>!a||!b||a.some(id=>b.includes(id))
/** 任务覆盖的集，null表示全部集：指定集为该集，指定分片为它所在的集；视频未指定时为已有分片的集。 */
function targetEpisodes(project,stage,options){
  const unit=options.unit_id&&options.unit_id!=='script'?options.unit_id:null,clips=project.clip_arrangement.clips,clip=unit&&clips.find(row=>row.id===unit)
  const ids=clip?[clipEpisodeId(project,clip)]:unit?[unit]:stage==='video_render'?[...new Set(clips.map(row=>clipEpisodeId(project,row)))]:[]
  return ids.length&&ids.every(id=>project.script_adaptation.data.episodes.some(row=>row.id===id))?ids:null
}
export class ProductionService {
  constructor({projects,models,textClient=modelClient,mediaClient=modelClient,images=new ImageStore(projects.root),textBudget={}}){
    Object.assign(this,{projects,models,textClient,mediaClient,images,textBudget});this.executors=createProductionExecutors(this);this.pending=new Map();projects.production=this;projects.documents.validateImages=document=>images.validate(document)
    this.memoryMaintenance=new MemoryMaintenance({projects,models,client:textClient})
    // 服务重启：恢复前记下被中断的生产任务；图片/视频任务随后自动续接，文本任务保持“执行中断”。
    const interrupted=this.recoverInterrupted()
    this.ready=this.recoverProjections()
    this.resumed=this.ready.then(()=>this.resumeInterrupted(interrupted)).catch(error=>{console.warn(`[drama] 启动恢复失败: ${error.message}`);return []})
  }
  /** 找出每个短剧（图片、视频、文本等各通道分开算）最后一个已开始的生产任务中被中断的：进程崩溃留下的执行中任务，或正常关停时被任务管理器取消的任务。随后把执行中任务标为中断。 */
  recoverInterrupted(){
    const {records}=this.projects,latest=new Map(),tasks=records.tasks.store.read(records.scope,{steps:false}).tasks.filter(task=>task.metadata?.production)
    // 还在排队的任务会自动继续，不能让它们挡住排在前面、执行中断的那一个。
    for(const task of tasks.filter(row=>row.task_status!=='queued')){const key=taskKey(task),previous=latest.get(key);if(!previous||task.queue_order>previous.queue_order)latest.set(key,task)}
    // 关停之后用户又提交过其他制作任务的，视为已继续往下做，不再续接旧任务。
    const superseded=task=>tasks.some(row=>row.task_status!=='queued'&&row.metadata.project_id===task.metadata.project_id&&row.queue_order>task.queue_order&&row.created_at>task.ended_at)
    const interrupted=[...latest.values()].filter(task=>task.task_status==='running'||task.task_status==='cancelled'&&task.end_reason==='任务管理器关闭'&&!superseded(task))
    records.tasks.recover(records.scope)
    return interrupted
  }
  /** 每个短剧的图片任务和视频任务各只续接最后一个被中断的：沿用原清单和请求号，远端按同一请求号领取结果，不重新提交。 */
  async resumeInterrupted(tasks){
    const latest=new Map(),results=[]
    for(const task of tasks){const key=taskKey(task),previous=latest.get(key);if(!previous||task.queue_order>previous.queue_order)latest.set(key,task)}
    for(const task of latest.values()){
      if(!queueableStages.includes(task.node_type))continue
      const {resume_of:_resume,instruction:_instruction,...options}=task.metadata.options||{}
      try{results.push(await this.run(task.node_type,{...options,resume_of:task.group_id,instruction:task.metadata.instruction},{sessionId:task.metadata.session_id,projectId:task.metadata.project_id,requestId:`auto-resume:${task.group_id}`,source:task.source||'ui',interrupted:true}))}
      catch(error){console.warn(`[drama] 自动续接中断任务失败 ${task.group_id}: ${error.message}`)}
    }
    return results
  }
  async recoverProjections(){
    const tasks=this.projects.records.tasks.store.read(this.projects.records.scope).tasks.filter(task=>task.metadata?.production&&nodeBoxes[task.node_type]&&terminal(task.task_status)),latest=new Map()
    for(const task of tasks){const key=task.metadata.project_id+':'+task.node_type;if(!latest.has(key)||latest.get(key).queue_order<task.queue_order)latest.set(key,task)}
    for(const task of latest.values())try{const detail=this.projects.records.tasks.detail(this.projects.records.scope,task.group_id);await this.projects.documents.mutate(task.metadata.project_id,p=>{if(projectNodeStates(p)[task.node_type].status==='partial'){projectNodeStates(p)[task.node_type].status='draft';projectNodeStates(p)[task.node_type].reason=detail.reason||'上次执行中断，可从检查点继续'}return p})}catch(error){if(error.code!=='ENOENT')console.warn(`[drama] 启动时跳过无法恢复的短剧 ${task.metadata.project_id}: ${error.message}`)}
  }
  async exportScript(project){if(!project.script_adaptation.data.episodes.length)throw new TypeError('尚无集剧本');return scriptText(await readScript(this.projects.documents,project))}
  async exportPrompts(project,episodeId){return {name:promptsFileName(project,episodeId),text:await promptsText(this.projects.documents,project,episodeId)}}
  async exportComfy(project,episodeId,lora){return comfyExport({documents:this.projects.documents,images:this.images,project,episodeId,lora})}
  executorFor(stage){const executor=this.executors.get(stage);if(!executor)throw new TypeError(`未知制作步骤：${stage}`);return executor}
  plan(task){return task.metadata.production?this.executorFor(task.node_type).plan(task):[{kind:task.action,name:task.name,executor:'program'}]}
  notify(task){this.projects.emit('updated',{project_id:task.metadata.project_id,session_ids:[task.metadata.session_id]})}
  recorder(ctx){return async(transfer,options)=>{try{transfer.id=ctx.recordHttp(transfer,options)||transfer.id}catch(error){if(error.code!=='STEP_CLOSED')throw error}await this.projects.records.http.record(transfer,options)}}
  async rules(project,stage){
   const settings=projectNodeStates(project)?.[stage]?.rules
   if(!settings)throw new TypeError('此步骤不使用模型规则')
   const book=settings.book||await defaultRuleBook(stage)
   return {book,effective:freezeRuleSet({book}).rule_set,saved:Boolean(settings.book),review_mode:textStages.includes(stage)?'model':'manual'}
  }
  async changeRules(project,stage,command){
   return this.projects.writes.run(async()=>{
    const current=await this.projects.documents.read(project.basic_info.id),settings=projectNodeStates(current)?.[stage]?.rules
    if(!settings)throw new TypeError('此步骤不使用模型规则')
    const defaults=settings.book||await defaultRuleBook(stage)
    const next=await this.projects.documents.changeRules(project.basic_info.id,stage,command,defaults)
    return this.rules(next,stage)
   })
  }
  /** 续接任务只记录resume_of；沿续接链找到最初的任务，找不到时返回null。 */
  originTask(task){
    const {tasks,scope}=this.projects.records
    let origin=task;for(const seen=new Set();origin?.metadata.options?.resume_of&&!seen.has(origin.id);){seen.add(origin.id);origin=tasks.detail(scope,origin.metadata.options.resume_of)?.tasks[0]}
    return origin||null
  }
  /** 提交前检查与执行中任务的关系：文本、图片、视频、导出互不等待；文本任务之间一次一个；正在生成视频的集不能同时改它的上游内容。 */
  assertRunnable(project,stage,{episodes,operation}){
    const conflict=message=>{throw Object.assign(new Error(message),{code:'PROJECT_ACTIVE'})}
    const numbers=ids=>{const all=project.script_adaptation.data.episodes.map(row=>row.id);return ids?`第${ids.map(id=>all.indexOf(id)+1).join('、')}集`:'全部集'}
    for(const {task} of this.projects.activeExecutions(project.basic_info.id)){
      if(!task.metadata.production)conflict('短剧已有执行任务')
      const other=task.node_type,theirs=task.metadata.episode_ids||null
      if(other===stage&&queueableStages.includes(stage))continue
      if(other===stage||!stageLane(stage)&&!stageLane(other))conflict('短剧已有执行任务')
      if(other==='video_render'&&!stageLane(stage)&&overlaps(episodes,theirs)){
        // 整部剧本的修改和审核可以进行：正在生成视频的集由程序保证不变。
        if(stage==='script_adaptation'&&!episodes&&['revise','review'].includes(operation))continue
        conflict(`${numbers(theirs)}正在生成视频，不能同时执行这一集的“${stageTitle(stage)}”；其他集可以指定集单独执行`)
      }
      if(stage==='video_render'&&!stageLane(other)&&overlaps(episodes,theirs))conflict(`“${stageTitle(other)}”正在处理${numbers(theirs)}，完成后才能生成${numbers(episodes)}的视频`)
    }
  }
  async run(stage,input={},context={}){
    await this.ready
    const {projects}=this,{sessionId,projectId,requestId=randomUUID(),source='ui'}=context
    if(!projectStages.some(s=>s.id===stage&&s.id!=='project'))throw new TypeError('未知制作步骤')
    const groupId=requestIdentity(['production',sessionId,requestId]),options={...input};if(typeof options.instruction!=='string'&&options.instruction!==undefined)throw new TypeError('意见必须为文本');if((options.instruction||'').length>10000)throw new TypeError('意见最多10000字符')
    // 资产设定按整剧执行，忽略调用方传入的集ID。asset_kind 指定时只提取该类。
    if(stage==='asset_design'){delete options.unit_id;if(options.asset_kind==null||options.asset_kind==='')delete options.asset_kind;else if(!['characters','clothing','props','scenes'].includes(options.asset_kind))throw new TypeError('资产类型无效')}
    if(stage==='script_adaptation'&&source==='conversation'&&(typeof context.userRequest!=='string'||context.userRequest.length>10000))throw new TypeError('会话用户需求必须为文本且最多10000字符')
    await this.memoryMaintenance.settled((await projects.context(sessionId,projectId)).basic_info.id,context.signal)
    if(!options.resume_of&&!projects.records.tasks.detail(projects.records.scope,groupId)&&['asset_design','shot_design','video_prompt','asset_preparation','video_render'].includes(stage)){const project=await projects.context(sessionId,projectId);if(!projects.blockingExecution(project.basic_info.id))await this.memoryMaintenance.ensure(stage,{sessionId,projectId:project.basic_info.id})}
    await projects.writes.run(async()=>{
      const project=await projects.context(sessionId,projectId),id=project.basic_info.id,existing=projects.records.tasks.detail(projects.records.scope,groupId)
      if(existing){if(existing.tasks[0].metadata.project_id!==id||existing.tasks[0].node_type!==stage||JSON.stringify(existing.tasks[0].metadata.options)!==JSON.stringify(options))throw new TypeError('同一请求ID不能改变制作任务');return}
      // 图片/视频任务执行中时，同阶段的新任务排在其后，轮到时再按当时缺少的内容生成。
      const prior=options.resume_of?projects.records.tasks.detail(projects.records.scope,options.resume_of)?.tasks[0]:null
      const episodes=prior?.metadata.episode_ids||targetEpisodes(project,stage,prior?this.originTask(prior)?.metadata.options||options:options)
      this.assertRunnable(project,stage,{episodes,operation:stage==='script_adaptation'?prior?.metadata.operation||nodeBoxes[stage].pipeline.taskAction(project,options):null})
      // 上一步已过期时不能以它为输入：指定集只看该集，指定分片看它所在的集，否则看全部集。重启后自动续接的视频沿用提交时的版本，不受之后变化影响。
      if(!(context.interrupted&&stage==='video_render')){const unit=options.unit_id&&options.unit_id!=='script'?options.unit_id:null,clip=unit&&project.clip_arrangement.clips.find(row=>row.id===unit);assertUpstreamFresh(project,stage,clip?clipEpisodeId(project,clip):unit)}
      let instruction=stage==='script_adaptation'&&source==='conversation'?(options.instruction||''):options.instruction??projectNodeStates(project)[stage].opinion
      const metadata={production:true,document_version:4,text_contract_version:stage==='script_adaptation'?2:stage==='shot_design'?6:stage==='asset_design'?1:stage==='video_prompt'?5:2,project_id:id,session_id:sessionId,source_session_id:sessionId,instruction,episode_ids:episodes,goal:stage==='script_adaptation'?'完整阅读原剧本，按用户要求改编成适合拍成视频的完整剧本':instruction||`执行${projectStages.find(s=>s.id===stage).title}`,options,source_revision_id:project.source.current_revision_id}
      if(stage==='script_adaptation'){
        metadata.operation=nodeBoxes[stage].pipeline.taskAction(project,options)
        metadata.request_context=nodeBoxes[stage].pipeline.requestContext({projects,project,input:options,context,instruction})
        if(options.resume_of){const prior=projects.records.tasks.detail(projects.records.scope,options.resume_of)?.tasks[0];if(prior&&prior.node_type===stage&&prior.metadata.project_id===id){if(prior.metadata.request_context)metadata.request_context=prior.metadata.request_context;if(prior.metadata.operation)metadata.operation=prior.metadata.operation;metadata.goal=prior.metadata.goal;if(options.instruction===undefined)metadata.instruction=instruction=prior.metadata.instruction}}
      }
      // 其他集正在写提示词时节点状态是执行中；本次视频的集在那之前已确认即可生成。
      if(stage==='video_render'){const writing=projects.activeExecutions(id).find(({task})=>task.node_type==='video_prompt')?.task;if(writing)metadata.prompts_confirmed=projectNodeStates(await readJSON(projects,id,writing.metadata.snapshot_ref)).video_prompt.status==='confirmed'}
      if(options.resume_of){const previous=projects.records.tasks.detail(projects.records.scope,options.resume_of),task=previous?.tasks[0];if(!task||task.metadata.project_id!==id||task.node_type!==stage||!terminal(previous.status)||task.metadata.source_revision_id!==project.source.current_revision_id)throw new TypeError('续接任务不属于同短剧/阶段/来源版本');if(task.metadata.instruction!==instruction)throw new TypeError('续接时意见需保持原任务一致；更改目标请重新生成');if(['script_adaptation','asset_design','shot_design','video_prompt'].includes(stage)&&task.metadata.text_contract_version!==(stage==='script_adaptation'?2:stage==='shot_design'?6:stage==='asset_design'?1:stage==='video_prompt'?5:2))throw new TypeError('文本产物契约已更新，请重新生成');if(stage==='source_analysis'&&previous.steps.some(s=>['generate','review','revise'].includes(s.kind)))throw new TypeError('原著解析已改为程序执行，请重新执行本步骤');const priorSnapshot=await readJSON(projects,id,task.metadata.snapshot_ref);if(!task.metadata.rule_snapshot_ref&&JSON.stringify(projectNodeStates(priorSnapshot)[stage].rules)!==JSON.stringify(projectNodeStates(project)[stage].rules))throw new TypeError('规则已变化，请重新生成')
        if(task.metadata.memory_snapshot_ref)metadata.memory_snapshot_ref=task.metadata.memory_snapshot_ref
        if(task.metadata.rule_snapshot_ref)metadata.rule_snapshot_ref=task.metadata.rule_snapshot_ref
        if(textStages.includes(stage)&&!metadata.rule_snapshot_ref)throw new TypeError('任务规格契约已更新，请重新生成')
        metadata.resume_manifest_ref=previous.steps.findLast(s=>s.metadata?.manifest_ref)?.metadata.manifest_ref||previous.steps.find(s=>s.result?.manifest_ref)?.result.manifest_ref
        if(!metadata.resume_manifest_ref)throw new TypeError('原任务尚未建立检查点，请重新执行')
        const checkpoint=projectNodeStates(project)[stage].checkpoint;const revisions=previous.steps.filter(s=>s.result?.product_revision!==undefined).map(s=>s.result.product_revision);if(revisions.length&&Math.max(...revisions,...(checkpoint?.task_id===task.id?[checkpoint.product_revision]:[]))!==projectNodeStates(project)[stage].product_revision)throw new TypeError('候选已被人工改动，请重新执行审核或修订当前产物');metadata.resume_candidates={};for(const step of previous.steps)if(step.result?.candidate_ref&&step.result?.unit_id)metadata.resume_candidates[step.result.unit_id]={candidate_ref:step.result.candidate_ref,issues:step.result.review?.issues||[]};
        metadata.resume_completed={};for(const step of previous.steps)if(step.result?.accepted_ref&&step.result?.unit_id)metadata.resume_completed[step.result.unit_id]={unit_id:step.result.unit_id,unit_ref:step.result.unit_ref,accepted_ref:step.result.accepted_ref}
        if(checkpoint?.task_id===task.id){if(checkpoint.product_revision!==projectNodeStates(project)[stage].product_revision)throw new TypeError('检查点之后产物已变化，请重新执行');if(checkpoint.state==='reviewed')metadata.resume_completed[checkpoint.unit_id]={unit_id:checkpoint.unit_id,unit_ref:checkpoint.unit_ref,accepted_ref:checkpoint.candidate_ref};else metadata.resume_candidates[checkpoint.unit_id]={candidate_ref:checkpoint.candidate_ref,issues:metadata.resume_candidates[checkpoint.unit_id]?.issues||[]}}
      }
      if(projectNodeStates(project)[stage].rules&&!metadata.rule_snapshot_ref)metadata.rule_snapshot_ref=await projects.documents.writeArtifact(id,JSON.stringify(textStages.includes(stage)?await freezeTaskBasis(stage,projectNodeStates(project)[stage].rules,this.textBudget):await frozenRules(stage,projectNodeStates(project)[stage].rules)),{extension:'json'})
      if(stage!=='script_adaptation'&&!metadata.memory_snapshot_ref)metadata.memory_snapshot_ref=await projects.documents.writeArtifact(id,JSON.stringify(await projects.memories.capture({sessionId,projectId:id},stage)),{extension:'json'})
      metadata.snapshot_ref=await projects.documents.writeArtifact(id,JSON.stringify(project),{extension:'json'})
      projects.records.tasks.submit(projects.records.scope,{group:{id:groupId,name:projectStages.find(s=>s.id===stage).title,source,metadata:{project_id:id,notify_main:source==='ui'||context.background===true}},tasks:[{node_type:stage,action:options.resume_of?'continue':metadata.operation||(options.revise?'revise':options.review?'review':'generate'),name:projectStages.find(s=>s.id===stage).title,metadata}]})
      await projects.documents.mutate(id,p=>{projectNodeStates(p)[stage].status='partial';projectNodeStates(p)[stage].reason='任务已受理';projectNodeStates(p)[stage].opinion=instruction;return p})
    })
    if(!this.pending.has(groupId)){
      projects.records.tasks.start(projects.records.scope)
      const pending=this.complete(groupId).finally(()=>this.pending.delete(groupId));this.pending.set(groupId,pending);void pending.catch(()=>{})
      await projects.showPanelTaskStart?.(groupId)
    }
    return {group_id:groupId,status:projects.records.tasks.detail(projects.records.scope,groupId).status}
  }
  /** 失败卡片的用户选择：continue沿用原任务检查点和审核意见；regenerate按原任务范围重做。 */
  async retry(groupId,action,{sessionId,projectId,requestId}){
    if(!['continue','regenerate'].includes(action))throw new TypeError('重试方式无效')
    const {tasks,scope}=this.projects.records,project=await this.projects.context(sessionId,projectId),detail=tasks.detail(scope,groupId),task=detail?.tasks[0]
    if(!task?.metadata.production)throw new TypeError('此任务不支持重试，请在短剧面板重新执行')
    if(task.metadata.project_id!==project.basic_info.id)throw new TypeError('任务不属于当前短剧')
    if(!['failed','rejected'].includes(detail.status))throw new TypeError('只有失败或审核未通过的任务可以重试')
    const stage=task.node_type,instruction=task.metadata.instruction,context={sessionId,projectId:project.basic_info.id,requestId,source:'ui'}
    if(action==='continue')return this.run(stage,{resume_of:groupId,instruction},context)
    // 续接任务只记录resume_of，执行范围取最初的任务。
    const origin=this.originTask(task);if(!origin)throw new TypeError('找不到最初的任务，请在短剧面板重新执行')
    const {instruction:_instruction,...options}=origin.metadata.options||{}
    if(textStages.includes(stage)){
      delete options.revise;delete options.review
      // 剧本改编指定单集时不支持重新生成，按原意见修改该集。
      if(stage==='script_adaptation'&&options.unit_id&&options.unit_id!=='script'){delete options.regenerate;options.revise=true}else options.regenerate=true
    }
    return this.run(stage,{...options,instruction},context)
  }
  async complete(groupId){
    const {projects}=this,detail=await projects.wait(groupId),task=detail.tasks[0]
    const newer=projects.records.tasks.store.read(projects.records.scope).tasks.some(t=>t.metadata?.project_id===task.metadata.project_id&&t.node_type===task.node_type&&t.queue_order>task.queue_order)
    if(!newer&&detail.status!=='completed')await projects.documents.mutate(task.metadata.project_id,p=>{projectNodeStates(p)[task.node_type].status=detail.status==='rejected'?'rejected':'draft';projectNodeStates(p)[task.node_type].reason=detail.reason||'执行已停止';return p})
    this.notify(task);return detail
  }
  async wait(groupId){return this.pending.get(groupId)||this.complete(groupId)}
  async cancel(groupId,{sessionId,projectId}){const project=await this.projects.context(sessionId,projectId),detail=this.projects.records.tasks.detail(this.projects.records.scope,groupId);if(!detail?.tasks[0]?.metadata.production)throw new TypeError('程序保存是原子操作，不能取消；请等待保存结果');if(detail?.tasks[0]?.metadata.project_id!==project.basic_info.id)throw new TypeError('任务不属于当前短剧');this.projects.records.tasks.cancel(this.projects.records.scope,groupId,'用户停止');return {cancelled:true,group_id:groupId}}
  async confirm(document,stage){if(!nodeBoxes[stage])throw new TypeError('未知制作步骤');await nodeBoxes[stage].confirm?.call(this,document);await this.images.validate(document)}
  /** 最近一次制作任务停在审核步骤（未通过、出错或被停止）时返回该任务与步骤。 */
  unresolvedReview(projectId,stage){
    const {records}=this.projects,task=records.tasks.store.read(records.scope,{steps:false}).tasks.filter(row=>row.metadata?.production&&row.metadata.project_id===projectId&&row.node_type===stage).sort((a,b)=>b.queue_order-a.queue_order)[0]
    if(!task||!['rejected','failed','cancelled'].includes(task.task_status))return null
    const detail=records.tasks.detail(records.scope,task.group_id),step=detail.steps.at(-1)
    return step?.kind==='review'&&step.metadata.candidate_ref?{task,detail,step}:null
  }
  /** 人工通过：AI节点未通过或待核对时由人认可当前产物，节点改为完成；产物和任务历史中的审核结论不变。 */
  async approveReview(ctx,stage,expectedRevision){
    const {projects}=this,id=ctx.task.metadata.project_id,title=projectStages.find(row=>row.id===stage)?.title
    if(!textStages.includes(stage))throw new TypeError('此步骤没有AI审核，不需要人工通过')
    // 停在审核步骤的任务：把该单元记为已审核，续接时跳过；不指定集的任务可能还有未执行的集。
    const found=this.unresolvedReview(id,stage);let checkpoint=null,remaining=0,finished=null
    if(found){
      const {task,detail,step}=found,unitRef=step.metadata.unit_ref,manifest=await readJSON(projects,id,step.metadata.manifest_ref),unitId=(await readJSON(projects,id,unitRef)).id
      const done=new Set([...Object.keys(manifest.completed),...detail.steps.filter(row=>row.result?.accepted_ref).map(row=>row.result.unit_id),unitId])
      remaining=manifest.units.filter(row=>!done.has(row.id)).length
      // 视频提示词按分片建单元：一集的分片全部完成才算这集完成。
      if(remaining){const episodeOf=async row=>(await readJSON(projects,id,row.ref)).episode_id,open=new Set(await Promise.all(manifest.units.filter(row=>!done.has(row.id)).map(episodeOf)));finished=[...new Set(await Promise.all(manifest.units.filter(row=>done.has(row.id)).map(episodeOf)))].filter(row=>!open.has(row))}
      checkpoint={task_id:task.id,unit_id:unitId,unit_ref:unitRef,candidate_ref:step.metadata.candidate_ref,state:'reviewed'}
    }
    return projects.documents.mutate(id,p=>{
      ctx.signal.throwIfAborted();const node=projectNodeStates(p)[stage]
      if(node.product_revision!==expectedRevision)throw Object.assign(new Error('产物已变化，请刷新后再人工通过'),{code:'EDIT_CONFLICT'})
      if(!['rejected','draft'].includes(node.status)||node.reason.startsWith('已作废'))throw new TypeError(`${title}当前不是未通过或待核对的状态，不能人工通过`)
      if(!hasTextProduct(p,stage))throw new TypeError(`${title}还没有内容，请先生成或人工创建`)
      nodeBoxes[stage].pipeline.approveReview?.(p)
      node.reason=(node.status==='rejected'?'AI审核未通过，已人工通过':'已人工通过')+(remaining?`；本次任务还有${remaining}${stage==='video_prompt'?'个分片':'集'}未执行`:'');node.status='confirmed'
      // 仍有未执行的集时保留意见，供从检查点继续时沿用。
      if(!remaining)node.opinion=''
      if(checkpoint){
        node.checkpoint={...checkpoint,product_revision:node.product_revision}
        const unit=found.task.metadata.options?.unit_id
        if(finished)clearStale(p,stage,finished);else if(!unit||unit==='script')clearStale(p,stage);else if(p.script_adaptation.data.episodes.some(row=>row.id===unit))clearStale(p,stage,[unit])
      }
      return p
    })
  }
  async manual(ctx,command){
    const {projects}=this,id=ctx.task.metadata.project_id,stage=command.stage||command.node_type||'project';ctx.signal.throwIfAborted()
    if(command.kind==='clear_stale')return {next:await projects.documents.mutate(id,p=>{ctx.signal.throwIfAborted();if(!clearStale(p,stage,[command.episode_id??null]))throw new TypeError('该步骤没有过期标记');return p})}
    if(command.kind==='approve_review')return {next:await this.approveReview(ctx,stage,command.expected_revision)}
    if(command.kind==='confirm_stage'&&stage==='script_adaptation')throw new TypeError('剧本改编在审核覆盖全部集后自动确认，不提供人工确认')
    if(command.kind==='confirm_stage'&&stage==='clip_arrangement')throw new TypeError('分片编排由程序完成，不提供人工确认')
    if(command.kind==='confirm_stage'&&stage==='asset_preparation')throw new TypeError('核心资产在所需图片齐全后自动完成，不提供人工确认')
    if(command.kind==='confirm_stage'&&['asset_design','shot_design'].includes(stage))throw new TypeError(`${projectStages.find(row=>row.id===stage).title}在独立审核通过后自动完成，不提供人工确认`)
    if(command.kind==='confirm_stage')return {next:await projects.documents.mutate(id,async p=>{ctx.signal.throwIfAborted();if(projectNodeStates(p)[stage].product_revision!==command.expected_revision)throw Object.assign(new Error('产物已变化，请刷新后确认'),{code:'EDIT_CONFLICT'});await this.confirm(p,stage);ctx.signal.throwIfAborted();projectNodeStates(p)[stage].status='confirmed';projectNodeStates(p)[stage].reason='人工检查确认';projectNodeStates(p)[stage].opinion='';return p})}

    const box=nodeBoxes[manualStage(command)];if(!box?.manual)throw new TypeError('未知人工操作');return box.manual.call(this,ctx,command)
  }
  async dispose(){if(this.closed)return;this.closed=true;await Promise.allSettled([...this.pending.values()]);await this.memoryMaintenance.dispose();this.images.dispose()}
}
