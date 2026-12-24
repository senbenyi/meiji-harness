import test from 'node:test'
import assert from 'node:assert/strict'
import {compileCandidate,candidateView} from '../src/node_box/shot_design/runtime/pipeline.js'
import {outputContract,parseCandidate} from '../src/node_box/shared/agent/contracts.js'
import {fixture} from './helpers/production-fixture.js'

const empty=()=>({characters:[],clothing:[],props:[],scenes:[],character_looks:[]})
const content=()=>({scene:'家中',area:'',background:'',lighting:'',camera_side:'',extras:'',characters:[{name:'武松',look:'家常',presence:'on_screen',position:'',facing:'',opening_state:'站在桌旁',ending_state:''}],props:[{name:'竹筐',holder:'郓哥',opening_state:'背负'}],beats:[{duration_seconds:8,action:'郓哥放下竹筐',shot_size:'',camera:'中景',camera_movement:'',composition:'',scene_changes:'',effects:'',dialogues:[{speaker:'郓哥',text:'武二哥！',delivery:{emotion:'喜悦',volume:'正常',pace:'自然',breath:'平稳'}}],soundscape:'街头人声',music:''}]})
const asset=(id,name)=>({id,name,description:'描述',image_ids:[],selected_image_id:null})
function project(){return {script_adaptation:{data:{title:'完整剧本',episodes:[{id:'episode_one',title:'开场',scenes:[{scene_number:1,location:'营帐',time:'日',interior_exterior:'内景',estimated_seconds:60,body:'artifacts/script.txt'}]}]},state:{product_revision:1}},asset_library:{
 characters:[{...asset('long_character_1','武松／林峥'),voice_profile:{description:'低沉',revision:1,reference_audio_ref:null}},{...asset('correct_yunge_uuid','郓哥'),voice_profile:{description:'清亮',revision:1,reference_audio_ref:null}}],
 clothing:[],props:[asset('basket','竹筐')],scenes:[{...asset('home','家中'),layout:'',entrances:'',landmarks:''}],character_looks:[{...asset('home_look','家常'),character_id:'long_character_1',prop_ids:[],costume:''}]},shot_design:{shots:[]},asset_requirements:{items:[]}}}

test('模型Schema没有ID字段，名称编译为正确人物、造型、持物者和对白引用',()=>{
 const p=project(),raw={assets:empty(),shots:[content()]},before=structuredClone(raw)
 parseCandidate('shot_design',{},raw)
 const compiled=compileCandidate({segment_id:'segment'},p,raw,{action:'generate'}),shot=compiled.shots[0]
 assert.equal(shot.characters[0].character_id,'long_character_1');assert.equal(shot.characters[0].look_id,'home_look')
 assert.equal(shot.props[0].holder_character_id,'correct_yunge_uuid');assert.equal(shot.beats[0].dialogues[0].speaker_id,'correct_yunge_uuid')
 assert.ok(shot.id);assert.ok(shot.beats[0].id);assert.ok(shot.beats[0].dialogues[0].id)
 assert.deepEqual(raw,before)
 const check=value=>{if(!value||typeof value!=='object')return;for(const [key,item]of Object.entries(value)){assert.ok(key!=='id'&&!/_(id|ids)$/.test(key),key);check(item)}}
 for(const action of ['generate','revise'])check(outputContract('shot_design',{},action))
 check(candidateView(p,compiled))
})

