import {readScript} from '../../../shared/text/script.js'
import {projectNodeStates} from '../../../shared/production/production_stages.js'
import {uid} from '../../shared/production/execution_support.js'
import {assetView,compileAssets} from '../../shot_design/runtime/model_content.js'

// 资产设定只维护四类基础资产的文字定义；人物造型由分镜按需组合，图片由素材准备生成。
export const designKinds=['characters','clothing','props','scenes']
const labels={characters:'人物',clothing:'服装',props:'道具',scenes:'场景'}
const designView=(library,assets)=>{const view=assetView(library,{...assets,character_looks:[]});delete view.character_looks;return view}
const designAssets=library=>Object.fromEntries(designKinds.map(kind=>[kind,library[kind]]))

/** 剧本各场地点按出现顺序去重，供场景资产归并参考。 */
export function sceneLocations(script){
 const rows=new Map()
 for(const [chapterIndex,chapter] of script.chapters.entries())for(const scene of chapter.scenes){
  const key=scene.location+'|'+scene.interior_exterior
  if(!rows.has(key))rows.set(key,{location:scene.location,interior_exterior:scene.interior_exterior,times:[],scenes:[]})
  const row=rows.get(key);if(!row.times.includes(scene.time))row.times.push(scene.time);row.scenes.push(`第${chapterIndex+1}章第${scene.scene_number}场`)
 }
 return [...rows.values()]
}
export function candidateView(project,candidate){return {assets:designView(project.asset_library,candidate.assets)}}

