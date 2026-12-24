import {projectDocumentSchema} from './drama_document.js'

const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false})
const array=items=>({type:'array',items})
const integer={type:'integer',minimum:1}
const storageSchema=value=>Array.isArray(value)?value.map(storageSchema):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).filter(([key])=>!key.startsWith('x-')).map(([key,item])=>[key,storageSchema(item)])):value
function schemaAt(path,root=projectDocumentSchema){
  let schema=root
  for(const key of path){schema=key==='*'?schema.items:schema.properties?.[key];if(!schema)throw new TypeError('项目Schema路径不存在：'+path.join('/'))}
  return schema
}
export function writableSchema(source){
  const {'x-model':model={},'x-content-schema':content,readOnly,...schema}=source
  if(model.select)return writableSchema(schemaAt(model.select,source))
  if(content)return writableSchema(content)
  const {name,select,...constraints}=model,result={...structuredClone(schema),...constraints}
  if(source.properties){
    result.properties={};result.required=[]
    for(const [key,value]of Object.entries(source.properties)){
      if(value.readOnly)continue
      const field=value['x-model']?.name||key
      result.properties[field]=writableSchema(value)
      if(source.required?.includes(key))result.required.push(field)
    }
    result.additionalProperties=false
  }
  if(source.items)result.items=writableSchema(source.items)
  if(source.oneOf)result.oneOf=source.oneOf.map(writableSchema)
  return result
}
export function modelTarget(stage){
  const target=projectDocumentSchema['x-model-targets'][stage]
  if(!target)throw new TypeError('此节点没有模型可写数据：'+stage)
  return structuredClone(target)
}
export function nodeDataFormats(stage){
  const target=modelTarget(stage),source=schemaAt(target.path)
  if(target.media){
    const result={type:target.media,description:'接口返回真实媒体文件，程序校验并保存文件与引用，不由文本模型填写媒体地址。',saved_product:storageSchema(source)}
    return {generate:result,review:{type:'manual',description:'按节点业务规则人工检查或选用媒体，不使用文本模型审核报告。'},revise:structuredClone(result)}
  }
  let data=writableSchema(source)
  for(const key of target.omit||[]){delete data.properties[key];data.required=data.required.filter(name=>name!==key)}
  if(target.content)data=object({[target.content]:data})
  const related=Object.fromEntries(Object.entries(target.related||{}).map(([key,path])=>[key,writableSchema(schemaAt(path))]))
  if(Object.keys(related).length)data=object({...related,...data.properties})
  const result={generate:{type:'json',schema:data},revise:{type:'json',schema:structuredClone(data)}}
  if(target.episode)result.episode={type:'json',schema:writableSchema(source.properties[target.episode].items)}
  // 模型只写每个节拍的画面描述（beats按程序给出的beat_plan逐段），结构、对白和声音由程序组装成H3字段。
  if(stage==='video_prompt')result.episode={type:'json',schema:object({prompts:array(object({clip_number:integer,prompt:object({beats:array({type:'string'})})}))})}
  // 按集执行时已有资产默认保留原定义，要改写的由模型列名；可省略。
  if(stage==='asset_design')for(const key of ['generate','revise'])result[key].schema.properties.updated_assets={...array({type:'string',minLength:1}),description:'只在按集执行、且用户要求或审核意见要改已有资产时填写：要改写的已有资产名称。'}
  if(target.partialArray){
    const item=data.properties[target.partialArray].items,name=target.partialArray.replace(/s$/,''),position=name+'_number'
    const kept=Object.fromEntries(Object.entries(data.properties).filter(([key])=>key!==target.partialArray))
    result.revise.schema=object({...kept,[name+'_updates']:array(object({[position]:integer,[name]:item})),[name+'_additions']:array(item),[name+'_removals']:array(object({[position]:integer,reason:{type:'string',minLength:1}})),[name+'_order']:array(integer)})
  }
  return result
}
export function targetScope(stage,unit={},action='generate',definition=modelTarget(stage)){
  const {path,related,episode,unitKey,media}=definition
  return {node:stage,path:'/'+path.join('/'),write_paths:action==='review'||media?[]:['/'+path.join('/'),...Object.values(related||{}).map(parts=>'/'+parts.join('/'))],
    ...(unit.episode_id?{episode_id:unit.episode_id,field:episode}:{}),...(unitKey?{[unitKey]:unit[unitKey]}:{}),
    mode:action==='review'?'review':media?'media':'node_data',program_fields:action==='review'?'稳定ID、状态、版本、审核记录和文件引用由程序维护；审核只提交output_contract规定的审核报告，不改写产物。':'稳定ID、状态、版本、审核记录和文件引用由程序维护；仅提交当前output_contract中的创作字段。'}
}
export function projectBusinessView(snapshot){
  const project=structuredClone(snapshot)
  delete project.node_states
  delete project.image_basis
  delete project.asset_references
  delete project.asset_retention
  delete project.stale_steps
  delete project.episode_assets
  for(const value of Object.values(project))if(value&&typeof value==='object'&&!Array.isArray(value)&&Object.hasOwn(value,'state')&&Object.hasOwn(value,'data'))delete value.state
  if(project.script_adaptation)delete project.script_adaptation.state
  return project
}
