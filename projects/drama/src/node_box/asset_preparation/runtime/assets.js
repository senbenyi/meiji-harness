import {requiredAssetIds} from '../ui/asset-definition.js'
export function findAsset(project,id){for(const [kind,rows]of Object.entries(project.asset_library)){const asset=rows.find(row=>row.id===id);if(asset)return {kind,asset}}throw new TypeError('资产不存在')}
export function requiredAssets(project){return [...requiredAssetIds(project)].map(id=>findAsset(project,id))}

export function preparationState(project){
  const missing=requiredAssets(project).filter(({asset})=>!asset.image_ids.length).length
  return {status:missing?'partial':'confirmed',reason:missing?`尚有 ${missing} 项素材图片未准备；本步骤可选，没有图片的镜头按文生视频生成，也可在分片中设置首尾帧`:'素材图片已准备完成'}
}
