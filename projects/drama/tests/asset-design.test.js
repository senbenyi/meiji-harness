import test from 'node:test'
import assert from 'node:assert/strict'
import {compileCandidate,applyCandidate,prepareText,sceneLocations,candidateView,pruneRetained} from '../src/node_box/asset_design/runtime/pipeline.js'
import {prepareText as prepareShots,applyCandidate as applyShots,currentAssets as shotAssets} from '../src/node_box/shot_design/runtime/pipeline.js'
import {outputContract,parseCandidate} from '../src/node_box/shared/agent/contracts.js'
import {createProjectDocument,assertProjectDocument} from '../src/drama_runtime/drama_document.js'
import {projectStages} from '../src/shared/production/production_stages.js'
import {fixture} from './helpers/production-fixture.js'
import {assetDefinition,relatedAssets} from '../src/node_box/asset_preparation/ui/asset-definition.js'

const shotMaterial=p=>shotAssets(p),currentAssets=p=>({assets:Object.fromEntries(['props'].map(kind=>[kind,p.asset_library[kind].filter(row=>!p.asset_retention.ids.includes(row.id))]))})
const asset=(id,name)=>({id,name,description:'描述',image_ids:[],selected_image_id:null})
function project(){
 const p=createProjectDocument({id:'p_assets',name:'资产设定'})
 p.script_adaptation.data={title:'完整剧本',episodes:[{id:'episode_one',title:'开场',scenes:[{scene_number:1,location:'武家堂屋',time:'日',interior_exterior:'内景',estimated_seconds:60,body:'artifacts/s1.txt'},{scene_number:2,location:'武家堂屋',time:'夜',interior_exterior:'内景',estimated_seconds:60,body:'artifacts/s2.txt'},{scene_number:3,location:'紫石街',time:'日',interior_exterior:'外景',estimated_seconds:60,body:'artifacts/s3.txt'}]}]}
 p.script_adaptation.state.status='confirmed';p.script_adaptation.state.product_revision=1
 p.asset_library.characters=[{...asset('wusong','武松／武二郎'),image_ids:['img_ws'],selected_image_id:'img_ws',voice_profile:{description:'低沉',reference_audio_ref:'artifacts/voice.wav',revision:2}}]
 p.asset_library.scenes=[{...asset('hall','武家堂屋'),image_ids:['img_hall'],selected_image_id:null,layout:'方桌居中',entrances:'正门',landmarks:'神龛'}]
 p.asset_library.props=[asset('basket','竹筐')]
 return p
}
const definitions=()=>({characters:[{name:'武松',description:'高大威猛',voice_description:'低沉有力'},{name:'潘金莲',description:'容貌秀丽',voice_description:'柔和'}],clothing:[{name:'皂布衫',description:'黑色粗布短衫',group:'武松'}],props:[],scenes:[{name:'武家堂屋',description:'简朴堂屋',layout:'方桌居中',entrances:'正门',landmarks:'神龛'},{name:'紫石街',description:'青石街道',layout:'街道狭长',entrances:'两端街口',landmarks:'茶坊招牌'}],character_looks:[{name:'武松常服',description:'行走江湖的装束',character:'武松',props:[],costume:'黑色粗布短打，腰系布带'}]})

test('资产设定节点位于剧本改编与文字分镜之间，模型契约含四类基础资产与人物造型且无程序字段',()=>{
 const ids=projectStages.map(stage=>stage.id)
 assert.equal(ids.indexOf('asset_design'),ids.indexOf('script_adaptation')+1);assert.equal(ids.indexOf('shot_design'),ids.indexOf('asset_design')+1)
 for(const action of ['generate','revise']){
  const schema=outputContract('asset_design',{},action)
  assert.deepEqual(Object.keys(schema.properties),['assets','updated_assets']);assert.deepEqual(Object.keys(schema.properties.assets.properties),['characters','clothing','props','scenes','character_looks'])
  const check=value=>{if(!value||typeof value!=='object')return;for(const [key,item]of Object.entries(value)){assert.ok(key!=='id'&&!/_(id|ids|ref)$/.test(key),key);check(item)}};check(schema)
 }
 parseCandidate('asset_design',{},{assets:definitions()})
 assert.throws(()=>parseCandidate('asset_design',{},{assets:{...definitions(),character_looks:[{...definitions().character_looks[0],image_ids:[]}]}}),/不允许字段/)
})

