import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {promptContext} from '../src/node_box/video_prompt/runtime/context.js'
import {compilePrompt,parsePrompt,validateStoredReferences} from '../src/node_box/video_prompt/runtime/h3_prompt.js'
import {fixture,mockPrompt} from './helpers/production-fixture.js'

function sample(mode='reference'){
 const character=(id,image)=>({id,name:id,description:'warrior',image_ids:[image],voice_profile:{description:'deep voice',reference_audio_ref:null,revision:1}})
 const project={asset_library:{characters:[character('char_a','img_a'),character('char_b','img_b')],scenes:[{id:'scene_a',name:'tent',description:'canvas tent',image_ids:['img_scene']}],character_looks:[{id:'look_a',character_id:'char_a',name:'armored warrior',description:'dark armor',image_ids:['img_look']}],clothing:[],props:[]},shot_design:{shots:[{id:'shot_1',characters:[],reference_images:[{image_id:'img_b'},{image_id:'img_look'},{image_id:'img_a'},{image_id:'img_scene'}],beats:[{id:'beat_1',dialogues:[{speaker_id:'char_a',text:'来战！'},{speaker_id:'char_b',text:'好！'}]}]}]}}
 const clip={id:'clip_1',mode,duration_seconds:10,first_image_id:mode==='first_frame'?'img_a':null,last_image_id:null,sources:[{shot_id:'shot_1',beat_ids:['beat_1']}]}
 return {project,clip,unit:promptContext(project,clip)}
}
test('固定发送顺序，定妆与人物合并主体，说话人按本片发声次序编号',()=>{
 const {unit}=sample();assert.deepEqual(unit.allowed_image_ids,['img_b','img_look','img_a','img_scene'])
 assert.deepEqual(unit.material.subjects[1].pictures,['<Picture 2>','<Picture 3>'])
 assert.deepEqual(unit.material.speakers.map(s=>[s.label,s.subject]),[['(S1)','<Subject 2>'],['(S2)','<Subject 1>']])
 const fields=mockPrompt(unit),text=compilePrompt(unit,fields);assert.ok(compilePrompt(unit,{...fields,subject_definitions:fields.subject_definitions.replaceAll('> is','>: is')}));assert.deepEqual(parsePrompt(unit,text),fields);assert.ok(!text.includes('img_'))
 assert.throws(()=>validateStoredReferences(unit,{mode:'reference',reference_images:[...unit.allowed_image_ids].reverse().map(image_id=>({image_id})),voice_references:[]}),/参考顺序/)
})
test('结构、编号、原语对白、说话人和切镜错误在保存前拒绝',()=>{
 const {unit}=sample(),valid=mockPrompt(unit)
 const invalid=[
  {...valid,summary:undefined},
  {...valid,detailed_description:valid.detailed_description+' <Picture 9>'},
  {...valid,detailed_description:valid.detailed_description.replace('来战！','迎战！')},
  {...valid,detailed_description:valid.detailed_description.replace('(S1) says','(S2) says')},
  {...valid,detailed_description:valid.detailed_description+' [Shot 3] At 00:03.000, Cut away.'},
  {...valid,detailed_description:valid.detailed_description+' Cut to a close-up.'},
  {...valid,detailed_description:valid.detailed_description+' 随后切到张飞的近景。'},
  {...valid,detailed_description:valid.detailed_description+' img_abc'},
  {...valid,overall_soundscape:'a'.repeat(7001)}
 ]
 for(const fields of invalid)assert.throws(()=>compilePrompt(unit,fields),/H3提示词/)
 // 越界的切镜时间由程序按节拍边界改正，不再退回模型。
 assert.match(compilePrompt(unit,{...valid,detailed_description:valid.detailed_description+' [Shot 2] At 00:10.000, Cut away.'}),/\[Shot 2\] At 00:0\d\.\d{3}, Cut away/)
 // 描述文字可以用中文书写；固定结构保持原样。
 assert.match(compilePrompt(unit,{...valid,detailed_description:valid.detailed_description+' 营帐内烛光摇曳，镜头缓慢推近。',overall_soundscape:'帐外风声，帐内烛火轻响。'}),/营帐内烛光摇曳/)
 assert.throws(()=>parsePrompt(unit,'普通中文旧提示词'),/重新生成/)
 assert.throws(()=>parsePrompt(unit,'extra instruction\n'+compilePrompt(unit,valid)),/结构外前缀/)
 const cut={...valid,detailed_description:valid.detailed_description+' [Shot 2] At 00:03.000, The opponent steps back.'};assert.ok(compilePrompt(unit,cut))
})
test('文本、首帧及首尾帧按base三段编译，音频独立编号并绑定说话人',()=>{
 for(const mode of ['text','first_frame']){const {project,clip}=sample(mode);for(const last of [null,'img_b']){clip.last_image_id=last;const unit=promptContext(project,clip),fields=mockPrompt(unit),text=compilePrompt(unit,fields);assert.deepEqual(parsePrompt(unit,text),fields);if(mode==='first_frame')assert.ok(text.startsWith(last?'How the reference pictures align':'For the target video'))}}
 const {project,clip}=sample();project.asset_library.characters[0].voice_profile.reference_audio_ref='artifacts/voice.wav';const unit=promptContext(project,clip),fields=mockPrompt(unit)
 assert.equal(unit.material.audio[0].label,'<Audio 1>');assert.equal(unit.material.audio[0].subject,'<Subject 2>');assert.ok(compilePrompt(unit,fields).includes('[reference generation + audio reference]'))
 assert.throws(()=>compilePrompt(unit,{...fields,subject_definitions:fields.subject_definitions.replace('<Audio 1> provides','<Audio 2> provides')}),/未提供/)
})
test('真实发送保留官方六段和图片顺序，引用变化时在视频调用前失败',async t=>{
 const f=await fixture(t);await f.models.save({video:{model:'MiniMax-H3'}});for(const stage of ['source_analysis','script_adaptation','shot_design','asset_preparation','reference_binding','clip_arrangement','video_prompt'])await f.run(stage)
 let p=await f.project(),item=p.video_prompt.items[0],clip=p.clip_arrangement.clips[0]
 await f.run('video_render',{unit_id:clip.id});const sent=f.requests.filter(r=>r.path==='/videos/generations')[0].body
 assert.equal(sent.prompt,(await f.projects.documents.readArtifact(p.basic_info.id,item.prompt_ref)).toString());assert.ok(sent.prompt.startsWith('subject_definitions:\n'));assert.ok(sent.prompt.includes('<Subject 1>'));assert.ok(sent.prompt.includes('<d>[Chinese] 来战！</d>'))
 await f.projects.documents.mutate(p.basic_info.id,next=>{next.video_prompt.items[0].reference_images.reverse();return next})
 const count=f.requests.filter(r=>r.path==='/videos/generations').length,started=await f.production.run('video_render',{unit_id:clip.id,regenerate:true},{...f.context,requestId:randomUUID()}),result=await f.production.wait(started.group_id)
 assert.equal(result.status,'failed');assert.match(result.reason,/参考顺序/);assert.equal(f.requests.filter(r=>r.path==='/videos/generations').length,count)
})

