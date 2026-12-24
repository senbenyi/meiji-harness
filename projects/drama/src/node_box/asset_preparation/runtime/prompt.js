/** 图片模型提示词：只给名称与文字定义，不含ID、图片引用、声线或JSON原文。 */
import {kindNames,assetDefinition} from '../ui/asset-definition.js'
export {kindNames,assetDefinition,relatedAssets,imageOutdated} from '../ui/asset-definition.js'
const line=(label,value)=>value?`${label}：${value}`:''

/** references为按发送顺序排列的参考图，每项含该图对应资产的类型与名称。 */
export function assetPrompt({kind,asset,related={},references=[],rules='',memory='',instruction='',requirement=''}){
 const target=assetDefinition({kind,asset,related})
 // 参考图只用于保持长相与样式一致，成图仍是上面描述的单一对象。
 // original为这个素材现有的图片：在它的基础上按图片要求修改。
 const others=references.map((row,index)=>row.original?'':row.manual?`第${index+1}张参考图是人工提供的参考，参照它的样子${kind==='characters'?'，只取长相、发型和体型，衣服和鞋按上面写的重新搭配':''}`:`参照第${index+1}张参考图中${row.subjects.map(subject=>`${kindNames[subject.kind]}「${subject.name}」`).join('、')}的样子${row.subjects.some(subject=>['characters','character_looks'].includes(subject.kind))?'，只取长相和体型，发型、妆容和衣服按上面写的':''}`).filter(Boolean)
 const refs=others.length?others.join('；')+'，成图仍是一幅单一对象的完整画面。':''
 const original=references.findIndex(row=>row.original)
 const revise=original<0?'':`第${original+1}张参考图是这个素材现有的图片：`+(requirement?'在它的基础上按图片要求修改，没有提到的部分保持不变。':kind==='scenes'?'只参照它的地点、建筑和布局，重新画成一幅连续完整的空景；与上面文字不一致的地方以文字为准。':'参照它重新生成这个素材，保持主要特征一致；与上面文字不一致的地方以文字为准。')
 // 参考图常是半身，写明取景才会出全身；场景图一律出空景，人流写在视频提示词里。
 const framing=['characters','character_looks'].includes(kind)?'取景：头顶到鞋底完整入画，双脚和鞋清楚可见，头顶上方和脚下都留出空白。':kind==='scenes'?'取景：没有行人的空景，描述里提到的人群留给视频表现。':''
 return [target,framing,refs,revise,line('图片要求',requirement),line('用户要求',instruction),rules,memory].filter(Boolean).join('\n\n')
}
