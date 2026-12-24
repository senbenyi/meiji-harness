import {uid} from '../../shared/production/execution_support.js'
import {readScript} from '../../../shared/text/script.js'
import {taskAction} from './context.js'
export {taskAction,requestContext,modelInput,modelInstructions} from './context.js'

export const requireSourceCoverage=true
const sameEpisode=(a,b)=>a.id===b.id&&a.title===b.title&&JSON.stringify(a.scenes)===JSON.stringify(b.scenes)
const same=sameEpisode
const sceneKey=(episodeId,index)=>episodeId+'#'+(index+1)
const numbered=scenes=>scenes.map(({scene_number,location,time,interior_exterior,estimated_seconds,body},index)=>({scene_number:index+1,location,time,interior_exterior,estimated_seconds,body}))
export function applyCandidate(next,unit,output,files={}){
 if(!output.title?.trim()||!output.episodes?.length||output.episodes.some(ch=>!ch.title?.trim()||!ch.scenes?.length||ch.scenes.some(sc=>!sc.location?.trim()||!sc.time?.trim()||!['内景','外景'].includes(sc.interior_exterior)||!sc.body?.trim())))throw new TypeError('剧本标题、集和每场地点、时间、内外景与正文不能为空')
 if(output.episodes.some(ch=>ch.scenes.some(sc=>!Number.isSafeInteger(sc.estimated_seconds)||sc.estimated_seconds<1||sc.estimated_seconds>1800)))throw new TypeError('每场必须填写estimated_seconds：本场成片的估算秒数（1～1800的整数）')
 if(new Set(output.episodes.map(ch=>ch.id)).size!==output.episodes.length)throw new TypeError('集ID不能重复')
 const current=next.script_adaptation.data
 if(unit.episode_id&&(output.episodes.length!==1||output.episodes[0].id!==unit.episode_id||!current.episodes.some(ch=>ch.id===unit.episode_id)))throw new TypeError('只能修改指定集，不能改变其他集或顺序')
 const rows=output.episodes.map(ch=>({id:ch.id,title:ch.title,scenes:numbered(ch.scenes).map((sc,index)=>({...sc,body:files[sceneKey(ch.id,index)]||current.episodes.find(old=>old.id===ch.id)?.scenes?.[index]?.body||'artifacts/dry-run.txt'}))}))
 next.script_adaptation.data=unit.episode_id?{title:current.title,episodes:current.episodes.map(ch=>ch.id===unit.episode_id?rows[0]:ch)}:{title:output.title,episodes:rows}
 next.script_adaptation.state.episode_reviews=next.script_adaptation.state.episode_reviews.filter(review=>next.script_adaptation.data.episodes.some(ch=>same(ch,review)))
}
/** 整稿修改只提交改动集：按集号更新、新增、删除或重排，未提及的集原样保留且集ID不变。 */
export function mergeRevision(candidate,output){
 const ordered=candidate.episodes,at=(number,label)=>{if(!Number.isSafeInteger(number)||number<1||number>ordered.length)throw new TypeError(label+'集号不存在：'+number);return ordered[number-1]}
 const touched=new Set(),claim=(episode,label)=>{if(touched.has(episode.id))throw new TypeError(label+'集号重复或同一集有冲突操作：'+episode.id);touched.add(episode.id);return episode}
 const updates=new Map(output.episode_updates.map(row=>{const old=claim(at(row.episode_number,'修改'),'修改');return [old.id,{id:old.id,title:row.episode.title,scenes:numbered(row.episode.scenes)}]}))
 const removed=new Set(output.episode_removals.map(row=>claim(at(row.episode_number,'删除'),'删除').id))
 const additions=output.episode_additions.map(ch=>({id:uid('episode'),title:ch.title,scenes:numbered(ch.scenes)}))
 const slots=[...ordered,...additions]
 let episodes
 if(output.episode_order.length){
  if(new Set(output.episode_order).size!==output.episode_order.length)throw new TypeError('episode_order不能重复')
  episodes=output.episode_order.map(number=>{if(!Number.isSafeInteger(number)||number<1||number>slots.length)throw new TypeError('重排集号不存在：'+number);const ch=slots[number-1];if(removed.has(ch.id))throw new TypeError('episode_order不能包含已删除的集：'+number);return updates.get(ch.id)||ch})
  if(episodes.length!==slots.length-removed.size)throw new TypeError('episode_order必须完整列出修改后保留和新增的全部集号')
 }else episodes=slots.filter(ch=>!removed.has(ch.id)).map(ch=>updates.get(ch.id)||ch)
 if(!episodes.length)throw new TypeError('修改后的剧本至少保留一集')
 return {title:output.title,episodes}
}
export function compileCandidate(unit,project,output,{action,candidate}={}){
 if(!unit.episode_id&&action==='revise')return mergeRevision(candidate,output)
 if(unit.episode_id)return {title:project.script_adaptation.data.title,episodes:[{id:unit.episode_id,title:output.title,scenes:numbered(output.scenes)}]}
 const old=project.script_adaptation.data.episodes,used=new Set()
 return {title:output.title,episodes:output.episodes.map((ch,index)=>{
  const match=old.find(row=>row.title===ch.title&&!used.has(row.id))||(!used.has(old[index]?.id)?old[index]:null)
  const id=match?.id||uid('episode');used.add(id);return {id,title:ch.title,scenes:numbered(ch.scenes)}
 })}
}
export function candidateView(project,candidate,unit){
 if(unit.episode_id){const episode=candidate.episodes.find(ch=>ch.id===unit.episode_id);return {title:episode.title,scenes:episode.scenes}}
 return {title:candidate.title,episodes:candidate.episodes.map(({title,scenes},index)=>({number:index+1,title,scenes}))}
}
export async function prepareText(projects,project,input){
 const source=project.source.revisions.find(row=>row.id===project.source.current_revision_id)
 if(!source)throw new TypeError('请先导入原剧本')
 const episodes=project.script_adaptation.data.episodes,selected=input.unit_id&&input.unit_id!=='script'?episodes.find(ch=>ch.id===input.unit_id):null
 if(input.unit_id&&input.unit_id!=='script'&&!selected)throw new TypeError('指定集不存在')
 const action=taskAction(project,input)
 if(selected&&action==='generate')throw new TypeError('指定集请使用修改或审核，不重新生成其他集')
 const index=selected?episodes.indexOf(selected):-1,neighbors=selected?episodes.filter((ch,i)=>Math.abs(i-index)===1):[]
 const unit={id:uid('unit'),kind:selected?'episode':'script',context_mode:'complete',initial_action:action,...(selected?{episode_id:selected.id}:{}),source_spans:[{source_revision_id:source.id,start:0,end:source.character_count}],read_refs:neighbors.flatMap(ch=>ch.scenes.map(sc=>sc.body)),material:{
  source_ref:source.file_ref,source_characters:source.character_count,
  episode_index:episodes.map((ch,i)=>({number:i+1,title:ch.title})),
  ...(selected?{episode_number:index+1,neighbors:neighbors.map(ch=>({number:episodes.indexOf(ch)+1,title:ch.title,scenes:ch.scenes}))}:{})
 }}
 if(episodes.length){
  const candidate=await currentCandidate(projects,project.basic_info.id,unit,project)
  unit.initial_candidate_ref=await projects.documents.writeArtifact(project.basic_info.id,JSON.stringify(candidate),{extension:'json'})
  const checkpoint=project.script_adaptation.state.checkpoint
  if(checkpoint){
   const task=projects.records.tasks.store.read(projects.records.scope).tasks.find(row=>row.id===checkpoint.task_id)
   const report=task&&projects.records.tasks.detail(projects.records.scope,task.group_id)?.steps.findLast(row=>row.result?.review&&row.result.reviewed_candidate_ref===checkpoint.candidate_ref)?.result.review
   if(report&&report.status!=='passed'&&checkpoint.state!=='reviewed'&&checkpoint.product_revision===project.script_adaptation.state.product_revision){
    const priorUnit=JSON.parse((await projects.documents.readArtifact(project.basic_info.id,checkpoint.unit_ref)).toString())
    if(priorUnit.episode_id===unit.episode_id)unit.material.review_feedback=report
   }
  }
 }
 return [unit]
}
export async function currentCandidate(projects,projectId,unit,project){
 if(!project.script_adaptation.data.episodes.length)throw new TypeError('尚无可修改剧本，请先生成')
 const script=await readScript(projects.documents,project)
 return unit.episode_id?{title:script.title,episodes:script.episodes.filter(ch=>ch.id===unit.episode_id)}:script
}
/** 正在生成视频的集沿用原正文文件，不会因整部剧本保存而被当成已修改。 */
export async function writeCandidateFiles(projects,projectId,output){
 const project=await projects.documents.read(projectId),locked=projects.lockedEpisodes?.(projectId,project)||[],stored=new Map(project.script_adaptation.data.episodes.filter(ch=>locked.includes(ch.id)).map(ch=>[ch.id,ch.scenes]))
 const write=async(ch,sc,index)=>{const ref=stored.get(ch.id)?.[index]?.body;return ref&&(await projects.documents.readArtifact(projectId,ref)).toString()===sc.body?ref:projects.documents.writeArtifact(projectId,sc.body)}
 return Object.fromEntries(await Promise.all(output.episodes.flatMap(ch=>ch.scenes.map(async(sc,index)=>[sceneKey(ch.id,index),await write(ch,sc,index)]))))
}
/** 正在生成视频的集不能被修改或删除；原因退回给模型，只重新提交其他集的改动。 */
export async function assertLocked(projects,project,unit,candidate,locked){
 if(unit.episode_id)return
 const script=await readScript(projects.documents,project),content=ch=>ch&&JSON.stringify([ch.title,numbered(ch.scenes)])
 script.episodes.forEach((episode,index)=>{if(locked.includes(episode.id)&&content(candidate.episodes.find(ch=>ch.id===episode.id))!==content(episode))throw new TypeError(`第${index+1}集正在生成视频，不能修改或删除，请原样保留，只改其他集`)})
}
export async function afterReview(ctx,unit,unitRef){
 await this.projects.documents.mutate(ctx.task.metadata.project_id,p=>{
  ctx.signal.throwIfAborted()
  const episodes=p.script_adaptation.data.episodes.filter(ch=>!unit.episode_id||ch.id===unit.episode_id)
  p.script_adaptation.state.episode_reviews=[...p.script_adaptation.state.episode_reviews.filter(review=>!episodes.some(ch=>ch.id===review.id)),...episodes.map(ch=>({...ch}))]
  return p
 })
 return {unit,unitRef}
}
/** 人工通过认可整部剧本：全部当前集记为已审核。 */
export function approveReview(project){
 const {data,state}=project.script_adaptation
 state.episode_reviews=data.episodes.map(ch=>structuredClone(ch))
}
export function requiresConfirmation(project){
 const {data,state}=project.script_adaptation
 return !data.episodes.length||data.episodes.some(ch=>!state.episode_reviews.some(review=>same(ch,review)))
}