test('未绑定图片的发声人保持无主体映射；漏写对白语言时给出明确修复格式',()=>{
 const {project,clip}=sample();project.shot_design.shots[0].reference_images=[{image_id:'img_b'},{image_id:'img_scene'}]
 const unit=promptContext(project,clip),fields=mockPrompt(unit)
 assert.equal(unit.material.speakers[0].subject,null);assert.equal(unit.material.dialogue_bindings[0].reference,'unreferenced speaker (S1)')
 assert.equal(unit.material.dialogue_bindings[0].dialogue,'(S1)：<d>[Chinese] 来战！</d>');assert.equal(unit.material.dialogue_bindings[0].tag,'<d>[Chinese] 来战！</d>');assert.ok(compilePrompt(unit,fields))
 assert.throws(()=>compilePrompt(unit,{...fields,detailed_description:fields.detailed_description.replace('(S1) says','<Subject 1> (S1) says')}),/没有参考主体/)
 assert.throws(()=>compilePrompt(unit,{...fields,detailed_description:fields.detailed_description.replace('<d>[Chinese]','<d>')}),/缺少语言标签/)
})

test('同一句对白允许跨切镜分成多个d标签，仍拒绝缺词、重复和换说话人',()=>{
 const {unit}=sample(),fields=mockPrompt(unit)
 const body=fields.detailed_description.replace('<d>[Chinese] 来战！</d>','<d>[Chinese] 来</d> Cut to [Shot 2] At 00:02.000, <Subject 2> (S1) says: <d>[Chinese] 战！</d>')
 const text=compilePrompt(unit,{...fields,detailed_description:body});assert.ok(text.includes('[Shot 2]'));assert.ok(parsePrompt(unit,text))
 for(const invalid of [body.replace('战！</d>','！</d>'),body.replace('战！</d>','来战！</d>'),body.replace('[Shot 2] At 00:02.000, <Subject 2> (S1)','[Shot 2] At 00:02.000, <Subject 1> (S2)')])assert.throws(()=>compilePrompt(unit,{...fields,detailed_description:invalid}),/H3提示词/)
})

