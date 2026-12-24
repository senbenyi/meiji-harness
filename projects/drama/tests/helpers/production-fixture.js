import {promptContext} from '../../src/node_box/video_prompt/runtime/context.js'
import assert from 'node:assert/strict'
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:http'
import {ProjectWorkspaceService} from '../../src/drama_runtime/drama_workspace_service.js'
import {createRecordService} from '../../src/records/service.js'
import {createModelSettings} from '../../src/settings/model-settings.js'
import {ProductionService} from '../../src/node_box/shared/production/service.js'
import {createProjectHttpHandler} from '../../src/harness_server/project_routes.js'
import {command,probeBytes} from '../../src/shared/media/media.js'
import {sourceChapters,sourcePages,assertCoverage} from '../../src/shared/text/source.js'
import {arrangeClips} from '../../src/node_box/clip_arrangement/runtime/pipeline.js'
export const call=(name,args={})=>({id:'call_'+randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}})
export const reply=calls=>({role:'assistant',content:null,tool_calls:calls})
export async function fixture(t,{script='第一集 营帐\n张飞走进营帐。\n第二集 对峙\n张飞说：“来战！”',author,previewHtml}={}){
 const root=await mkdtemp(join(tmpdir(),'drama-complete-')),records=createRecordService(root)
 let service,projects,production,origin;const calls=[],requests=[]
 const image=join(root,'fixture.png'),video=join(root,'fixture.mp4')
 await command('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=64x64','-frames:v','1','-y',image])
 await command('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=64x64:r=10','-f','lavfi','-i','sine=frequency=240:sample_rate=48000','-t','4','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-y',video])
 const png=await readFile(image),mp4=await readFile(video)
 const server=createServer(async(req,res)=>{try{
   if(req.url==='/video.mp4'){res.writeHead(200,{'content-type':'video/mp4'});return res.end(mp4)}
   req.url=req.url.replace(/^\/v1/,'')
   const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString());requests.push({path:req.url,body});res.setHeader('content-type','application/json')
   if(req.url==='/chat/completions'){
     const message=await (author||defaultAuthor)(body,{projects,production,calls});return res.end(JSON.stringify({choices:[{finish_reason:'tool_calls',message}]}))
   }
   if(req.url==='/images/generations')return res.end(JSON.stringify({data:[{b64_json:png.toString('base64')}]}))
   if(['/videos/generations','/videos/seedance'].includes(req.url))return res.end(JSON.stringify({status:'succeeded',task_id:'remote_'+randomUUID(),url:origin+'/video.mp4'}))
   res.writeHead(404);res.end('{}')
 }catch(error){res.writeHead(500);res.end(JSON.stringify({error:{message:error.stack}}))}})
 await new Promise(r=>server.listen(0,'127.0.0.1',r));origin=`http://127.0.0.1:${server.address().port}`
 const models=createModelSettings(root,{baseUrl:origin+'/v1'})
 projects=new ProjectWorkspaceService({root,records,workspaceController:{create:async()=>({workspace:{workspaceId:randomUUID()}}),rename:async()=>{}},sessionController:{create:async({sessionId})=>({sessionId})}})
 production=new ProductionService({projects,models});const created=await projects.create({name:'全流程测试',original_script:script},{sessionId:'source',requestId:'create'})
 await projects.documents.mutate(created.project_id,p=>{p.asset_library.characters=[{id:'fixture_zhang',name:'张飞',description:'魁梧勇猛',image_ids:[],selected_image_id:null,voice_profile:{description:'低沉浑厚的成熟男声',reference_audio_ref:null,revision:0}}];p.asset_library.scenes=[{id:'fixture_tent',name:'营帐',description:'营帐内部',image_ids:[],selected_image_id:null,layout:'',entrances:'',landmarks:''}];p.node_states.asset_design.status='confirmed';return p})
 const context={sessionId:created.session_id,projectId:created.project_id},handler=createProjectHttpHandler(projects,{authorize:()=>null,models}),api=createServer((req,res)=>{if(previewHtml&&req.url.startsWith('/preview')){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});return res.end(previewHtml)}return handler(req,res)});await new Promise(r=>api.listen(0,'127.0.0.1',r))
 t.after(async()=>{await projects.dispose();await handler.dispose();await new Promise(r=>api.close(r));await new Promise(r=>server.close(r));await rm(root,{recursive:true,force:true})})
 const project=()=>projects.documents.read(created.project_id)
 const run=async(stage,input={})=>{const started=await production.run(stage,input,{...context,requestId:randomUUID()}),detail=await production.wait(started.group_id);assert.equal(detail.status,'completed',`${stage}: ${detail.reason}`);return detail}
 const edit=async command=>projects.edit(command,{...context,requestId:randomUUID()})
 return {root,projects,production,models,created,context,project,run,edit,calls,requests,png,mp4,api:`http://127.0.0.1:${api.address().port}/api/drama`}
}
/** 剧本整稿生成提交episodes，整稿修改提交episode_updates；测试用它取到提交里的集对象。 */
export const submittedEpisodes=output=>output.episodes||output.episode_updates.map(row=>row.episode)
export async function defaultAuthor(body,{projects,calls}){
 const catalog=JSON.parse(body.messages[1].content),{stage,action,unit}=catalog;calls.push({stage,action,unit:unit.id,messages:body.messages,tools:(body.tools||[]).map(tool=>tool.function.name)})
 const previous=body.messages.flatMap(m=>m.tool_calls||[])
 if(!previous.some(c=>['read_source','read_file','read_candidate','read_unit'].includes(c.function.name))){
   const complete=Boolean(catalog.input),reads=complete||catalog.unit_material_included?[]:[call('read_unit')]
   if(!complete){
    for(const range of unit.source_spans||[])for(let start=range.start;start<range.end;start+=16000)reads.push(call('read_source',{start,end:Math.min(start+16000,range.end)}))
    for(const ref of unit.read_refs||[])reads.push(call('read_file',{ref,start:0,end:16000}))
   }
   if(action!=='generate'&&!complete&&!catalog.candidate_included)for(let start=0;start<catalog.candidate_characters;start+=16000)reads.push(call('read_candidate',{start,end:Math.min(start+16000,catalog.candidate_characters)}))
   if(reads.length)return reply(reads)
 }
 const missed=body.messages.filter(m=>m.role==='tool'&&JSON.parse(m.content).error?.includes('读取预算')).map(m=>previous.find(c=>c.id===m.tool_call_id)).filter(c=>!body.messages.some(m=>m.role==='tool'&&previous.find(x=>x.id===m.tool_call_id)?.function.arguments===c.function.arguments&&previous.find(x=>x.id===m.tool_call_id)?.function.name===c.function.name&&!JSON.parse(m.content).error));if(missed.length)return reply(missed.map(c=>call(c.function.name,JSON.parse(c.function.arguments))))
 if(action==='review')return reply([call('submit_review',{output:{status:'passed',issues:[],suggestions:[]}})])
 if(stage==='shot_design'&&action==='revise')return reply([call('submit_candidate',{output:{assets:{characters:[],clothing:[],props:[],scenes:[],character_looks:[]},shot_updates:[],shot_additions:[],shot_removals:[],shot_order:[]}})])
 const p=['script_adaptation','shot_design'].includes(stage)||catalog.input?catalog.input:JSON.parse((await projects.documents.readArtifact(catalog.project_id,catalog.materials.snapshot_ref)).toString())
 let output
 if(stage==='script_adaptation'){
  const episode={title:'营帐',scenes:[{location:'营帐',time:'日',interior_exterior:'内景',estimated_seconds:60,body:'张飞走进营帐，直视对方，说：“来战！”\n对方握紧兵器，张飞停步。\n（完）'}]}
  output=unit.episode_id?episode:action==='revise'?{title:'营帐对峙',episode_updates:[{episode_number:1,episode}],episode_additions:[],episode_removals:[],episode_order:[]}:{title:'营帐对峙',episodes:[episode]}
 }
 if(stage==='asset_design')output={assets:{characters:[{name:'张飞',description:'魁梧勇猛',voice_description:'低沉浑厚的成熟男声'}],clothing:[],props:[],scenes:[{name:'营帐',description:'营帐内部',layout:'',entrances:'',landmarks:''}],character_looks:[]}}
 if(stage==='shot_design'){
  const character=p.assets.characters.find(c=>c.name==='张飞'),scene=p.assets.scenes.find(s=>s.name==='营帐')
  output={assets:{characters:[],clothing:[{name:'战袍',description:'深色战袍',group:''}],props:[],scenes:[],character_looks:[{name:'张飞战袍定妆',description:'张飞穿深色战袍',character:character.name,props:[],costume:'深色战袍'}]},shots:[{scene:scene.name,area:'',background:'',lighting:'',camera_side:'',extras:'',characters:[{name:character.name,look:'张飞战袍定妆',presence:'on_screen',position:'',facing:'',opening_state:'帐中站立',ending_state:''}],props:[],beats:[{duration_seconds:4,action:'张飞直视对方',shot_size:'',camera:'固定中景',camera_movement:'',composition:'',scene_changes:'',effects:'',dialogues:[{speaker:character.name,text:'来战！',delivery:{emotion:'愤怒',volume:'高',pace:'短促',breath:'有力'}}],soundscape:'营帐内轻微风声',music:''}]}]}
 }
 if(stage==='shot_design')output.shots.push(structuredClone(output.shots[0]))
 if(stage==='video_prompt')output=catalog.input?{prompts:catalog.input.clips.map(clip=>({clip_number:clip.clip_number,prompt:mockClipDraft(clip)}))}:{prompt:mockPrompt(promptContext(p,p.clip_arrangement.clips.find(c=>c.id===unit.clip_id)))}
 return reply([call('submit_candidate',{output})])
}

