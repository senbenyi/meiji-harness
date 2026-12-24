import {chapterRanges,readChapterText} from '../../../shared/text/source.js'
import {searchMemory,modelMemoryEntry} from '../../../memory/service.js'
import {validateReview,parseCandidate} from './contracts.js'
import {evidenceMatcher} from './review_evidence.js'

const str={type:'string'},integer={type:'integer',minimum:0}
const define=(description,properties,execute,required=Object.keys(properties))=>({description,properties,required,execute})
// 工具参数不是合法JSON时给模型的说明：指出出错位置附近的原文，只需修正格式，不必改内容。
function malformedArguments(raw,cause){
  const text=String(raw||''),at=Number(/position (\d+)/.exec(cause?.message||'')?.[1]),near=Number.isInteger(at)?text.slice(Math.max(0,at-40),at+20):''
  return '工具参数不是合法JSON，本次提交没有被读取，与内容对错无关。'+(near?`出错位置在第${at}个字符附近：${JSON.stringify(near)}。`:'')+'常见原因：结尾多写或少写了}或]，字符串里的英文双引号没有转义，或字符串里直接换行。内容不用改，只修正格式后重新提交；对白里的引号建议用中文引号「」或“”。'
}
// 较弱模型常把嵌套数组/对象参数写成JSON字符串：按参数Schema解析回结构，再交给原有校验。
function coerceJsonStrings(value,schema){
  if(!schema||typeof schema!=='object')return value
  const types=[].concat(schema.type||[])
  if(typeof value==='string'&&(types.includes('array')||types.includes('object'))&&!types.includes('string')&&/^\s*[[{]/.test(value)){
    try{value=JSON.parse(value)}catch{return value}
  }
  if(Array.isArray(value)&&schema.items)return value.map(item=>coerceJsonStrings(item,schema.items))
  if(value&&typeof value==='object'&&!Array.isArray(value)&&schema.properties)
    return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,coerceJsonStrings(item,schema.properties[key])]))
  return value
}
// 模型没调用工具、却把完整结果JSON写在正文里时，取出该对象作为提交参数；正文不是单个JSON对象则返回null。
function textSubmission(content){
  const text=typeof content==='string'?content.trim().replace(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i,'$1').trim():''
  if(!text.startsWith('{'))return null
  try{const value=JSON.parse(text);return value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length?value:null}catch{return null}
}
function pointer(value,path=''){
  if(!path)return value
  if(typeof path!=='string'||!path.startsWith('/'))throw new TypeError('需使用JSON Pointer')
  for(const part of path.slice(1).split('/')){
    if(/~(?![01])/.test(part))throw new TypeError('Pointer转义无效')
    const key=part.replaceAll('~1','/').replaceAll('~0','~')
    if(!value||!Object.hasOwn(value,key))throw new TypeError('资料路径不存在')
    value=value[key]
  }
  return value
}
function bounded(value){if(JSON.stringify(value).length>16000)throw new TypeError(`资料过长（${Array.isArray(value)?'数组长度'+value.length:'对象'}），请按Pointer/范围分页读取，单次最多16000字符`);return value}
const covered=(ranges,start,end)=>{let cursor=start;for(const r of [...ranges].sort((a,b)=>a.start-b.start)){if(r.start>cursor)return false;cursor=Math.max(cursor,r.end)}return cursor>=end}