test('剧本场次地点按地点和内外景去重，保留时间与出现场次',()=>{
 const rows=sceneLocations(project().script_adaptation.data)
 assert.deepEqual(rows.map(row=>[row.location,row.interior_exterior,row.times]),[['武家堂屋','内景',['日','夜']],['紫石街','外景',['日']]])
 assert.deepEqual(rows[0].scenes,['第1集第1场','第1集第2场'])
})

test('同名资产保留ID、图片与声线，新增分配ID，未列出且未引用的资产移除，人物造型按名称绑定所属人物和服装',()=>{
 const p=project(),compiled=compileCandidate({},p,{assets:definitions()})
 const wusong=compiled.assets.characters.find(row=>row.name==='武松／武二郎')
 assert.equal(wusong.id,'wusong');assert.deepEqual(wusong.image_ids,['img_ws']);assert.equal(wusong.selected_image_id,'img_ws')
 assert.equal(wusong.voice_profile.reference_audio_ref,'artifacts/voice.wav');assert.equal(wusong.voice_profile.description,'低沉有力');assert.equal(wusong.description,'高大威猛')
 assert.ok(compiled.assets.characters.find(row=>row.name==='潘金莲').id);assert.equal(compiled.assets.scenes[0].id,'hall')
 const next=structuredClone(p);applyCandidate(next,{},compiled);assertProjectDocument(next)
 assert.deepEqual(next.asset_library.props,[],'未列出且未引用的竹筐被移除')
 assert.deepEqual(next.asset_library.scenes[0].image_ids,['img_hall'])
 assert.deepEqual(candidateView(next,compiled).assets.characters.map(row=>row.name),['武松／武二郎','潘金莲'])
 const look=next.asset_library.character_looks[0]
 assert.deepEqual([look.name,look.character_id,look.description,look.costume,look.prop_ids],['武松常服','wusong','行走江湖的装束','黑色粗布短打，腰系布带',[]],'造型只含基础特征、衣服和可选道具')
 assert.match(assetDefinition({kind:'character_looks',asset:look,related:relatedAssets(next,'character_looks',look)}),/身穿：黑色粗布短打，腰系布带/,'出图定义带出造型服装')
 assert.deepEqual(candidateView(p,compiled).assets.character_looks,[{name:'武松常服',description:'行走江湖的装束',character:'武松／武二郎',costume:'黑色粗布短打，腰系布带',props:[]}])
 // 重新生成时同名造型沿用原ID与图片
 next.asset_library.character_looks[0].image_ids=['img_look'];next.asset_library.character_looks[0].selected_image_id='img_look'
 const again=structuredClone(next);applyCandidate(again,{},compileCandidate({},next,{assets:definitions()}))
 assert.deepEqual(again.asset_library.character_looks.map(row=>[row.id,row.image_ids,row.selected_image_id]),[[look.id,['img_look'],'img_look']])
})

