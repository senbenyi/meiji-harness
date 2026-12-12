import {projectNodeStates} from '../src/shared/production/production_stages.js'
import {stageProduct} from '../src/shared/production/production_stages.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createProjectDocument,assertProjectDocument,editProjectProduct,projectStages,projectDocumentSchema} from '../src/drama_runtime/drama_document.js'

const empty=()=>createProjectDocument({id:'p_001',name:'完整制作短剧'})
function populated(){
 const p=empty()
 p.source={current_revision_id:'src_001',revisions:[{id:'src_001',file_ref:'sources/src_001.txt',original_name:'原稿.txt',character_count:100}]}
 p.source_analysis={source_revision_id:'src_001',chapters:[{id:'episode_001',sequence:1,title:'第一集',summary:'原著事实',body:'x'.repeat(100)}],coverage_ref:null}
 p.script_adaptation.data={title:'对峙',episodes:[{id:'episode_one',title:'开场',scenes:[{scene_number:1,location:'营帐',time:'日',interior_exterior:'内景',estimated_seconds:60,body:'artifacts/script.txt'}]}]}
 const asset=(id,name,image)=>({id,name,description:name,image_ids:[image],selected_image_id:image})
 p.asset_library={characters:[{...asset('char_001','张飞','img_face'),voice_profile:{description:'低沉浑厚',reference_audio_ref:null,revision:1}}],clothing:[{...asset('clothing_001','战袍','img_clothing'),group_key:''}],props:[asset('prop_001','蛇矛','img_prop')],scenes:[{...asset('scene_001','战场','img_scene'),layout:'开阔',entrances:'东侧入口',landmarks:'大旗'}],character_looks:[{...asset('look_001','持矛造型','img_look'),character_id:'char_001',clothing_ids:['clothing_001'],prop_ids:['prop_001'],hair_and_makeup:'束发'}]}
 p.shot_design={shots:[{id:'shot_001',episode_id:'episode_one',sequence:1,revision:1,script_revision:1,scene_id:'scene_001',area:'',background:'',lighting:'',camera_side:'',extras:'',characters:[{character_id:'char_001',look_id:'look_001',presence:'on_screen',position:'',facing:'',opening_state:'站立',ending_state:''}],props:[{prop_id:'prop_001',holder_character_id:'char_001',opening_state:'右手持矛'}],reference_images:[{image_id:'img_look',role:'人物定妆'},{image_id:'img_scene',role:'场景布局'}],beats:[{id:'beat_001',duration_seconds:5,action:'举矛',shot_size:'',camera:'固定全景',camera_movement:'',composition:'',scene_changes:'',effects:'',dialogues:[{id:'dialogue_001',speaker_id:'char_001',text:'来战！',delivery:{emotion:'愤怒',volume:'高',pace:'短促',breath:'有力'}}],soundscape:'风声',music:''}]}]}
 p.clip_arrangement={clips:[{id:'clip_001',sequence:1,duration_seconds:5,sources:[{shot_id:'shot_001',beat_ids:['beat_001']}],mode:'reference',first_image_id:null,last_image_id:null}]}
 p.video_prompt={items:[{id:'prompt_001',clip_id:'clip_001',mode:'reference',revision:1,prompt_ref:'generation/prompt_001.txt',reference_images:[{image_id:'img_look',role:'人物定妆'}],voice_references:[]}]}
 p.videos=[{id:'take_001',clip_id:'clip_001',mode:'reference',prompt_id:'prompt_001',prompt_revision:1,file_ref:'media/take_001.mp4',duration_seconds:5,input_snapshot_ref:'artifacts/input.json',reference_image_ids:['img_look'],voice_references:[],status:'approved'}]
 p.editing={preview_ref:null,timelines:[{id:'timeline_001',name:'连续成片',revision:1,clips:[{id:'edit_001',take_id:'take_001',in_seconds:0,out_seconds:5,position_seconds:0}],transitions:[],subtitles_ref:null,audio_tracks_ref:null}]}
 p.episodes=[{id:'episode_001',title:'后期第一集',timeline_id:'timeline_001',start_seconds:0,end_seconds:5}]
 p.delivery={settings:p.delivery.settings,exports:[{id:'export_001',timeline_id:'timeline_001',episode_id:'episode_001',input_snapshot_ref:'artifacts/export-input.json',file_ref:'exports/episode_001.mp4',subtitles_ref:null,validation_report_ref:null}]}
 return assertProjectDocument(p)
}