test('主体与音频定义按标签解析，同行、列表与声线补充不改变图片映射',()=>{
 const {project,clip}=sample();project.asset_library.characters[0].voice_profile.reference_audio_ref='artifacts/a.wav';project.asset_library.characters[1].voice_profile.reference_audio_ref='artifacts/b.wav'
 const unit=promptContext(project,clip),fields=mockPrompt(unit)
 for(const separator of [' ','\n  - ','\n\t']){
  const definitions=fields.subject_definitions.replaceAll('\n',separator)+' <Subject 2> (S1) has a deep voice.'
  const candidate={...fields,subject_definitions:definitions,retention_analysis:fields.retention_analysis.replaceAll('\n',separator)}
  assert.ok(parsePrompt(unit,compilePrompt(unit,candidate)))
 }
 const definitions=fields.subject_definitions.replaceAll('\n',' ')
 assert.throws(()=>compilePrompt(unit,{...fields,subject_definitions:definitions.replace('<Picture 1>','<Picture 4>')}),/Subject 1.*Picture 1/)
 assert.throws(()=>compilePrompt(unit,{...fields,subject_definitions:definitions.replace('<Audio 1> provides the voice for <Subject 2> (S1)','<Audio 1> provides the voice for <Subject 1> (S2)')}),/Audio 1.*声线映射/)
})

test('保留标记属于各自主体，同行排列不能借用后一主体的说明',()=>{
 const {unit}=sample(),fields=mockPrompt(unit)
 const retention=fields.retention_analysis.replaceAll('\n',' ').replace('<Subject 1> (appears in [Shot 1]): fully_preserved','<Subject 1> (appears in [Shot 1]):')
 assert.throws(()=>compilePrompt(unit,{...fields,retention_analysis:retention}),/Subject 1.*缺少参考保留/)
})

test('多个主体来源和保留说明遗漏一次返回，避免逐项修复耗尽轮次',()=>{
 const {unit}=sample(),fields=mockPrompt(unit)
 assert.throws(()=>compilePrompt(unit,{...fields,subject_definitions:'<Subject 1> a warrior from <Picture 1>.',retention_analysis:'<Subject 1> fully_preserved.'}),error=>{
  assert.match(error.message,/Subject 2.*Picture 2.*Picture 3/);assert.match(error.message,/Subject 2.*缺少参考保留/)
  assert.match(error.message,/Subject 3.*Picture 4/);assert.match(error.message,/Subject 3.*缺少参考保留/);return true
 })
})