test('重做与局部修订保留稳定ID、图片和未修改镜头；审核名称视图无内部字段',t=>{
 const p=project(),raw={assets:empty(),shots:[content(),content()]},unit={segment_id:'segment'}
 const first=compileCandidate(unit,p,raw,{action:'generate'});p.shot_design.shots=structuredClone(first.shots).reverse()
 const savedOrder=p.shot_design.shots.map(shot=>shot.id)
 p.asset_library.characters[0].image_ids=['existing_image'];p.asset_library.characters[0].selected_image_id='existing_image'
 p.asset_library.characters[0].voice_profile.reference_audio_ref='artifacts/voice.wav'
 raw.assets.characters=[{name:'武松',description:'描述',voice_description:'低沉'}]
 const second=compileCandidate(unit,p,raw,{action:'generate'})
 assert.deepEqual(second.assets.characters,[],'原样回传的资产设定定义被忽略')
 const warn=t.mock.method(console,'warn',()=>{}),before=structuredClone(p.asset_library.characters)
 const kept=compileCandidate(unit,p,{...raw,assets:{...empty(),characters:[{name:'武松',description:'保留人物更新说明',voice_description:'沉稳'}]}},{action:'generate'})
 assert.deepEqual(kept.assets.characters,[]);assert.deepEqual(p.asset_library.characters,before);assert.match(warn.mock.calls.at(-1).arguments[0],/回传的改写被忽略/)
 assert.deepEqual(p.shot_design.shots.map(shot=>shot.id),savedOrder,'编译不重排已保存的项目对象')
 assert.deepEqual(second.shots.map(s=>s.id),first.shots.map(s=>s.id))
 const patch={assets:empty(),shot_updates:[{shot_number:2,shot:{...content(),beats:content().beats.map(b=>({...b,action:'修正动作'}))}}],shot_additions:[],shot_removals:[],shot_order:[]}
 const changed=compileCandidate(unit,p,patch,{action:'revise',candidate:first})
 assert.deepEqual(changed.shots[0],first.shots[0]);assert.equal(changed.shots[1].id,first.shots[1].id)
 assert.equal(changed.shots[1].beats[0].id,first.shots[1].beats[0].id)
 assert.equal(p.asset_library.characters[0].selected_image_id,'existing_image')
 assert.equal(candidateView(p,changed).shots[1].shot_number,2)
})

test('分镜引用资产设定的人物和场景，新服装、道具和造型由程序建档关联，素材需求程序派生',t=>{
 t.mock.method(console,'warn',()=>{})
 const p=project(),raw={assets:empty(),shots:[content()]}
 raw.assets.characters=[{name:'王婆',description:'茶坊经营者',voice_description:'中年女声'}]
 const defined=compileCandidate({segment_id:'segment'},p,raw,{action:'generate'}).assets.characters
 assert.deepEqual(defined.map(row=>[row.name,row.voice_profile.description]),[['王婆','中年女声']],'分镜给出的新人物定义按其补建')
 raw.assets.characters=[];raw.assets.scenes=[{name:'茶坊后房',description:'后房',layout:'桌在中间',entrances:'门在左侧',landmarks:'木窗'}]
 assert.deepEqual(compileCandidate({segment_id:'segment'},p,raw,{action:'generate'}).assets.scenes,[],'分镜新增场景被忽略，不阻断')
 raw.assets.scenes=[]
 p.asset_library.characters.push({...asset('wang','王婆'),voice_profile:{description:'中年女声',revision:0,reference_audio_ref:null}})
 p.asset_library.scenes.push({...asset('teahouse','茶坊后房'),layout:'桌在中间',entrances:'门在左侧',landmarks:'木窗'})
 raw.assets.clothing=[{name:'褐色外衣',description:'旧布外衣',group:''}]
 raw.assets.props=[{name:'茶壶',description:'粗陶茶壶'}]
 raw.assets.character_looks=[{name:'王婆茶坊装',description:'穿褐色衣服持茶壶',character:'王婆',props:['茶壶'],costume:''}]
 raw.shots[0].scene='茶坊后房';raw.shots[0].characters=[{name:'王婆',look:'王婆茶坊装',presence:'on_screen',position:'',facing:'',opening_state:'持茶壶',ending_state:''}]
 raw.shots[0].props=[{name:'茶壶',holder:'王婆',opening_state:'手持'}];raw.shots[0].beats[0].dialogues[0].speaker='王婆'
 const result=compileCandidate({segment_id:'segment'},p,raw,{action:'generate'})
 const character=p.asset_library.characters.find(row=>row.name==='王婆'),look=result.assets.character_looks[0]
 assert.deepEqual(result.assets.characters,[]);assert.deepEqual(result.assets.scenes,[])
 assert.equal(look.character_id,character.id);assert.equal(result.shots[0].scene_id,'teahouse')
 assert.deepEqual(look.prop_ids,[result.assets.props[0].id])
 assert.equal(result.shots[0].props[0].holder_character_id,character.id)
 assert.equal('requirements' in result,false)
 assert.equal(p.asset_library.characters.length,3)
})