test('V3空短剧不包含旧优化/重复资产/output包装，状态与业务产物分离',()=>{
 const p=empty();assert.equal(p.schema_version,4);assert.equal(p.episodes.length,0)
 for(const key of ['actual_script','summary','estimated_duration_seconds','script_revision_node','create_project_node'])assert.equal(Object.hasOwn(p.basic_info,key),false)
 for(const key of ['script_revision','character_extraction','scene_extraction','group_setting','legacy_archive_ref'])assert.equal(Object.hasOwn(p,key),false)
 assert.deepEqual(Object.keys(projectNodeStates(p)),projectStages.map(row=>row.id))
 for(const stage of projectStages)assert.equal(Object.hasOwn(p[stage.field],'node_state'),false)
})

test('文档示例符合真实契约，不能运行时读取文档作为模板',async()=>{
 assertProjectDocument(JSON.parse(await readFile(new URL('../docs/drama_v4.example.json',import.meta.url),'utf8')))
})

test('所有阶段产物都可以通过同一人工编辑契约更新，保留意见/历史且不会冒充审核通过',()=>{
 for(const stage of projectStages){const p=populated();projectNodeStates(p)[stage.id].opinion='人工意见'
 const value=stageProduct(p,stage.id)
 const next=editProjectProduct(p,stage.id,value,{expectedRevision:0})
 assert.equal(next.document_revision,1);assert.equal(projectNodeStates(next)[stage.id].product_revision,1);assert.equal(projectNodeStates(next)[stage.id].status,stage.id==='clip_arrangement'?'confirmed':'draft');assert.equal(projectNodeStates(next)[stage.id].opinion,'人工意见');assert.equal(Object.hasOwn(projectNodeStates(next)[stage.id],'last_execution'),false);assert.equal(p.document_revision,0)
 }
})

test('人工编辑拒绝过期版本、直接修改状态、额外字段和非法阶段',()=>{
 const p=empty();assert.throws(()=>editProjectProduct(p,'script_adaptation',p.script_adaptation,{expectedRevision:1}),{code:'EDIT_CONFLICT'})
 assert.throws(()=>editProjectProduct(p,'node_states',{}, {expectedRevision:0}),/未知制作步骤/)
 assert.throws(()=>editProjectProduct(p,'source_analysis',{...p.source_analysis,status:'confirmed'},{expectedRevision:0}),/不允许字段/)
 assert.throws(()=>assertProjectDocument({...p,output:{}}),/不允许字段/)
})

test('人物/衣服/道具/造型的逻辑关系独立，选图及引用不能悬空',()=>{
 const p=populated();assert.equal(p.asset_library.character_looks[0].prop_ids[0],'prop_001')
 const bad=structuredClone(p);bad.asset_library.clothing=[];assert.throws(()=>assertProjectDocument(bad),/引用不存在/)
 const image=structuredClone(p);image.asset_library.characters[0].selected_image_id='img_other';assert.throws(()=>assertProjectDocument(image),/所选图片/)
 const holder=structuredClone(p);holder.shot_design.shots[0].props[0].holder_character_id='unknown';assert.throws(()=>assertProjectDocument(holder),/引用不存在/)
})

test('源版本、集范围、计划及定稿引用完整校验',()=>{
 const p=populated();p.source_analysis.chapters[0].body+='x';assert.throws(()=>assertProjectDocument(p),/正文长度与原稿不一致/)
 const future=populated();future.script_adaptation.data.adaptation_revision=2;assert.throws(()=>assertProjectDocument(future),/不允许字段/)
 const duplicate=populated();duplicate.script_adaptation.data.episodes=[];assert.throws(()=>assertProjectDocument(duplicate),/缺少完整剧本/)
})

test('分镜修改和参考确认共用同一镜头产物，互相递增版本防止覆盖',()=>{
 const p=populated();const next=editProjectProduct(p,'reference_binding',p.shot_design,{expectedRevision:0})
 assert.equal(projectNodeStates(next).shot_design.product_revision,1);assert.equal(projectNodeStates(next).reference_binding.product_revision,1)
 assert.throws(()=>editProjectProduct(next,'shot_design',stageProduct(next,'shot_design'),{expectedRevision:0}),{code:'EDIT_CONFLICT'})
})