test('切镜时间在标签前时编译为官方顺序，保留原候选，越界或缺时间由程序改正',()=>{
 const {unit}=sample(),fields=mockPrompt(unit)
 const body=fields.detailed_description+' At 00:03.000, [Shot 2] cut to the opponent.'
 const candidate={...fields,detailed_description:body},text=compilePrompt(unit,candidate)
 assert.equal(candidate.detailed_description,body);assert.ok(text.includes('[Shot 2] At 00:03.000, cut to the opponent.'))
 assert.ok(parsePrompt(unit,text));assert.ok(!compilePrompt(unit,{...fields,detailed_description:body.replace('00:03.000','00:10.000')}).includes('00:10.000'),'越界时间由程序改正')
 assert.match(compilePrompt(unit,{...fields,detailed_description:body.replace('At 00:03.000, ','')}),/\[Shot 2\] At \d{2}:\d{2}\.\d{3}, cut to/,'缺时间由程序按节拍边界补上')
 assert.throws(()=>compilePrompt(unit,{...fields,detailed_description:body.replace('[Shot 2]','[Shot 3]')}),/编号/)
})

test('对白标签与本片对白一一对应但漏写说话人编号时，程序按固定编号补上',async()=>{
 const {validatePrompt}=await import('../src/node_box/video_prompt/runtime/h3_prompt.js')
 const unit={mode:'text',material:{clip:{duration_seconds:5},dialogues:[{speaker_id:'c1',text:'别站着了。'}],speakers:[{character_id:'c1',label:'(S1)',subject:null}],audio:[],pictures:[],subjects:[]}}
 const fields=validatePrompt(unit,{integrated_multimodal_description:'写实风格。[Shot 1] 中景，青青侧身让开。<d>[Chinese] 别站着了。</d>',overall_soundscape:'脚步声。',non_diegetic_music:'N/A'})
 assert.match(fields.integrated_multimodal_description,/\(S1\)：<d>\[Chinese\] 别站着了。<\/d>/)
 assert.throws(()=>validatePrompt(unit,{integrated_multimodal_description:'写实风格。[Shot 1] 中景。<d>[Chinese] 别站。</d>',overall_soundscape:'脚步声。',non_diegetic_music:'N/A'}),/对白/)
})

test('首镜误写时间时去掉，后续镜头漏写切镜时间时按节拍边界补上',async()=>{
 const {validatePrompt}=await import('../src/node_box/video_prompt/runtime/h3_prompt.js')
 const unit={mode:'text',material:{clip:{duration_seconds:9},shots:[{beats:[{duration_seconds:4},{duration_seconds:5}]}],dialogues:[],speakers:[],audio:[],pictures:[],subjects:[]}}
 const fields=validatePrompt(unit,{integrated_multimodal_description:'写实风格。[Shot 1] At 00:04.000, 全景，门铃响。[Shot 2] 中景，侧身让开。',overall_soundscape:'脚步声。',non_diegetic_music:'N/A'})
 assert.match(fields.integrated_multimodal_description,/\[Shot 1\] 全景/);assert.match(fields.integrated_multimodal_description,/\[Shot 2\] At 00:04\.000, 中景/)
})

test('模型把切镜时间写成各镜结束时间时，程序整体前移成开始时间',async()=>{
 const {validatePrompt}=await import('../src/node_box/video_prompt/runtime/h3_prompt.js')
 const unit={mode:'text',material:{clip:{duration_seconds:9},shots:[{beats:[{duration_seconds:4},{duration_seconds:5}]}],dialogues:[],speakers:[],audio:[],pictures:[],subjects:[]}}
 const fields=validatePrompt(unit,{integrated_multimodal_description:'暖光。\n\n[Shot 1] At 00:04.000, 全景，门铃响。\n\n[Shot 2] At 00:09.000, 中景，侧身让开。',overall_soundscape:'脚步声。',non_diegetic_music:'N/A'})
 assert.match(fields.integrated_multimodal_description,/\[Shot 1\] 全景/);assert.match(fields.integrated_multimodal_description,/\[Shot 2\] At 00:04\.000, 中景/)
})

