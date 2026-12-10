import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {assetPrompt} from '../src/node_box/asset_preparation/runtime/prompt.js'
import {ImageProductionExecutor} from '../src/node_box/asset_preparation/runtime/executor.js'
import {defaultRuleBook} from '../src/node_box/shared/agent/rules.js'
import {fixture} from './helpers/production-fixture.js'

const base=(id,name,description)=>({id,name,description,image_ids:[],selected_image_id:null})

test('出图提示词只含名称与文字定义，按名称说明参考图，不含ID、图片引用和声线',()=>{
 const character={...base('char_1','武松','高大健壮'),image_ids:['img_a'],selected_image_id:'img_a',voice_profile:{description:'低沉',reference_audio_ref:'artifacts/v.wav',revision:1}}
 const robe={...base('cloth_1','玄色短打','玄色粗布短衣'),group_key:''},staff=base('prop_1','哨棒','齐眉木棒')
 const look={...base('look_1','打虎装','赶路装束'),character_id:'char_1',clothing_ids:['cloth_1'],prop_ids:['prop_1'],hair_and_makeup:'束发'}
 const prompt=assetPrompt({kind:'character_looks',asset:look,related:{character,clothing:[robe],props:[staff]},references:[{image_id:'img_a',subjects:[{kind:'characters',name:'武松'}]}],rules:'规则正文',memory:'记忆正文',instruction:'偏写实'})
 assert.match(prompt,/^记忆正文\n\n规则正文\n\n生成对象：人物造型「打虎装」的稳定参考图/)
 assert.match(prompt,/人物：武松（高大健壮）\n服装：玄色短打（玄色粗布短衣）\n道具：哨棒（齐眉木棒）\n发型与妆容：束发/)
 assert.match(prompt,/参考图（按顺序）：\n图1：人物「武松」/);assert.match(prompt,/用户要求：偏写实$/)
 assert.doesNotMatch(prompt,/char_1|cloth_1|prop_1|look_1|img_a|image_ids|selected_image_id|voice|artifacts|[{}"]/)
 const scene=assetPrompt({kind:'scenes',asset:{...base('scene_1','景阳冈','山林'),layout:'山道蜿蜒',entrances:'北侧山口',landmarks:'青石'}})
 assert.equal(scene,'生成对象：场景「景阳冈」的稳定参考图\n描述：山林\n空间布局：山道蜿蜒\n出入口：北侧山口\n固定地标：青石')
 assert.match(assetPrompt({kind:'clothing',asset:{...base('c','校服','蓝白运动服'),group_key:'高二学生'}}),/所属人群：高二学生/)
})

test('默认出图规则只含图片要求，不追加通用作者/审核者长段',async()=>{
 const book=await defaultRuleBook('asset_preparation'),text=JSON.stringify(book)
 assert.match(book.generate[0].text,/每次只生成一张可长期复用的稳定参考图/);assert.ok(book.review.length>=1)
 assert.doesNotMatch(text,/输出契约|Schema|提交当前动作|连续逐字证据|passed/)
})

test('一次生成多项时基础资产先于人物造型，仅缺图的目标才生成',async()=>{
 const look={...base('look','造型',''),character_id:'person',clothing_ids:[],prop_ids:[],hair_and_makeup:''}
 const project={node_states:{shot_design:{status:'confirmed'}},asset_library:{characters:[{...base('person','人物','')}],clothing:[],props:[base('prop','道具',''),{...base('ready','已有图',''),image_ids:['img']}],scenes:[base('scene','场景','')],character_looks:[look]},
  shot_design:{shots:[{characters:[{character_id:'person',look_id:'look'}],scene_id:'scene',props:[{prop_id:'prop'},{prop_id:'ready'}]}]}}
 const executor=new ImageProductionExecutor({projects:{}})
 assert.deepEqual((await executor.createUnits({},project,{})).map(unit=>unit.target_id),['scene','prop','look'])
 assert.deepEqual((await executor.createUnits({},project,{target_id:'ready',regenerate:true})).map(unit=>unit.target_id),['ready'])
 project.node_states.shot_design.status='draft';await assert.rejects(executor.createUnits({},project,{}),/请先完成文字分镜/)
})

test('真实出图使用精简提示词；进行中显示生成中与排队中，失败只标记失败的那一项并带原因',async t=>{
 const f=await fixture(t);for(const stage of ['source_analysis','script_adaptation','shot_design'])await f.run(stage)
 const p=await f.project(),scene=p.asset_library.scenes[0],look=p.asset_library.character_looks[0],id=f.context.projectId
 assert.deepEqual(f.projects.assetImageStates(id),{})
 const original=f.models.generateImage.bind(f.models);let release,entered;const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r)
 f.models.generateImage=async input=>{entered();await gate;throw new Error('测试图片服务失败')}
 const run=await f.production.run('asset_preparation',{}, {...f.context,requestId:randomUUID()});await started
 assert.deepEqual(f.projects.assetImageStates(id),{[scene.id]:{status:'running'},[look.id]:{status:'queued'}})
 assert.deepEqual((await f.projects.snapshot(f.context.sessionId)).asset_image_states,f.projects.assetImageStates(id))
 release();const failed=await f.production.wait(run.group_id);assert.equal(failed.status,'failed')
 const states=f.projects.assetImageStates(id);assert.deepEqual(Object.keys(states),[scene.id]);assert.equal(states[scene.id].status,'failed');assert.match(states[scene.id].reason,/测试图片服务失败/)
 const prompts=[];f.models.generateImage=async input=>{prompts.push(input);return original(input)}
 await f.run('asset_preparation');assert.deepEqual(f.projects.assetImageStates(id),{})
 assert.equal(prompts.length,2);assert.match(prompts[0].prompt,/生成对象：场景「营帐」的稳定参考图/);assert.match(prompts[1].prompt,/生成对象：人物造型「张飞战袍定妆」的稳定参考图/)
 assert.match(prompts[1].prompt,/人物：张飞（魁梧勇猛）\n服装：战袍（深色战袍）/);assert.match(prompts[0].prompt,/每次只生成一张可长期复用的稳定参考图/)
 for(const row of prompts)assert.doesNotMatch(row.prompt,/fixture_zhang|fixture_tent|image_ids|selected_image_id|voice_profile|提交当前动作/)
 assert.equal((await f.project()).node_states.asset_preparation.status,'confirmed')
})