test('H3模式、分片时长和声音/图片输入边界可校验，固定声线与逐镜表演分开',()=>{
 const p=populated();p.clip_arrangement.clips[0].mode='first_frame';p.clip_arrangement.clips[0].first_image_id='img_first';p.video_prompt.items[0].mode='first_frame';assert.throws(()=>assertProjectDocument(p),/模式不支持参考/)
 const tooLong=populated();tooLong.clip_arrangement.clips[0].duration_seconds=16;assert.throws(()=>assertProjectDocument(tooLong),/不能超过15秒/)
 const wrongBeat=populated();wrongBeat.clip_arrangement.clips[0].sources[0].beat_ids=['missing'];assert.throws(()=>assertProjectDocument(wrongBeat),/节拍不属于/)
})

test('后期引用真实候选，裁切不可超实际时长，集界只归属时间线',()=>{
 const p=populated();p.editing.timelines[0].clips[0].out_seconds=6;assert.throws(()=>assertProjectDocument(p),/超出实际素材/)
 const episode=populated();episode.episodes[0].end_seconds=0;assert.throws(()=>assertProjectDocument(episode),/分集范围/)
 // 镜头按集制作：episode_id指向剧本中的集，与导出的分集时间范围无关
 assert.equal(populated().shot_design.shots[0].episode_id,'episode_one');const missing=populated();delete missing.shot_design.shots[0].episode_id;assert.throws(()=>assertProjectDocument(missing),/缺少字段episode_id/)
})

test('步骤按类型只保存实际需要的规则与检查点，退役字段不能写入',()=>{
 const p=populated()
 for(const stage of projectStages){
  const node=projectNodeStates(p)[stage.id]
  assert.equal(Object.hasOwn(node,'rules'),stage.kind!=='program')
  assert.equal(Object.hasOwn(node,'checkpoint'),stage.kind==='ai')
  assert.equal(Object.hasOwn(node,'last_execution'),false)
  const old=structuredClone(p);projectNodeStates(old)[stage.id].last_execution={task_id:'task',status:'failed',reason:'旧缓存'};assert.throws(()=>assertProjectDocument(old),/不允许字段/)
  if(stage.kind==='program'){const bad=structuredClone(p);projectNodeStates(bad)[stage.id].rules={generate:'',review:'',revise:''};assert.throws(()=>assertProjectDocument(bad),/不允许字段/)}
  if(stage.kind!=='ai'){const bad=structuredClone(p);projectNodeStates(bad)[stage.id].checkpoint=null;assert.throws(()=>assertProjectDocument(bad),/不允许字段/)}
 }
 for(const add of [d=>{d.source.revisions[0].line_index_ref=null},d=>{d.source_analysis.facts_ref=null},d=>{d.shot_design.shots[0].previous_shot_id=null},d=>{d.delivery.exports[0].settings_ref=null}]){
  const old=structuredClone(p);add(old);assert.throws(()=>assertProjectDocument(old),/不允许字段/)
 }
})

test('新模型JSON文档和运行模型共用完整剧本节点',async()=>{
 const {dramaModelSchema}=await import('../src/drama_runtime/drama_model.js')
 const detail=JSON.parse(await readFile(new URL('../docs/data/a_drama_detail.json',import.meta.url),'utf8'))
 assert.deepEqual(Object.keys(detail.data),Object.keys(dramaModelSchema.properties.data.properties))
 assert.deepEqual(projectDocumentSchema.properties.script_adaptation,dramaModelSchema.properties.data.properties.script_adaptation)
 assert.equal(Object.hasOwn(detail.data,'adaptation_plan'),false);assert.equal(Object.hasOwn(detail.data,'story_segments'),false)
})

test('旧规划和分段字段拒绝写入新项目',()=>{
 for(const field of ['adaptation_plan','story_segments'])assert.throws(()=>assertProjectDocument({...empty(),[field]:{}}),/不允许字段/)
 for(const field of ['segments','group_plans','source_spans']){const p=empty();p.script_adaptation.data[field]=[];assert.throws(()=>assertProjectDocument(p),/不允许字段/)}
})
