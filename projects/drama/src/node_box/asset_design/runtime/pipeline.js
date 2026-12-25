import {readScript} from '../../../shared/text/script.js'
import {projectNodeStates} from '../../../shared/production/production_stages.js'
import {uid} from '../../shared/production/execution_support.js'
import {assetView,compileAssets} from '../../shot_design/runtime/model_content.js'
import {upsert} from '../../../shared/text/source.js'

// 资产设定维护四类基础资产与人物造型的文字定义；分镜仍可补充造型，图片由参考图步骤生成。
export const designKinds=['characters','clothing','props','scenes']
const outputKinds=[...designKinds,'character_looks']
const kindLabels={characters:'人物',clothing:'群像',props:'道具',scenes:'场景'}
const designView=(library,assets)=>assetView(library,{character_looks:[],...assets})
const scopedOutputKinds=kind=>kind==='characters'?['characters','character_looks']:kind?[kind]:null
const emptyOutput=()=>Object.fromEntries(outputKinds.map(kind=>[kind,[]]))
function assertAssetKind(kind){if(kind==null||kind==='')return null;if(!designKinds.includes(kind))throw new TypeError('资产类型无效');return kind}
// 造型只在组成它的人物、服装、道具都在给定范围内时提供。
const looksWithin=(library,assets)=>{const ids=new Set(designKinds.flatMap(kind=>assets[kind].map(row=>row.id)));return library.character_looks.filter(look=>[look.character_id,...look.prop_ids].every(id=>ids.has(id)))}
const designAssets=library=>{const assets=Object.fromEntries(designKinds.map(kind=>[kind,library[kind]]));return {...assets,character_looks:looksWithin(library,assets)}}
// 提取以改编剧本为准：只因旧分镜还在引用而暂留的道具不给模型看，免得被重新收录；同名重新收录时仍由程序沿用原ID和图片。
const extractionAssets=project=>{
 const retained=new Set(project.asset_retention.ids),assets=designAssets(project.asset_library)
 return {...assets,props:assets.props.filter(row=>!retained.has(row.id)),character_looks:assets.character_looks.map(look=>({...look,prop_ids:look.prop_ids.filter(id=>!retained.has(id))}))}
}

/** 剧本各场地点按出现顺序去重，供场景资产归并参考。 */
export function sceneLocations(script){
 const rows=new Map()
 for(const [episodeIndex,episode] of script.episodes.entries())for(const scene of episode.scenes){
  const key=scene.location+'|'+scene.interior_exterior
  if(!rows.has(key))rows.set(key,{location:scene.location,interior_exterior:scene.interior_exterior,times:[],scenes:[]})
  const row=rows.get(key);if(!row.times.includes(scene.time))row.times.push(scene.time);row.scenes.push(`第${episodeIndex+1}集第${scene.scene_number}场`)
 }
 return [...rows.values()]
}
// 造型引用的人物、服装、道具可能是本次新增的，按合并后的资产库取名称。
export function candidateView(project,candidate,unit={}){
 const library=Object.fromEntries(outputKinds.map(kind=>[kind,upsert(structuredClone(project.asset_library[kind]),candidate.assets[kind]||[])]))
 const scope=scopedOutputKinds(unit.asset_kind)
 const assets=scope?Object.fromEntries(outputKinds.map(kind=>[kind,scope.includes(kind)?candidate.assets[kind]||[]:[]])):candidate.assets
 return {assets:designView(library,{character_looks:[],...assets})}
}

