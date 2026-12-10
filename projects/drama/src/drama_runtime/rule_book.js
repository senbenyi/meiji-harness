import {randomUUID} from 'node:crypto'
import {validateDocumentSchema} from './document_validation.js'

const text={type:'string'},version={type:'integer',minimum:0}
const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false})
const published={...object({revision:{type:'integer',minimum:1},text,enabled:{type:'boolean'},order:version}),required:['revision','text','enabled']}
const item={...object({id:{type:'string',minLength:1},revision:{type:'integer',minimum:1},text,published:{oneOf:[published,{type:'null'}]},removed:{type:'boolean'}}),required:['id','revision','text','published']}
export const ruleBookSchema=object({revision:version,generate:{type:'array',items:item},review:{type:'array',items:item}})
export const nodeRulesSchema={...object({spec:text,book:ruleBookSchema}),required:['spec']}
const conflict=()=>Object.assign(new Error('规则版本已变化，请刷新后重新确认'),{code:'EDIT_CONFLICT'})
export function assertRuleBook(book){
 validateDocumentSchema(ruleBookSchema,book)
 const ids=new Set()
 for(const group of ['generate','review']){
  if(book[group].length>100||book[group].reduce((n,r)=>n+r.text.length+(r.published?.text.length||0),0)>200000)throw new TypeError('每组规则最多100条、合计200000字符')
  for(const row of book[group]){
   if(ids.has(row.id))throw new TypeError('规则ID重复');ids.add(row.id)
   if(row.text.length>10000||(row.published?.text.length||0)>10000)throw new TypeError('每条规则最多10000字符')
   if(row.published&&(row.published.revision>row.revision||!row.published.text.trim()||row.published.revision===row.revision&&row.published.text!==row.text))throw new TypeError('规则确认版本与正文不一致')
  }
 }
 return book
}
export function effectiveRules(book,group){
 if(!book)return []
 assertRuleBook(book)
 return book[group].map((row,index)=>({row,order:row.published?.order??index})).filter(({row})=>row.published?.enabled).sort((a,b)=>a.order-b.order).map(({row})=>({id:row.id,revision:row.published.revision,text:row.published.text}))
}
export const rulesText=rows=>rows.map((row,index)=>`${index+1}. ${row.text}`).join('\n\n')
export const ruleDocument=rows=>rulesText(rows.filter(row=>!row.removed))
export function parseRuleDocument(value){
 if(typeof value!=='string'||value.length>200000)throw new TypeError('整份规则须为文本，每组最多200000字符')
 const source=value.trim()
 if(!source)return []
 const numbered=/^\d+[.、]\s+/m.test(source)
 return source.split(numbered?/^\d+[.、]\s+/m:/\n\s*\n/).map(text=>text.trim()).filter(Boolean)
}
function replaceGroup(rows,text){
 rows=rows.map((row,index)=>({...row,published:row.published?{...row.published,order:row.published.order??index}:null}))
 const texts=parseRuleDocument(text),used=new Set(),matches=texts.map(value=>{
  const row=rows.find(row=>!used.has(row.id)&&row.text===value)
  if(row)used.add(row.id)
  return row
 })
 const next=texts.map((value,index)=>{
  let row=matches[index]
  if(!row&&rows[index]&&!used.has(rows[index].id)){row=rows[index];used.add(row.id)}
  if(!row)return {id:'rule_'+randomUUID(),revision:1,text:value,published:null}
  const result={...row,text:value,revision:row.revision+(row.text!==value||row.removed||rows.indexOf(row)!==index?1:0)}
  delete result.removed
  return result
 })
 for(const row of rows)if(!used.has(row.id)&&row.published)next.push({...row,removed:true,revision:row.revision+(row.removed?0:1)})
 return next
}
export function changeRuleBook(current,command){
 assertRuleBook(current)
 if(!command||!Number.isSafeInteger(command.expected_revision)||command.expected_revision!==current.revision)throw conflict()
 if(['replace_groups','save_documents'].includes(command.action)){
  if(!command.documents||Object.keys(command.documents).length!==2||!['generate','review'].every(group=>typeof command.documents[group]==='string'))throw new TypeError('需要两组完整规则正文')
  for(const group of ['generate','review'])if(command.expected_documents?.[group]!==ruleDocument(current[group]))throw conflict()
  const book=structuredClone(current)
  for(const group of ['generate','review'])book[group]=replaceGroup(book[group],command.documents[group])
  if(command.action==='save_documents')for(const group of ['generate','review'])book[group]=book[group].filter(row=>!row.removed).map((row,order)=>({...row,published:{revision:row.revision,text:row.text,enabled:true,order}}))
  book.revision++
  return assertRuleBook(book)
 }
 if(!['generate','review'].includes(command.group))throw new TypeError('未知规则分组')
 const book=structuredClone(current),rows=book[command.group]
 if(command.action==='add'){
  if(typeof command.text!=='string')throw new TypeError('规则正文必须为文本')
  rows.push({id:'rule_'+randomUUID(),revision:1,text:command.text,published:null})
 }else{
  const index=rows.findIndex(row=>row.id===command.id),row=rows[index]
  if(!row)throw new TypeError('规则不存在或不属于当前分组')
  if(command.expected_item_revision!==row.revision)throw conflict()
  if(command.action==='edit'){
   if(typeof command.text!=='string')throw new TypeError('规则正文必须为文本')
   if(command.text!==row.text){row.text=command.text;row.revision++}
  }else if(command.action==='confirm'){
   if(row.removed)throw new TypeError('规则待删除，请确认删除或先恢复正文')
   if(command.expected_text!==row.text)throw conflict()
   if(!row.text.trim())throw new TypeError('空规则不能确认生效')
   row.published={revision:row.revision,text:row.text,enabled:true,order:index}
  }else if(['disable','enable'].includes(command.action)){
   if(!row.published)throw new TypeError('规则尚未确认，不能启停')
   row.published.enabled=command.action==='enable'
  }else if(command.action==='delete')rows.splice(index,1)
  else if(command.action==='move'){
   if(!['up','down'].includes(command.direction))throw new TypeError('排序方向无效')
   const next=index+(command.direction==='up'?-1:1)
   if(next<0||next>=rows.length)throw new TypeError('规则已在边界，无法移动')
   ;[rows[index],rows[next]]=[rows[next],rows[index]]
   rows.forEach((item,order)=>{if(item.published)item.published.order=order})
  }else throw new TypeError('未知规则操作')
 }
 book.revision++
 return assertRuleBook(book)
}
