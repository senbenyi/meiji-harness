import {staleStages} from '../../drama_runtime/stale.js'
import {projectNodeStates} from '../../shared/production/production_stages.js'
import {projectStages} from '../../shared/production/production_stages.js'
function context(exec){const sessionId=exec?.agent?.session?.id;if(!sessionId)throw new Error('必须从短剧会话调用');return {sessionId,requestId:exec.callId,source:'conversation'}}
const output={schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]}
export class RunProductionTool{
 constructor(service){this.service=service;this.name='drama-run-stage';this.description='执行当前短剧一个制作阶段，等待真实任务结束。先读取drama-production-context检查上下游。原剧本→剧本改编（首次生成，有稿后按新需求默认修改最新稿，包括未过审稿；明确重做使用regenerate，unit_id指定章节，review仅审核）→文字分镜→素材准备→参考绑定→分片→提示词→视频→连续剪辑→最终分集导出。剧本审核不过会自动修订，仍不过保留最新稿及问题；用户补充需求应发起新任务，不使用resume_of改变原任务目标。素材/视频生成只产生候选，需用户检查选用并确认，不能冒充内容审核通过。resume_of仅续接同目标任务。';this.parameters={type:'object',additionalProperties:false,properties:{stage:{type:'string',enum:projectStages.filter(s=>s.id!=='project').map(s=>s.id)},instruction:{type:'string',description:'本次用户的执行要求。剧本改编时，提取本次用户要求及与之直接有关的会话背景；指代前文时补全有关要求，不带无关聊天、助手建议或长期记忆，不自行增加要求。续接且目标不变时省略。'},unit_id:{type:'string'},target_id:{type:'string'},resume_of:{type:'string'},regenerate:{type:'boolean',description:'用户明确要求重新生成时设置；旧稿仍作为参考，不限制整体重做。'},revise:{type:'boolean'},review:{type:'boolean'},use_existing:{type:'boolean'},timeline_id:{type:'string'},episode_seconds:{type:'number'}},required:['stage']};this.output=output}
 async execute({stage,...input},exec){
  const request=context(exec)
  if(stage==='script_adaptation'){
   const message=exec.agent.session.snapshotEvents?.().findLast(event=>event.type==='user/message'&&event.data?.source?.kind==='user')?.data
   request.userRequest=message?.content?.filter(block=>block.type==='text').map(block=>block.text).join('\n')||''
   if(!request.userRequest&&!input.resume_of)throw new TypeError('剧本改编需要当前会话的用户需求')
  }
  const result=await this.service.run(stage,input,request),detail=await this.service.wait(result.group_id);return JSON.stringify({group_id:result.group_id,status:detail.status,reason:detail.reason||'',step_count:detail.steps.length,steps:detail.steps.filter(s=>s.result?.accepted_ref||s.kind==='finish').slice(-10).map(s=>({id:s.id,kind:s.kind,result:s.result}))})
 }
}
export class ProductionContextTool{
 constructor(projects){this.projects=projects;this.name='drama-production-context';this.description='读取当前会话短剧的制作状态、索引或短剧内正文范围，单次最多16000字符。pointer定位JSON，ref读取资料文件，不自动注入整篇原稿。';this.parameters={type:'object',additionalProperties:false,properties:{pointer:{type:'string'},ref:{type:'string'},start:{type:'integer',minimum:0},end:{type:'integer',minimum:1}},required:[]};this.output=output}
 async execute({pointer='',ref,start=0,end=start+16000},exec){const p=await this.projects.context(context(exec).sessionId);if(ref)return JSON.stringify({body:await this.projects.documents.readArtifact(p.basic_info.id,ref,{start,end})});if(!pointer)return JSON.stringify({project_id:p.basic_info.id,name:p.basic_info.name,stages:projectNodeStates(p),stale_steps:staleView(p),counts:{chapters:p.source_analysis.chapters.length,script_episodes:p.script_adaptation.data.episodes.length,shots:p.shot_design.shots.length,clips:p.clip_arrangement.clips.length,videos:p.videos.length},paths:Object.keys(p).map(k=>'/'+k),memory:{project:await this.projects.memories.read('project',{limit:5},context(exec)),engineering:await this.projects.memories.read('engineering',{limit:5},context(exec))}});if(!pointer.startsWith('/'))throw new TypeError('需使用JSON Pointer');let value=p;for(const key of pointer.slice(1).split('/').map(p=>p.replaceAll('~1','/').replaceAll('~0','~'))){if(!value||!Object.hasOwn(value,key))throw new TypeError('路径不存在');value=value[key]}if(typeof value==='string'&&/^\/source_analysis\/chapters\/\d+\/body$/.test(pointer)){if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end-start>16000)throw new TypeError('正文分页最多16000字符');return JSON.stringify({body:value.slice(start,end),characters:value.length,start,end:Math.min(end,value.length)})}const text=JSON.stringify(value);if(text.length>16000)throw new TypeError('资料过大，请选择更小Pointer');return text}
}
export class EditProductionTool{
 constructor(projects){this.projects=projects;this.name='drama-edit-product';this.description='按用户要求编辑一个制作步骤产物，携带读取到的expected_revision；可在*_ref处用{"$text":"正文","$format":"txt"}创建不可变正文。保存后待核对，不伪造审核/媒体生成或导出。只操作当前短剧，不改根状态。';this.parameters={type:'object',additionalProperties:false,properties:{stage:{type:'string',enum:projectStages.filter(s=>s.id!=='project').map(s=>s.id)},expected_revision:{type:'integer',minimum:0},value:{anyOf:[{type:'object'},{type:'array',items:{type:'object'}}]}},required:['stage','expected_revision','value']};this.output=output}
 async execute(args,exec){const result=await this.projects.edit({kind:'product',...args},context(exec));return JSON.stringify({saved:true,group_id:result.group_id,document_revision:result.project.document_revision,status:result.project.node_states[args.stage].status})}
}

const stageTitle=id=>projectStages.find(row=>row.id===id)?.title||id
/** 过期清单：哪一集的哪一步因为什么上级变化而过期。 */
function staleView(p){const episodes=p.script_adaptation.data.episodes;return p.stale_steps.map(row=>({episode_id:row.episode_id,episode_number:row.episode_id?episodes.findIndex(episode=>episode.id===row.episode_id)+1:null,stage:row.stage,stage_title:stageTitle(row.stage),reason:row.reason}))}
export class ClearStaleTool{
 constructor(projects){this.projects=projects;this.name='drama-clear-stale';this.description='取消某一集某个步骤的过期标记，表示经评估它不受上级修改影响、内容仍然有效。只能在用户确认了你列出的处理计划之后调用，并在reason写明不受影响的理由；拿不准时不要调用，改为按意见修改或重做该步骤。episode_id省略表示全片步骤（剪辑、导出）。';this.parameters={type:'object',additionalProperties:false,properties:{stage:{type:'string',enum:staleStages},episode_id:{type:'string'},reason:{type:'string',minLength:1}},required:['stage','reason']};this.output=output}
 async execute({stage,episode_id,reason},exec){const result=await this.projects.edit({kind:'clear_stale',stage,episode_id:episode_id??null,reason},context(exec));return JSON.stringify({cleared:true,remaining:staleView(result.project)})}
}
