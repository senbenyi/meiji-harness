import {executionActivities} from '../../../shared/agent/execution_activity.js'
import {modelClient} from '@agent-modules/http-client'
import {buildAgentContext} from './agent_context.js'
import {createAgentTools} from './agent_tools.js'
import {modelLimits} from '../../../settings/model-settings.js'

const wide=/[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/g
/** 保守估算token：中日韩及全角字符按1.1计，其余按每3字符1个。 */
export const estimateTokens=text=>{const cjk=(text.match(wide)||[]).length;return Math.ceil(cjk*1.1+(text.length-cjk)/3)}

/** 一次Step请求模型并执行工具，保存真实消息；业务阶段推进交给text_executor。 */
export async function modelTurn({ctx,projects,models,unit,unitRef,snapshot,snapshotRef,stage,action,candidateRef,issues=[],requireSourceCoverage=false,validate,client=modelClient}){
  ctx.signal.throwIfAborted()
  const config=await models.read(),limits=modelLimits('text',config.text.model)
  const input={ctx,projects,unit,unitRef,snapshot,snapshotRef,stage,action,candidateRef,issues,requireSourceCoverage,validate,limits}
  const context=await buildAgentContext(input),{projectId,phase,traces,messages}=context
  const tools=createAgentTools({...input,context})
  if(limits){
    const estimated=estimateTokens(JSON.stringify(messages)+JSON.stringify(tools.tools)),available=limits.contextWindow-limits.maxOutputTokens
    if(estimated>available)throw Object.assign(new TypeError(`模型输入约${estimated}token，超过所选模型可用输入上限${available}token（上下文${limits.contextWindow}，预留输出${limits.maxOutputTokens}），请缩短原剧本或改为分集修改，也可切换上下文更大的模型`),{code:'MODEL_INPUT_LIMIT'})
  }
  const promptRef=await projects.documents.writeArtifact(projectId,JSON.stringify(messages),{extension:'json'})
  ctx.recordPrompt({model:config.text.model,messages:[{role:'user',content:JSON.stringify({messages_ref:promptRef})}],input:{unit_ref:unitRef,snapshot_ref:snapshotRef||ctx.task.metadata.snapshot_ref,messages_ref:promptRef,action,stage}})
  const record=async(transfer,options)=>{
    transfer.title=`${stage} · ${action}`
    try{transfer.id=ctx.recordHttp(transfer,options)||transfer.id}catch(error){if(error.code!=='STEP_CLOSED')throw error}
    await projects.records.http.record(transfer,options)
  }
  // 只剩提交工具时要求必须调用，避免模型先回文本造成空转。
  const toolChoice=tools.tools.length===1&&/^submit_/.test(tools.tools[0].function.name)?'required':'auto'
  const assistant=await client.turn({baseUrl:config.baseUrl,apiKey:config.apiKey,model:config.text.model,messages,tools:tools.tools,toolChoice,signal:ctx.signal,requestId:ctx.step.id,record})
  ctx.signal.throwIfAborted()
  const outputText=JSON.stringify(assistant),outputTokens=estimateTokens(outputText)
  if(limits?outputTokens>limits.maxOutputTokens:outputText.length>160000)throw Object.assign(new TypeError(limits?`模型单轮输出约${outputTokens}token，超过所选模型单次输出上限${limits.maxOutputTokens}token，请精简剧本或改为分集修改后重试`:'模型单轮输出超过160000字符，请精简剧本或改为分集修改后重试'),{code:'MODEL_OUTPUT_LIMIT'})
  const {output,validationError,delta,trace:state}=await tools.execute(assistant)
  // 以执行后的助手消息为准：正文中的完整结果JSON已被当作一次提交，不算空转。
  const noToolCalls=!delta[0].tool_calls?.length
  const trace={phase,action,...state,messages:delta,validation_error:validationError,no_tool_calls:noToolCalls}
  const traceRef=await projects.documents.writeArtifact(projectId,JSON.stringify(trace),{extension:'json'})
  let idleTurns=noToolCalls?1:0
  if(noToolCalls)for(const previous of [...traces].reverse()){if(!previous.no_tool_calls)break;idleTurns++}
  if(idleTurns>=3)throw Object.assign(new TypeError('模型连续3轮未调用工具或提交结果，已停止无效重试'),{code:'INVALID_MODEL_OUTPUT'})
  if(validationError&&traces.filter(t=>t.validation_error).length>=2)throw Object.assign(new TypeError(`输出/工具修复次数已用尽：${validationError}`),{code:'INVALID_MODEL_OUTPUT'})
  return {output,trace:{phase,file_ref:traceRef,activities:executionActivities(trace)},pending:!output,budget:context.budget}
}
