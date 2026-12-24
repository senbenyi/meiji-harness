import {projectNodeStates} from '../../../shared/production/production_stages.js'
import {UnitProductionExecutor} from './unit_executor.js'
import {uid,readJSON,stageStep} from './execution_support.js'
import {prepareText,applyCandidate,commitTextCandidate,currentCandidate} from './text_pipeline.js'
import {modelTurn} from '../agent/model_loop.js'
import {textStages} from '../agent/rules.js'
import {nodeBoxes} from '../../registry.js'

/** 文本盒子共用读取、生成、独立审核和修订循环。 */
export class TextProductionExecutor extends UnitProductionExecutor {
  constructor(service){super(service,textStages)}
  get stepKinds(){return ['generate','review','revise']}
  nextStep(unit,resume){return resume?.issues?.length?'revise':resume?.candidate_ref?'review':unit.initial_action||'generate'}
  async createUnits(ctx,project,input){
    const units=await prepareText(this.projects,ctx.task.node_type,project,input,{signal:ctx.signal})
    if(input.revise||input.review)for(const unit of units){ctx.signal.throwIfAborted();unit.initial_candidate_ref??=await this.projects.documents.writeArtifact(project.basic_info.id,JSON.stringify(await currentCandidate(this.projects,project.basic_info.id,ctx.task.node_type,unit)),{extension:'json'});unit.initial_action=input.review?'review':'revise'}
    // 资料在准备步骤就整理进执行单元，准备记录能列出本次用到的剧本、资产等；模型步骤执行时仍按最新项目重新整理。
    const hooks=nodeBoxes[ctx.task.node_type].pipeline
    if(hooks.prepareUnit)for(let i=0;i<units.length;i++){ctx.signal.throwIfAborted();units[i]=(await hooks.prepareUnit.call(this,ctx,project,units[i])).unit}
    return units
  }
  async executeUnit(ctx){
    const stage=ctx.task.node_type,id=ctx.task.metadata.project_id,hooks=nodeBoxes[stage].pipeline
    const manifestRef=ctx.step.metadata.manifest_ref,manifest=await readJSON(this.projects,id,manifestRef),originalUnitRef=ctx.step.metadata.unit_ref,originalUnit=await readJSON(this.projects,id,originalUnitRef)
    let unitRef=originalUnitRef,unit=originalUnit
    let snapshotRef=ctx.step.metadata.unit_snapshot_ref
    if(!snapshotRef){
      const current=await this.projects.documents.read(id)
      if(hooks.prepareUnit)({unit,unitRef}=await hooks.prepareUnit.call(this,ctx,current,unit,unitRef))
      snapshotRef=await this.projects.documents.writeArtifact(id,JSON.stringify(current),{extension:'json'})
    }
    const snapshot=await readJSON(this.projects,id,snapshotRef),action=ctx.step.kind
    let auditCandidateRef=null
    if(hooks.prepareCandidate){const prepared=await hooks.prepareCandidate.call(this,ctx,unit,unitRef);({unit,unitRef}=prepared);auditCandidateRef=prepared.candidateRef}
    const previous=ctx.previousResults.findLast(row=>row.result?.unit_id===unit.id&&row.result?.candidate_ref),candidateRef=auditCandidateRef||ctx.step.metadata.candidate_ref||previous?.result.candidate_ref
    const issues=ctx.previousResults.findLast(row=>row.result?.unit_id===unit.id&&row.result?.review)?.result.review.issues||ctx.step.metadata.previous_issues||[]
    const modelCandidateRef=candidateRef&&hooks.candidateView?await this.projects.documents.writeArtifact(id,JSON.stringify(hooks.candidateView(snapshot,await readJSON(this.projects,id,candidateRef),unit)),{extension:'json'}):candidateRef
    const turn=await modelTurn({ctx,projects:this.projects,models:this.service.models,unit,unitRef,snapshot,snapshotRef,stage,action,candidateRef:modelCandidateRef,issues,requireSourceCoverage:hooks.requireSourceCoverage===true,client:this.service.textClient,validate:async output=>{
      const project=await this.projects.documents.read(id)
      const candidate=hooks.compileCandidate?hooks.compileCandidate(unit,project,output,{action,instruction:ctx.task.metadata.instruction,candidate:candidateRef?await readJSON(this.projects,id,candidateRef):null}):action==='revise'&&hooks.mergeRevision?hooks.mergeRevision(unit,await readJSON(this.projects,id,candidateRef),output):output
      applyCandidate(project,stage,unit,candidate)
      if(hooks.assertLocked){const locked=this.projects.lockedEpisodes?.(id,project)||[];if(locked.length)await hooks.assertLocked(this.projects,project,unit,candidate,locked)}
      return candidate
    }})
    const metadata={...ctx.step.metadata,...(candidateRef?{candidate_ref:candidateRef}:{}),...hooks.stepMetadata?.(unit),unit_ref:unitRef,phase:turn.trace.phase,unit_snapshot_ref:snapshotRef}
    if(turn.pending)return {result:{trace:turn.trace,unit_id:unit.id},nextSteps:[stageStep(action,metadata,ctx.step.round)]}
    if(action!=='review'){
      const candidate_ref=await this.projects.documents.writeArtifact(id,JSON.stringify(turn.output),{extension:'json'})
      ctx.signal.throwIfAborted()
      const savedProduct=await commitTextCandidate(this.projects,id,stage,unit,turn.output,{signal:ctx.signal,checkpoint:{task_id:ctx.task.id,unit_id:unit.id,unit_ref:unitRef,candidate_ref,state:'saved'}})
      this.service.notify(ctx.task)
      const saved=savedProduct||await this.projects.documents.read(id),result={candidate_ref,saved:true,product_revision:projectNodeStates(saved)[stage].product_revision,unit_id:unit.id,trace:turn.trace}
      if(saved.basic_info.review_enabled!==false)return {result,nextSteps:[stageStep('review',{...metadata,phase:uid('phase'),candidate_ref},ctx.step.round)]}
      // 用户关闭了AI审核：保存后直接按通过处理（同样记录已审核状态并推进下一单元）。
      return this.acceptReviewed(ctx,{unit,unitRef,candidateRef:candidate_ref,manifest,manifestRef,trace:turn.trace,review:{status:'passed',issues:[],suggestions:[],skipped:true},extra:{candidate_ref,product_revision:result.product_revision}})
    }
    const review=turn.output
    if(review.status==='passed')return this.acceptReviewed(ctx,{unit,unitRef,candidateRef,manifest,manifestRef,trace:turn.trace,review})
    let repeated=false
const currentText=(await this.projects.documents.readArtifact(id,candidateRef)).toString();for(const row of ctx.previousResults)if(row.result?.unit_id===unit.id&&row.result?.review&&JSON.stringify(row.result.review.issues.map(i=>[i.location,i.evidence]).sort())===JSON.stringify(review.issues.map(i=>[i.location,i.evidence]).sort())&&row.result.candidate_ref&&(await this.projects.documents.readArtifact(id,row.result.candidate_ref)).toString()===currentText)repeated=true
    if(review.status!=='content_issue'||ctx.step.round>=turn.budget.max_revisions||repeated)return {status:'rejected',reason:[...(repeated?['同一候选及阻断问题重复，已停止无进展修订']:ctx.step.round>=turn.budget.max_revisions?['已达到本任务修订预算，候选已保留']:[]),...review.issues.map(i=>`${i.location}：${i.reason}`)].join('\n'),result:{review,reviewed_candidate_ref:candidateRef,candidate_ref:candidateRef,unit_id:unit.id,trace:turn.trace,saved:true}}
    return {result:{review,reviewed_candidate_ref:candidateRef,candidate_ref:candidateRef,unit_id:unit.id,trace:turn.trace},nextSteps:[stageStep('revise',{...metadata,phase:uid('phase'),candidate_ref:candidateRef},ctx.step.round+1)]}
  }
  /** 审核通过（或已关闭审核）后：执行节点收尾钩子、记录已审核检查点并推进下一单元。 */
  async acceptReviewed(ctx,{unit,unitRef,candidateRef,manifest,manifestRef,trace,review,extra={}}){
    const stage=ctx.task.node_type,id=ctx.task.metadata.project_id,hooks=nodeBoxes[stage].pipeline
    if(hooks.afterReview)({unit,unitRef}=await hooks.afterReview.call(this,ctx,unit,unitRef))
    await this.projects.documents.mutate(id,p=>{ctx.signal.throwIfAborted();projectNodeStates(p)[stage].checkpoint={task_id:ctx.task.id,unit_id:unit.id,unit_ref:unitRef,candidate_ref:candidateRef,state:'reviewed',product_revision:projectNodeStates(p)[stage].product_revision};return p})
    const accepted_ref=candidateRef,result={...extra,review,reviewed_candidate_ref:candidateRef,accepted_ref,unit_ref:unitRef,unit_id:unit.id,trace,saved:true}
    return {result,nextSteps:await this.advance(ctx,manifest,manifestRef,{unit_id:unit.id,unit_ref:unitRef,accepted_ref})}
  }
  requiresConfirmation(ctx,project){return nodeBoxes[ctx.task.node_type].pipeline.requiresConfirmation?.(project)===true}
  async afterUnits(ctx,manifest,manifestRef,done){const hooks=nodeBoxes[ctx.task.node_type].pipeline;return hooks.afterUnits?hooks.afterUnits.call(this,ctx,manifest,manifestRef,done):[stageStep('finish',{manifest_ref:manifestRef})]}
}
