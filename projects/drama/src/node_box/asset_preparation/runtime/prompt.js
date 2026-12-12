/** 图片模型提示词：只给名称与文字定义，不含ID、图片引用、声线或JSON原文。 */
import {kindNames,assetDefinition} from '../ui/asset-definition.js'
export {kindNames,assetDefinition,relatedAssets,imageOutdated} from '../ui/asset-definition.js'
const line=(label,value)=>value?`${label}：${value}`:''

/** references为按发送顺序排列的参考图，每项含该图对应资产的类型与名称。 */
export function assetPrompt({kind,asset,related={},references=[],rules='',memory='',instruction='',requirement=''}){
 const target=assetDefinition({kind,asset,related})
 // 参考图只用于保持长相与样式一致，成图仍是上面描述的单一对象。
 // original为这个素材现有的图片：在它的基础上按图片要求修改。
 const others=references.map((row,index)=>row.original?'':row.manual?`第${index+1}张参考图是人工提供的参考，参照它的样子`:`参照第${index+1}张参考图中${row.subjects.map(subject=>`${kindNames[subject.kind]}「${subject.name}」`).join('、')}的样子`).filter(Boolean)
 const refs=others.length?others.join('；')+'，成图仍是一幅单一对象的完整画面。':''
 const original=references.findIndex(row=>row.original)
 const revise=original<0?'':`第${original+1}张参考图是这个素材现有的图片：`+(requirement?'在它的基础上按图片要求修改，没有提到的部分保持不变。':'参照它重新生成这个素材，保持主要特征一致。')
 return [target,refs,revise,line('图片要求',requirement),line('用户要求',instruction),rules,memory].filter(Boolean).join('\n\n')
}
