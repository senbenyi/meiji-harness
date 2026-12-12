import {frozenRules} from './rules.js'
import {outputContract,episodeContractStages} from './contracts.js'
import {modelTarget} from '../../../drama_runtime/model_projection.js'

export async function freezeTaskBasis(stage,settings={},budget={}){
 const max_revisions=budget.max_revisions??5,max_turns=budget.max_turns??40
 if(!Number.isSafeInteger(max_revisions)||max_revisions<0||max_revisions>20||!Number.isSafeInteger(max_turns)||max_turns<1||max_turns>100)throw new TypeError('文本循环预算无效')
 return {...await frozenRules(stage,settings),target:modelTarget(stage),budget:{max_revisions,max_turns},contracts:Object.fromEntries(['generate','review','revise','episode'].map(action=>[action,outputContract(stage,action==='episode'?{episode_id:'selected'}:{},action==='episode'?(episodeContractStages.includes(stage)?'generate':'revise'):action)]))}
}
