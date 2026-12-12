import {mediaMemory} from '../../../memory/service.js'
import {UnitProductionExecutor} from '../../shared/production/unit_executor.js'
import {uid,readJSON} from '../../shared/production/execution_support.js'
import {findAsset,requiredAssets,preparationState} from './assets.js'
import {actionRules} from '../../shared/agent/rules.js'
import {assetPrompt,assetDefinition,relatedAssets,kindNames} from './prompt.js'

/** 造型参考用图：已选图，或仅有的一张候选。 */
const referenceImage=asset=>asset.selected_image_id||(asset.image_ids.length===1?asset.image_ids[0]:null)

/** 一个出图单元将使用的参考图及缺少的资料；准备阶段展示和实际执行共用，保证两处一致。
 * 规则：已有图时以原图为参考；没有图时，造型以所属人物的基础图为参考，没有基础图（或不是造型）则以人工参考图为参考。造型另带服装、道具的图。 */
export function referencePlan(project,kind,asset,related,unit,model){
  // 原图仍属于该素材时才用作参考（生成前可能已被删除）。
  const baseImageId=unit.base_image_id&&asset.image_ids.includes(unit.base_image_id)?unit.base_image_id:null
  const characterBase=kind==='character_looks'&&!baseImageId?referenceImage(related.character):null
  const sources=kind==='character_looks'?[...(characterBase?[['characters',related.character]]:[]),...related.clothing.map(row=>['clothing',row]),...related.props.map(row=>['props',row])]:[]
  const referenceRows=[],missing=[]
  // 当前图片模型不支持参考图时忽略参考，按文字定义生成；换成支持的模型后自动变为先基础图、再以它为参考出造型图。
  const supportsReferences=['gpt-image','grok-image'].includes(model)
  for(const [sourceKind,source]of sources){const imageId=referenceImage(source);if(!imageId){missing.push(`${kindNames[sourceKind]}「${source.name}」还没有可用的图片`);continue}if(!supportsReferences)continue;const row=referenceRows.find(item=>item.image_id===imageId);if(row)row.subjects.push({kind:sourceKind,name:source.name});else referenceRows.push({image_id:imageId,subjects:[{kind:sourceKind,name:source.name}]})}
  // 人工参考图：造型没有自己的参考图时沿用所属人物的。
  const manual=project.asset_references.find(row=>row.asset_id===asset.id)||(kind==='character_looks'?project.asset_references.find(row=>row.asset_id===asset.character_id):null)
  if(supportsReferences&&manual&&!baseImageId&&!characterBase){const at=referenceRows.findIndex(row=>row.image_id===manual.image_id);if(at>=0)referenceRows.splice(at,1);referenceRows.unshift({image_id:manual.image_id,manual:true,subjects:[{kind,name:asset.name}]})}
  if(supportsReferences&&baseImageId){const at=referenceRows.findIndex(row=>row.image_id===baseImageId);if(at>=0)referenceRows.splice(at,1);referenceRows.unshift({image_id:baseImageId,original:true,subjects:[{kind,name:asset.name}]})}
  if(kind==='character_looks'&&!baseImageId&&!characterBase)missing.push(`人物「${related.character.name}」还没有基础图${manual?'，改用人工参考图':''}`)
  if(!baseImageId&&!characterBase&&!manual)missing.push('没有原图和人工参考图，主体按文字定义生成')
  if(!supportsReferences)missing.push(`图片模型 ${model} 不支持参考图，本次只按文字生成`)
  return {referenceRows,supportsReferences,missing}
}
/** 准备阶段展示的原始资料：出图对象、文字定义、图片要求、将使用的参考图和缺少的资料。 */
export function unitMaterials(project,unit,model){
  const {kind,asset}=findAsset(project,unit.target_id),related=relatedAssets(project,kind,asset),{referenceRows,supportsReferences,missing}=referencePlan(project,kind,asset,related,unit,model)
  return {target:{type:kindNames[kind],name:asset.name},definition:assetDefinition({kind,asset,related}),image_requirement:unit.requirement||'（未填写）',
    reference_images:referenceRows.map(row=>({purpose:row.original?'原图（在它的基础上生成）':row.manual?'人工参考图':row.subjects.map(subject=>`${kindNames[subject.kind]}「${subject.name}」的图`).join('、'),image_id:row.image_id})),
    missing,image_model:model,supports_reference_images:supportsReferences}
}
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
    if(input.image_requirement!==undefined&&typeof input.image_requirement!=='string')throw new TypeError('图片要求必须为文本')
    // 人工填写的图片要求；素材已有图片时记下原图（已选用的，否则最新一张），重新生成时以它为参考。
    const requirement=(input.image_requirement||'').trim()
    return targets.filter(({asset})=>(input.regenerate||!asset.selected_image_id&&!asset.image_ids.length)).sort((a,b)=>(a.kind==='character_looks')-(b.kind==='character_looks')).map(({asset})=>({id:uid('unit'),target_id:asset.id,image_id:uid('img'),operation_id:uid('op'),requirement,base_image_id:asset.selected_image_id||asset.image_ids.at(-1)||null}))
  }
  /** 在准备结果中记录各单元对应的资产，供面板显示逐项生成状态。 */
  async prepare(ctx){
    const output=await super.prepare(ctx),id=ctx.task.metadata.project_id,manifest=await readJSON(this.projects,id,output.result.manifest_ref),targets={}
    for(const row of manifest.units)if(!manifest.completed[row.id])targets[row.ref]=(await readJSON(this.projects,id,row.ref)).target_id
    output.result.targets=targets
    // 原始资料清单：每个待出图素材需要的资料及是否齐备。
    const project=await this.projects.documents.read(id),model=(await this.service.models.read()).image.model,materials=[]
    for(const row of manifest.units)if(!manifest.completed[row.id])materials.push(unitMaterials(project,await readJSON(this.projects,id,row.ref),model))
    output.result.materials=materials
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
    const {referenceRows}=referencePlan(project,kind,asset,related,unit,config.image.model)
    const referenceIds=referenceRows.map(row=>row.image_id)
    if(referenceIds.length>5)throw new TypeError('组合定妆参考超过图片模型5张上限，请选择合成参考或减少本次组合')
    for(const imageId of referenceIds)references.push({bytes:await images.read(imageId),mime:'image/png'})
    const remembered=await mediaMemory(projects,ctx.task)
    const basis=ctx.task.metadata.rule_snapshot_ref?await readJSON(projects,id,ctx.task.metadata.rule_snapshot_ref):null
    const rules=basis?.action_rules?.generate||(!basis?await actionRules('asset_preparation','generate',project.node_states.asset_preparation.rules):'')
    const prompt=assetPrompt({kind,asset,related,references:referenceRows,rules,memory:remembered,instruction:ctx.task.metadata.instruction,requirement:unit.requirement||''})
    const inputRef=await projects.documents.writeArtifact(id,JSON.stringify({memory_snapshot_ref:ctx.task.metadata.memory_snapshot_ref||null,prompt,reference_image_ids:referenceIds,model:config.image.model}),{extension:'json'})
    ctx.recordPrompt({model:config.image.model,messages:[{role:'user',content:JSON.stringify({input_ref:inputRef})}],input:{input_ref:inputRef,target_id:asset.id,reference_image_ids:referenceIds}})
    let image
    try{image=images.get(unit.image_id)}catch(error){if(error.code!=='ENOENT')throw error}
    if(!image){const bytes=await models.generateImage({prompt,aspectRatio:project.basic_info.aspect_ratio,references,requestId:unit.operation_id,signal:ctx.signal,record:service.recorder(ctx)});image=await images.put(bytes,{id:unit.image_id,signal:ctx.signal})}
    await projects.documents.mutate(id,p=>{ctx.signal.throwIfAborted();const target=findAsset(p,asset.id).asset;if(!target.image_ids.includes(image.id))target.image_ids.push(image.id);if(target.selected_image_id)target.selected_image_id=image.id;const held=new Set(Object.values(p.asset_library).flat().flatMap(row=>row.image_ids));p.image_basis.items=[...p.image_basis.items.filter(row=>row.image_id!==image.id&&held.has(row.image_id)),{image_id:image.id,definition:assetDefinition({kind,asset,related})}];p.node_states.asset_preparation.product_revision++;p.node_states.asset_preparation.status='partial';p.node_states.asset_preparation.reason='图片已生成并入库';return p})
    return this.acceptUnit(ctx,{saved:true,image_id:image.id,target_id:asset.id,input_ref:inputRef})
  }
}
