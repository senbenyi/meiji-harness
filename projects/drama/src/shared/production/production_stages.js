// 浏览器与服务端共用的阶段目录，不导入模型、文件或业务执行器。
export const projectStages=Object.freeze([
 {id:'project',title:'短剧与原稿',field:'source',kind:'program'},
 {id:'source_analysis',title:'原著解析',field:'source_analysis',kind:'program'},
 {id:'script_adaptation',title:'剧本改编',field:'script_adaptation',kind:'ai'},
 {id:'asset_design',title:'资产设定',field:'asset_library',kind:'ai'},
 {id:'shot_design',title:'文字分镜',field:'shot_design',kind:'ai'},
 {id:'asset_preparation',title:'素材与人物定妆',field:'asset_library',kind:'image'},
 {id:'reference_binding',title:'分镜参考确认',field:'shot_design',kind:'program'},
 {id:'clip_arrangement',title:'生成分片编排',field:'clip_arrangement',kind:'program'},
 {id:'video_prompt',title:'视频提示词',field:'video_prompt',kind:'ai'},
 {id:'video_render',title:'视频与声音',field:'videos',kind:'video'},
 {id:'editing',title:'连续剪辑与后期',field:'editing',kind:'program'},
 {id:'delivery',title:'最终分集与导出',field:'delivery',kind:'program'},
])

export function stageProduct(document,stageId){
 const stage=projectStages.find(row=>row.id===stageId)
 if(!stage)throw new TypeError('未知制作步骤')
 if(stageId==='delivery')return {episodes:document.episodes,delivery:document.delivery}
 if(['script_adaptation'].includes(stageId))return document[stageId].data
 return document[stage.field]
}

/** AI文本节点是否已有内容，没有内容时不能人工通过。 */
export function hasTextProduct(document,stageId){
 return Boolean({script_adaptation:()=>document.script_adaptation.data.episodes.length,asset_design:()=>['characters','clothing','props','scenes'].some(kind=>document.asset_library[kind].length),shot_design:()=>document.shot_design.shots.length,video_prompt:()=>document.video_prompt.items.length}[stageId]?.())
}

// 已接入新结构的节点只在节点内保存state。
export function projectNodeStates(document){
 if(!document)return undefined
 const states={}
 for(const stage of projectStages)Object.defineProperty(states,stage.id,{enumerable:true,
  get:()=>['script_adaptation'].includes(stage.id)?document[stage.id].state:document.node_states[stage.id],
  set:value=>{if(['script_adaptation'].includes(stage.id))document[stage.id].state=value;else document.node_states[stage.id]=value},
 })
 return states
}

/** 每集参考时长与浮动范围，只在需要分集时使用；时长由编剧为每场估算的成片秒数累加，不按字数换算。 */
export function episodePlan(basic){
 const minutes=basic.episode_minutes,tolerance=basic.episode_tolerance,seconds=value=>Math.round(value*60)
 return {reference_minutes:minutes,tolerance,min_minutes:+(minutes*(1-tolerance)).toFixed(2),max_minutes:+(minutes*(1+tolerance)).toFixed(2),reference_seconds:seconds(minutes),min_seconds:seconds(minutes*(1-tolerance)),max_seconds:seconds(minutes*(1+tolerance))}
}

/** 一集时长与参考范围的关系；全剧只有一集时就是剧本的实际时长，不算偏短。 */
export function episodeLength(plan,seconds,episodeCount){
 if(seconds>plan.max_seconds)return 'over'
 return seconds<plan.min_seconds&&episodeCount>1?'under':'ok'
}
/** 提示词的分片标题：序号、时长和模式；面板卡片与TXT导出共用。 */
export function promptTitle(clip,mode){
 return [clip?`分片 ${clip.sequence}`:'分片',clip?`${clip.duration_seconds}秒`:'',({reference:'参考生视频',text:'文生视频',first_frame:'首尾帧'})[mode]||mode].filter(Boolean).join(' · ')
}

// 任务的执行通道：同一通道依次执行，不同通道同时执行。
const stageLanes=Object.freeze({asset_preparation:'image',video_render:'video',delivery:'delivery'})
/** 图片、视频、分集导出各用一条通道；文本和其余程序步骤共用默认通道，一次一个。 */
export const stageLane=stage=>stageLanes[stage]||''
/** 人工编辑很快完成，单独一条通道，不排在长时间的生成任务后面。 */
export const executionLane=task=>task.metadata?.production?stageLane(task.node_type):task.action==='manual_edit'?'manual':''
/** 不占用文本通道的制作任务：可与文本任务、记忆整理和人工编辑同时进行。 */
export const isMediaTask=task=>Boolean(task?.metadata?.production&&stageLane(task.node_type))
/** 任务覆盖的集是否包含该集；没有记录时视为覆盖全部集。 */
export const coversEpisode=(task,episodeId)=>!task?.metadata?.episode_ids||task.metadata.episode_ids.includes(episodeId)