test('未再收录但仍被现有分镜引用的旧资产暂时保留，无用旧造型随之删除；分镜重新保存后自动清理',()=>{
 const p=project(),look=(id,name,props)=>({...asset(id,name),character_id:'wusong',prop_ids:props,costume:''})
 p.asset_library.props.push(asset('cup','茶碗'),asset('stick','哨棒'))
 p.asset_library.character_looks=[look('look_used','行路装',['basket']),look('look_idle','闲置装',['cup'])]
 const shot=prop=>({sequence:1,scene_id:'hall',area:'',background:'',lighting:'',camera_side:'',extras:'',characters:[{character_id:'wusong',look_id:'look_used'}],props:prop?[{prop_id:prop,holder_character_id:null}]:[],beats:[{dialogues:[{speaker_id:'wusong'}]}]})
 p.shot_design.shots=[shot('stick')]
 const next=structuredClone(p);applyCandidate(next,{},compileCandidate({},p,{assets:{...definitions(),character_looks:[]}}))
 assert.deepEqual(next.asset_library.props.map(row=>row.id),['basket','stick'],'被镜头或镜头所用造型引用的保留，无引用的茶碗删除')
 assert.deepEqual(next.asset_retention.ids,['basket','stick']);
 assert.equal(next.node_states.shot_design.status,'rejected');assert.match(next.node_states.shot_design.reason,/^已作废：资产设定重新生成后，1个镜头（1）引用的资产已不再收录/)
assert.deepEqual(next.asset_library.character_looks.map(row=>row.id),['look_used'])
 assert.equal(next.asset_library.characters.length,2)
 const view=shotMaterial(next);assert.deepEqual(view.props,[]);assert.deepEqual(view.character_looks,[],'指向暂留资产的造型不提供给分镜');assert.equal(view.characters.length,2)
 assert.deepEqual(currentAssets(next).assets.props,[],'修改与审核只看当前收录的资产')
 next.shot_design.shots=[{...shot(),characters:[{character_id:'wusong',look_id:null}]}];pruneRetained(next)
 assert.deepEqual(next.asset_library.props,[]);assert.deepEqual(next.asset_retention.ids,[]);assert.deepEqual(next.asset_library.character_looks,[])
 const again=structuredClone(p);applyCandidate(again,{},compileCandidate({},p,{assets:{...definitions(),props:[{name:'竹筐',description:'竹编背筐'}]}}))
 assert.deepEqual(again.asset_retention.ids,['stick'],'重新收录的资产不算暂留')
 const clean=structuredClone(p);clean.shot_design.shots=[shot()];clean.node_states.shot_design.status='confirmed';applyCandidate(clean,{},compileCandidate({},p,{assets:{...definitions(),props:[{name:'竹筐',description:'竹编背筐'}]}}))
 assert.equal(clean.node_states.shot_design.status,'confirmed','没有镜头受影响时分镜状态不变')
})

test('资产设定依赖已确认剧本；分镜依赖资产设定，分镜新增道具服装在资产设定中列名且不改变状态',async()=>{
 const p=project();p.script_adaptation.state.status='draft'
 await assert.rejects(prepareText(null,p,{}),/剧本改编还没有通过/)
 p.script_adaptation.state.status='confirmed'
 assert.equal((await prepareText(null,p,{})).length,1)
 await assert.rejects(prepareShots(null,p,{}),/请先完成资产设定/)
 p.node_states.asset_design.status='confirmed'
 assert.equal((await prepareShots(null,p,{})).length,1)
 const next=structuredClone(p)
 applyShots(next,{},{assets:{characters:[],clothing:[],props:[asset('teapot','茶壶')],scenes:[],character_looks:[]},shots:[{id:'shot_1',sequence:1,revision:1,script_revision:1,scene_id:'hall',area:'',background:'',lighting:'',camera_side:'',extras:'',characters:[],props:[{prop_id:'teapot',holder_character_id:null,opening_state:''}],reference_images:[],beats:[{id:'beat_1',duration_seconds:3,action:'',shot_size:'',camera:'',camera_movement:'',composition:'',scene_changes:'',effects:'',dialogues:[],soundscape:'',music:''}]}],requirements:[]})
 assert.equal(next.node_states.asset_design.status,'confirmed');assert.match(next.node_states.asset_design.reason,/分镜新增资产：茶壶/)
})

