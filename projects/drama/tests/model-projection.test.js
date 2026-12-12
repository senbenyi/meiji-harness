import test from 'node:test'
import assert from 'node:assert/strict'
import {projectDocumentSchema,createProjectDocument} from '../src/drama_runtime/drama_document.js'
import {writableSchema,nodeDataFormats,projectBusinessView,targetScope} from '../src/drama_runtime/model_projection.js'
import {outputContract,parseCandidate,validateReview} from '../src/node_box/shared/agent/contracts.js'
import {freezeTaskBasis} from '../src/node_box/shared/agent/task_basis.js'

test('可写投影继承类型枚举与必填，排除程序字段且不修改原Schema',()=>{
 const source={type:'object',properties:{id:{type:'string',readOnly:true},content:{type:'string',enum:['有效'],minLength:1,'x-model':{name:'body'}},rows:{type:'array',items:{type:'object',properties:{version:{type:'integer',readOnly:true},title:{type:'string'}},required:['version','title'],additionalProperties:false}}},required:['id','content','rows'],additionalProperties:false}
 const before=structuredClone(source),result=writableSchema(source)
 assert.deepEqual(source,before);assert.deepEqual(result.required,['body','rows']);assert.equal(result.properties.id,undefined)
 assert.deepEqual(result.properties.body,{type:'string',enum:['有效'],minLength:1})
 assert.deepEqual(result.properties.rows.items.required,['title']);assert.equal(result.properties.rows.items.properties.version,undefined)
 assert.equal(projectDocumentSchema.properties.basic_info.properties.id.readOnly,undefined)
 assert.equal(projectDocumentSchema.properties.basic_info.properties.id['x-model'],undefined)
})

test('节点数据严格限制目标字段，拒绝整个项目、状态与伪造稳定ID',()=>{
 const valid={title:'剧本',episodes:[{title:'集',scenes:[{location:'营帐',time:'日',interior_exterior:'内景',estimated_seconds:60,body:'实际正文'}]}]}
 assert.deepEqual(parseCandidate('script_adaptation',{},valid),valid)
 for(const output of [{...valid,state:{status:'confirmed'}},{...valid,shot_design:{shots:[]}}, {...valid,episodes:[{...valid.episodes[0],id:'forged'}]},createProjectDocument({id:'p',name:'项目'})])assert.throws(()=>parseCandidate('script_adaptation',{},output))
 assert.throws(()=>validateReview(valid));assert.deepEqual(validateReview({status:'passed',issues:[],suggestions:[]}).status,'passed')
 const episode=outputContract('script_adaptation',{episode_id:'ch'},'revise')
 assert.deepEqual(episode.required,['title','scenes']);assert.equal(episode.properties.id,undefined)
 assert.deepEqual(episode.properties.scenes.items.required,['location','time','interior_exterior','estimated_seconds','body']);assert.deepEqual(episode.properties.scenes.items.properties.interior_exterior.enum,['内景','外景'])
 assert.throws(()=>parseCandidate('script_adaptation',{},{...valid,episodes:[{title:'集',scenes:[{...valid.episodes[0].scenes[0],interior_exterior:'内'}]}]}))
 assert.throws(()=>parseCandidate('script_adaptation',{},{...valid,episodes:[{title:'集',scenes:[{...valid.episodes[0].scenes[0],scene_number:1}]}]}))
 assert.deepEqual(targetScope('script_adaptation',{episode_id:'ch'},'revise').episode_id,'ch')
 assert.deepEqual(targetScope('script_adaptation',{},'review').write_paths,[])
})

test('冻结项目业务视图完整保留业务字段和文件引用，不暴露任务检查点且不修改原项目',()=>{
 const p=createProjectDocument({id:'p',name:'快照'}),before=structuredClone(p)
 p.script_adaptation.state.checkpoint={task_id:'secret-author-task'}
 const view=projectBusinessView(p)
 for(const key of Object.keys(p).filter(k=>k!=='node_states'&&k!=='script_adaptation'&&k!=='image_basis'&&k!=='asset_references'&&k!=='asset_retention'&&k!=='episode_assets'&&k!=='stale_steps'))assert.deepEqual(view[key],p[key])
 assert.equal(view.image_basis,undefined);assert.equal(view.asset_retention,undefined)
 assert.equal(view.node_states,undefined);assert.equal(view.script_adaptation.state,undefined)
 view.basic_info.name='模型局部对象';assert.deepEqual(p.basic_info,before.basic_info)
 assert.equal(p.script_adaptation.state.checkpoint.task_id,'secret-author-task')
})

test('正文和提示词由文件内容Schema派生，分镜名称关系与程序字段隔离',async()=>{
 const script=outputContract('script_adaptation',{}),shot=outputContract('shot_design',{}),prompt=outputContract('video_prompt',{})
 assert.equal(script.properties.episodes.items.properties.scenes.items.properties.body.type,'string')
 assert.equal(shot.properties.shots.items.properties.scene.oneOf[0].type,'string')
 assert.equal(shot.properties.shots.items.properties.characters.items.properties.name.type,'string')
 assert.equal(shot.properties.shots.items.properties.beats.items.properties.dialogues.items.properties.speaker.type,'string')
 assert.doesNotMatch(JSON.stringify(shot),/"(?:id|image_ids|selected_image_id|revision|script_revision|reference_audio_ref)"/)
 assert.deepEqual(prompt.properties.prompt.oneOf.map(s=>s.required),projectDocumentSchema.properties.video_prompt.properties.items.items.properties.prompt_ref['x-content-schema'].oneOf.map(s=>s.required))
 const frozen=await freezeTaskBasis('video_prompt');assert.deepEqual(frozen.target.path,['video_prompt','items','*','prompt_ref'])
 assert.equal(targetScope('video_prompt',{clip_id:'clip_1'},'generate',frozen.target).clip_id,'clip_1')
 assert.equal(nodeDataFormats('asset_preparation').generate.type,'image');assert.equal(nodeDataFormats('video_render').generate.type,'video')
})
