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
 if(kind==='characters')return `单人全身像，画面中只有一个人，正面站立，表情自然，纯色干净背景。外貌年龄与描述的岁数一致。\n衣着：按这个人的年龄、身份、气质和所处时代，单独搭配一套简单合身的日常衣服和鞋，年轻好动的人适合运动装，年长的人适合舒适得体的便装；纯色、款式简洁，圆领或翻领，露出脖子。\n${named}：${text(asset.description)}`
 if(kind==='clothing')return `一套服装的单品展示，纯色干净背景，画面中只有这一套衣服。\n${named}：${text(asset.description)}${asset.group_key?`这是${asset.group_key}统一穿着的样式。`:''}`
 if(kind==='props')return `单件物品的静物展示，纯色干净背景，画面中只有这一件物品。\n${named}：${text(asset.description)}`
 if(kind==='scenes')return [`一处空无一人的环境全景：一个机位拍到的同一处空间，整幅画面连续完整，光线自然。包含多个区域时只画最主要的一处。\n${named}：${text(asset.description)}`,line('空间布局',asset.layout),line('出入口',asset.entrances),line('固定地标',asset.landmarks)].filter(Boolean).join('\n')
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

/** 造型文字里没写的衣服项；用文字换装时，没写的部分容易沿用参考图。 */
export function costumeGaps(costume=''){
  const text=String(costume||''),gaps=[]
  if(/外套|夹克|大衣|羽绒服|风衣|西装(?!裤)|开衫|棉服|斗篷/.test(text)&&!/内(?:穿|搭|衬|里)|T恤|衬衫|毛衣|针织衫|打底|背心|高领|圆领|连衣裙|长裙|不穿西装外套/i.test(text))gaps.push('内搭')
  if(!/裤|裙|袍|和服|浴衣|铠甲|战袍/.test(text))gaps.push('下装')
  if(!/鞋|靴|赤脚|光脚|袜|履/.test(text))gaps.push('鞋')
  return gaps
}

/** 一套造型实际使用谁的图：自己单独出过图就用自己的，否则用人物的参考图（穿简单衣服），这套造型的衣服由视频提示词的文字换上。 */
export const lookImageSource=(project,look)=>look.image_ids.length?look:project.asset_library.characters.find(row=>row.id===look.character_id)??null

/** 镜头用到的素材ID：场景、人物参考图（造型单独出过图的用造型图）、参考图里没有的道具。每个人物只要求一张参考图。 */
export function requiredAssetIds(project){
  const ids=new Set(),looks=new Map(project.asset_library.character_looks.map(look=>[look.id,look]))
  for(const shot of project.shot_design.shots){
    if(shot.scene_id)ids.add(shot.scene_id)
    const pictured=shot.characters.flatMap(actor=>{const look=looks.get(actor.look_id);return look?.image_ids.length?look.prop_ids:[]})
    for(const actor of shot.characters){const look=looks.get(actor.look_id);ids.add(look?.image_ids.length?look.id:actor.character_id)}
    for(const prop of shot.props)if(!pictured.includes(prop.prop_id))ids.add(prop.prop_id)
  }
  return ids
}