export async function prepareText(projects,project,input){
 if(!project.script_adaptation.data.episodes.length)throw new TypeError('请先完成剧本改编')
 if(projectNodeStates(project).script_adaptation.status!=='confirmed')throw new TypeError('剧本改编还没有通过，请到“剧本改编”点“人工通过”，或审核通过后再继续')
 const asset_kind=assertAssetKind(input?.asset_kind)
 // 资产设定始终按整剧提取；传入的集ID忽略。asset_kind 指定时只提取该类。
 return [{id:uid('unit'),kind:'assets',...(asset_kind?{asset_kind}:{}),read_refs:project.script_adaptation.data.episodes.flatMap(ch=>ch.scenes.map(sc=>sc.body)),material:{script:project.script_adaptation.data,asset_index_ref:'snapshot:/asset_library',instruction:asset_kind?`读取完整改编剧本与已有资产，只提取${kindLabels[asset_kind]}。`:'读取完整改编剧本与已有资产，统一定义人物、服装、道具和场景。'}}]
}
/** 开始时冻结完整剧本正文、场景地点索引与已有资产定义。 */
export async function prepareUnit(ctx,project,unit){
 const script=await readScript(this.projects.documents,project)
 if(!script.episodes.length)throw new TypeError('完整剧本不存在')
 ctx.signal.throwIfAborted()
 if(unit.episode_id){
  const index=script.episodes.findIndex(episode=>episode.id===unit.episode_id);if(index<0)throw new TypeError('指定集不存在')
  const episode=script.episodes[index],retained=new Set(project.asset_retention.ids),library=Object.fromEntries(designKinds.map(kind=>[kind,project.asset_library[kind].filter(row=>!retained.has(row.id))]))
  const prepared={...unit,context_mode:'complete',read_refs:[],material:{script:{title:script.title,episode_number:index+1,episode_count:script.episodes.length,episodes:[{title:episode.title,scenes:episode.scenes}]},scene_locations:sceneLocations({episodes:[episode]}).map(row=>({...row,scenes:row.scenes.map(text=>text.replace(/^第1集/,`第${index+1}集`))})),asset_library:designView(project.asset_library,{...library,character_looks:looksWithin(project.asset_library,library)}),
   instruction:`本次只处理第${index+1}集（全剧共${script.episodes.length}集）。script只含这一集的正文，asset_library是全剧已有的资产。提交这一集需要的人物、服装、道具、场景和人物造型：已有资产和已有造型能用的，按原名称列出（定义照抄即可，程序保留原定义、图片和声线）；用户要求或审核意见要改某个已有资产的内容时，写出改后的完整定义，并把它的名称列入updated_assets，程序只改写列入的资产，没有要求修改的不要列入；已有资产里没有的才新增定义。已有人物在这一集换了装束时，为该人物新增一套造型（character_looks，character写该人物名称）：description写基础特征（外貌、身材、发型妆容），costume写衣服（按外套、内搭含领口样式、下装、鞋、配饰逐项写全款式、颜色、材质，敞开穿的外套必须写内搭），props写可选道具名称。这一集用不到的资产不要列出，它们仍留在资产库里供其他集使用。只写名称与文字定义，不生成或复制任何ID、图片引用或版本号。`}}
  const unitRef=await this.projects.documents.writeArtifact(project.basic_info.id,JSON.stringify(prepared),{extension:'json'})
  return {unit:prepared,unitRef}
 }
 const scope=assertAssetKind(unit.asset_kind),label=scope?kindLabels[scope]:''
 const scopedHint=scope==='characters'
  ?'本次只提取人物及其造型。提交全剧完整的人物定义和每个人物的造型；服装、道具、场景数组留空，由程序保留已有定义。造型的props只能使用已有道具名称。群像人物“人群名（群像）”属于人物，一并提交'
  :scope==='clothing'
  ?'本次只提取群像服装。提交全剧应收录的群像统一服装，group写人群名；人物、道具、场景和人物造型数组留空，由程序保留已有定义。个人服装不列入服装'
  :scope
  ?`本次只提取${label}。提交全剧应收录的${label}完整列表；其他类数组留空，由程序保留已有定义。审核时只核对本类，不因其他类尚未提取或未在本次提交而判缺失`
  :'提交全剧完整的人物、服装、道具、场景四类资产定义及每个人物的造型（不是局部修改）'
 const prepared={...unit,context_mode:'complete',read_refs:[],material:{script:{title:script.title,episodes:script.episodes.map(({title,scenes})=>({title,scenes}))},scene_locations:sceneLocations(script),asset_library:designView(project.asset_library,extractionAssets(project)),
  instruction:`完整改编剧本正文、各场地点索引及已有资产定义已提供。${scopedHint}。已有资产只作参考：符合收录条件的沿用原名称以保留其图片和声线，其余直接不列出。是否收录只看改编剧本的正文和场次，不因已有资产里有就收录。${scope&&scope!=='characters'?'':'每个出镜人物至少一套造型，剧本写明换装时每套装束一套造型，造型只写三部分：description基础特征（外貌、身材、发型妆容），costume衣服（按外套、内搭含领口样式、下装、鞋、配饰逐项写全款式、颜色、材质，敞开穿的外套必须写内搭），props可选道具（已有或本次定义的道具名称，可为空）；character写所属人物名称。'}服装资产只收录群像统一服装。只写名称与文字定义，不生成或复制任何ID、图片引用或版本号。`}}
 const unitRef=await this.projects.documents.writeArtifact(project.basic_info.id,JSON.stringify(prepared),{extension:'json'})
 return {unit:prepared,unitRef}
}
/** 资产的文字定义；图片、声线样本由程序维护，不算定义。 */
const definitionText=({image_ids,selected_image_id,voice_profile,...text})=>JSON.stringify([Object.entries(text).sort(([a],[b])=>a<b?-1:1),voice_profile?.description])
/** 按名称精确绑定已有资产，保留ID、图片与声线样本；新增资产由程序分配ID。 */
export function compileCandidate(unit,project,output,{action='generate',instruction=''}={}){
 const scope=unit.episode_id?null:assertAssetKind(unit.asset_kind)
 if(scope){
  const submitted={...emptyOutput(),...output.assets},defs=emptyOutput()
  for(const kind of scopedOutputKinds(scope))defs[kind]=submitted[kind]||[]
  const {changed}=compileAssets(project,defs)
  return {assets:Object.fromEntries(outputKinds.map(kind=>[kind,scopedOutputKinds(scope).includes(kind)?changed[kind]:structuredClone(project.asset_library[kind])]))}
 }
 const {changed}=compileAssets(project,{character_looks:[],...output.assets})
 // 按集执行时已有资产（含已有造型）默认保持原定义；只有模型列入updated_assets的才改写。已有人物的新造型由此追加到该人物名下。
 if(unit.episode_id){
  const wanted=new Set(output.updated_assets||[]),found=new Set(),same=[],unlisted=[],updated_ids=[]
  const assets=Object.fromEntries(outputKinds.map(kind=>[kind,changed[kind].map((asset,index)=>{
   const old=project.asset_library[kind].find(row=>row.id===asset.id),names=[asset.name,output.assets[kind][index].name],listed=names.some(name=>wanted.has(name))
   if(listed)for(const name of names)found.add(name)
   if(!old)return asset
   const differs=definitionText(old)!==definitionText(asset)
   if(listed&&differs){updated_ids.push(asset.id);return asset}
   if(listed)same.push(old.name)
   else if(differs)unlisted.push(old.name)
   return old
  })]))
  const missing=[...wanted].filter(name=>!found.has(name))
  if(missing.length)throw new TypeError(`updated_assets中的“${missing.join('、')}”没有在assets里写出改后的定义，请补上，或从updated_assets中去掉`)
  // 首次提交时列为要改、内容却和原文一样，等于没有修改；不能保存后报告完成。
  if(same.length)throw new TypeError(`“${same.join('、')}”列为要修改，但定义与原文完全相同；请写出改后的完整定义，不需要修改时从updated_assets中去掉`)
  // 有用户要求或审核意见时，改了定义却没有列入，说明不清楚是要修改还是抄写有出入，退回说明，不悄悄丢弃。
  if(unlisted.length&&(action==='revise'||String(instruction||'').trim()))throw new TypeError(`已有资产“${unlisted.join('、')}”的定义与原文不同，但没有列入updated_assets；按要求需要修改的请列入，不需要修改的请逐字照抄原定义`)
  return {assets,updated_ids}
 }
 return {assets:Object.fromEntries(outputKinds.map(kind=>[kind,changed[kind]]))}
}
/** 现有镜头、镜头所用造型和视频提示词声线引用到的资产ID。 */
function shotReferencedIds(document){
 const ids=new Set(),add=id=>{if(id)ids.add(id)}
 for(const shot of document.shot_design.shots){
  add(shot.scene_id)
  for(const row of shot.characters){add(row.character_id);add(row.look_id)}
  for(const row of shot.props){add(row.prop_id);add(row.holder_character_id)}
  for(const beat of shot.beats)for(const line of beat.dialogues)add(line.speaker_id)
 }
 for(const look of document.asset_library.character_looks)if(ids.has(look.id))for(const id of [look.character_id,...look.prop_ids])add(id)
 for(const prompt of document.video_prompt.items)for(const voice of prompt.voice_references)add(voice.character_id)
 return ids
}
/** 每集资产记录只保留仍存在的集和资产。 */
function cleanEpisodeAssets(document){
 const episodes=new Set(document.script_adaptation.data.episodes.map(episode=>episode.id)),assets=new Set(outputKinds.flatMap(kind=>document.asset_library[kind].map(row=>row.id)))
 document.episode_assets=document.episode_assets.filter(row=>episodes.has(row.episode_id)).map(row=>({...row,asset_ids:row.asset_ids.filter(id=>assets.has(id))}))
}
/** 某一集的资产：有按集记录时取记录，否则为null。 */
export function episodeAssetIds(document,episodeId){const row=document.episode_assets.find(item=>item.episode_id===episodeId);return row?new Set(row.asset_ids):null}
/** 删除不再被引用的暂留资产，以及未被镜头使用且指向已删除资产的造型。 */
export function pruneRetained(document){
 if(!document.asset_retention.ids.length)return
 const used=shotReferencedIds(document),gone=new Set(document.asset_retention.ids.filter(id=>!used.has(id)))
 for(const kind of designKinds)document.asset_library[kind]=document.asset_library[kind].filter(row=>!gone.has(row.id))
 document.asset_library.character_looks=document.asset_library.character_looks.filter(look=>used.has(look.id)||![look.character_id,...look.prop_ids].some(id=>gone.has(id)))
 document.asset_retention.ids=document.asset_retention.ids.filter(id=>used.has(id))
 cleanEpisodeAssets(document)
}
/** 写入本次资产设定；未列出但仍被现有分镜引用的旧资产暂时保留，分镜重新生成后清理。 */
export function applyCandidate(next,unit,output){
 if(unit.episode_id){
  const updated=new Set(output.updated_ids||[])
  for(const kind of outputKinds)for(const asset of output.assets[kind]||[]){
   const index=next.asset_library[kind].findIndex(row=>row.id===asset.id)
   if(index<0){next.asset_library[kind].push(asset);continue}
   if(!updated.has(asset.id))continue
   // 只改写文字定义；图片和声线样本以当前项目为准。
   const old=next.asset_library[kind][index]
   next.asset_library[kind][index]={...asset,image_ids:old.image_ids,selected_image_id:old.selected_image_id,...(old.voice_profile?{voice_profile:{...old.voice_profile,description:asset.voice_profile.description}}:{})}
  }
  if(!designKinds.some(kind=>output.assets[kind].length))throw new TypeError('本集资产不能为空，至少列出本集出现的人物或场景')
  const ids=outputKinds.flatMap(kind=>(output.assets[kind]||[]).map(asset=>asset.id))
  next.asset_retention.ids=next.asset_retention.ids.filter(id=>!ids.includes(id))
  next.episode_assets=[...next.episode_assets.filter(row=>row.episode_id!==unit.episode_id),{episode_id:unit.episode_id,asset_ids:ids}]
  cleanEpisodeAssets(next)
  return
 }
 const scope=assertAssetKind(unit.asset_kind),writeKinds=scope?[scope]:designKinds,retained=scope?next.asset_retention.ids.filter(id=>!next.asset_library[scope].some(row=>row.id===id)):[]
 for(const kind of writeKinds){
  const listed=output.assets[kind]||[],kept=new Set(listed.map(asset=>asset.id)),leftover=next.asset_library[kind].filter(old=>!kept.has(old.id))
  next.asset_library[kind]=[...listed.map(asset=>{
   const old=next.asset_library[kind].find(row=>row.id===asset.id);if(!old)return asset
   return {...asset,image_ids:[...new Set([...old.image_ids,...asset.image_ids])],selected_image_id:old.selected_image_id??asset.selected_image_id,
    ...(kind==='characters'?{voice_profile:{...asset.voice_profile,reference_audio_ref:old.voice_profile.reference_audio_ref??asset.voice_profile.reference_audio_ref,revision:Math.max(old.voice_profile.revision,asset.voice_profile.revision)}}:{})}
  }),...leftover]
  retained.push(...leftover.map(old=>old.id))
 }
 // 造型：本次列出的按名称沿用原ID与图片；未列出的旧造型仍被镜头使用时保留，其余移除。单独提取非人物时不改造型。
 if((!scope||scope==='characters')&&output.assets.character_looks){
  const used=shotReferencedIds(next),listed=new Set(output.assets.character_looks.map(look=>look.id))
  next.asset_library.character_looks=[...output.assets.character_looks.map(look=>{const old=next.asset_library.character_looks.find(row=>row.id===look.id);return old?{...look,image_ids:[...new Set([...old.image_ids,...look.image_ids])],selected_image_id:old.selected_image_id??look.selected_image_id}:look}),...next.asset_library.character_looks.filter(old=>!listed.has(old.id)&&used.has(old.id))]
 }
 next.asset_retention.ids=retained
 pruneRetained(next)
 cleanEpisodeAssets(next)
 // 资产设定不迁就现有分镜：有镜头引用了不再收录的资产时，分镜整体作废，等待重新生成。
 const gone=new Set(next.asset_retention.ids),affected=next.shot_design.shots.filter(shot=>[shot.scene_id,...shot.characters.flatMap(row=>{const look=next.asset_library.character_looks.find(item=>item.id===row.look_id);return [row.character_id,...(look?[...look.prop_ids]:[])]}),...shot.props.flatMap(row=>[row.prop_id,row.holder_character_id]),...shot.beats.flatMap(beat=>beat.dialogues.map(line=>line.speaker_id))].some(id=>gone.has(id))).map(shot=>shot.sequence)
 if(affected.length)Object.assign(projectNodeStates(next).shot_design,{status:'rejected',reason:`已作废：资产设定重新生成后，${affected.length}个镜头（${affected.slice(0,12).join('、')}${affected.length>12?'等':''}）引用的资产已不再收录，请重新生成分镜。`})
}
export async function currentCandidate(projects,projectId,unit,project){
 if(unit.episode_id){
  const ids=new Set(project.episode_assets.find(row=>row.episode_id===unit.episode_id)?.asset_ids||[])
  if(!ids.size)throw new TypeError('本集尚无可修改的资产')
  return {assets:structuredClone({...Object.fromEntries(designKinds.map(kind=>[kind,project.asset_library[kind].filter(row=>ids.has(row.id))])),character_looks:project.asset_library.character_looks.filter(row=>ids.has(row.id))})}
 }
 const retained=new Set(project.asset_retention.ids),scope=assertAssetKind(unit.asset_kind),assets=Object.fromEntries(designKinds.map(kind=>[kind,project.asset_library[kind].filter(row=>!retained.has(row.id))]))
 if(scope){
  const scoped=Object.fromEntries(designKinds.map(kind=>[kind,kind===scope?assets[kind]:[]]))
  if(scope==='characters')scoped.character_looks=looksWithin(project.asset_library,assets).filter(look=>assets.characters.some(row=>row.id===look.character_id))
  else scoped.character_looks=[]
  if(!scoped[scope].length&&!(scope==='characters'&&scoped.character_looks.length))throw new TypeError('尚无可修改的资产设定')
  return {assets:structuredClone(scoped)}
 }
 if(!designKinds.some(kind=>assets[kind].length))throw new TypeError('尚无可修改的资产设定')
 return {assets:structuredClone({...assets,character_looks:looksWithin(project.asset_library,assets)})}
}
export async function writeCandidateFiles(){return {}}
