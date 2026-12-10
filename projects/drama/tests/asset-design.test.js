import test from 'node:test'
import assert from 'node:assert/strict'
import {compileCandidate,applyCandidate,prepareText,sceneLocations,candidateView} from '../src/node_box/asset_design/runtime/pipeline.js'
import {prepareText as prepareShots,applyCandidate as applyShots} from '../src/node_box/shot_design/runtime/pipeline.js'
import {outputContract,parseCandidate} from '../src/node_box/shared/agent/contracts.js'
import {createProjectDocument,assertProjectDocument} from '../src/drama_runtime/drama_document.js'
import {projectStages} from '../src/shared/production/production_stages.js'
import {fixture} from './helpers/production-fixture.js'

const asset=(id,name)=>({id,name,description:'描述',image_ids:[],selected_image_id:null})
function project(){
 const p=createProjectDocument({id:'p_assets',name:'资产设定'})
 p.script_adaptation.data={title:'完整剧本',chapters:[{id:'chapter_one',title:'开场',scenes:[{scene_number:1,location:'武家堂屋',time:'日',interior_exterior:'内景',body:'artifacts/s1.txt'},{scene_number:2,location:'武家堂屋',time:'夜',interior_exterior:'内景',body:'artifacts/s2.txt'},{scene_number:3,location:'紫石街',time:'日',interior_exterior:'外景',body:'artifacts/s3.txt'}]}]}
 p.script_adaptation.state.status='confirmed';p.script_adaptation.state.product_revision=1
 p.asset_library.characters=[{...asset('wusong','武松／武二郎'),image_ids:['img_ws'],selected_image_id:'img_ws',voice_profile:{description:'低沉',reference_audio_ref:'artifacts/voice.wav',revision:2}}]
 p.asset_library.scenes=[{...asset('hall','武家堂屋'),image_ids:['img_hall'],selected_image_id:null,layout:'方桌居中',entrances:'正门',landmarks:'神龛'}]
 p.asset_library.props=[asset('basket','竹筐')]
 return p
}
const definitions=()=>({characters:[{name:'武松',description:'高大威猛',voice_description:'低沉有力'},{name:'潘金莲',description:'容貌秀丽',voice_description:'柔和'}],clothing:[{name:'皂布衫',description:'黑色粗布短衫',group:'武松'}],props:[],scenes:[{name:'武家堂屋',description:'简朴堂屋',layout:'方桌居中',entrances:'正门',landmarks:'神龛'},{name:'紫石街',description:'青石街道',layout:'街道狭长',entrances:'两端街口',landmarks:'茶坊招牌'}]})

test('资产设定节点位于剧本改编与文字分镜之间，模型契约只含四类基础资产且无程序字段',()=>{
 const ids=projectStages.map(stage=>stage.id)
 assert.equal(ids.indexOf('asset_design'),ids.indexOf('script_adaptation')+1);assert.equal(ids.indexOf('shot_design'),ids.indexOf('asset_design')+1)
 for(const action of ['generate','revise']){
  const schema=outputContract('asset_design',{},action)
  assert.deepEqual(Object.keys(schema.properties),['assets']);assert.deepEqual(Object.keys(schema.properties.assets.properties),['characters','clothing','props','scenes'])
  const check=value=>{if(!value||typeof value!=='object')return;for(const [key,item]of Object.entries(value)){assert.ok(key!=='id'&&!/_(id|ids|ref)$/.test(key),key);check(item)}};check(schema)
 }
 parseCandidate('asset_design',{},{assets:definitions()})
 assert.throws(()=>parseCandidate('asset_design',{},{assets:{...definitions(),character_looks:[]}}),/不允许字段/)
})

test('剧本场次地点按地点和内外景去重，保留时间与出现场次',()=>{
 const rows=sceneLocations(project().script_adaptation.data)
 assert.deepEqual(rows.map(row=>[row.location,row.interior_exterior,row.times]),[['武家堂屋','内景',['日','夜']],['紫石街','外景',['日']]])
 assert.deepEqual(rows[0].scenes,['第1章第1场','第1章第2场'])
})

test('同名资产保留ID、图片与声线，新增分配ID，未列出且未引用的资产移除，造型不受影响',()=>{
 const p=project(),compiled=compileCandidate({},p,{assets:definitions()})
 const wusong=compiled.assets.characters.find(row=>row.name==='武松／武二郎')
 assert.equal(wusong.id,'wusong');assert.deepEqual(wusong.image_ids,['img_ws']);assert.equal(wusong.selected_image_id,'img_ws')
 assert.equal(wusong.voice_profile.reference_audio_ref,'artifacts/voice.wav');assert.equal(wusong.voice_profile.description,'低沉有力');assert.equal(wusong.description,'高大威猛')
 assert.ok(compiled.assets.characters.find(row=>row.name==='潘金莲').id);assert.equal(compiled.assets.scenes[0].id,'hall')
 const next=structuredClone(p);applyCandidate(next,{},compiled);assertProjectDocument(next)
 assert.deepEqual(next.asset_library.props,[],'未列出且未引用的竹筐被移除')
 assert.deepEqual(next.asset_library.scenes[0].image_ids,['img_hall'])
 assert.deepEqual(candidateView(next,compiled).assets.characters.map(row=>row.name),['武松／武二郎','潘金莲'])
 assert.equal(candidateView(next,compiled).assets.character_looks,undefined)
})