export function mockPrompt(unit){
 const m=unit.material,body='Cinematic natural light.\n[Shot 1] A warrior stands in the tent. '+m.dialogues.map(line=>{const speaker=m.speakers.find(row=>row.character_id===line.speaker_id);return `${speaker.subject?speaker.subject+' ':''}${speaker.label} says in a deep, forceful voice: <d>[Chinese] ${line.text}</d>`}).join(' ')
 const sound={overall_soundscape:'Quiet wind against canvas.',non_diegetic_music:'N/A'}
 if(unit.mode!=='reference')return {integrated_multimodal_description:body,...sound}
 return {subject_definitions:[...m.subjects.map(subject=>`${subject.label} is the visual subject shown in ${subject.pictures.join(' and ')}.`),...m.audio.map(audio=>`${audio.label} provides the voice for ${audio.subject||'the warrior'} ${audio.speaker}.`)].join('\n'),summary:`[reference generation${m.audio.length?' + audio reference':''}] A warrior challenges his opponent.`,retention_analysis:[...m.subjects.map(subject=>`${subject.label} (appears in [Shot 1]): fully_preserved - appearance and setting.`),...m.audio.map(audio=>`${audio.label}: reference - vocal identity.`)].join('\n'),detailed_description:body,...sound}
}

/** 模型只写画面：按beat_plan一个节拍写一句。 */
export function mockClipDraft(clip){return {beats:clip.beat_plan.map(row=>`${clip.mode==='reference'&&clip.subjects[0]?clip.subjects[0].label+' ':''}A warrior stands in the tent. ${row.action}`)}}

/** 按整集固定输入中的一个分片写出符合H3结构的提示词。 */
export function mockClipPrompt(clip){
 const body='Cinematic natural light.\n[Shot 1] A warrior stands in the tent. '+clip.dialogue_bindings.map(row=>`${row.subject?row.subject+' ':''}${row.speaker} says in a deep, forceful voice: ${row.dialogue}`).join(' ')
 const sound={overall_soundscape:'Quiet wind against canvas.',non_diegetic_music:'N/A'}
 if(clip.mode!=='reference')return {integrated_multimodal_description:body,...sound}
 return {subject_definitions:[...clip.subjects.map(subject=>`${subject.label} is the visual subject shown in ${subject.pictures.join(' and ')}.`),...clip.audio.map(audio=>`${audio.label} provides the voice for ${audio.subject||'the warrior'} ${audio.speaker}.`)].join('\n'),summary:`[reference generation${clip.audio.length?' + audio reference':''}] A warrior challenges his opponent.`,retention_analysis:[...clip.subjects.map(subject=>`${subject.label} (appears in [Shot 1]): fully_preserved - appearance and setting.`),...clip.audio.map(audio=>`${audio.label}: reference - vocal identity.`)].join('\n'),detailed_description:body,...sound}
}
