import {uid} from '../../shared/production/execution_support.js'
import {renderTimeline} from '../../shared/media/timeline_renderer.js'
import {clipEpisodeId} from '../../clip_arrangement/runtime/pipeline.js'
import {subtitleText} from '../../editing/runtime/pipeline.js'

/** 分片当前用于合成的视频：已选用的优先，没有则取最新一个未拒绝的候选。 */
export function composeTake(project,clip){
  const takes=project.videos.filter(v=>v.clip_id===clip.id&&v.status!=='rejected')
  return takes.find(v=>v.status==='approved')||takes.at(-1)||null
}

/** 一集已生成视频的分片（按分片顺序），没有视频的分片跳过。 */
export function episodeComposition(project,episodeId){
  const clips=project.clip_arrangement.clips.filter(clip=>clipEpisodeId(project,clip)===episodeId).sort((a,b)=>a.sequence-b.sequence)
  const parts=clips.map(clip=>({clip,take:composeTake(project,clip)})).filter(row=>row.take)
  return {clip_count:clips.length,parts}
}

/** 分集导出：把一集已生成的分片视频按顺序直接拼接成一个视频，不等全部分片生成完，也不经过剪辑。 */
export async function executeUnit(ctx){const id=ctx.task.metadata.project_id,project=await this.projects.documents.read(id),unit=ctx.task.metadata.options.unit_id
  const all=project.script_adaptation.data.episodes
  if(unit&&!all.some(e=>e.id===unit))throw new TypeError('剧集不存在')
  const episodes=(unit?all.filter(e=>e.id===unit):all).map(episode=>({episode,...episodeComposition(project,episode.id)})).filter(row=>unit||row.parts.length)
  if(!episodes.length||episodes.some(row=>!row.parts.length))throw new TypeError('本集还没有已生成的分片视频')
  const exports=[]
  for(const {episode,clip_count,parts} of episodes){ctx.signal.throwIfAborted()
    let position=0;const clips=parts.map(({take})=>{const row={id:uid('edit'),take_id:take.id,in_seconds:0,out_seconds:take.duration_seconds,position_seconds:position};position+=take.duration_seconds;return row})
    const timeline={id:uid('timeline'),name:`${episode.title}合成`,revision:1,clips,transitions:[],subtitles_ref:null,audio_tracks_ref:null}
    timeline.subtitles_ref=await this.projects.documents.writeArtifact(id,await subtitleText(this.service,project,timeline),{extension:'srt'})
    const input_snapshot_ref=await this.projects.documents.writeArtifact(id,JSON.stringify({episode_id:episode.id,clip_count,clips:parts.map(({clip,take})=>({clip_id:clip.id,sequence:clip.sequence,take_id:take.id,status:take.status})),timeline,settings:project.delivery.settings}),{extension:'json'})
    const rendered=await renderTimeline(this.service,ctx,project,timeline),file_ref=await this.projects.documents.writeArtifact(id,rendered.bytes,{kind:'exports',extension:'mp4'}),validation_report_ref=await this.projects.documents.writeArtifact(id,JSON.stringify({...rendered.validation,clip_count,composed_clip_count:parts.length}),{extension:'json'}),subtitles_ref=rendered.subtitles.trim()?await this.projects.documents.writeArtifact(id,rendered.subtitles,{kind:'exports',extension:'srt'}):null
    const entry={id:uid('export'),timeline_id:timeline.id,episode_id:episode.id,input_snapshot_ref,file_ref,subtitles_ref,validation_report_ref};exports.push({...entry,clip_count,composed_clip_count:parts.length})
    // 同一集只保留最近一次合成结果；旧文件不可变，仍可从任务历史找回。
    await this.projects.documents.mutate(id,p=>{ctx.signal.throwIfAborted();p.delivery.exports=[...p.delivery.exports.filter(e=>e.episode_id!==episode.id),entry];p.node_states.delivery.product_revision++;return p})
  }
  return {saved:true,exports:exports.map(e=>({id:e.id,episode_id:e.episode_id,file_ref:e.file_ref,clip_count:e.clip_count,composed_clip_count:e.composed_clip_count}))}
}