test('仍被造型或镜头引用的资产不能删除或改名，错误说明名称和引用位置',()=>{
 const p=project();p.asset_library.character_looks=[{...asset('look','竹筐造型'),character_id:'wusong',clothing_ids:[],prop_ids:['basket'],hair_and_makeup:''}]
 const compiled=compileCandidate({},p,{assets:definitions()})
 assert.throws(()=>applyCandidate(structuredClone(p),{},compiled),/仍被引用.*道具“竹筐”（造型“竹筐造型”）/)
 const kept=compileCandidate({},p,{assets:{...definitions(),props:[{name:'竹筐',description:'竹编背筐'}]}}),next=structuredClone(p);applyCandidate(next,{},kept)
 assert.equal(next.asset_library.props[0].id,'basket');assert.equal(next.asset_library.character_looks[0].prop_ids[0],'basket')
})

test('资产设定依赖已确认剧本；分镜依赖资产设定，分镜新增道具服装在资产设定中列名且不改变状态',async()=>{
 const p=project();p.script_adaptation.state.status='draft'
 await assert.rejects(prepareText(null,p,{}),/请先确认完整改编剧本/)
 p.script_adaptation.state.status='confirmed'
 assert.equal((await prepareText(null,p,{})).length,1)
 await assert.rejects(prepareShots(null,p,{}),/请先完成资产设定/)
 p.node_states.asset_design.status='confirmed'
 assert.equal((await prepareShots(null,p,{})).length,1)
 const next=structuredClone(p)
 applyShots(next,{},{assets:{characters:[],clothing:[],props:[asset('teapot','茶壶')],scenes:[],character_looks:[]},shots:[{id:'shot_1',sequence:1,revision:1,script_revision:1,scene_id:'hall',characters:[],props:[{prop_id:'teapot',holder_character_id:null,opening_state:''}],reference_images:[],beats:[{id:'beat_1',duration_seconds:3,action:'',camera:'',scene_changes:'',effects:'',dialogues:[],soundscape:'',music:''}]}],requirements:[]})
 assert.equal(next.node_states.asset_design.status,'confirmed');assert.match(next.node_states.asset_design.reason,/分镜新增资产：茶壶/)
})

test('真实制作链先资产设定再分镜，名称引用资产设定中的人物和场景',async t=>{
 const f=await fixture(t),before=await f.project()
 for(const stage of ['source_analysis','script_adaptation','asset_design'])await f.run(stage)
 assert.equal((await f.project()).node_states.asset_design.status,'confirmed')
 await f.run('shot_design')
 const p=await f.project()
 assert.equal(p.node_states.asset_design.status,'confirmed');assert.match(p.node_states.asset_design.reason,/分镜新增资产：战袍/)
 await assert.rejects(f.edit({kind:'confirm_stage',stage:'asset_design',expected_revision:p.node_states.asset_design.product_revision}),/不提供人工确认/)
 assert.equal(p.node_states.shot_design.status,'confirmed');await assert.rejects(f.edit({kind:'confirm_stage',stage:'shot_design',expected_revision:p.node_states.shot_design.product_revision}),/文字分镜在独立审核通过后自动完成/)
 await f.run('shot_design',{review:true});assert.deepEqual(f.calls.filter(row=>row.stage==='shot_design').map(row=>row.action).slice(-1),['review']);assert.equal((await f.project()).node_states.shot_design.status,'confirmed')
 assert.equal(p.asset_library.characters[0].id,before.asset_library.characters[0].id);assert.equal(p.asset_library.scenes[0].id,'fixture_tent')
 assert.ok(p.shot_design.shots.every(shot=>shot.scene_id==='fixture_tent'&&shot.characters[0].character_id==='fixture_zhang'))
 const call=f.calls.find(row=>row.stage==='asset_design'&&row.action==='generate'),catalog=JSON.parse(call.messages[1].content)
 assert.deepEqual(catalog.unit.material.scene_locations.map(row=>row.location),['营帐'])
 assert.doesNotMatch(JSON.stringify(catalog.unit.material),/image_ids|reference_audio_ref|fixture_zhang/)
})
