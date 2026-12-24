import {clipEpisodeId} from '../../clip_arrangement/runtime/pipeline.js'
import {promptTitle} from '../../../shared/production/production_stages.js'

/** 按集和分片顺序合并已保存的完整提示词；指定episodeId时只含该集，缺少提示词的分片写明未生成。 */
export async function promptsText(documents,project,episodeId){
 const episodes=project.script_adaptation.data.episodes,prompts=new Map(project.video_prompt.items.map(row=>[row.clip_id,row]))
 if(episodeId&&!episodes.some(episode=>episode.id===episodeId))throw new TypeError('指定的集不存在')
 const groups=new Map()
 for(const clip of [...project.clip_arrangement.clips].sort((a,b)=>a.sequence-b.sequence)){
  const id=clipEpisodeId(project,clip);if(episodeId&&id!==episodeId)continue
  if(!groups.has(id))groups.set(id,[]);groups.get(id).push(clip)
 }
 if(![...groups.values()].flat().some(clip=>prompts.has(clip.id)))throw new TypeError('尚无视频提示词')
 const parts=[]
 for(const [id,clips] of groups){
  const index=episodes.findIndex(episode=>episode.id===id)
  parts.push(index<0?'未分集':`第${index+1}集 ${episodes[index].title}`)
  for(const clip of clips){
   const prompt=prompts.get(clip.id)
   parts.push(`【${promptTitle(clip,prompt?.mode??clip.mode)}】`,prompt?(await documents.readArtifact(project.basic_info.id,prompt.prompt_ref)).toString():'（尚未生成提示词）')
  }
 }
 return `${project.basic_info.name} 视频提示词\n\n${parts.join('\n\n')}\n`
}
export function promptsFileName(project,episodeId){
 const index=project.script_adaptation.data.episodes.findIndex(episode=>episode.id===episodeId)
 return `${project.basic_info.name}${index<0?'':` 第${index+1}集`} 视频提示词.txt`
}
