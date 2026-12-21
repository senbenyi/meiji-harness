/** 资产文字定义与所需素材的纯函数，执行器与面板共用（浏览器可加载，不依赖Node）。 */
export const kindNames={characters:'人物',clothing:'服装',props:'道具',scenes:'场景',character_looks:'人物造型'}

const line=(label,value)=>value?`${label}：${value}`:''
// 名称带斜杠别名时只用主名，避免图片模型理解成多个对象。
const mainName=name=>name.split(/[\/／]/)[0].trim()||name
const define=asset=>asset.description?`${mainName(asset.name)}（${asset.description}）`:mainName(asset.name)

/** 个人服装：group填的是某个人物的名称（含斜杠别名）。其余为群像统一服装或未归属服装。 */
export function personalClothing(library,row){
 const key=(row.group_key||'').trim();if(!key)return false
 return library.characters.some(character=>character.name===key||character.name.split(/[\/／]/).map(name=>name.trim()).includes(key))
}

/** 造型的组成资产；其他类型为空。 */
export function relatedAssets(project,kind,asset){
 if(kind!=='character_looks')return {}
 const find=(rows,id)=>rows.find(row=>row.id===id)
 return {character:find(project.asset_library.characters,asset.character_id),props:asset.prop_ids.map(id=>find(project.asset_library.props,id)).filter(Boolean)}
}

/** 目标对象的文字定义：一句本类别的正面构图说明加名称与描述，只写要出现在画面里的内容。既写入提示词，也记录为该图片的生成依据。 */
export function assetDefinition({kind,asset,related={}}){
 const named=`${kindNames[kind]}「${mainName(asset.name)}」`,text=value=>value?value.replace(/[。.\s]+$/,'')+'。':''
 if(kind==='characters')return `单人全身像，画面中只有一个人，正面站立，表情自然，纯色干净背景，只穿贴身的素色打底衣裤，便于之后更换各套服装。外貌年龄与描述的岁数一致。\n${named}：${text(asset.description)}`
 if(kind==='clothing')return `一套服装的单品展示，纯色干净背景，画面中只有这一套衣服。\n${named}：${text(asset.description)}${asset.group_key?`这是${asset.group_key}统一穿着的样式。`:''}`
 if(kind==='props')return `单件物品的静物展示，纯色干净背景，画面中只有这一件物品。\n${named}：${text(asset.description)}`
 if(kind==='scenes')return [`一处空无一人的环境全景，单幅完整画面，光线自然。\n${named}：${text(asset.description)}`,line('空间布局',asset.layout),line('出入口',asset.entrances),line('固定地标',asset.landmarks)].filter(Boolean).join('\n')
 return [
  `单人全身像，画面中只有一个人，正面站立，表情自然，纯色干净背景。外貌年龄与描述的岁数一致。\n${named}`,
  line('这个人是',related.character?define(related.character):''),
  line('基础特征',asset.description.replace(/[。.\s]+$/,'')),
  line('身穿',asset.costume.replace(/[。.\s]+$/,'')),
  line('随身携带',(related.props||[]).map(define).join('；')),
 ].filter(Boolean).join('\n')
}

/** 当前使用的图片若按旧定义生成则返回true；导入或无记录的图片不提示。 */
export function imageOutdated(project,kind,asset){
 const imageId=asset.selected_image_id||asset.image_ids.at(-1),basis=imageId&&project.image_basis.items.find(row=>row.image_id===imageId)
 return Boolean(basis)&&basis.definition!==assetDefinition({kind,asset,related:relatedAssets(project,kind,asset)})
}

/** 镜头用到的素材ID：场景、造型（无造型时为人物）、未并入造型的道具；同一人物用到两套及以上造型时另需一张基础人物图，供各套造型保持同一张脸；只有一套时直接出造型图。 */
export function requiredAssetIds(project){
  const ids=new Set(),looks=new Map(project.asset_library.character_looks.map(look=>[look.id,look])),used=new Map()
  for(const shot of project.shot_design.shots){
    if(shot.scene_id)ids.add(shot.scene_id)
    for(const actor of shot.characters){ids.add(actor.look_id||actor.character_id);if(actor.look_id){if(!used.has(actor.character_id))used.set(actor.character_id,new Set());used.get(actor.character_id).add(actor.look_id)}}
    for(const prop of shot.props)if(!shot.characters.some(actor=>looks.get(actor.look_id)?.prop_ids.includes(prop.prop_id)))ids.add(prop.prop_id)
  }
  for(const [characterId,lookIds]of used)if(lookIds.size>1)ids.add(characterId)
  return ids
}
