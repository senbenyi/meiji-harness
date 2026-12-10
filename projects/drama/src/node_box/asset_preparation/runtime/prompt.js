/** 图片模型提示词：只给名称与文字定义，不含ID、图片引用、声线或JSON原文。 */
export const kindNames={characters:'人物',clothing:'服装',props:'道具',scenes:'场景',character_looks:'人物造型'}

const line=(label,value)=>value?`${label}：${value}`:''
const define=asset=>asset.description?`${asset.name}（${asset.description}）`:asset.name

/** references为按发送顺序排列的参考图，每项含该图对应资产的类型与名称。 */
export function assetPrompt({kind,asset,related={},references=[],rules='',memory='',instruction=''}){
 const target=[
  `生成对象：${kindNames[kind]}「${asset.name}」的稳定参考图`,
  line('描述',asset.description),
  ...(kind==='clothing'?[line('所属人群',asset.group_key)]:[]),
  ...(kind==='scenes'?[line('空间布局',asset.layout),line('出入口',asset.entrances),line('固定地标',asset.landmarks)]:[]),
  ...(kind==='character_looks'?[
   line('人物',related.character?define(related.character):''),
   line('服装',(related.clothing||[]).map(define).join('；')),
   line('道具',(related.props||[]).map(define).join('；')),
   line('发型与妆容',asset.hair_and_makeup),
  ]:[]),
 ].filter(Boolean).join('\n')
 const refs=references.length?'参考图（按顺序）：\n'+references.map((row,index)=>`图${index+1}：${row.subjects.map(subject=>`${kindNames[subject.kind]}「${subject.name}」`).join('、')}`).join('\n'):''
 return [memory,rules,target,refs,line('用户要求',instruction)].filter(Boolean).join('\n\n')
}
