import {validateDocumentSchema} from '../../../drama_runtime/document_validation.js'
import {nodeDataFormats} from '../../../drama_runtime/model_projection.js'
import {textStages} from './rules.js'
// 这些节点的按集单元使用单独的提交契约。
export const episodeContractStages=['script_adaptation','video_prompt']
export const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false})
export const string={type:'string'}, text={type:'string',minLength:1}, list=items=>({type:'array',items})
export const reviewContract=object({status:{type:'string',enum:['passed','content_issue','upstream_issue','rule_conflict']},issues:list(object({location:text,evidence:text,reason:text,suggestion:text})),suggestions:list(string)})
export function expandedNodeFormat(stage){
 const format=nodeDataFormats(stage)
 if(textStages.includes(stage))format.review={type:'json',schema:structuredClone(reviewContract)}
 return format
}
export function outputContract(stage,unit,action='generate',frozenContract){
 if(!textStages.includes(stage)||!['generate','review','revise'].includes(action))throw new TypeError('此阶段没有文本模型契约')
 if(frozenContract)return structuredClone(frozenContract)
 const format=expandedNodeFormat(stage)
 const selected=episodeContractStages.includes(stage)&&unit?.episode_id&&action!=='review'?'episode':action
 if(format[selected]?.type!=='json'||!format[selected].schema)throw new TypeError('文本返回格式缺少JSON Schema')
 return format[selected].schema
}
export function validateReview(value){validateDocumentSchema(reviewContract,value);if(value.status==='passed'&&value.issues.length||value.status!=='passed'&&!value.issues.length)throw new TypeError('审核结论与问题列表不一致');return value}
export function parseCandidate(stage,unit,value,action='generate',contract){validateDocumentSchema(contract||outputContract(stage,unit,action),value);return value}
