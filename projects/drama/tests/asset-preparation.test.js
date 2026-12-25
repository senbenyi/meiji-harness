import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {assetPrompt} from '../src/node_box/asset_preparation/runtime/prompt.js'
import {ImageProductionExecutor,unitMaterials,imageAspectRatio} from '../src/node_box/asset_preparation/runtime/executor.js'
import {defaultRuleBook} from '../src/node_box/shared/agent/rules.js'
import {fixture} from './helpers/production-fixture.js'
import {requiredAssetIds,imageOutdated,shotsVoided,outdatedShots} from '../src/node_box/asset_preparation/ui/asset-definition.js'
import {projectNodeStates} from '../src/shared/production/production_stages.js'

const base=(id,name,description)=>({id,name,description,image_ids:[],selected_image_id:null})

test('出图提示词只含名称与文字定义，按名称说明参考图，不含ID、图片引用和声线',()=>{
 const character={...base('char_1','武松','高大健壮'),image_ids:['img_a'],selected_image_id:'img_a',voice_profile:{description:'低沉',reference_audio_ref:'artifacts/v.wav',revision:1}}
 const robe={...base('cloth_1','玄色短打','玄色粗布短衣'),group_key:''},staff=base('prop_1','哨棒','齐眉木棒')
 const look={...base('look_1','打虎装','束发，赶路装束'),character_id:'char_1',prop_ids:['prop_1'],costume:'玄色粗布短衣'}
 const prompt=assetPrompt({kind:'character_looks',asset:look,related:{character,props:[staff]},references:[{image_id:'img_a',subjects:[{kind:'characters',name:'武松'}]}],rules:'规则正文',memory:'记忆正文',instruction:'偏写实'})
 assert.equal(prompt,'单人全身像，正面站立，表情自然，纯色干净背景，头顶到鞋底完整入画，双脚和鞋清楚可见。外貌年龄与描述一致。\n人物造型「打虎装」\n这个人是：武松（高大健壮）\n基础特征：束发，赶路装束\n身穿：玄色粗布短衣\n随身携带：哨棒（齐眉木棒）\n\n参照第1张参考图中人物「武松」的样子，只取长相和体型，发型、妆容和衣服按上面写的，成图仍是一幅单一对象的完整画面。\n\n用户要求：偏写实\n\n规则正文\n\n记忆正文')
 assert.doesNotMatch(prompt,/char_1|cloth_1|prop_1|look_1|img_a|image_ids|selected_image_id|voice|artifacts|[{}"]/)
 const person=assetPrompt({kind:'characters',asset:character})
 assert.match(assetPrompt({kind:'characters',asset:base('c','武大郎/大郎','矮小')}),/人物「武大郎」：矮小。$/,'斜杠别名只用主名')
 assert.match(person,/^单人全身像，正面站立，表情自然，纯色干净背景，头顶到鞋底完整入画，双脚和鞋清楚可见。外貌年龄与描述一致。\n衣着：按年龄、身份和气质搭配一套简单合身的日常衣服和鞋。\n人物「武松」：高大健壮。$/)
 assert.doesNotMatch(person,/裸/)
 const scene=assetPrompt({kind:'scenes',asset:{...base('scene_1','景阳冈','山林。'),layout:'山道蜿蜒',entrances:'北侧山口',landmarks:'青石'}})
 assert.equal(scene,'一处空无一人的环境全景，只画一个地点，包含多个区域时画最主要的一处。\n场景「景阳冈」：山林。\n空间布局：山道蜿蜒\n出入口：北侧山口\n固定地标：青石')
 assert.match(assetPrompt({kind:'clothing',asset:{...base('c','校服','蓝白运动服'),group_key:'高二学生'}}),/画面中只有这一套衣服。\n服装「校服」：蓝白运动服。这是高二学生统一穿着的样式。$/)
 assert.match(assetPrompt({kind:'props',asset:base('p','陶罐','粗陶')}),/^单件物品的静物展示，纯色干净背景，画面中只有这一件物品。\n道具「陶罐」：粗陶。$/)
})

test('默认出图规则只含图片要求，不追加通用作者/审核者长段',async()=>{
 const book=await defaultRuleBook('asset_preparation'),text=JSON.stringify(book)
 assert.equal(book.generate.length,2);assert.match(book.generate[0].text,/^一幅完整的单幅画面/);assert.equal(book.review.length,0)
 assert.doesNotMatch(JSON.stringify(book.generate),/服装|道具|场景|造型|水印|拼图|文字/,'出图规则不提其他类别，也不用否定词')
 assert.doesNotMatch(text,/输出契约|Schema|提交当前动作|连续逐字证据|passed/)
})

test('一次生成多项时只含人物、场景和道具，仅缺图的目标才生成',async()=>{
 const look={...base('look','造型',''),character_id:'person',prop_ids:[],costume:''}
 const project={node_states:{asset_design:{status:'confirmed',reason:''},shot_design:{status:'confirmed',reason:''}},asset_library:{characters:[{...base('person','人物','')}],clothing:[],props:[base('prop','道具',''),{...base('ready','已有图',''),image_ids:['img']}],scenes:[base('scene','场景','')],character_looks:[look]},
  shot_design:{shots:[{characters:[{character_id:'person',look_id:'look'}],scene_id:'scene',props:[{prop_id:'prop'},{prop_id:'ready'}]}]}}
 const executor=new ImageProductionExecutor({projects:{}})
 assert.deepEqual((await executor.createUnits({},project,{})).map(unit=>unit.target_id),['scene','person','prop'],'人物出一张参考图，造型用文字换装')
 assert.deepEqual((await executor.createUnits({},project,{target_id:'ready',regenerate:true})).map(unit=>unit.target_id),['ready'])
 project.node_states.asset_design.status='rejected';assert.equal((await executor.createUnits({},project,{})).length,3,'分镜已通过时，重新提取资产期间也能出图')
 project.node_states.shot_design.status='draft';await assert.rejects(executor.createUnits({},project,{}),/请先完成资产设定/)
})

test('资产设定完成就能出图：没有分镜或分镜已作废时按资产设定，不含不再收录的资产',async()=>{
 const shot={episode_id:'one',characters:[{character_id:'person',look_id:null}],scene_id:'scene',props:[{prop_id:'retired',holder_character_id:null}],beats:[]}
 const project={node_states:{asset_design:{status:'confirmed',reason:''},shot_design:{status:'empty',reason:''}},stale_steps:[],asset_retention:{ids:[]},asset_library:{characters:[base('person','人物','')],clothing:[],props:[base('prop','道具','')],scenes:[base('scene','场景',''),base('unused','没有镜头用到的场景','')],character_looks:[]},shot_design:{shots:[]}}
 const executor=new ImageProductionExecutor({projects:{}}),ids=async input=>(await executor.createUnits({},project,input)).map(unit=>unit.target_id),all=['scene','unused','prop','person']
 assert.deepEqual(await ids({}),all);assert.deepEqual(await ids({target_id:'person'}),['person'])
 project.shot_design.shots=[shot];project.node_states.shot_design.status='draft';project.asset_library.props.push(base('retired','旧道具',''));assert.deepEqual(await ids({}),['scene','person','retired'],'分镜可用时只出镜头用到的')
 project.asset_retention.ids=['retired'];assert.deepEqual(await ids({}),all);assert.equal(shotsVoided(project),true);assert.equal(outdatedShots(project).size,1)
 project.shot_design.shots[0].props=[];assert.equal(shotsVoided(project),false);project.node_states.shot_design={status:'rejected',reason:'已作废：资产设定重新生成后'};assert.deepEqual(await ids({}),all)
 project.node_states.shot_design={status:'confirmed',reason:''};assert.equal(outdatedShots(project).size,0);project.stale_steps=[{episode_id:'one',stage:'shot_design',reason:'剧本已修改'}];assert.equal(outdatedShots(project).size,1)
})

test('真实出图使用精简提示词；进行中显示生成中与排队中，失败只标记失败的那一项并带原因',async t=>{
 const f=await fixture(t);for(const stage of ['source_analysis','script_adaptation','shot_design'])await f.run(stage)
 const p=await f.project(),scene=p.asset_library.scenes[0],person=p.asset_library.characters[0],id=f.context.projectId
 assert.deepEqual(f.projects.assetImageStates(id),{})
 const original=f.models.generateImage.bind(f.models);let release,entered;const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r)
 f.models.generateImage=async input=>{entered();await gate;throw new Error('测试图片服务失败')}
 const run=await f.production.run('asset_preparation',{}, {...f.context,requestId:randomUUID()});await started
 assert.deepEqual(f.projects.assetImageStates(id),{[scene.id]:{status:'running'},[person.id]:{status:'queued'}})
 assert.deepEqual((await f.projects.snapshot(f.context.sessionId)).asset_image_states,f.projects.assetImageStates(id))
 release();const failed=await f.production.wait(run.group_id);assert.equal(failed.status,'failed')
 const states=f.projects.assetImageStates(id);assert.deepEqual(Object.keys(states),[scene.id]);assert.equal(states[scene.id].status,'failed');assert.match(states[scene.id].reason,/测试图片服务失败/)
 const prompts=[];f.models.generateImage=async input=>{prompts.push(input);return original(input)}
 await f.run('asset_preparation');assert.deepEqual(f.projects.assetImageStates(id),{})
 assert.equal(prompts.length,2,'人物只出一张参考图，造型不出图');assert.match(prompts[0].prompt,/^一处空无一人的环境全景，只画一个地点，包含多个区域时画最主要的一处。\n场景「营帐」：营帐内部。/);assert.match(prompts[1].prompt,/^单人全身像，正面站立，表情自然，纯色干净背景，头顶到鞋底完整入画，双脚和鞋清楚可见。外貌年龄与描述一致。\n衣着：[^\n]+\n人物「张飞」：魁梧勇猛/);assert.doesNotMatch(prompts[1].prompt,/战袍/,'参考图不穿剧情服装')
 assert.match(prompts[0].prompt,/一幅完整的单幅画面，主体居中/);assert.doesNotMatch(prompts[0].prompt,/单人|服装|道具|造型/,'场景图的提示词不提其他类别')
 for(const row of prompts)assert.doesNotMatch(row.prompt,/fixture_zhang|fixture_tent|image_ids|selected_image_id|voice_profile|提交当前动作/)
 assert.equal((await f.project()).node_states.asset_preparation.status,'confirmed')
})

test('每个人物只出一张穿简单衣服的参考图；造型不自动出图，单独出过图的用自己的图',async()=>{
 const look=(id)=>({...base(id,id,''),character_id:'person',prop_ids:[],costume:''}),shot=look_id=>({characters:[{character_id:'person',look_id}],scene_id:null,props:[]})
 const project={node_states:{asset_design:{status:'confirmed',reason:''},shot_design:{status:'confirmed',reason:''}},asset_library:{characters:[base('person','人物','')],clothing:[],props:[],scenes:[],character_looks:[look('look_a'),look('look_b')]},shot_design:{shots:[shot('look_a'),shot('look_b'),shot(null)]}}
 assert.deepEqual([...requiredAssetIds(project)],['person'])
 const executor=new ImageProductionExecutor({projects:{}}),ids=async input=>(await executor.createUnits({},project,input)).map(unit=>unit.target_id)
 assert.deepEqual(await ids({}),['person']);assert.deepEqual(await ids({character_id:'person',regenerate:true}),['person']);assert.deepEqual(await ids({target_id:'person'}),['person'])
 assert.deepEqual(await ids({target_id:'look_b'}),['look_b'],'重要服装可以单独出图');await assert.rejects(ids({character_id:'look_a'}),/人物不存在/)
 project.asset_library.character_looks[1].image_ids=['img_b'];assert.deepEqual([...requiredAssetIds(project)],['person','look_b'])
})

test('核心资产可选：没有任何素材图片时直接分片并生成文生视频提示词',async t=>{
 const f=await fixture(t);for(const stage of ['source_analysis','script_adaptation','shot_design','clip_arrangement','video_prompt'])await f.run(stage)
 const p=await f.project()
 assert.equal(f.requests.filter(row=>row.path==='/images/generations').length,0)
 assert.ok(p.clip_arrangement.clips.length);assert.ok(p.clip_arrangement.clips.every(clip=>clip.mode==='text'));assert.ok(p.video_prompt.items.every(item=>item.mode==='text'&&!item.reference_images.length))
 assert.ok(p.shot_design.shots.every(shot=>!shot.reference_images.length));assert.equal(projectNodeStates(p).reference_binding.status,'confirmed')
})

test('有图片时分片自动绑定参考；描述修改后提示旧图可能需要重出，重新生成后提示消失',async t=>{
 const f=await fixture(t);for(const stage of ['source_analysis','script_adaptation','shot_design','asset_preparation','clip_arrangement'])await f.run(stage)
 let p=await f.project();assert.ok(p.clip_arrangement.clips.every(clip=>clip.mode==='reference'));assert.ok(p.shot_design.shots.every(shot=>shot.reference_images.length===2),'绑定场景图和人物图')
 const scene=p.asset_library.scenes[0],person=p.asset_library.characters[0]
 assert.deepEqual(p.image_basis.items.map(row=>row.image_id).sort(),[scene.image_ids[0],person.image_ids[0]].sort())
 assert.equal(imageOutdated(p,'scenes',scene),false);assert.equal(imageOutdated(p,'characters',person),false)
 const edited=structuredClone(p);edited.asset_library.scenes[0].description='改成夜间的营帐';edited.asset_library.characters[0].description='改为清瘦'
 assert.equal(imageOutdated(edited,'scenes',edited.asset_library.scenes[0]),true);assert.equal(imageOutdated(edited,'characters',edited.asset_library.characters[0]),true)
 assert.equal(imageOutdated(edited,'props',{id:'x',name:'x',description:'',image_ids:['img_imported'],selected_image_id:'img_imported'}),false,'没有生成记录的不提示')
 await f.run('asset_preparation',{target_id:scene.id,regenerate:true});p=await f.project()
 assert.equal(p.asset_library.scenes[0].image_ids.length,2);assert.equal(imageOutdated(p,'scenes',p.asset_library.scenes[0]),false);assert.equal(p.image_basis.items.length,3)
})

test('图片模型不支持参考图时照常生成；重出造型参考原图，新造型参考同一人物的其他造型',async t=>{
 const f=await fixture(t);for(const stage of ['source_analysis','script_adaptation','shot_design'])await f.run(stage)
 const look=(await f.project()).asset_library.character_looks[0],original=f.models.generateImage.bind(f.models),read=f.models.read.bind(f.models),calls=[]
 f.models.generateImage=async input=>{calls.push(input);return original(input)}
 const use=model=>{f.models.read=async()=>{const config=await read();return {...config,image:{...config.image,model}}}}
 use('krea2 turbo V2.5');await f.run('asset_preparation',{target_id:look.id});assert.equal(calls[0].references.length,0);assert.doesNotMatch(calls[0].prompt,/参考图/)
 use('gpt-image');await f.run('asset_preparation',{target_id:look.id,regenerate:true});assert.equal(calls[1].references.length,1);assert.match(calls[1].prompt,/第1张参考图是这个素材现有的图片：参照它重新生成/)
 use('grok-image');await f.run('asset_preparation',{target_id:look.id,regenerate:true});assert.equal(calls[2].references.length,1)
})

test('新造型以人物参考图为参考，没有时参考另一套造型；缺图的人物也参考已有造型，保持同一张脸',()=>{
 const person=base('person','玲奈','女'),first={...base('look_a','长裙',''),character_id:'person',prop_ids:[],costume:'长裙',image_ids:['img_a']},second={...base('look_b','连帽衫',''),character_id:'person',prop_ids:[],costume:'连帽衫'}
 const project={asset_library:{characters:[{...person,image_ids:['img_old_base']}],clothing:[],props:[],scenes:[],character_looks:[first,second]},asset_references:[]}
 const ids=id=>unitMaterials(project,{target_id:id,requirement:'',base_image_id:null},'grok-image').reference_images.map(row=>row.image_id)
 assert.deepEqual(ids('look_b'),['img_old_base']);project.asset_library.characters[0].image_ids=[];assert.deepEqual(ids('look_b'),['img_a']);assert.deepEqual(ids('person'),['img_a']);assert.deepEqual(ids('look_a'),[],'不参考自己')
 assert.match(assetPrompt({kind:'character_looks',asset:second,related:{character:person,props:[]},references:[{image_id:'img_a',subjects:[{kind:'character_looks',name:'长裙'}]}]}),/人物造型「长裙」的样子，只取长相和体型，发型、妆容和衣服按上面写的/)
})

test('图片要求写入提示词；已有图片时原图作第1张参考图，人工参考图随后；不支持参考图的模型只带文字',async t=>{
 const f=await fixture(t);for(const stage of ['source_analysis','script_adaptation','shot_design'])await f.run(stage)
 let p=await f.project();const person=p.asset_library.character_looks[0],original=f.models.generateImage.bind(f.models),read=f.models.read.bind(f.models),calls=[]
 f.models.generateImage=async input=>{calls.push(input);return original(input)}
 f.models.read=async()=>{const config=await read();return {...config,image:{...config.image,model:'grok-image'}}}
 await f.run('asset_preparation',{target_id:person.id,image_requirement:' 表情更严肃 '})
 assert.match(calls[0].prompt,/图片要求：表情更严肃/);assert.equal(calls[0].references.length,0,'没有图片时不带原图');assert.doesNotMatch(calls[0].prompt,/现有的图片/)
 await f.run('asset_preparation',{target_id:person.id,regenerate:true,image_requirement:'换成侧身站立'})
 assert.equal(calls[1].references.length,1);assert.match(calls[1].prompt,/第1张参考图是这个素材现有的图片：在它的基础上按图片要求修改/);assert.match(calls[1].prompt,/图片要求：换成侧身站立/)
 await f.run('asset_preparation',{target_id:person.id,regenerate:true});assert.equal(calls[2].references.length,1);assert.match(calls[2].prompt,/现有的图片：参照它重新生成这个素材/,'没有图片要求的重新生成也以原图为参考')
 for(const imageId of (await f.project()).asset_library.character_looks[0].image_ids)await f.edit({kind:'image_remove',stage:'asset_preparation',target_id:person.id,image_id:imageId})
 const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
 await f.edit({kind:'reference_import',stage:'asset_preparation',target_id:person.id,base64:png});p=await f.project();assert.equal(p.asset_references.length,1);assert.equal(p.asset_references[0].asset_id,person.id)
 assert.equal(p.asset_library.character_looks[0].image_ids.includes(p.asset_references[0].image_id),false,'参考图不算作候选图')
 await f.run('asset_preparation',{target_id:person.id});assert.equal(calls[3].references.length,1);assert.match(calls[3].prompt,/第1张参考图是人工提供的参考/,'没有图时以人工参考图为参考')
 const library=(await f.project()).asset_library.character_looks[0].image_ids[0];await f.edit({kind:'reference_import',stage:'asset_preparation',target_id:person.id,image_id:library});assert.equal((await f.project()).asset_references[0].image_id,library,'参考图可从素材库选')
 f.models.read=async()=>{const config=await read();return {...config,image:{...config.image,model:'krea2 turbo V2.5'}}}
 await f.run('asset_preparation',{target_id:person.id,regenerate:true,image_requirement:'加一顶斗笠'});assert.equal(calls[4].references.length,0);assert.match(calls[4].prompt,/图片要求：加一顶斗笠/);assert.doesNotMatch(calls[4].prompt,/参考图/)
 await f.edit({kind:'reference_remove',stage:'asset_preparation',target_id:person.id});assert.equal((await f.project()).asset_references.length,0)
 await assert.rejects(f.edit({kind:'reference_remove',stage:'asset_preparation',target_id:person.id}),/没有参考图/)
})

test('准备阶段的原始资料：出图对象、文字定义、图片要求、将使用的参考图与缺少的资料，和执行时的参考图规则一致',async()=>{
 const {referencePlan}=await import('../src/node_box/asset_preparation/runtime/executor.js')
 const item=(id,name,image_ids=[],selected_image_id=null)=>({id,name,description:name+'的描述',image_ids,selected_image_id})
 const project={asset_references:[{asset_id:'person',image_id:'img_manual'}],asset_library:{scenes:[],props:[],
  characters:[{...item('person','武大郎'),voice_profile:{description:'',reference_audio_ref:null,revision:0}}],clothing:[{...item('cloth','炊饼小贩装'),group_key:''}],
  character_looks:[{...item('look','武大郎·炊饼小贩'),character_id:'person',prop_ids:[],costume:''}]}}
 const fresh=unitMaterials(project,{target_id:'look',requirement:'',base_image_id:null},'grok-image')
 assert.deepEqual(fresh.target,{type:'人物造型',name:'武大郎·炊饼小贩'});assert.match(fresh.definition,/武大郎/);assert.equal(fresh.image_requirement,'（未填写）')
 assert.deepEqual(fresh.reference_images,[{purpose:'人工参考图',image_id:'img_manual'}]);assert.deepEqual(fresh.missing,[]);assert.equal(fresh.supports_reference_images,true)
 project.asset_library.character_looks[0].image_ids=['img_old'];project.asset_library.clothing[0].image_ids=['img_cloth']
 const again=unitMaterials(project,{target_id:'look',requirement:'换成侧身',base_image_id:'img_old'},'grok-image')
 assert.deepEqual(again.reference_images,[{purpose:'原图（在它的基础上生成）',image_id:'img_old'},{purpose:'人工参考图',image_id:'img_manual'}],'重出时原图在前，已导入参考图随后；造型的衣服写在文字里，不再引用服装图');assert.deepEqual(again.missing,[]);assert.equal(again.image_requirement,'换成侧身')
 const look=project.asset_library.character_looks[0],related={character:project.asset_library.characters[0],props:[]}
 assert.deepEqual(referencePlan(project,'character_looks',look,related,{base_image_id:'img_old'},'grok-image').referenceRows.map(row=>row.image_id),again.reference_images.map(row=>row.image_id))
 const plain=unitMaterials(project,{target_id:'look',requirement:'',base_image_id:'img_old'},'other-model');assert.deepEqual(plain.reference_images,[]);assert.deepEqual(plain.missing,['图片模型 other-model 不支持参考图，本次只按文字生成'])
})

test('选用Seedance时前面步骤不变，视频生成只发文字，按Seedance官方格式组装：主体、镜头N、台词{}、约束词',async t=>{
 const f=await fixture(t);for(const stage of ['source_analysis','script_adaptation','shot_design','asset_preparation','clip_arrangement','video_prompt'])await f.run(stage)
 const before=await f.project();assert.ok(before.clip_arrangement.clips.every(clip=>clip.mode==='reference'));assert.ok(before.video_prompt.items.every(item=>item.mode==='reference'&&item.reference_images.length))
 await f.run('video_render');const p=await f.project();assert.deepEqual(p.video_prompt,before.video_prompt);assert.deepEqual(p.clip_arrangement,before.clip_arrangement)
 const sent=f.requests.filter(row=>row.path.startsWith('/videos/'));assert.equal(sent.length,p.clip_arrangement.clips.length)
 for(const row of sent){
  assert.equal(row.path,'/videos/seedance');assert.deepEqual(Object.keys(row.body).sort(),['duration','model','prompt','ratio','resolution'])
  assert.doesNotMatch(row.body.prompt,/<(?:Subject|Picture|Audio) \d+>|\(S\d+\)|\[Shot|At \d{2}:|undefined/)
  for(const text of ['主体：','张飞穿深色战袍','营帐内部','声线低沉浑厚的成熟男声','镜头1：','{来战！}','保持无字幕，不要生成水印，不要生成Logo。'])assert.ok(row.body.prompt.includes(text),text+'\n'+row.body.prompt)
 }
 assert.ok(p.videos.every(take=>take.mode==='text'&&!take.reference_image_ids.length&&!take.voice_references.length))
})

test('人物图和造型图固定9:16，场景和道具跟随短剧画幅',async t=>{
 const project={basic_info:{aspect_ratio:'16:9'}}
 assert.deepEqual(['characters','character_looks','scenes','props'].map(kind=>imageAspectRatio(kind,project)),['9:16','9:16','16:9','16:9'])
 const f=await fixture(t);for(const stage of ['source_analysis','script_adaptation','shot_design'])await f.run(stage)
 const p=await f.project(),original=f.models.generateImage.bind(f.models),ratios=[];f.models.generateImage=async input=>{ratios.push(input.aspectRatio);return original(input)}
 await f.run('asset_preparation',{target_id:p.asset_library.character_looks[0].id});await f.run('asset_preparation',{target_id:p.asset_library.scenes[0].id})
 assert.deepEqual(ratios,['9:16',p.basic_info.aspect_ratio])
})


test('造型文字缺少内搭、下装或鞋时给出提示项',async()=>{
 const {costumeGaps}=await import('../src/node_box/asset_preparation/ui/asset-definition.js')
 assert.deepEqual(costumeGaps('大红色短款羽绒服，浅蓝色牛仔裤，白色运动鞋'),['内搭']);assert.deepEqual(costumeGaps('藏青色夹克，内穿白色衬衫'),['下装','鞋'])
 assert.deepEqual(costumeGaps('灰色连帽衫；下身黑色休闲长裤，脚穿白色运动鞋'),[]);assert.deepEqual(costumeGaps('香槟色缎面长裙，外面披一件黑色羽绒服，细跟高跟鞋'),[])
})
