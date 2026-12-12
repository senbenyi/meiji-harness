import {projectNodeStates} from '../../../shared/production/production_stages.js'

/**
 * 分镜或分片变化后清理失效的下游产物：引用了已不存在镜头或节拍的分片、已不存在分片的提示词和视频、
 * 已不存在视频的剪辑条目及其转场。仍然有效的分片、提示词和视频原样保留。
 */
export function pruneClipProducts(project){
  const beats=new Map(project.shot_design.shots.map(shot=>[shot.id,new Set(shot.beats.map(beat=>beat.id))])),states=projectNodeStates(project)
  const before={clips:project.clip_arrangement.clips.length,prompts:project.video_prompt.items.length,videos:project.videos.length}
  project.clip_arrangement.clips=project.clip_arrangement.clips.filter(clip=>clip.sources.every(source=>source.beat_ids.every(id=>beats.get(source.shot_id)?.has(id))))
  const clips=new Set(project.clip_arrangement.clips.map(clip=>clip.id))
  project.video_prompt.items=project.video_prompt.items.filter(prompt=>clips.has(prompt.clip_id))
  const prompts=new Set(project.video_prompt.items.map(prompt=>prompt.id))
  project.videos=project.videos.filter(video=>clips.has(video.clip_id)&&prompts.has(video.prompt_id))
  const takes=new Set(project.videos.map(video=>video.id))
  for(const timeline of project.editing.timelines){
    timeline.clips=timeline.clips.filter(row=>takes.has(row.take_id))
    const rows=new Set(timeline.clips.map(row=>row.id));timeline.transitions=timeline.transitions.filter(row=>rows.has(row.clip_id))
  }
  const removed={clips:before.clips-project.clip_arrangement.clips.length,prompts:before.prompts-project.video_prompt.items.length,videos:before.videos-project.videos.length}
  if(removed.clips){states.clip_arrangement.status='partial';states.clip_arrangement.reason='分镜已变化，部分分片已失效，请重新编排分片';states.clip_arrangement.product_revision++}
  if(removed.prompts){states.video_prompt.status='partial';states.video_prompt.reason='分片已变化，新分片还没有提示词，请生成提示词';states.video_prompt.product_revision++}
  if(removed.videos){states.video_render.status='partial';states.video_render.reason='分片已变化，对应的视频已移除，请重新生成';states.video_render.product_revision++}
  return removed
}
