import {findAsset} from '../../asset_preparation/runtime/assets.js'
import {lookImageSource} from '../../asset_preparation/ui/asset-definition.js'
export function bindReferences(project){
  const next=structuredClone(project);let selectionChanged=false
  for(const shot of next.shot_design.shots){const refs=[];const add=(id,role)=>{
      const {asset}=findAsset(next,id)
      if(!asset.selected_image_id){
        // 核心资产可选：没有图片的素材不绑定，对应分片按文生视频或首尾帧生成。
        if(!asset.image_ids.length)return
        if(asset.image_ids.length>1)throw new TypeError(`镜头 ${shot.sequence} 的${asset.name}有多张候选图片，请选定使用哪张`)
        asset.selected_image_id=asset.image_ids[0];selectionChanged=true
      }
      if(!refs.some(r=>r.image_id===asset.selected_image_id))refs.push({image_id:asset.selected_image_id,role})
    }
    // 造型没有单独的图时用人物参考图，衣服由视频提示词换上；道具只有真的画在图里才不另带。
    const source=actor=>{const look=next.asset_library.character_looks.find(row=>row.id===actor.look_id);return look?lookImageSource(next,look):null}
    // 仅画外音的人物不在画面里，不带它的参考图。
    for(const actor of shot.characters)if(actor.presence!=='voice_only')add(source(actor)?.id||actor.character_id,`人物:${actor.character_id}`)
    if(shot.scene_id)add(shot.scene_id,'场景布局')
    for(const prop of shot.props){const covered=shot.characters.some(c=>{const look=source(c);return look?.id===c.look_id&&look.prop_ids.includes(prop.prop_id)});if(!covered)add(prop.prop_id,`道具:${prop.prop_id}`)}
    if(refs.length>9)throw new TypeError(`镜头 ${shot.sequence} 参考超过9张，请调整造型组合或拆镜`)
    if(JSON.stringify(shot.reference_images)!==JSON.stringify(refs)){shot.reference_images=refs;shot.revision++}
  }
  if(selectionChanged)next.node_states.asset_preparation.product_revision++
  return next
}
