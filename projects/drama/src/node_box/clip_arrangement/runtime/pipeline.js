import {uid} from '../../shared/production/execution_support.js'

// 当前视频模型单段最长15秒、最短4秒，最多9张参考图。
const clipLimits={min:4,max:15,images:9}
// 可选：分片尽量不超过这个秒数（短分片生成更快、对白更准）；不设置时凑满15秒。
const preferredSeconds=()=>Number(process.env.DRAMA_CLIP_PREFERRED_SECONDS)||clipLimits.max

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
  return clips.map((clip,index)=>({...clip,sequence:index+1,transition:clipTransition(project,index?clips[index-1]:null,clip)}))
}
/**
 * 分片与上一片如何衔接（程序按来源镜头判断）：本集第一片为start；上一片最后一个镜头延续到本片为continue；
 * 同一场景换镜头为cut；换场景为scene_change。description写清要承接的动作或人物状态，供提示词组装。
 */
export function clipTransition(project,previous,clip){
 const shotOf=id=>project.shot_design.shots.find(shot=>shot.id===id),first=shotOf(clip.sources[0]?.shot_id)
 const last=previous&&shotOf(previous.sources.at(-1)?.shot_id)
 if(!first||!last||last.episode_id!==first.episode_id)return {type:'start',description:'本集第一片，直接开场'}
 const name=(kind,id)=>project.asset_library?.[kind]?.find(row=>row.id===id)?.name
 const beatIds=previous.sources.at(-1).beat_ids,endBeat=(last.beats||[]).filter(beat=>beatIds.includes(beat.id)).at(-1)
 const states=(last.characters||[]).filter(row=>row.presence==='on_screen'&&row.ending_state).map(row=>`${name('characters',row.character_id)||'人物'}：${row.ending_state}`).join('；')
 // 同一来源镜头内换了景别、机位或运动就是切镜，不能要求与上一片机位一致。
 const startBeat=(first.beats||[]).find(beat=>clip.sources[0].beat_ids.includes(beat.id)),setup=beat=>JSON.stringify([beat?.shot_size,beat?.camera,beat?.camera_movement])
 if(last.id===first.id&&setup(endBeat)===setup(startBeat))return {type:'continue',description:['同一镜头延续上一片，机位、景别、人物站位与光线不变，从上一片结尾接着往下',endBeat?.action&&`上一片结尾：${endBeat.action}`].filter(Boolean).join('；')}
 if(last.scene_id===first.scene_id)return {type:'cut',description:['同一场景切到新镜头，人物位置、朝向、持物和情绪与上一片结尾一致',states&&`上一片结束时${states}`,!states&&endBeat?.action&&`上一片结尾：${endBeat.action}`].filter(Boolean).join('；')}
 return {type:'scene_change',description:`换到新场景${name('scenes',first.scene_id)?`“${name('scenes',first.scene_id)}”`:''}，不需要与上一片画面连续，重新交代场景和人物`}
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
      const cost=best[start].cost+(scenes.size>1?1e9:0)+(shotIds.size>1?1e6:0)+(start<end-1&&seconds>preferredSeconds()?1e4:0)+1e3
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