test('真实制作链先资产设定再分镜，名称引用资产设定中的人物和场景',async t=>{
 const f=await fixture(t),before=await f.project()
 for(const stage of ['source_analysis','script_adaptation'])await f.run(stage)
 await assert.rejects(f.production.run('asset_design',{asset_kind:'weapons'},{...f.context,requestId:'bad-kind'}),/资产类型无效/)
 await f.run('asset_design')
 assert.equal((await f.project()).node_states.asset_design.status,'confirmed')
 const shotRun=await f.run('shot_design')
 // 准备步骤的执行单元里已带本次资料，准备记录可直接列出。
 const prepared=shotRun.steps.find(step=>step.kind==='prepare'),manifest=JSON.parse((await f.projects.documents.readArtifact(f.context.projectId,prepared.result.manifest_ref)).toString()),preparedUnit=JSON.parse((await f.projects.documents.readArtifact(f.context.projectId,manifest.units[0].ref)).toString())
 assert.ok(preparedUnit.material.script.episodes[0].scenes.length);assert.ok(preparedUnit.material.assets);assert.ok(preparedUnit.material.frame.aspect_ratio)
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

test('资产设定始终按整剧提取，传入集ID也忽略',async()=>{
 const p=project();p.script_adaptation.data.episodes.push({id:'episode_two',title:'第二集',scenes:[{scene_number:1,location:'紫石街',time:'夜',interior_exterior:'外景',estimated_seconds:60,body:'artifacts/s4.txt'}]})
 const units=await prepareText({},p,{unit_id:'episode_two'});assert.equal(units.length,1);assert.equal(units[0].episode_id,undefined);assert.deepEqual(units[0].read_refs,['artifacts/s1.txt','artifacts/s2.txt','artifacts/s3.txt','artifacts/s4.txt'])
 const missing=await prepareText({},p,{unit_id:'missing'});assert.equal(missing[0].episode_id,undefined)
})

test('按类单独提取只改该类，人物提取同时更新造型，其他类保持原样',async()=>{
 const {prepareUnit,currentCandidate}=await import('../src/node_box/asset_design/runtime/pipeline.js')
 const p=project();p.asset_library.clothing=[{...asset('robe','皂布衫'),group_key:'武松'}]
 p.asset_library.character_looks=[{...asset('look_ws','武松常服'),character_id:'wusong',prop_ids:[],costume:'黑衣'}]
 await assert.rejects(prepareText({},p,{asset_kind:'weapons'}),/资产类型无效/)
 const units=await prepareText({},p,{asset_kind:'props',unit_id:'episode_one'})
 assert.equal(units[0].asset_kind,'props');assert.equal(units[0].episode_id,undefined);assert.match(units[0].material.instruction,/只提取道具/)
 const files=new Map(),self={projects:{documents:{readArtifact:async()=>Buffer.from('正文'),writeArtifact:async(id,body)=>{files.set('u',body);return 'u'}}}},ctx={signal:new AbortController().signal}
 const prepared=await prepareUnit.call(self,ctx,p,units[0])
 assert.match(prepared.unit.material.instruction,/本次只提取道具/);assert.match(prepared.unit.material.instruction,/其他类数组留空/)
 const compiled=compileCandidate(units[0],p,{assets:{characters:[{name:'不应改写',description:'x',voice_description:'x'}],clothing:[],props:[{name:'哨棒',description:'行者哨棒'}],scenes:[],character_looks:[]}})
 assert.equal(compiled.assets.characters[0].id,'wusong');assert.equal(compiled.assets.scenes[0].id,'hall');assert.deepEqual(compiled.assets.props.map(row=>row.name),['哨棒'])
 const next=structuredClone(p);applyCandidate(next,units[0],compiled);assertProjectDocument(next)
 assert.deepEqual(next.asset_library.characters.map(row=>[row.id,row.description]),[['wusong','描述']])
 assert.deepEqual(next.asset_library.scenes.map(row=>row.id),['hall']);assert.deepEqual(next.asset_library.clothing.map(row=>row.id),['robe'])
 assert.deepEqual(next.asset_library.character_looks.map(row=>[row.id,row.costume]),[['look_ws','黑衣']])
 assert.deepEqual(next.asset_library.props.map(row=>row.name),['哨棒']);assert.ok(!next.asset_library.props.some(row=>row.id==='basket'))
 assert.deepEqual(candidateView(next,compiled,units[0]).assets.characters,[],'审核只看本次提取的道具')
 assert.deepEqual(candidateView(next,compiled,units[0]).assets.props.map(row=>row.name),['哨棒'])
 const personUnit=(await prepareText({},p,{asset_kind:'characters'}))[0]
 const person=compileCandidate(personUnit,p,{assets:{...definitions(),props:[],scenes:[],clothing:[]}})
 const after=structuredClone(p);applyCandidate(after,personUnit,person);assertProjectDocument(after)
 assert.deepEqual(after.asset_library.props.map(row=>row.id),['basket']);assert.deepEqual(after.asset_library.scenes.map(row=>row.id),['hall'])
 assert.deepEqual(after.asset_library.clothing.map(row=>row.id),['robe'])
 assert.equal(after.asset_library.characters.length,2);assert.equal(after.asset_library.character_looks[0].name,'武松常服')
 const clothingUnit=(await prepareText({},p,{asset_kind:'clothing'}))[0]
 const clothes=structuredClone(p);applyCandidate(clothes,clothingUnit,compileCandidate(clothingUnit,p,{assets:{characters:[],clothing:[{name:'宗门道袍',description:'青色道袍',group:'青云宗弟子'}],props:[],scenes:[],character_looks:[]}}))
 assert.deepEqual(clothes.asset_library.clothing.map(row=>row.name),['宗门道袍']);assert.equal(clothes.asset_library.characters[0].id,'wusong');assert.equal(clothes.asset_library.props[0].id,'basket')
 const sceneUnit=(await prepareText({},p,{asset_kind:'scenes'}))[0]
 const places=structuredClone(p);applyCandidate(places,sceneUnit,compileCandidate(sceneUnit,p,{assets:{characters:[],clothing:[],props:[],scenes:[{name:'紫石街',description:'青石街道',layout:'街道狭长',entrances:'两端街口',landmarks:'茶坊招牌'}],character_looks:[]}}))
 assert.deepEqual(places.asset_library.scenes.map(row=>row.name),['紫石街']);assert.equal(places.asset_library.characters[0].id,'wusong');assert.equal(places.asset_library.props[0].id,'basket')
 const scoped=await currentCandidate(null,null,units[0],next);assert.deepEqual(scoped.assets.characters,[]);assert.deepEqual(scoped.assets.props.map(row=>row.name),['哨棒'])
})

test('按集写入资产设定：已有资产保留原定义并记入本集，只新增缺少的；其他资产不受影响',async()=>{
 const p=project();p.script_adaptation.data.episodes.push({id:'episode_two',title:'第二集',scenes:[{scene_number:1,location:'紫石街',time:'夜',interior_exterior:'外景',estimated_seconds:60,body:'artifacts/s4.txt'}]})
 const units=[{id:'unit_two',kind:'assets',episode_id:'episode_two'}]
 const output={assets:{characters:[{name:'武松',description:'被模型改写的描述',voice_description:'改写'}],clothing:[],props:[],scenes:[{name:'紫石街',description:'热闹街市',layout:'长街',entrances:'两端',landmarks:'牌坊'}]}}
 const candidate=compileCandidate(units[0],p,output)
 assert.equal(candidate.assets.characters[0].description,'描述');assert.equal(candidate.assets.characters[0].id,'wusong')
 const next=structuredClone(p);applyCandidate(next,units[0],candidate);assertProjectDocument(next)
 assert.deepEqual(next.asset_library.characters.map(row=>[row.id,row.description,row.image_ids]),[['wusong','描述',['img_ws']]])
 assert.deepEqual(next.asset_library.scenes.map(row=>row.name),['武家堂屋','紫石街']);assert.deepEqual(next.asset_library.props.map(row=>row.id),['basket'])
 const street=next.asset_library.scenes[1].id;assert.deepEqual(next.episode_assets,[{episode_id:'episode_two',asset_ids:['wusong',street]}])
 // 同一集重新执行覆盖本集记录，不重复新增
 const again=structuredClone(next);applyCandidate(again,units[0],compileCandidate(units[0],next,{assets:{characters:[],clothing:[],props:[],scenes:[output.assets.scenes[0]]}}))
 assert.deepEqual(again.episode_assets,[{episode_id:'episode_two',asset_ids:[street]}]);assert.equal(again.asset_library.scenes.length,2)
 assert.throws(()=>applyCandidate(structuredClone(next),units[0],{assets:{characters:[],clothing:[],props:[],scenes:[]}}),/本集资产不能为空/)
 // 已有人物在本集换装：新造型追加到该人物名下，已有造型保持原定义。
 const withLook=structuredClone(next);withLook.asset_library.character_looks=[{...asset('look_old','武松常服'),character_id:'wusong',prop_ids:[],costume:'原衣'}]
 const lookOut={assets:{characters:[{name:'武松',description:'x',voice_description:'x'}],clothing:[],props:[],scenes:[],character_looks:[{name:'武松常服',description:'改写',character:'武松',props:[],costume:'改写'},{name:'武松囚装',description:'散发，面带风霜',character:'武松',props:[],costume:'白色囚衣'}]}}
 const after=structuredClone(withLook);applyCandidate(after,units[0],compileCandidate(units[0],withLook,lookOut));assertProjectDocument(after)
 assert.deepEqual(after.asset_library.character_looks.map(row=>[row.name,row.character_id,row.description,row.costume]),[['武松常服','wusong','描述','原衣'],['武松囚装','wusong','散发，面带风霜','白色囚衣']])
 const prison=after.asset_library.character_looks[1]
 assert.ok(after.episode_assets[0].asset_ids.includes('look_old')&&after.episode_assets[0].asset_ids.includes(prison.id),'本集用到的造型记入本集资产')
})

test('按集分镜只拿本集资产及其人物造型；没有本集记录时拿全剧资产',async()=>{
 const {prepareUnit}=await import('../src/node_box/shot_design/runtime/pipeline.js')
 const p=project();p.asset_library.character_looks=[{...asset('look_ws','武松常服'),character_id:'wusong',prop_ids:[],costume:''}]
 const files=new Map(),self={projects:{documents:{readArtifact:async()=>Buffer.from('正文'),writeArtifact:async(id,body)=>{files.set('u',body);return 'u'}}}},ctx={signal:new AbortController().signal}
 const unit={id:'u1',kind:'shots',context_mode:'complete',episode_id:'episode_one'}
 let prepared=await prepareUnit.call(self,ctx,p,unit);assert.deepEqual(prepared.unit.material.assets.props.map(row=>row.name),['竹筐']);assert.equal(prepared.unit.material.script.episode_number,1)
 p.episode_assets=[{episode_id:'episode_one',asset_ids:['wusong','hall']}]
 prepared=await prepareUnit.call(self,ctx,p,unit)
 assert.deepEqual(prepared.unit.material.assets.props,[]);assert.deepEqual(prepared.unit.material.assets.characters.map(row=>row.name),['武松／武二郎']);assert.deepEqual(prepared.unit.material.assets.character_looks.map(row=>row.name),['武松常服'])
})

test('一个节拍只写一个机位：机位字段里写了切换的分镜被退回',()=>{
 const next=createProjectDocument({id:'p_camera',name:'机位'})
 const beat=camera=>({id:'beat_1',duration_seconds:3,action:'抬头',shot_size:'近景',camera,camera_movement:'固定',composition:'',scene_changes:'',effects:'',dialogues:[],soundscape:'',music:''})
 const shots=camera=>({assets:{characters:[],clothing:[],props:[],scenes:[],character_looks:[]},shots:[{id:'shot_1',sequence:1,revision:1,script_revision:1,scene_id:null,area:'',background:'',lighting:'',camera_side:'',extras:'',characters:[],props:[],reference_images:[],beats:[beat(camera)]}]})
 assert.throws(()=>applyShots(structuredClone(next),{episode_id:'episode_one'},shots('正面平拍，随后切到手部特写')),/镜头 1 节拍 1 的机位里写了切换。一个节拍只写一个机位/)
 const saved=structuredClone(next);applyShots(saved,{episode_id:'episode_one'},shots('正面平拍'));assert.equal(saved.shot_design.shots[0].beats[0].camera,'正面平拍')
})

test('按集执行资产设定：用户要求修改的已有资产列入updated_assets后真正改写，图片保留；没改到或没说明时退回，不报完成',async()=>{
 const p=project(),unit={id:'unit_one',kind:'assets',episode_id:'episode_one'},hall={name:'武家堂屋',description:'霓虹招牌层层叠叠',layout:'方桌居中',entrances:'正门',landmarks:'神龛'}
 const same={name:'武家堂屋',description:'描述',layout:'方桌居中',entrances:'正门',landmarks:'神龛'},output=(scene,updated_assets)=>({assets:{characters:[],clothing:[],props:[],scenes:[scene]},...(updated_assets?{updated_assets}:{})}),asked={instruction:'把武家堂屋改成霓虹招牌'}
 parseCandidate('asset_design',unit,{assets:{...output(hall).assets,character_looks:[]},updated_assets:['武家堂屋']},'revise')
 const candidate=compileCandidate(unit,p,output(hall,['武家堂屋']),asked),next=structuredClone(p);next.asset_library.scenes[0].image_ids.push('img_new')
 applyCandidate(next,unit,candidate);assertProjectDocument(next)
 assert.deepEqual(next.asset_library.scenes.map(row=>[row.id,row.description,row.image_ids]),[['hall','霓虹招牌层层叠叠',['img_hall','img_new']]])
 assert.throws(()=>compileCandidate(unit,p,output(hall),asked),/“武家堂屋”的定义与原文不同，但没有列入updated_assets/)
 assert.throws(()=>compileCandidate(unit,p,output(hall),{action:'revise'}),/没有列入updated_assets/)
 assert.throws(()=>compileCandidate(unit,p,output(same,['武家堂屋']),asked),/与原文完全相同/)
 assert.throws(()=>compileCandidate(unit,p,output(same,['紫石街']),asked),/“紫石街”没有在assets里写出/)
 assert.equal(compileCandidate(unit,p,output(hall)).assets.scenes[0].description,'描述','没有修改要求时保留原定义')
 // 改人物只换文字和声音描述，声线样本不变。
 const person=compileCandidate(unit,p,{assets:{characters:[{name:'武松',description:'三十岁男子',voice_description:'清亮'}],clothing:[],props:[],scenes:[]},updated_assets:['武松']},asked),after=structuredClone(p)
 applyCandidate(after,unit,person);assertProjectDocument(after);assert.deepEqual(after.asset_library.characters[0].voice_profile,{description:'清亮',reference_audio_ref:'artifacts/voice.wav',revision:2});assert.equal(after.asset_library.characters[0].description,'三十岁男子')
})

test('整剧提取不把只因旧分镜暂留的道具给模型看，同名重新收录仍沿用原ID',async()=>{
 const {prepareUnit}=await import('../src/node_box/asset_design/runtime/pipeline.js')
 const p=project();p.asset_library.props.push(asset('stick','哨棒'));p.asset_retention.ids=['basket']
 p.asset_library.character_looks=[{...asset('look_ws','武松常服'),character_id:'wusong',prop_ids:['basket'],costume:'黑衣'}]
 const self={projects:{documents:{readArtifact:async()=>Buffer.from('正文'),writeArtifact:async()=>'u'}}},ctx={signal:new AbortController().signal}
 for(const input of [{},{asset_kind:'props'}]){
  const [unit]=await prepareText({},p,input),{unit:{material}}=await prepareUnit.call(self,ctx,p,unit)
  assert.deepEqual(material.asset_library.props.map(row=>row.name),['哨棒'])
  assert.equal(material.asset_library.character_looks.length,1,'造型仍提供');assert.doesNotMatch(JSON.stringify(material),/竹筐/)
  assert.match(material.instruction,/只看改编剧本的正文和场次/);assert.doesNotMatch(material.instruction,/分镜/)
 }
 const [unit]=await prepareText({},p,{asset_kind:'props'})
 const compiled=compileCandidate(unit,p,{assets:{props:[{name:'竹筐',description:'竹编'}]}})
 assert.equal(compiled.assets.props[0].id,'basket')
})
