import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {cp,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {ProjectWorkspaceService} from '../src/drama_runtime/drama_workspace_service.js'
import {createRecordService} from '../src/records/service.js'
import {ProductionService} from '../src/node_box/shared/production/service.js'
import {boxReport} from '../src/main_agent/session/box_report.js'
import {displayContext} from '../src/main_agent/session/task_display_context.js'
import {fixture,defaultAuthor,call,reply} from './helpers/production-fixture.js'

const projectFile=f=>join(f.projects.documents.directory(f.created.project_id),'project.json')
const detailOf=(f,groupId)=>f.projects.records.tasks.detail(f.projects.records.scope,groupId)
async function retry(f,groupId,action,requestId=randomUUID()){
 const response=await fetch(`${f.api}/production-tasks/${groupId}/retry?session_id=${f.context.sessionId}`,{method:'POST',headers:{'content-type':'application/json','x-drama-request':'1'},body:JSON.stringify({action,request_id:requestId})})
 return {status:response.status,body:await response.json()}
}
/** 剧本审核一直不通过，直到reject.on关闭。 */
async function rejectedScript(t){
 const reject={on:true},actions=[]
 const f=await fixture(t,{author:async(body,env)=>{
  const catalog=JSON.parse(body.messages[1].content);if(catalog.stage==='script_adaptation')actions.push(catalog.action)
  const response=await defaultAuthor(body,env)
  if(catalog.stage==='script_adaptation'&&catalog.action==='review'&&reject.on&&response.tool_calls[0].function.name==='submit_review')return reply([call('submit_review',{output:{status:'content_issue',issues:[{location:'第1集',evidence:'张飞',reason:'冲突不足',suggestion:'加强冲突'}],suggestions:[]}})])
  return response
 }})
 await f.run('source_analysis')
 const started=await f.production.run('script_adaptation',{regenerate:true,instruction:'保留对峙'},{...f.context,requestId:randomUUID()}),detail=await f.production.wait(started.group_id)
 assert.equal(detail.status,'rejected',detail.reason)
 return {f,reject,actions,groupId:started.group_id,detail}
}

test('片库跳过已删除或旧格式的短剧，已删除短剧的会话按未绑定打开',async t=>{
 const f=await fixture(t),good=await f.projects.create({name:'正常短剧'},{sessionId:'other',requestId:'second'})
 const names=async()=>{const response=await fetch(`${f.api}/assets`);return response.ok?(await response.json()).projects.map(row=>row.name):null}
 assert.equal((await f.projects.listProjects()).length,2)
 await writeFile(projectFile(f),JSON.stringify({schema_version:3}))
 assert.deepEqual((await f.projects.listProjects()).map(row=>row.id),[good.project_id])
 await rm(projectFile(f))
 assert.deepEqual((await f.projects.listProjects()).map(row=>row.id),[good.project_id])
 assert.deepEqual(await f.projects.snapshot(f.context.sessionId),{project:null})
 const listed=await names();if(listed)assert.deepEqual(listed,['正常短剧'])
})

test('启动时旧格式短剧只被跳过，不产生未处理异常，服务仍可用',async t=>{
 const f=await fixture(t);await f.run('source_analysis')
 const saved=JSON.parse(await readFile(projectFile(f),'utf8'));delete saved.script_adaptation
 await writeFile(projectFile(f),JSON.stringify(saved))
 const unhandled=[],listen=error=>unhandled.push(error);process.on('unhandledRejection',listen);t.after(()=>process.off('unhandledRejection',listen))
 // 用同一份数据的副本重建服务，等同于界面重启。
 const root=await mkdtemp(join(tmpdir(),'drama-restart-'));await cp(f.root,root,{recursive:true})
 const projects=new ProjectWorkspaceService({root,records:createRecordService(root),workspaceController:{create:async()=>({workspace:{workspaceId:randomUUID()}}),rename:async()=>{}},sessionController:{create:async({sessionId})=>({sessionId})}})
 t.after(async()=>{await projects.dispose();await rm(root,{recursive:true,force:true})})
 const restarted=new ProductionService({projects,models:f.models})
 await restarted.ready;assert.deepEqual(await restarted.resumed,[])
 await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(unhandled,[])
 const good=await projects.create({name:'正常短剧',original_script:'第一集\n张飞走进营帐。'},{sessionId:'other',requestId:'second'})
 const started=await restarted.run('source_analysis',{},{sessionId:good.session_id,projectId:good.project_id,requestId:randomUUID()})
 assert.equal((await restarted.wait(started.group_id)).status,'completed')
})

test('审核未通过的卡片提供继续修改；继续沿用原候选稿和审核意见从修改开始',async t=>{
 const {f,reject,actions,groupId,detail}=await rejectedScript(t),context=displayContext(detail,detail.tasks[0])
 assert.equal(context.requires_user_decision,true);assert.equal(context.can_continue,true)
 reject.on=false;actions.length=0
 const requestId=randomUUID(),first=await retry(f,groupId,'continue',requestId);assert.equal(first.status,202,first.body.message)
 assert.equal((await retry(f,groupId,'continue',requestId)).body.group_id,first.body.group_id,'同一请求不重复提交')
 const done=await f.production.wait(first.body.group_id)
 assert.equal(done.status,'completed',done.reason)
 assert.equal(done.tasks[0].metadata.options.resume_of,groupId);assert.equal(done.tasks[0].metadata.instruction,'保留对峙')
 assert.equal(actions[0],'revise');assert.ok(!actions.includes('generate'))
})

test('重新生成按最初任务的范围和意见重做，续接过的任务同样适用',async t=>{
 const {f,reject,actions,groupId}=await rejectedScript(t)
 const again=await retry(f,groupId,'continue');assert.equal(again.status,202,again.body.message)
 assert.equal((await f.production.wait(again.body.group_id)).status,'rejected')
 reject.on=false;actions.length=0
 const result=await retry(f,again.body.group_id,'regenerate');assert.equal(result.status,202,result.body.message)
 const done=await f.production.wait(result.body.group_id)
 assert.equal(done.status,'completed',done.reason);assert.equal(actions[0],'generate')
 assert.deepEqual(done.tasks[0].metadata.options,{regenerate:true,instruction:'保留对峙'})
})

test('素材任务重试只补缺少的图片；已完成、人工编辑和其他短剧的任务不能重试',async t=>{
 const f=await fixture(t);for(const stage of ['source_analysis','script_adaptation','shot_design'])await f.run(stage)
 const original=f.models.generateImage;f.models.generateImage=async()=>{throw new Error('模拟出图失败')}
 const started=await f.production.run('asset_preparation',{},{...f.context,requestId:randomUUID()}),failed=await f.production.wait(started.group_id)
 assert.equal(failed.status,'failed');assert.equal(boxReport(failed).requires_user_decision,true)
 f.models.generateImage=original
 const result=await retry(f,started.group_id,'regenerate');assert.equal(result.status,202,result.body.message)
 const done=await f.production.wait(result.body.group_id);assert.equal(done.status,'completed',done.reason)
 assert.equal(detailOf(f,result.body.group_id).tasks[0].metadata.options.regenerate,undefined)
 assert.match((await retry(f,result.body.group_id,'regenerate')).body.message,/只有失败或审核未通过/)
 assert.match((await retry(f,f.created.group_id,'regenerate')).body.message,/不支持重试/)
 assert.match((await retry(f,started.group_id,'other')).body.message,/重试方式无效/)
 const other=await f.projects.create({name:'其他短剧'},{sessionId:'other',requestId:'second'})
 await assert.rejects(f.production.retry(started.group_id,'regenerate',{sessionId:other.session_id,requestId:randomUUID()}),/不属于当前短剧/)
})
