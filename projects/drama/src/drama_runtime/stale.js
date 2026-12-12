// 上级修改后下级过期：以「集 × 步骤」为单位，对比保存前后的内容指纹统一维护，不在各步骤内分散处理。
const chain=['script_adaptation','asset_design','shot_design','clip_arrangement','video_prompt','video_render']
const film=['editing','delivery']
export const staleStages=[...chain.slice(1),...film]
const labels={script_adaptation:'剧本',asset_design:'资产设定',asset_images:'参考素材',shot_design:'分镜',clip_arrangement:'分片编排',video_prompt:'视频提示词',video_render:'视频'}
// 各步的上一步：上一步过期时不能执行。
export const upstreamStage={shot_design:'asset_design',clip_arrangement:'shot_design',video_prompt:'clip_arrangement',video_render:'video_prompt'}

function episodeParts(document,episode){
  const shots=document.shot_design.shots.filter(shot=>shot.episode_id===episode.id),beats=new Set(shots.flatMap(shot=>shot.beats.map(beat=>beat.id)))
  const clips=document.clip_arrangement.clips.filter(clip=>clip.sources.some(source=>source.beat_ids.some(id=>beats.has(id)))),clipIds=new Set(clips.map(clip=>clip.id))
  const used=new Set([...(document.episode_assets.find(row=>row.episode_id===episode.id)?.asset_ids||[]),...shots.flatMap(shot=>[shot.scene_id,...shot.characters.flatMap(row=>[row.character_id,row.look_id]),...shot.props.map(row=>row.prop_id)])])
  const assets=Object.values(document.asset_library).flat().filter(asset=>used.has(asset.id))
  const prompts=document.video_prompt.items.filter(row=>clipIds.has(row.clip_id)),videos=document.videos.filter(row=>clipIds.has(row.clip_id))
  return {
    content:{asset_design:assets.length>0,shot_design:shots.length>0,clip_arrangement:clips.length>0,video_prompt:prompts.length>0,video_render:videos.length>0},
    prints:{
      script_adaptation:JSON.stringify(episode),
      // 图片和音色样本属于参考素材，与文字设定分开判断。
      asset_design:JSON.stringify(assets.map(({image_ids,selected_image_id,voice_profile,...text})=>({...text,voice:voice_profile?.description}))),
      asset_images:JSON.stringify(assets.map(asset=>[asset.id,asset.image_ids,asset.selected_image_id,asset.voice_profile?.reference_audio_ref,asset.voice_profile?.revision])),
      // 镜头的全片序号、修订号和参考图绑定由程序维护，不算内容变化。
      shot_design:JSON.stringify(shots.map(({sequence,revision,script_revision,reference_images,...shot})=>shot)),
      clip_arrangement:JSON.stringify(clips.map(({sequence,...clip})=>clip)),
      video_prompt:JSON.stringify(prompts.map(row=>[row.clip_id,row.prompt_ref,row.mode])),
      video_render:JSON.stringify(videos),
    },
  }
}

/** 保存前后对比，更新next.stale_steps：某集某步的内容变化时，该集已有内容的下级步骤标为过期。取消过期由步骤执行完成或人工确认触发（clearStale）。 */
export function refreshStale(before,next){
  const key=row=>`${row.episode_id??''}|${row.stage}`,stale=new Map(next.stale_steps.map(row=>[key(row),row]))
  const mark=(episode_id,stage,reason)=>{const row={episode_id,stage,reason};if(!stale.has(key(row)))stale.set(key(row),row)}
  const old=new Map(before.script_adaptation.data.episodes.map(episode=>[episode.id,episodeParts(before,episode)])),current=new Map()
  let videosChanged=false
  for(const episode of next.script_adaptation.data.episodes){
    const now=episodeParts(next,episode),was=old.get(episode.id);current.set(episode.id,now.content)
    if(!was)continue
    const changed=name=>was.prints[name]!==now.prints[name]
    const expire=(from,reason)=>{for(const stage of chain.slice(chain.indexOf(from)))if(now.content[stage])mark(episode.id,stage,reason)}
    chain.forEach((stage,index)=>{if(!changed(stage))return;if(chain[index+1])expire(chain[index+1],`${labels[stage]}已修改`);else videosChanged=true})
    if(changed('asset_images'))expire('clip_arrangement','参考素材已变化')
  }
  if(videosChanged&&next.editing.timelines.length)mark(null,'editing','视频已变化')
  if((videosChanged||JSON.stringify(before.editing)!==JSON.stringify(next.editing))&&next.delivery.exports.length)mark(null,'delivery',videosChanged?'视频已变化':'剪辑已修改')
  // 集已不存在，或该集该步已没有内容时，标记随之移除。
  next.stale_steps=[...stale.values()].filter(row=>row.episode_id===null?(row.stage==='editing'?next.editing.timelines.length:next.delivery.exports.length)>0:current.get(row.episode_id)?.[row.stage])
  return next
}

/** 步骤执行完成、人工或主Agent确认内容仍然有效时取消过期标记；episodeIds为null表示该步骤的全部标记。 */
export function clearStale(document,stage,episodeIds=null){
  const before=document.stale_steps.length
  document.stale_steps=document.stale_steps.filter(row=>!(row.stage===stage&&(!episodeIds||episodeIds.includes(row.episode_id))))
  return before-document.stale_steps.length
}
/** 执行某步前检查：它的上一步在目标集（未指定时任一集）过期则拒绝。 */
export function assertUpstreamFresh(document,stage,episodeId=null){
  const upstream=upstreamStage[stage];if(!upstream)return
  const row=document.stale_steps.find(item=>item.stage===upstream&&(!episodeId||item.episode_id===episodeId));if(!row)return
  const number=document.script_adaptation.data.episodes.findIndex(episode=>episode.id===row.episode_id)+1
  throw new TypeError(`第${number}集的${labels[upstream]}已过期（${row.reason}），请先重做或确认它仍然有效`)
}
