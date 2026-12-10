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
  instruction:'完整改编剧本正文、各场地点索引及已有资产定义已提供。提交全剧完整的人物、服装、道具、场景四类资产定义（不是局部修改）：沿用已有名称以保留其图片和声线，未列出的已有资产视为删除。只写名称与文字定义，不生成或复制任何ID、图片引用或版本号；人物造型由后续分镜按需组合，不在此定义。'}}
 const unitRef=await this.projects.documents.writeArtifact(project.basic_info.id,JSON.stringify(prepared),{extension:'json'})
 return {unit:prepared,unitRef}
}
/** 按名称精确绑定已有资产，保留ID、图片与声线样本；新增资产由程序分配ID。 */
export function compileCandidate(unit,project,output){
 const {changed}=compileAssets(project,{...output.assets,character_looks:[]})
 return {assets:Object.fromEntries(designKinds.map(kind=>[kind,changed[kind]]))}
}
function referencedIds(document){
 const ids=new Map(),add=(id,where)=>{if(id&&!ids.has(id))ids.set(id,where)}
 for(const shot of document.shot_design.shots){
  const where=`镜头${shot.sequence}`
  add(shot.scene_id,where)
  for(const row of shot.characters)add(row.character_id,where)
  for(const row of shot.props){add(row.prop_id,where);add(row.holder_character_id,where)}
  for(const beat of shot.beats)for(const line of beat.dialogues)add(line.speaker_id,where)
 }
 for(const look of document.asset_library.character_looks)for(const id of [look.character_id,...look.clothing_ids,...look.prop_ids])add(id,`造型“${look.name}”`)
 for(const prompt of document.video_prompt.items)for(const voice of prompt.voice_references)add(voice.character_id,'视频提示词声线')
 return ids
}
export function applyCandidate(next,unit,output){
 const used=referencedIds(next),blocked=[]
 for(const kind of designKinds){
  const kept=new Set(output.assets[kind].map(asset=>asset.id))
  for(const old of next.asset_library[kind])if(!kept.has(old.id)&&used.has(old.id))blocked.push(`${labels[kind]}“${old.name}”（${used.get(old.id)}）`)
 }
 if(blocked.length)throw new TypeError(`以下资产仍被引用，不能删除或改名：${blocked.join('、')}。请保留原名称，或先修改分镜/造型后再调整`)
 for(const kind of designKinds)next.asset_library[kind]=output.assets[kind].map(asset=>{
  const old=next.asset_library[kind].find(row=>row.id===asset.id);if(!old)return asset
  return {...asset,image_ids:[...new Set([...old.image_ids,...asset.image_ids])],selected_image_id:old.selected_image_id??asset.selected_image_id,
   ...(kind==='characters'?{voice_profile:{...asset.voice_profile,reference_audio_ref:old.voice_profile.reference_audio_ref??asset.voice_profile.reference_audio_ref,revision:Math.max(old.voice_profile.revision,asset.voice_profile.revision)}}:{})}
 })
}
export async function currentCandidate(projects,projectId,unit,project){
 const assets=designAssets(project.asset_library)
 if(!designKinds.some(kind=>assets[kind].length))throw new TypeError('尚无可修改的资产设定')
 return {assets:structuredClone(assets)}
}
export async function writeCandidateFiles(){return {}}
