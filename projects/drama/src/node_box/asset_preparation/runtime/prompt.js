/** 图片模型提示词：只给名称与文字定义，不含ID、图片引用、声线或JSON原文。 */
import {kindNames,assetDefinition} from '../ui/asset-definition.js'
export {kindNames,assetDefinition,relatedAssets,imageOutdated} from '../ui/asset-definition.js'
const line=(label,value)=>value?`${label}：${value}`:''

/** references为按发送顺序排列的参考图，每项含该图对应资产的类型与名称。 */
export function assetPrompt({kind,asset,related={},references=[],rules='',memory='',instruction=''}){
 const target=assetDefinition({kind,asset,related})
 // 参考图只用于保持长相与样式一致，成图仍是上面描述的单一对象。
 const refs=references.length?references.map((row,index)=>`参照第${index+1}张参考图中${row.subjects.map(subject=>`${kindNames[subject.kind]}「${subject.name}」`).join('、')}的样子`).join('；')+'，成图仍是一幅单一对象的完整画面。':''
 return [target,refs,line('用户要求',instruction),rules,memory].filter(Boolean).join('\n\n')
}