test('名称版修订按冻结序号增删重排，序号错误不改动原候选',()=>{
 const p=project(),unit={segment_id:'segment'},base=compileCandidate(unit,p,{assets:empty(),shots:[content(),content()]},{action:'generate'})
 const before=structuredClone(base),change={assets:empty(),shot_updates:[],shot_additions:[content()],shot_removals:[{shot_number:1,reason:'内容已合并'}],shot_order:[3,2]}
 const result=compileCandidate(unit,p,change,{action:'revise',candidate:base})
 assert.equal(result.shots.length,2);assert.equal(result.shots[1].id,base.shots[1].id);assert.notEqual(result.shots[0].id,base.shots[0].id)
 assert.deepEqual(base,before)
 assert.throws(()=>compileCandidate(unit,p,{...change,shot_order:[4,2]},{action:'revise',candidate:base}),/序号不存在/)
 assert.throws(()=>compileCandidate(unit,p,{...change,shot_removals:[{shot_number:99,reason:'错误'}]},{action:'revise',candidate:base}),/序号不存在/)
})

test('未收录人物与说话人自动补建；未知道具、造型不阻断，引用留空并保留原写法；同名歧义仍报错',t=>{
 t.mock.method(console,'warn',()=>{})
 const p=project(),raw={assets:empty(),shots:[content()]},run=()=>compileCandidate({segment_id:'segment'},p,raw,{action:'generate'})
 // 未收录的人物与说话人自动补建最简人物，镜头与台词正常绑定。
 raw.shots[0].characters[0].name='武大';raw.shots[0].characters[0].look=null;raw.shots[0].beats[0].dialogues[0].speaker='郓鸽'
 let result=run(),stub=name=>result.assets.characters.find(row=>row.name===name)
 assert.equal(result.shots[0].characters[0].character_id,stub('武大').id);assert.equal(result.shots[0].beats[0].dialogues[0].speaker_id,stub('郓鸽').id)
 assert.equal(stub('郓鸽').voice_profile.description,'按台词语气自然发声');assert.deepEqual(stub('郓鸽').image_ids,[])
 raw.shots[0].characters[0].name='武松';raw.shots[0].characters[0].look='家常';raw.shots[0].beats[0].dialogues[0].speaker='郓哥'
 raw.shots[0].props[0].holder='郓哥';p.asset_library.characters.push({...p.asset_library.characters[1],id:'other_yunge'});assert.throws(run,/名称有歧义/)
 p.asset_library.characters.pop()
 raw.shots[0].props=[{name:'不存在的伞',holder:null,opening_state:''}];assert.deepEqual(run().shots[0].props,[])
 raw.shots[0].characters[0].look='夜行衣';raw.shots[0].characters[0].opening_state='站着'
 const row=run().shots[0].characters[0];assert.equal(row.look_id,null);assert.equal(row.opening_state,'造型：夜行衣，站着')
})