test('参考图穿的是另一套衣服时，程序写明本镜头的衣服和发型，近景省掉裤子和鞋',async()=>{
 const {assemblePrompt,visibleWardrobe}=await import('../src/node_box/video_prompt/runtime/assemble.js')
 const look={description:'26岁女性，鹅蛋脸，茶棕色长发放下，用于上班前做发型',costume:'灰色宽松连帽衫，内搭白色T恤；下身黑色休闲长裤，白色运动鞋。'}
 assert.deepEqual(visibleWardrobe(look,'近景'),{hair:['茶棕色长发放下'],costume:['灰色宽松连帽衫','内搭白色T恤']})
 assert.deepEqual(visibleWardrobe(look,'中景').costume,['灰色宽松连帽衫','内搭白色T恤','下身黑色休闲长裤']);assert.equal(visibleWardrobe(look,'全景').costume.length,4)
 assert.deepEqual(visibleWardrobe({costume:'香槟色缎面长裙，银色高跟鞋'},'特写').costume,['香槟色缎面长裙'],'连衣裙在近景仍要写')
 const beat=(id,shot_size)=>({id,shot_size,camera:'平拍',camera_movement:'固定',action:'站着',duration_seconds:3,dialogues:[]})
 const project={asset_library:{characters:[{id:'char',name:'玲奈',description:'女',image_ids:['img_person'],voice_profile:{description:'',reference_audio_ref:null,revision:0}}],scenes:[],clothing:[],props:[],
  character_looks:[{id:'hoodie',character_id:'char',name:'连帽衫',...look,image_ids:[],prop_ids:[]}]},
  shot_design:{shots:[{id:'shot',characters:[{character_id:'char',look_id:'hoodie',presence:'on_screen'}],reference_images:[{image_id:'img_person'}],beats:[beat('b1','近景'),beat('b2','全景')]}]}}
 const unit=promptContext(project,{id:'clip',mode:'reference',duration_seconds:6,sources:[{shot_id:'shot',beat_ids:['b1','b2']}]})
 const fields=assemblePrompt(unit,{beats:['<Subject 1>看向窗外。','<Subject 1>站起来。']}),body=fields.detailed_description
 assert.match(body,/<Subject 1>（穿着灰色宽松连帽衫，内搭白色T恤，茶棕色长发放下）看向窗外/);assert.match(body,/<Subject 1>（穿着黑色休闲长裤，白色运动鞋）站起来/,'后面的全景只补前面没写的部分')
 assert.match(fields.retention_analysis,/partially_preserved/);assert.ok(compilePrompt(unit,fields))
 assert.match(assemblePrompt(unit,{beats:['玲奈看向窗外。','玲奈站起来。']}).detailed_description,/<Subject 1>（穿着[^）]*）看向窗外/,'写了名字时换成编号')
 assert.match(assemblePrompt(unit,{beats:['窗外下雨。','她站起来。']}).detailed_description,/<Subject 1>穿着/,'都没写时程序补一句')
 project.asset_library.character_looks[0].image_ids=['img_hoodie'];assert.deepEqual(promptContext(project,{id:'clip',mode:'reference',duration_seconds:6,sources:[{shot_id:'shot',beat_ids:['b1']}]}).material.wardrobe,[],'有自己的图就不用文字换装')
})

test('机位里的人物用编号；多人同框时去掉隔着某人肩膀拍的写法，单人背后跟拍保留',async()=>{
 const {cameraText}=await import('../src/node_box/video_prompt/runtime/assemble.js'),subjects=[{label:'<Subject 1>',name:'佐伯健/佐伯'},{label:'<Subject 2>',name:'林夏'},{label:'<Subject 3>',name:'中野'}]
 const both=['<Subject 1>','<Subject 2>']
 assert.deepEqual(cameraText(['林夏肩后，平拍佐伯四分之三正面，过肩','固定','左前景是林夏虚化的肩与发侧，佐伯在画面右侧三分线，后景为酒瓶架'],subjects,both),['平拍<Subject 1>四分之三正面','固定','<Subject 1>在画面右侧三分线，后景为酒瓶架'])
 assert.deepEqual(cameraText(['林夏肩后，过肩平拍佐伯'],subjects,both),['平拍<Subject 1>'])
 assert.deepEqual(cameraText(['佐伯头肩在右侧三分之一处'],subjects,both),['<Subject 1>头肩在右侧三分之一处'])
 assert.deepEqual(cameraText(['林夏身后约两米，背面，中野站在远处'],subjects,['<Subject 2>']),['<Subject 2>身后约两米，背面，中野站在远处'])
})
