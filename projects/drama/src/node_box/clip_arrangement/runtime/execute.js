import {arrangeClips} from './pipeline.js'
import {pruneClipProducts} from '../../shared/production/downstream.js'
import {bindReferences} from '../../reference_binding/runtime/pipeline.js'

export async function executeUnit(ctx){const id=ctx.task.metadata.project_id;let project=await this.projects.documents.read(id),result;
      if(project.node_states.shot_design.status!=='confirmed')throw new TypeError('请先完成文字分镜；人工修改后请点“人工通过”，或通过“审核分镜”')
      // 核心资产可选：编排前绑定已有素材图片；没有图片的镜头所在分片为文生视频。
      project=await this.projects.documents.mutate(id,p=>{ctx.signal.throwIfAborted();const bound=bindReferences(p);if(JSON.stringify(bound.shot_design)!==JSON.stringify(p.shot_design)){bound.node_states.shot_design.product_revision++;bound.node_states.reference_binding.product_revision++}bound.node_states.reference_binding.status='confirmed';bound.node_states.reference_binding.reason='已按现有素材图片绑定';const unitId=ctx.task.metadata.options?.unit_id;bound.clip_arrangement.clips=arrangeClips(bound,unitId&&unitId!=='script'?unitId:null);bound.node_states.clip_arrangement.product_revision++;pruneClipProducts(bound);return bound});result={saved:true,clips:project.clip_arrangement.clips.length}

return result
}
