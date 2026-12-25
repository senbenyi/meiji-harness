import {requiredAssetIds,shotsVoided} from '../ui/asset-definition.js'
export function findAsset(project,id){for(const [kind,rows]of Object.entries(project.asset_library)){const asset=rows.find(row=>row.id===id);if(asset)return {kind,asset}}throw new TypeError('资产不存在')}
export function requiredAssets(project){return [...requiredAssetIds(project)].map(id=>findAsset(project,id))}
/** 分镜还没有内容或已作废时按资产设定准备：场景、每个人物、道具；造型只在单独指定时出图。 */
export function designedAssets(project){
  const {characters,props,scenes}=project.asset_library,retained=new Set(project.asset_retention.ids)
  return [...scenes,...props,...characters].filter(row=>!retained.has(row.id)).map(row=>findAsset(project,row.id))
}

export function preparationState(project){
  if(!project.shot_design.shots.length||shotsVoided(project))return {status:'partial',reason:'分镜完成后再核对是否还缺素材图片'}
  const missing=requiredAssets(project).filter(({asset})=>!asset.image_ids.length).length
  return {status:missing?'partial':'confirmed',reason:missing?`尚有 ${missing} 项素材图片未准备；本步骤可选，没有图片的镜头按文生视频生成，也可在分片中设置首尾帧`:'素材图片已准备完成'}
}
