import {readFile} from 'node:fs/promises'
import {nodeRuleFile} from '../../../shared/nodes/node_rule_files.js'
import {projectStages} from '../../../shared/production/production_stages.js'
import {assertRuleBook,effectiveRules,rulesText} from '../../../drama_runtime/rule_book.js'

export const textStages=projectStages.filter(stage=>stage.kind==='ai').map(stage=>stage.id)
export const skillPath=(stage,action)=>nodeRuleFile(stage,action)
export const authorRules='按已确认生成规则和用户要求产出目标产物。已有候选时依据当前稿件和有效检查意见修改，保留有效内容；意见与任务依据冲突时说明依据。提交当前动作规定的完整数据或允许的局部修改，不只写修改说明。'
export const reviewerRules='独立按已确认审核规则、原始资料和用户要求核对当前候选。只报告有据的阻断问题，说明位置、连续逐字证据和修复目标，不新增个人偏好。历史问题在最新候选重新核实；无阻断问题即passed，润色建议不阻断。资料不足或规则冲突如实说明，不改写候选。'
const splitRules=text=>text.replace(/^#{1,6}\s+.+$/gm,'').split(/\n\s*\n|\n(?=(?:[-*]|\d+[.、])\s+)/).map(s=>s.trim().replace(/^(?:[-*]|\d+[.、])\s+/,'')).filter(Boolean)
export async function defaultRuleBook(stage,legacy=''){
 const source=(await readFile(skillPath(stage,'spec'),'utf8')).replace(/^---\n[\s\S]*?\n---\n/,'')
 const sections=source.split(/^## (生成规则|审核规则)\s*$/m),groups={generate:[],review:[]}
 for(let i=1;i<sections.length;i+=2){const group=sections[i]==='生成规则'?'generate':'review';groups[group]=splitRules(sections[i+1])}
 const result={revision:0,generate:[],review:[]}
 for(const group of ['generate','review']){
  // 本地默认规则启动即生效；旧rules.spec补充只导入为未确认草稿。
  const defaults=[...(stage==='script_adaptation'?[]:[group==='generate'?authorRules:reviewerRules]),...groups[group]],legacyRows=splitRules(legacy||'')
  result[group]=[...defaults.map((text,index)=>({id:`default_${stage}_${group}_${index+1}`,revision:1,text,published:{revision:1,text,enabled:true,order:index}})),
   ...legacyRows.map((text,index)=>({id:`default_${stage}_${group}_${defaults.length+index+1}`,revision:1,text,published:null}))]
 }
 return assertRuleBook(result)
}
/** 未保存过规则时使用本地默认规则；已保存（含清空）的规则本保持原样。 */
export async function frozenRules(stage,settings={}){
 return freezeRuleSet({...settings,book:settings?.book||await defaultRuleBook(stage,settings?.spec)})
}
export function freezeRuleSet(settings){
 const book=settings&&typeof settings==='object'?settings.book:undefined
 const rule_set={generate:effectiveRules(book,'generate'),review:effectiveRules(book,'review')}
 return {version:3,rule_revision:book?.revision||0,rule_set,action_rules:{generate:rulesText(rule_set.generate),revise:rulesText(rule_set.generate),review:rulesText(rule_set.review)}}
}
export async function actionRules(stage,action,settings={}){
 if(!projectStages.some(s=>s.id===stage&&s.kind!=='program'))throw new TypeError('此步骤不使用模型规则')
 return freezeRuleSet(settings).action_rules[action==='review'?'review':'generate']
}