export async function prepareText(projects,project,input){
 if(projectNodeStates(project).script_adaptation.status!=='confirmed'||!project.script_adaptation.data.chapters.length)throw new TypeError('请先确认完整改编剧本')
 if(input.unit_id&&input.unit_id!=='script')throw new TypeError('资产设定只处理完整剧本，请使用script单元')
 return [{id:uid('unit'),kind:'assets',read_refs:project.script_adaptation.data.chapters.flatMap(ch=>ch.scenes.map(sc=>sc.body)),material:{script:project.script_adaptation.data,asset_index_ref:'snapshot:/asset_library',instruction:'读取完整改编剧本与已有资产，统一定义人物、服装、道具和场景。'}}]
}
/** 开始时冻结完整剧本正文、场景地点索引与已有资产定义。 */
export async function prepareUnit(ctx,project,unit){
 const script=await readScript(this.projects.documents,project)
 if(!script.chapters.length)throw new TypeError('完整剧本不存在')
 ctx.signal.throwIfAborted()
 const prepared={...unit,context_mode:'complete',read_refs:[],material:{script:{title:script.title,chapters:script.chapters.map(({title,scenes})=>({title,scenes}))},scene_locations:sceneLocations(script),asset_library:designView(project.asset_library,designAssets(project.asset_library)),
  instruction:'完整改编剧本正文、各场地点索引及已有资产定义已提供。提交全剧完整的人物、服装、道具、场景四类资产定义（不是局部修改）：已有资产只作参考：符合收录条件的沿用原名称以保留其图片和声线，其余直接不列出，由程序处理它们与现有分镜的关系。只写名称与文字定义，不生成或复制任何ID、图片引用或版本号；人物造型由后续分镜按需组合，不在此定义。'}}
 const unitRef=await this.projects.documents.writeArtifact(project.basic_info.id,JSON.stringify(prepared),{extension:'json'})
 return {unit:prepared,unitRef}
}
/** 按名称精确绑定已有资产，保留ID、图片与声线样本；新增资产由程序分配ID。 */
export function compileCandidate(unit,project,output){
 const {changed}=compileAssets(project,{...output.assets,character_looks:[]})
 return {assets:Object.fromEntries(designKinds.map(kind=>[kind,changed[kind]]))}
}
/** 现有镜头、镜头所用造型和视频提示词声线引用到的资产ID。 */
export function shotReferencedIds(document){
 const ids=new Set(),add=id=>{if(id)ids.add(id)}
 for(const shot of document.shot_design.shots){
  add(shot.scene_id)
  for(const row of shot.characters){add(row.character_id);add(row.look_id)}
  for(const row of shot.props){add(row.prop_id);add(row.holder_character_id)}
  for(const beat of shot.beats)for(const line of beat.dialogues)add(line.speaker_id)
 }
 for(const look of document.asset_library.character_looks)if(ids.has(look.id))for(const id of [look.character_id,...look.clothing_ids,...look.prop_ids])add(id)
 for(const prompt of document.video_prompt.items)for(const voice of prompt.voice_references)add(voice.character_id)
 return ids
}
/** 删除不再被引用的暂留资产，以及未被镜头使用且指向已删除资产的造型。 */
export function pruneRetained(document){
 if(!document.asset_retention.ids.length)return
 const used=shotReferencedIds(document),gone=new Set(document.asset_retention.ids.filter(id=>!used.has(id)))
 for(const kind of designKinds)document.asset_library[kind]=document.asset_library[kind].filter(row=>!gone.has(row.id))
 document.asset_library.character_looks=document.asset_library.character_looks.filter(look=>used.has(look.id)||![look.character_id,...look.clothing_ids,...look.prop_ids].some(id=>gone.has(id)))
 document.asset_retention.ids=document.asset_retention.ids.filter(id=>used.has(id))
}
/** 写入本次资产设定；未列出但仍被现有分镜引用的旧资产暂时保留，分镜重新生成后清理。 */
export function applyCandidate(next,unit,output){
 const used=shotReferencedIds(next),retained=[]
 for(const kind of designKinds){
  const kept=new Set(output.assets[kind].map(asset=>asset.id)),leftover=next.asset_library[kind].filter(old=>!kept.has(old.id))
  next.asset_library[kind]=[...output.assets[kind].map(asset=>{
   const old=next.asset_library[kind].find(row=>row.id===asset.id);if(!old)return asset
   return {...asset,image_ids:[...new Set([...old.image_ids,...asset.image_ids])],selected_image_id:old.selected_image_id??asset.selected_image_id,
    ...(kind==='characters'?{voice_profile:{...asset.voice_profile,reference_audio_ref:old.voice_profile.reference_audio_ref??asset.voice_profile.reference_audio_ref,revision:Math.max(old.voice_profile.revision,asset.voice_profile.revision)}}:{})}
  }),...leftover]
  retained.push(...leftover.map(old=>old.id))
 }
 next.asset_retention.ids=retained
 pruneRetained(next)
 // 资产设定不迁就现有分镜：有镜头引用了不再收录的资产时，分镜整体作废，等待重新生成。
 const gone=new Set(next.asset_retention.ids),affected=next.shot_design.shots.filter(shot=>[shot.scene_id,...shot.characters.flatMap(row=>{const look=next.asset_library.character_looks.find(item=>item.id===row.look_id);return [row.character_id,...(look?[...look.clothing_ids,...look.prop_ids]:[])]}),...shot.props.flatMap(row=>[row.prop_id,row.holder_character_id]),...shot.beats.flatMap(beat=>beat.dialogues.map(line=>line.speaker_id))].some(id=>gone.has(id))).map(shot=>shot.sequence)
 if(affected.length)Object.assign(projectNodeStates(next).shot_design,{status:'rejected',reason:`已作废：资产设定重新生成后，${affected.length}个镜头（${affected.slice(0,12).join('、')}${affected.length>12?'等':''}）引用的资产已不再收录，请重新生成分镜。`})
}
export async function currentCandidate(projects,projectId,unit,project){
 const retained=new Set(project.asset_retention.ids),assets=Object.fromEntries(designKinds.map(kind=>[kind,project.asset_library[kind].filter(row=>!retained.has(row.id))]))
 if(!designKinds.some(kind=>assets[kind].length))throw new TypeError('尚无可修改的资产设定')
 return {assets:structuredClone(assets)}
}
export async function writeCandidateFiles(){return {}}
