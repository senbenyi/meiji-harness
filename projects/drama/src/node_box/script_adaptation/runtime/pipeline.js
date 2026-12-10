import {uid} from '../../shared/production/execution_support.js'
import {readScript} from '../../../shared/text/script.js'
import {taskAction} from './context.js'
export {taskAction,requestContext,modelInput,modelInstructions} from './context.js'

export const requireSourceCoverage=true
export const sameChapter=(a,b)=>a.id===b.id&&a.title===b.title&&JSON.stringify(a.scenes)===JSON.stringify(b.scenes)
const same=sameChapter
const sceneKey=(chapterId,index)=>chapterId+'#'+(index+1)
const numbered=scenes=>scenes.map(({scene_number,location,time,interior_exterior,body},index)=>({scene_number:index+1,location,time,interior_exterior,body}))
export function applyCandidate(next,unit,output,files={}){
 if(!output.title?.trim()||!output.chapters?.length||output.chapters.some(ch=>!ch.title?.trim()||!ch.scenes?.length||ch.scenes.some(sc=>!sc.location?.trim()||!sc.time?.trim()||!['内景','外景'].includes(sc.interior_exterior)||!sc.body?.trim())))throw new TypeError('剧本标题、章节和每场地点、时间、内外景与正文不能为空')
 if(new Set(output.chapters.map(ch=>ch.id)).size!==output.chapters.length)throw new TypeError('章节ID不能重复')
 const current=next.script_adaptation.data
 if(unit.chapter_id&&(output.chapters.length!==1||output.chapters[0].id!==unit.chapter_id||!current.chapters.some(ch=>ch.id===unit.chapter_id)))throw new TypeError('只能修改指定章节，不能改变其他章或顺序')
 const rows=output.chapters.map(ch=>({id:ch.id,title:ch.title,scenes:numbered(ch.scenes).map((sc,index)=>({...sc,body:files[sceneKey(ch.id,index)]||current.chapters.find(old=>old.id===ch.id)?.scenes?.[index]?.body||'artifacts/dry-run.txt'}))}))
 next.script_adaptation.data=unit.chapter_id?{title:current.title,chapters:current.chapters.map(ch=>ch.id===unit.chapter_id?rows[0]:ch)}:{title:output.title,chapters:rows}
 next.script_adaptation.state.chapter_reviews=next.script_adaptation.state.chapter_reviews.filter(review=>next.script_adaptation.data.chapters.some(ch=>same(ch,review)))
}
export function compileCandidate(unit,project,output){
 if(unit.chapter_id)return {title:project.script_adaptation.data.title,chapters:[{id:unit.chapter_id,title:output.title,scenes:numbered(output.scenes)}]}
 const old=project.script_adaptation.data.chapters,used=new Set()
 return {title:output.title,chapters:output.chapters.map((ch,index)=>{
  const match=old.find(row=>row.title===ch.title&&!used.has(row.id))||(!used.has(old[index]?.id)?old[index]:null)
  const id=match?.id||uid('chapter');used.add(id);return {id,title:ch.title,scenes:numbered(ch.scenes)}
 })}
}
export function candidateView(project,candidate,unit){
 if(unit.chapter_id){const chapter=candidate.chapters.find(ch=>ch.id===unit.chapter_id);return {title:chapter.title,scenes:chapter.scenes}}
 return {title:candidate.title,chapters:candidate.chapters.map(({title,scenes})=>({title,scenes}))}
}
export async function prepareText(projects,project,input){
 const source=project.source.revisions.find(row=>row.id===project.source.current_revision_id)
 if(!source)throw new TypeError('请先导入原剧本')
 const chapters=project.script_adaptation.data.chapters,selected=input.unit_id&&input.unit_id!=='script'?chapters.find(ch=>ch.id===input.unit_id):null
 if(input.unit_id&&input.unit_id!=='script'&&!selected)throw new TypeError('指定章节不存在')
 const action=taskAction(project,input)
 if(selected&&action==='generate')throw new TypeError('指定章节请使用修改或审核，不重新生成其他章节')
 const index=selected?chapters.indexOf(selected):-1,neighbors=selected?chapters.filter((ch,i)=>Math.abs(i-index)===1):[]
 const unit={id:uid('unit'),kind:selected?'chapter':'script',context_mode:'complete',initial_action:action,...(selected?{chapter_id:selected.id}:{}),source_spans:[{source_revision_id:source.id,start:0,end:source.character_count}],read_refs:neighbors.flatMap(ch=>ch.scenes.map(sc=>sc.body)),material:{
  source_ref:source.file_ref,source_characters:source.character_count,
  chapter_index:chapters.map((ch,i)=>({number:i+1,title:ch.title})),
  ...(selected?{chapter_number:index+1,neighbors:neighbors.map(ch=>({number:chapters.indexOf(ch)+1,title:ch.title,scenes:ch.scenes})),instruction:'只改当前章，完整读取原件、当前候选和相邻章，审核本章及前后衔接。返回当前章title与有序scenes完整正文。需要改变其他章时报告upstream_issue，不越界改写。'}:{instruction:'完整读取原件，按用户要求返回title与有序chapters；每章含title与有序scenes，每场写地点、时间、内外景与完整正文，不返回场次号、ID或文件路径。'})
 }}
 if(chapters.length){
  const candidate=await currentCandidate(projects,project.basic_info.id,unit,project)
  unit.initial_candidate_ref=await projects.documents.writeArtifact(project.basic_info.id,JSON.stringify(candidate),{extension:'json'})
  const checkpoint=project.script_adaptation.state.checkpoint
  if(checkpoint){
   const task=projects.records.tasks.store.read(projects.records.scope).tasks.find(row=>row.id===checkpoint.task_id)
   const report=task&&projects.records.tasks.detail(projects.records.scope,task.group_id)?.steps.findLast(row=>row.result?.review&&row.result.reviewed_candidate_ref===checkpoint.candidate_ref)?.result.review
   if(report&&report.status!=='passed'&&checkpoint.product_revision===project.script_adaptation.state.product_revision){
    const priorUnit=JSON.parse((await projects.documents.readArtifact(project.basic_info.id,checkpoint.unit_ref)).toString())
    if(priorUnit.chapter_id===unit.chapter_id)unit.material.review_feedback=report
   }
  }
 }
 return [unit]
}
export async function currentCandidate(projects,projectId,unit,project){
 if(!project.script_adaptation.data.chapters.length)throw new TypeError('尚无可修改剧本，请先生成')
 const script=await readScript(projects.documents,project)
 return unit.chapter_id?{title:script.title,chapters:script.chapters.filter(ch=>ch.id===unit.chapter_id)}:script
}
export async function writeCandidateFiles(projects,projectId,output){
 return Object.fromEntries(await Promise.all(output.chapters.flatMap(ch=>ch.scenes.map(async(sc,index)=>[sceneKey(ch.id,index),await projects.documents.writeArtifact(projectId,sc.body)]))))
}
export async function afterReview(ctx,unit,unitRef){
 await this.projects.documents.mutate(ctx.task.metadata.project_id,p=>{
  ctx.signal.throwIfAborted()
  const chapters=p.script_adaptation.data.chapters.filter(ch=>!unit.chapter_id||ch.id===unit.chapter_id)
  p.script_adaptation.state.chapter_reviews=[...p.script_adaptation.state.chapter_reviews.filter(review=>!chapters.some(ch=>ch.id===review.id)),...chapters.map(ch=>({...ch}))]
  return p
 })
 return {unit,unitRef}
}
export function requiresConfirmation(project){
 const {data,state}=project.script_adaptation
 return !data.chapters.length||data.chapters.some(ch=>!state.chapter_reviews.some(review=>same(ch,review)))
}
