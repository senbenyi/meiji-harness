import {mediaMemory} from '../../../memory/service.js'
import {UnitProductionExecutor} from '../../shared/production/unit_executor.js'
import {uid,readJSON} from '../../shared/production/execution_support.js'
import {findAsset,requiredAssets,preparationState} from './assets.js'
import {actionRules} from '../../shared/agent/rules.js'
import {assetPrompt,assetDefinition,relatedAssets} from './prompt.js'

/** 造型参考用图：已选图，或仅有的一张候选。 */
const referenceImage=asset=>asset.selected_image_id||(asset.image_ids.length===1?asset.image_ids[0]:null)

/** 图片盒子：按镜头引用选择目标、组合参考、调用图片模型并立即入库。 */
export class ImageProductionExecutor extends UnitProductionExecutor {
  constructor(service){super(service,['asset_preparation'])}
  async createUnits(_ctx,project,input){
    if(project.node_states.shot_design.status!=='confirmed')throw new TypeError('请先完成文字分镜；人工修改后需通过“审核分镜”')
    // character_id：该人物的基础图和全部造型；target_id：单个素材；都没有：镜头用到的全部素材。
    const own=input.character_id?project.asset_library.character_looks.filter(look=>look.character_id===input.character_id).map(look=>findAsset(project,look.id)):[]
    // 只有一套造型时不出基础图，直接出造型图。
    const targets=input.character_id?[...(own.length===1?[]:[findAsset(project,input.character_id)]),...own]:input.target_id?[findAsset(project,input.target_id)]:requiredAssets(project)
    if(input.character_id&&findAsset(project,input.character_id).kind!=='characters')throw new TypeError('人物不存在')
    return targets.filter(({asset})=>(input.regenerate||!asset.selected_image_id&&!asset.image_ids.length)).sort((a,b)=>(a.kind==='character_looks')-(b.kind==='character_looks')).map(({asset})=>({id:uid('unit'),target_id:asset.id,image_id:uid('img'),operation_id:uid('op')}))
  }
  /** 在准备结果中记录各单元对应的资产，供面板显示逐项生成状态。 */
  async prepare(ctx){
    const output=await super.prepare(ctx),id=ctx.task.metadata.project_id,manifest=await readJSON(this.projects,id,output.result.manifest_ref),targets={}
    for(const row of manifest.units)if(!manifest.completed[row.id])targets[row.ref]=(await readJSON(this.projects,id,row.ref)).target_id
    output.result.targets=targets
    return output
  }
  async finish(ctx){
    const id=ctx.task.metadata.project_id
    const project=await this.projects.documents.mutate(id,p=>{ctx.signal.throwIfAborted();Object.assign(p.node_states.asset_preparation,preparationState(p));if(p.node_states.asset_preparation.status==='confirmed')p.node_states.asset_preparation.opinion='';return p})
    this.service.notify(ctx.task)
    return {result:{saved:true,stage:'asset_preparation',status:project.node_states.asset_preparation.status,requires_confirmation:false}}
  }
  async executeUnit(ctx){
    const unit=await readJSON(this.projects,ctx.task.metadata.project_id,ctx.step.metadata.unit_ref)
    const service=this.service,{projects,images,models}=service,id=ctx.task.metadata.project_id,project=await projects.documents.read(id),{kind,asset}=findAsset(project,unit.target_id),config=await models.read(),references=[]
    const related=relatedAssets(project,kind,asset)
    const sources=kind==='character_looks'?[['characters',related.character],...related.clothing.map(row=>['clothing',row]),...related.props.map(row=>['props',row])]:[]
    const referenceRows=[]
    // 当前图片模型不支持参考图时忽略参考，按文字定义生成；换成支持的模型后自动变为先基础图、再以它为参考出造型图。
    const supportsReferences=['gpt-image','grok-image'].includes(config.image.model)
    for(const [sourceKind,source]of supportsReferences?sources:[]){const imageId=referenceImage(source);if(!imageId)continue;const row=referenceRows.find(item=>item.image_id===imageId);if(row)row.subjects.push({kind:sourceKind,name:source.name});else referenceRows.push({image_id:imageId,subjects:[{kind:sourceKind,name:source.name}]})}
    const referenceIds=referenceRows.map(row=>row.image_id)
    if(referenceIds.length>5)throw new TypeError('组合定妆参考超过图片模型5张上限，请选择合成参考或减少本次组合')
    for(const imageId of referenceIds)references.push({bytes:await images.read(imageId),mime:'image/png'})
    const remembered=await mediaMemory(projects,ctx.task)
    const basis=ctx.task.metadata.rule_snapshot_ref?await readJSON(projects,id,ctx.task.metadata.rule_snapshot_ref):null
    const rules=basis?.action_rules?.generate||(!basis?await actionRules('asset_preparation','generate',project.node_states.asset_preparation.rules):'')
    const prompt=assetPrompt({kind,asset,related,references:referenceRows,rules,memory:remembered,instruction:ctx.task.metadata.instruction})
    const inputRef=await projects.documents.writeArtifact(id,JSON.stringify({memory_snapshot_ref:ctx.task.metadata.memory_snapshot_ref||null,prompt,reference_image_ids:referenceIds,model:config.image.model}),{extension:'json'})
    ctx.recordPrompt({model:config.image.model,messages:[{role:'user',content:JSON.stringify({input_ref:inputRef})}],input:{input_ref:inputRef,target_id:asset.id,reference_image_ids:referenceIds}})
    let image
    try{image=images.get(unit.image_id)}catch(error){if(error.code!=='ENOENT')throw error}
    if(!image){const bytes=await models.generateImage({prompt,aspectRatio:project.basic_info.aspect_ratio,references,requestId:unit.operation_id,signal:ctx.signal,record:service.recorder(ctx)});image=await images.put(bytes,{id:unit.image_id,signal:ctx.signal})}
    await projects.documents.mutate(id,p=>{ctx.signal.throwIfAborted();const target=findAsset(p,asset.id).asset;if(!target.image_ids.includes(image.id))target.image_ids.push(image.id);const held=new Set(Object.values(p.asset_library).flat().flatMap(row=>row.image_ids));p.image_basis.items=[...p.image_basis.items.filter(row=>row.image_id!==image.id&&held.has(row.image_id)),{image_id:image.id,definition:assetDefinition({kind,asset,related})}];p.node_states.asset_preparation.product_revision++;p.node_states.asset_preparation.status='partial';p.node_states.asset_preparation.reason='图片已生成并入库';return p})
    return this.acceptUnit(ctx,{saved:true,image_id:image.id,target_id:asset.id,input_ref:inputRef})
  }
}
