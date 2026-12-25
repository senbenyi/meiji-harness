import {findAsset} from '../../asset_preparation/runtime/assets.js'
import {currentImageId,shotReferences} from '../../asset_preparation/ui/asset-definition.js'
export function bindReferences(project){
  const next=structuredClone(project);let selectionChanged=false
  for(const shot of next.shot_design.shots){
    const refs=[]
    for(const {id,role} of shotReferences(next,shot)){
      const {asset}=findAsset(next,id),image_id=currentImageId(asset)
      // 核心资产可选：没有图片的素材不绑定，对应分片按文生视频或首尾帧生成。
      if(!image_id)continue
      if(!asset.selected_image_id){asset.selected_image_id=image_id;selectionChanged=true}
      if(!refs.some(row=>row.image_id===image_id))refs.push({image_id,role})
    }
    if(refs.length>9)throw new TypeError(`镜头 ${shot.sequence} 参考超过9张，请调整造型组合或拆镜`)
    if(JSON.stringify(shot.reference_images)!==JSON.stringify(refs)){shot.reference_images=refs;shot.revision++}
  }
  if(selectionChanged)next.node_states.asset_preparation.product_revision++
  return next
}