/** 每个工具在同一注册项声明模型接口与执行函数；只读取任务冻结资料。 */
export function createAgentTools({ctx,projects,unit,unitRef,snapshot,snapshotRef,stage,action,candidateRef,requireSourceCoverage,validate,context}){
  const {projectId,project,traces,candidateText,longMemory,unitMaterialIncluded}=context
  const isSnapshot=ref=>ref===(snapshotRef||ctx.task.metadata.snapshot_ref)
  const snapshotText=JSON.stringify(project)
  const state={memory:context.memory,unitRead:unitMaterialIncluded||traces.some(t=>t.unit_read),candidateRead:context.candidateIncluded||traces.at(-1)?.candidate_read||false,
    memoryReadIds:new Set(traces.flatMap(t=>t.memory_read_ids||[])),candidateRanges:context.candidateIncluded?[{start:0,end:candidateText.length}]:traces.at(-1)?.candidate_ranges||[],sourceRanges:context.sourceIncluded?context.originalScript.map(row=>({source_revision_id:row.source_revision_id,start:0,end:row.body.length})):traces.at(-1)?.source_ranges||[],fileRanges:context.sourceIncluded?context.relatedFiles.map(row=>({ref:row.ref,start:0,end:row.body.length})):traces.at(-1)?.file_ranges||[],unitPaths:traces.at(-1)?.unit_paths||[]}
  const leafPaths=(value,path='')=>value&&typeof value==='object'&&Object.keys(value).length?Object.entries(value).flatMap(([key,item])=>leafPaths(item,`${path}/${key.replaceAll('~','~0').replaceAll('/','~1')}`)):[path]
  const unitLeaves=leafPaths(unit.material||{})
  const recordUnitRead=(path='')=>{
    state.unitPaths.push(...unitLeaves.filter(leaf=>leaf===path||leaf.startsWith(path+'/')))
    state.unitRead=unitLeaves.every(leaf=>state.unitPaths.includes(leaf))
  }
  const sourceSpans=['script_adaptation'].includes(stage)?[]:chapterRanges(snapshot.source_analysis.chapters,snapshot.source_analysis.source_revision_id)
  const recordSnapshotRead=(path='')=>{
    for(const [i,span]of sourceSpans.entries()){
      const bodyPath=`/source_analysis/chapters/${i}/body`
      if(path===bodyPath||bodyPath.startsWith(path+'/'))state.sourceRanges.push(span)
    }
  }
  const recordSourceFile=(ref,start,end)=>{
    for(const source of snapshot.source.revisions.filter(s=>s.file_ref===ref))state.sourceRanges.push({source_revision_id:source.id,start,end})
  }
  const recordCandidateRead=(start,end)=>{
    state.candidateRanges.push({start,end})
    state.candidateRead=covered(state.candidateRanges,0,candidateText.length)
  }
  const recordFileRead=(ref,start,end)=>{
    state.fileRanges.push({ref,start,end});recordSourceFile(ref,start,end)
    if(ref===candidateRef)recordCandidateRead(start,end)
  }
  const readableRefs=new Set([snapshotRef||ctx.task.metadata.snapshot_ref,unitRef,candidateRef,...(unit.read_refs||[]),...(action==='review'?[]:ctx.previousResults).flatMap(row=>[row.result?.trace?.file_ref,row.result?.candidate_ref,row.result?.accepted_ref])].filter(Boolean))
  const refs=value=>{if(value&&typeof value==='object')for(const [key,item]of Object.entries(value)){if((key.endsWith('_ref')||key==='body'&&/^artifacts\//.test(item))&&typeof item==='string')readableRefs.add(item);else if(item&&typeof item==='object')refs(item)}}
  refs(project)
  for(const trace of traces)for(const message of trace.messages)if(message.role==='tool')try{const result=JSON.parse(message.content);refs(result);if(result.body)refs(JSON.parse(result.body))}catch{}
  const submit=action==='review'?'submit_review':'submit_candidate'
  // 结果是对象时，其字段直接作为提交工具的参数，少一层嵌套。
  const flat=context.contract?.type==='object'&&!!context.contract.properties&&!('output' in context.contract.properties)
  let accepted=null
  const registry={
    search_memory:define('检索任务适用的创作记忆索引',{query:str,offset:integer},args=>searchMemory(longMemory,args),[]),
    read_memory:define('读取一条适用用户记忆及来源',{id:str},args=>{
      const entry=longMemory.entries.find(e=>e.id===args.id)
      if(!entry)throw new TypeError('记忆不属于当前任务适用范围')
      state.memoryReadIds.add(entry.id);return modelMemoryEntry(entry)
    }),
    ...(!unitMaterialIncluded?{read_unit:define('按Pointer读取未附带的长单元资料',{pointer:str},args=>{const result=bounded(pointer(unit.material||{},args.pointer));recordUnitRead(args.pointer);return result},[])}:{}),
    read_context:define('按Pointer读取任务短剧快照',{pointer:str},args=>{
      const result=bounded(pointer(project,args.pointer));recordSnapshotRead(args.pointer);return result
    },[]),
    search_context:define('检索快照中的文本并返回有限片段与Pointer',{pointer:str,query:str},args=>{
      const target=pointer(project,args.pointer),query=args.query
      if(typeof query!=='string'||!query.trim()||query.length>200)throw new TypeError('检索词需1～200字符')
      const rows=Object.entries(target||{}).filter(([,value])=>JSON.stringify(value).includes(query))
      return {total:rows.length,items:rows.slice(0,12).map(([key,value])=>({pointer:`${args.pointer||''}/${key.replaceAll('~','~0').replaceAll('/','~1')}`,excerpt:JSON.stringify(value).slice(0,900)}))}
    }),
    search_source:define('检索原著，返回最多20个上下文片段',{query:str,start:integer},async args=>{
      if(typeof args.query!=='string'||!args.query||args.query.length>200)throw new TypeError('检索词需1～200字符')
      const matches=[]
      for(const span of unit.source_spans||[]){
        const source=snapshot.source.revisions.find(s=>s.id===span.source_revision_id),text=(await projects.documents.readArtifact(projectId,source.file_ref)).toString()
        let index=Math.max(span.start,args.start||0)
        while((index=text.indexOf(args.query,index))>=0&&index<span.end&&matches.length<20){matches.push({source_revision_id:source.id,start:index,end:index+args.query.length,excerpt:text.slice(Math.max(span.start,index-60),Math.min(span.end,index+args.query.length+100))});index+=args.query.length}
      }
      return {matches}
    },['query']),
    read_file_json:define('按JSON Pointer读取任务JSON文件',{ref:str,pointer:str},async args=>{
      if(!readableRefs.has(args.ref))throw new TypeError('文件不属于本任务')
      const text=isSnapshot(args.ref)?snapshotText:(await projects.documents.readArtifact(projectId,args.ref)).toString(),value=JSON.parse(text),result=bounded(pointer(value,args.pointer))
      refs(result)
      if(args.ref===(snapshotRef||ctx.task.metadata.snapshot_ref))recordSnapshotRead(args.pointer)
      if(args.ref===unitRef){if(!args.pointer||args.pointer==='/material')recordUnitRead();else if(args.pointer.startsWith('/material/'))recordUnitRead(args.pointer.slice(9))}
      if(!args.pointer){recordFileRead(args.ref,0,text.length)}
      return result
    },['ref']),
    remember:define('保存带来源引用的已读事实和未决问题',{note:str},args=>{
      if(typeof args.note!=='string'||args.note.length>6000)throw new TypeError('阶段记忆最多6000字符')
      state.memory=args.note;return {saved:true}
    }),
    read_source:define('读取当前单元原稿范围，每次最多16000字符',{start:integer,end:integer},async args=>{
      const span=(unit.source_spans||[]).find(s=>args.start>=s.start&&args.end<=s.end)
      if(!span)throw new TypeError('范围不属于本单元来源')
      const source=snapshot.source.revisions.find(s=>s.id===span.source_revision_id)
      const chapters=!['script_adaptation'].includes(stage)&&snapshot.source_analysis.source_revision_id===source.id?snapshot.source_analysis.chapters:[]
      const body=chapters.length?readChapterText(chapters,args.start,args.end):(await projects.documents.readArtifact(projectId,source.file_ref,{start:args.start,end:args.end})).toString()
      state.sourceRanges.push({source_revision_id:source.id,start:args.start,end:args.start+body.length});return {body}
    }),
    read_file:define('读取任务文本文件片段，每次最多16000字符',{ref:str,start:integer,end:integer},async args=>{
      if(!/\.(txt|json|srt)$/.test(args.ref||''))throw new TypeError('文本读取工具不能读取媒体文件')
      if(!readableRefs.has(args.ref))throw new TypeError('文件不属于本任务资料/记录')
      const start=args.start??0,body=isSnapshot(args.ref)?snapshotText.slice(start,args.end??16000):(await projects.documents.readArtifact(projectId,args.ref,{start,end:args.end??16000})).toString(),end=start+body.length
      recordFileRead(args.ref,start,end)
      if(args.ref===unitRef&&covered(state.fileRanges.filter(r=>r.ref===unitRef),0,(await projects.documents.readArtifact(projectId,unitRef)).toString().length))recordUnitRead()
      let value
      try{value=JSON.parse(body)}catch{}
      if(value){
        refs(value)
        if(start===0&&isSnapshot(args.ref)&&snapshotText===body)recordSnapshotRead()
      }
      return {body}
    }),
    ...(candidateRef?{read_candidate:define('分页读取当前候选JSON',{start:integer,end:integer},args=>{
      const start=args.start??0,end=args.end??Math.min(candidateText.length,16000)
      if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end<=start||end-start>16000)throw new TypeError('候选分页范围无效')
      recordCandidateRead(start,Math.min(end,candidateText.length))
      return {body:candidateText.slice(start,end),characters:candidateText.length,start,end:Math.min(end,candidateText.length)}
    },[])}:{}),
    [submit]:define('单独提交当前动作完整JSON结果，结果字段直接作为工具参数，字段类型以参数Schema为准，不提交代码或表达式',flat?context.contract.properties:{output:context.contract},async(args,calls)=>{
      // 结果字段直接作为参数；仍接受旧的{output:…}包装。
      const output=flat&&!(Object.keys(args).length===1&&args.output&&typeof args.output==='object')?args:args.output
      if(output===undefined)throw new TypeError('没有收到提交内容：请把结果字段直接作为工具参数提交')
      if(calls.length!==1)throw new TypeError('提交必须是当前动作唯一调用')
      if(!state.unitRead||action!=='generate'&&!state.candidateRead)throw new TypeError('提交前须读取完整单元资料以及最新候选')
      if(requireSourceCoverage&&(unit.source_spans||[]).some(span=>!covered(state.sourceRanges.filter(r=>r.source_revision_id===span.source_revision_id),span.start,span.end)))throw new TypeError('提交前必须读完当前分段正文')
      for(const ref of unit.read_refs||[]){const length=(await projects.documents.readArtifact(projectId,ref)).toString().length;if(!covered(state.fileRanges.filter(r=>r.ref===ref),0,length))throw new TypeError('提交前必须读完本单元正文：'+ref)}
      let value=action==='review'?validateReview(output):parseCandidate(stage,unit,output,action,context.contract)
      if(action==='review'){
        const provided=context.scriptInput?Object.fromEntries(Object.entries(context.scriptInput).filter(([key])=>!['current_script','current_shots','rules','review_feedback','scope','operation'].includes(key))):unit.material
        const matches=evidenceMatcher([JSON.parse(candidateText),provided,...longMemory.entries.filter(e=>state.memoryReadIds.has(e.id)).map(e=>e.content)])
        const invalid=value.issues.filter(issue=>!matches(issue.evidence))
        if(invalid.length){
          // 最后一次机会仍有个别引文不符：保留有原文依据的问题，其余转为建议，不让整份报告作废；全部不符仍拒绝。
          const last=traces.filter(trace=>trace.validation_error).length>=2
          if(!last||invalid.length===value.issues.length)throw new TypeError(`审核证据不是当前候选/单元中的实际原文：${invalid.map(issue=>`第${value.issues.indexOf(issue)+1}条（${issue.location}）“${issue.evidence.slice(0,60)}”`).join('；')}。evidence须复制一处连续原文，不加标签、外围引号、省略号或拼接引文，解释写入reason；时长、分集等数字问题复制对应字段，如"estimated_seconds":60，计算过程写入reason。此次提交无效，不代表候选通过；重新核对后，问题仍成立则修正证据重提，撤回问题则在suggestions说明位置和依据，不能仅为绕过校验改为passed。`)
          value={...value,issues:value.issues.filter(issue=>!invalid.includes(issue)),suggestions:[...value.suggestions,...invalid.map(issue=>`${issue.location}：${issue.reason} ${issue.suggestion}（引文未能与原文对上，未列为阻断问题）`)]}
        }
      }else value=(await validate(value))??value
      accepted=value;return {accepted:true}
    })
  }
  if(flat)registry[submit].required=context.contract.required||Object.keys(context.contract.properties)
  // 固定输入已含全部资料：只保留提交工具，以及有适用长期记忆时的记忆检索与读取。
  if(stage==='script_adaptation'||context.sourceIncluded&&!longMemory.entries.length){
    delete registry.search_memory
    delete registry.read_memory
  }
  if(context.sourceIncluded&&(action==='generate'||context.candidateIncluded))for(const name of ['remember','read_unit','read_context','search_context','search_source','read_source','read_file_json','read_file','read_candidate'])delete registry[name]
  if(unit.context_mode==='complete'&&unitMaterialIncluded&&!unit.read_refs?.length&&!unit.source_spans?.length&&(action==='generate'||context.candidateIncluded)){
    for(const name of ['read_unit','read_context','search_context','search_source','read_source','read_file_json','read_file','read_candidate'])delete registry[name]
  }
  const tools=Object.entries(registry).map(([name,{description,properties,required}])=>({type:'function',function:{name,description,parameters:{type:'object',properties,required,additionalProperties:false}}}))
  async function execute(assistant){
    if(!assistant.tool_calls?.length&&registry[submit]){
      const rescued=textSubmission(assistant.content)
      if(rescued)assistant={...assistant,content:'',tool_calls:[{id:'call_text_submission',type:'function',function:{name:submit,arguments:JSON.stringify(rescued)}}]}
    }
    const delta=[assistant];let validationError=null,delivered=0
    for(const call of assistant.tool_calls||[]){
      ctx.signal.throwIfAborted()
      let result
      const before=structuredClone(state),beforeRefs=new Set(readableRefs)
      try{
        let args
        try{args=JSON.parse(call.function.arguments||'{}')}catch(cause){throw new TypeError(malformedArguments(call.function.arguments,cause))}
        if(!args||Array.isArray(args)||typeof args!=='object')throw new TypeError('工具参数无效')
        // 模型通道无法解析工具参数时会原样转交：说明是格式问题，而不是让后面的内容校验报出无关错误。
        if(args.__unparsedToolInput){const {raw='',len}=args.__unparsedToolInput;let cause=null;if(!len||raw.length>=len)try{JSON.parse(raw)}catch(error){cause=error};throw new TypeError(malformedArguments(raw,cause))}
        const entry=registry[call.function.name]
        if(!entry)throw new TypeError('未知工具：'+call.function.name)
        args=coerceJsonStrings(args,{type:'object',properties:entry.properties})
        result=await entry.execute(args,assistant.tool_calls)
        if(JSON.stringify(result).length+delivered>32000)throw Object.assign(new TypeError('单轮读取预算32000字符已用尽，请下轮继续'),{code:'READ_BUDGET'})
      }catch(error){
        if(!(error instanceof TypeError)&&!(error instanceof SyntaxError))throw error
        Object.assign(state,before);readableRefs.clear();beforeRefs.forEach(ref=>readableRefs.add(ref))
        if(call.function.name===submit){accepted=null;validationError=error.message}
        result={error:error.message}
      }
      delivered+=JSON.stringify(result).length
      delta.push({role:'tool',tool_call_id:call.id,content:JSON.stringify(result)})
    }
    if(!assistant.tool_calls?.length)delta.push({role:'user',content:`本轮没有调用工具，直接文本不会写入短剧。${Object.keys(registry).length>1?'如需资料先调用读取工具；':''}请调用${submit}工具提交结果：结果JSON的字段直接作为该工具的参数，不要在正文里输出JSON或分析过程。`})
    return {output:accepted,validationError,delta,trace:{memory:state.memory,memory_read_ids:[...state.memoryReadIds],unit_read:state.unitRead,unit_paths:state.unitPaths,candidate_read:state.candidateRead,candidate_ranges:state.candidateRanges,source_ranges:state.sourceRanges,file_ranges:state.fileRanges}}
  }
  return {tools,execute}
}