test('镜头场景名只包含一个已有场景名时归入该场景；多匹配、无匹配或分镜新增场景不阻断，场景留空并保留原写法',t=>{
 const warn=t.mock.method(console,'warn',()=>{})
 const p=project(),raw={assets:empty(),shots:[{...content(),scene:'家中门口',area:'靠门'}]},run=()=>compileCandidate({segment_id:'segment'},p,raw,{action:'generate'})
 let result=run()
 assert.equal(result.shots[0].scene_id,'home');assert.equal(result.shots[0].area,'家中门口，靠门')
 assert.match(warn.mock.calls[0].arguments[0],/第1镜场景“家中门口”.*已归入“家中”/)
 raw.shots[0].area='家中门口左侧';result=run();assert.equal(result.shots[0].area,'家中门口左侧')
 raw.shots[0].scene='院子';raw.shots[0].area='';result=run();assert.equal(result.shots[0].scene_id,null);assert.equal(result.shots[0].area,'院子')
 p.asset_library.scenes.push({...p.asset_library.scenes[0],id:'home_inner',name:'中门'});raw.shots[0].scene='家中门口';result=run();assert.equal(result.shots[0].scene_id,null);assert.equal(result.shots[0].area,'家中门口')
 raw.assets.scenes=[{name:'后院',description:'新场景',layout:'',entrances:'',landmarks:''}];assert.deepEqual(run().assets.scenes,[])
})

test('真实制作链模型用名称，程序产生引用，素材生成绑定及视频提示词仍可执行',async t=>{
 const f=await fixture(t)
 for(const stage of ['source_analysis','script_adaptation','shot_design','asset_preparation','reference_binding','clip_arrangement','video_prompt'])await f.run(stage)
 const p=await f.project();assert.ok(p.shot_design.shots.every(s=>s.id&&s.characters[0].look_id&&s.beats[0].dialogues[0].speaker_id))
 const calls=f.calls.filter(c=>c.stage==='shot_design')
 for(const call of calls){
  const catalog=JSON.parse(call.messages[1].content)
  assert.doesNotMatch(call.messages[1].content,/character_id|look_id|speaker_id|image_ids|body_ref/)
  if(call.action==='review'){assert.ok(catalog.input.current_shots[0].shot_number);assert.equal(catalog.input.current_shots[0].id,undefined)}
 }
})

test('场面调度、出镜方式、结束状态和分开填写的机位字段随镜头编译保存，并原样回到模型视图',()=>{
 const p=project(),shot={...content(),area:'楼下灶间',background:'画右是土灶和蒸笼',lighting:'清晨，灶火从画右照来',camera_side:'灶台对面一侧',extras:'门外两名挑夫路过'}
 shot.characters=[{name:'武松',look:'家常',presence:'on_screen',position:'画左中景',facing:'面朝画右的灶台',opening_state:'站在桌旁',ending_state:'走到门口，背对镜头'},{name:'郓哥',look:null,presence:'voice_only',position:'',facing:'',opening_state:'',ending_state:''}]
 Object.assign(shot.beats[0],{shot_size:'中景',camera:'灶侧低角度平拍',camera_movement:'固定',composition:'人物居中偏下，前景蒸汽，后景木楼梯'})
 const raw={assets:empty(),shots:[shot]};parseCandidate('shot_design',{},raw)
 const compiled=compileCandidate({segment_id:'segment'},p,raw,{action:'generate'}),saved=compiled.shots[0]
 assert.deepEqual([saved.area,saved.background,saved.lighting,saved.camera_side,saved.extras],['楼下灶间','画右是土灶和蒸笼','清晨，灶火从画右照来','灶台对面一侧','门外两名挑夫路过'])
 assert.deepEqual(saved.characters.map(row=>[row.presence,row.position,row.facing,row.ending_state]),[['on_screen','画左中景','面朝画右的灶台','走到门口，背对镜头'],['voice_only','','','']])
 assert.deepEqual([saved.beats[0].shot_size,saved.beats[0].camera,saved.beats[0].camera_movement,saved.beats[0].composition],['中景','灶侧低角度平拍','固定','人物居中偏下，前景蒸汽，后景木楼梯'])
 const view=candidateView(p,compiled).shots[0];assert.equal(view.area,'楼下灶间');assert.equal(view.characters[1].presence,'voice_only');assert.equal(view.beats[0].composition,'人物居中偏下，前景蒸汽，后景木楼梯')
 assert.throws(()=>parseCandidate('shot_design',{},{assets:empty(),shots:[{...shot,characters:[{...shot.characters[0],presence:'offscreen'}]}]}))
})
