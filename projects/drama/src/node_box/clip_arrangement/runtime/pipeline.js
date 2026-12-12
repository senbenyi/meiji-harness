import {uid} from '../../shared/production/execution_support.js'

// 当前视频模型单段最长15秒、最短4秒，最多9张参考图。
const clipLimits={min:4,max:15,images:9}

/** 分片所属的集：取它第一个来源镜头的集。 */
export function clipEpisodeId(project,clip){return project.shot_design.shots.find(shot=>shot.id===clip.sources[0]?.shot_id)?.episode_id??null}

/**
 * 按集把节拍顺序组合成分片：分片不跨集，每段不超过15秒并尽量凑满。
 * 代价从高到低：跨场景的分片数、跨镜头的分片数、分片总数。
 * 因此遇到镜头边界就切开，只有零头不足4秒无法独立成段时才并入相邻镜头，其次才并入相邻场景。
 * 指定episodeId时只重排该集，其他集的分片原样保留。
 */
export function arrangeClips(project,episodeId=null){
  const shots=[...project.shot_design.shots].sort((a,b)=>a.sequence-b.sequence)
  if(!shots.some(shot=>shot.beats.length))throw new TypeError('没有可分片节拍')
  const order=[...new Set(shots.map(shot=>shot.episode_id))]
  if(episodeId&&!order.includes(episodeId))throw new TypeError('指定集尚无分镜')
  const numbers=project.script_adaptation.data.episodes.map(episode=>episode.id),label=id=>numbers.includes(id)?`第${numbers.indexOf(id)+1}集`:'未归属的集'
  const clips=[]
  for(const id of order){
    if(episodeId&&id!==episodeId){clips.push(...project.clip_arrangement.clips.filter(clip=>clipEpisodeId(project,clip)===id).sort((a,b)=>a.sequence-b.sequence));continue}
    clips.push(...arrangeEpisode(project,shots.filter(shot=>shot.episode_id===id),order.length>1?label(id):''))
  }
  return clips.map((clip,index)=>({...clip,sequence:index+1}))
}
function arrangeEpisode(project,shots,label){
  const beats=shots.flatMap(shot=>shot.beats.map(beat=>({shot,beat})))
  if(!beats.length)return []
  const best=Array(beats.length+1).fill(null);best[0]={cost:0,start:-1}
  for(let end=1;end<=beats.length;end++){
    let seconds=0;const images=new Set(),scenes=new Set(),shotIds=new Set()
    for(let start=end-1;start>=0;start--){
      const {shot,beat}=beats[start];seconds+=beat.duration_seconds;scenes.add(shot.scene_id);shotIds.add(shot.id);for(const row of shot.reference_images)images.add(row.image_id)
      if(Math.ceil(seconds)>clipLimits.max||images.size>clipLimits.images)break
      if(Math.ceil(seconds)<clipLimits.min||!best[start])continue
      const cost=best[start].cost+(scenes.size>1?1e9:0)+(shotIds.size>1?1e6:0)+1e3
      if(!best[end]||cost<best[end].cost)best[end]={cost,start}
    }
  }
  if(!best.at(-1))throw new TypeError(`${label}节拍无法组合成4～15秒的分片：请检查是否有单个节拍超过15秒、${label||'全片'}不足4秒，或单个镜头参考图超过9张`)
  const groups=[];for(let end=beats.length;end>0;end=best[end].start)groups.unshift(beats.slice(best[end].start,end))
  return groups.map((group,index)=>{const sources=[];for(const {shot,beat}of group){let row=sources.find(r=>r.shot_id===shot.id);if(!row){row={shot_id:shot.id,beat_ids:[]};sources.push(row)}row.beat_ids.push(beat.id)}
    const old=project.clip_arrangement.clips.find(c=>JSON.stringify(c.sources)===JSON.stringify(sources))
    return {id:old?.id||uid('clip'),sequence:index+1,duration_seconds:Math.ceil(group.reduce((s,r)=>s+r.beat.duration_seconds,0)),sources,mode:group.some(r=>r.shot.reference_images.length)?'reference':'text',first_image_id:null,last_image_id:null}
  })
}
