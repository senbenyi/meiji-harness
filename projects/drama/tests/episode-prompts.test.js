import test from 'node:test'
import assert from 'node:assert/strict'
import {prepareText,compileCandidate} from '../src/node_box/video_prompt/runtime/pipeline.js'
import {modelInput} from '../src/node_box/video_prompt/runtime/context.js'
import {outputContract} from '../src/node_box/shared/agent/contracts.js'
import {fixture,mockClipDraft} from './helpers/production-fixture.js'

const ready=async t=>{const f=await fixture(t);for(const stage of ['source_analysis','script_adaptation','asset_design','shot_design','clip_arrangement'])await f.run(stage);return f}
const promptCalls=f=>f.requests.filter(row=>row.path==='/chat/completions'&&String(row.body.messages[0].content).startsWith('你执行视频提示词/'))

test('生成提示词逐片建单元：每次调用只含一个分片资料并带衔接方式，生成后逐片审核',async t=>{
 const f=await ready(t),p=await f.project(),clips=p.clip_arrangement.clips;assert.ok(clips.length>=2)
 const units=await prepareText(f.projects,p,{});assert.equal(units.length,clips.length);assert.ok(units.every(unit=>unit.clips.length===1&&unit.episode_id===p.script_adaptation.data.episodes[0].id));assert.deepEqual(units.map(unit=>unit.clips[0].clip_id),clips.map(clip=>clip.id))
 assert.deepEqual(Object.keys(outputContract('video_prompt',units[0],'generate').properties),['prompts'])
 const input=modelInput({metadata:{},unit:units[0],action:'generate',candidate:null,rules:'',issues:[]})
 assert.deepEqual(Object.keys(input),['episode','frame','clips','current_prompts','rules','user_requirements','review_feedback','scope','operation'])
 {const shot=input.clips[0].shots[0];for(const key of ['area','background','lighting','camera_side','extras'])assert.ok(Object.hasOwn(shot,key),key);for(const key of ['shot_size','camera','camera_movement','composition'])assert.ok(Object.hasOwn(shot.beats[0],key),key);if(shot.characters[0])for(const key of ['presence','position','facing','ending_state'])assert.ok(Object.hasOwn(shot.characters[0],key),key);assert.equal(typeof input.frame.aspect_ratio,'string')}
 const inputs=units.map(unit=>modelInput({metadata:{},unit,action:'generate',candidate:null,rules:'',issues:[]}).clips[0]);assert.ok(inputs.every(clip=>clip.clip_number===1));assert.deepEqual(inputs.map(clip=>clip.episode_clip_sequence),clips.map(clip=>clip.sequence));assert.equal(inputs[0].transition.type,'start');assert.ok(['continue','cut','scene_change'].includes(inputs[1].transition.type));assert.ok(input.clips[0].descriptions.some(row=>row.type==='人物'&&row.name==='张飞'));for(const clip of inputs)for(const row of clip.descriptions)assert.equal(Object.hasOwn(row,'subject'),clip.mode==='reference'&&clip.subjects.some(item=>item.label===row.subject))
 assert.ok(inputs.every(clip=>clip.previous_clip_ending===undefined),'只用transition衔接');assert.ok(inputs.every(clip=>clip.beat_plan.length>=1&&clip.dialogue_bindings===undefined),'模型只看镜头划分，对白由程序写');assert.deepEqual(Object.keys(outputContract('video_prompt',units[0],'generate').properties.prompts.items.properties.prompt.properties),['beats'])
 assert.ok(!/"(?:id|[a-z_]+_id)":/.test(JSON.stringify(input)),'模型输入不含内部ID')
 await f.run('video_prompt');const done=await f.project(),calls=promptCalls(f)
 assert.equal(calls.length,clips.length*2);for(let i=0;i<clips.length;i++){assert.match(calls[i*2].body.messages[0].content,/视频提示词\/generate/);assert.match(calls[i*2+1].body.messages[0].content,/视频提示词\/review/);const generate=JSON.parse(calls[i*2].body.messages[1].content);assert.equal(generate.input.clips.length,1,'每次只生成一片');assert.equal(JSON.parse(calls[i*2+1].body.messages[1].content).input.current_prompts.length,1,'逐片审核')}
 assert.equal(done.video_prompt.items.length,clips.length);assert.equal(done.node_states.video_prompt.status,'confirmed')
 // 人工发起审核时仍调用模型审核
 await f.run('video_prompt',{review:true});assert.ok(promptCalls(f).some(row=>/视频提示词\/review/.test(row.body.messages[0].content)))
 // 指定分片ID只处理这一片；非首片带上一片结尾和衔接方式
 const single=await prepareText(f.projects,await f.project(),{unit_id:clips[1].id,regenerate:true});assert.equal(single.length,1);assert.deepEqual(single[0].clips.map(clip=>clip.clip_id),[clips[1].id]);assert.equal(single[0].episode_id,p.script_adaptation.data.episodes[0].id);assert.ok(single[0].clips[0].view.transition)
})

test('多片候选逐片校验（编译兼容多片）：未通过的分片连同原因退回，已通过的保留，只重交未通过的即可',async t=>{
 const f=await ready(t),p=await f.project(),units=await prepareText(f.projects,p,{}),unit={...units[0],clips:units.flatMap(row=>row.clips).map((clip,index)=>({...clip,view:{...clip.view,clip_number:index+1}}))},views=unit.clips.map(clip=>clip.view)
 const good=views.map(view=>({clip_number:view.clip_number,prompt:mockClipDraft(view)})),bad=structuredClone(good);bad[1].prompt={shots:null}
 assert.throws(()=>compileCandidate(unit,p,{prompts:bad},{action:'generate'}),error=>/已通过的分片已保留/.test(error.message)&&/分片2：/.test(error.message)&&!/分片1：/.test(error.message))
 const fixed=compileCandidate(unit,p,{prompts:[good[1]]},{action:'generate'});assert.deepEqual(fixed.prompts.map(row=>row.clip_id),unit.clips.map(clip=>clip.clip_id))
 assert.throws(()=>compileCandidate({...unit,id:'other'},p,{prompts:[good[0]]},{action:'generate'}),/尚未提交：分片2/)
 // 修改时未提交的分片沿用原提示词
 const revised=compileCandidate({...unit,id:'revise'},p,{prompts:[good[0]]},{action:'revise',candidate:fixed});assert.equal(revised.prompts.length,unit.clips.length)
})

test('已有有效提示词的分片默认不重写，要求重新生成或全部已有时写全部',async t=>{
 const f=await ready(t);await f.run('video_prompt');let p=await f.project()
 assert.equal((await prepareText(f.projects,p,{})).length,p.clip_arrangement.clips.length)
 p.video_prompt.items=p.video_prompt.items.slice(1)
 const missing=await prepareText(f.projects,p,{});assert.equal(missing.length,1);assert.equal(missing[0].clips[0].clip_id,p.clip_arrangement.clips[0].id)
 assert.equal((await prepareText(f.projects,p,{regenerate:true})).length,p.clip_arrangement.clips.length)
 assert.equal((await prepareText(f.projects,p,{review:true})).length,p.clip_arrangement.clips.length-1)
})

test('多模态分片的资产描述标出参考主体：有参考图的带subject，没有的不带',async()=>{
 const {clipView}=await import('../src/node_box/video_prompt/runtime/context.js')
 const asset=(id,name,extra={})=>({id,name,description:name+'的描述',image_ids:[],selected_image_id:null,...extra})
 const project={asset_library:{characters:[asset('c1','张飞'),asset('c2','刘备')],character_looks:[asset('l1','张飞战甲',{character_id:'c1',costume:'黑甲',prop_ids:[]})],clothing:[],props:[],scenes:[asset('s1','营帐')]}}
 const shot={scene_id:'s1',area:'',background:'',lighting:'',camera_side:'',extras:'',characters:[{character_id:'c1',look_id:'l1',presence:'on_screen',position:'',facing:'',opening_state:'',ending_state:''},{character_id:'c2',look_id:null,presence:'on_screen',position:'',facing:'',opening_state:'',ending_state:''}],props:[],beats:[]}
 const context={mode:'reference',material:{clip:{duration_seconds:5},shots:[shot],pictures:[{label:'<Picture 1>'}],subjects:[{label:'<Subject 1>',asset_id:'c1',name:'张飞',pictures:['<Picture 1>'],sources:[]}],speakers:[],audio:[],dialogue_bindings:[]}}
 const rows=Object.fromEntries(clipView(project,context,1).descriptions.map(row=>[row.name,row.subject]))
 assert.deepEqual(rows,{营帐:undefined,张飞:'<Subject 1>',张飞战甲:'<Subject 1>',刘备:undefined})
})

test('按节拍组装提示词：每个节拍的画面后接它的对白，机位相同的节拍合成一个镜头；模型画面里误写的镜头号、时间、对白和切镜词被清掉，对白、切镜时间和声音由程序写',async()=>{
 const {assemblePrompt}=await import('../src/node_box/video_prompt/runtime/assemble.js')
 const {compilePrompt}=await import('../src/node_box/video_prompt/runtime/h3_prompt.js')
 const beat=(duration_seconds,shot_size,camera,extra={})=>({duration_seconds,action:'动作'+duration_seconds,shot_size,camera,camera_movement:'固定',composition:'居中',effects:'',soundscape:'风声',music:'',dialogues:[],...extra})
 const unit={mode:'text',material:{clip:{duration_seconds:9},shots:[{beats:[beat(4,'全景','正面'),beat(5,'中景','侧面',{dialogues:[{speaker_id:'c1',text:'别站着了。',delivery:{emotion:'热情',pace:'缓'}}]})]}],dialogues:[{speaker_id:'c1',text:'别站着了。'}],speakers:[{character_id:'c1',label:'(S1)',subject:null}],audio:[],pictures:[],subjects:[]}}
 // 段数不符时程序对齐：少了用分镜动作补，多了并入最后一个镜头。
 assert.match(assemblePrompt(unit,{beats:['只有一段']}).integrated_multimodal_description,/\[Shot 2\] At 00:04\.000, 中景，侧面，固定，居中。动作5。/)
 assert.match(assemblePrompt(unit,{beats:['一','二','三']}).integrated_multimodal_description,/\[Shot 2\][^\n]*二 三/)
 const fields=assemblePrompt(unit,{beats:['[Shot 1] At 00:04.000, 青青开门。','随后切到沁沁走进来。(S1)：<d>[Chinese] 别站着了。</d>']},{visual_style:'写实暖调'})
 const body=fields.integrated_multimodal_description
 assert.match(body,/^写实暖调。\n\[Shot 1\] 全景，正面，固定，居中。青青开门。/);assert.match(body,/\[Shot 2\] At 00:04\.000, 中景，侧面，固定，居中。随后转到沁沁走进来。 \(S1\) says in standard Mandarin, excited: <d>\[Chinese\] 别站着了。<\/d>$/)
 assert.match(fields.overall_soundscape,/^风声。 Recorded close and clean: only sounds made by the visible actions/);assert.equal(fields.non_diegetic_music,'N/A');assert.ok(compilePrompt(unit,fields))
})

test('相同机位的相邻节拍合进同一个镜头，各节拍画面按顺序、对白紧跟所属节拍',async()=>{
 const {assemblePrompt,beatPlanView}=await import('../src/node_box/video_prompt/runtime/assemble.js')
 const beat=(duration_seconds,shot_size,dialogues=[])=>({duration_seconds,action:'动作'+duration_seconds,shot_size,camera:'正面',camera_movement:'固定',composition:'',effects:'',soundscape:'',music:'',dialogues})
 const unit={mode:'text',material:{clip:{duration_seconds:9},shots:[{beats:[beat(3,'中景',[{speaker_id:'c1',text:'来了。'}]),beat(3,'中景'),beat(3,'近景')]}],dialogues:[{speaker_id:'c1',text:'来了。'}],speakers:[{character_id:'c1',label:'(S1)',subject:null}],audio:[],pictures:[],subjects:[]}}
 assert.deepEqual(beatPlanView(unit.material).map(row=>[row.beat,row.shot,row.start_seconds]),[[1,1,0],[2,1,3],[3,2,6]])
 const body=assemblePrompt(unit,{beats:['甲开门。','乙进门。','甲微笑。']}).integrated_multimodal_description
 assert.equal(body,'[Shot 1] 中景，正面，固定。甲开门。 (S1) says in standard Mandarin: <d>[Chinese] 来了。</d> 乙进门。\n[Shot 2] At 00:06.000, 近景，正面，固定。甲微笑。')
})

test('声音写法：摘要不带画面动作，音色、画外音和语气用英文短词写在台词前，不以中文出现，环境声只要动作声、背景保持安静',async()=>{
 const {assemblePrompt}=await import('../src/node_box/video_prompt/runtime/assemble.js')
 const {compilePrompt}=await import('../src/node_box/video_prompt/runtime/h3_prompt.js')
 const line=text=>({speaker_id:'c1',text,delivery:{emotion:'有感染力'}})
 const beat=(text,soundscape)=>({duration_seconds:4,action:'青青走进人群',shot_size:'全景',camera:'正面',camera_movement:'固定',composition:'',effects:'',soundscape,music:'',dialogues:text?[line(text)]:[]})
 const unit=(beats,presence)=>({mode:'reference',material:{clip:{duration_seconds:8},shots:[{id:'s1',characters:[{character_id:'c1',presence}],beats}],dialogues:beats.flatMap(row=>row.dialogues),speakers:[{character_id:'c1',label:'(S1)',subject:'<Subject 1>',voice_profile:{description:'清脆甜美，咬字清楚。'}}],audio:[{label:'<Audio 1>',speaker:'(S1)',subject:'<Subject 1>'}],pictures:[{label:'<Picture 1>'}],subjects:[{label:'<Subject 1>',name:'青青',pictures:['<Picture 1>'],sources:[]}]}})
 const narrated=unit([beat('东京有两张时间表。','密集的脚步声和嘈杂的人声'),beat('一张从天黑开始。','电车进站')],'voice_only'),fields=assemblePrompt(narrated,{beats:['人群走过。','电车进站。']})
 assert.equal(fields.summary,'[reference generation + audio reference]')
 assert.match(fields.detailed_description,/<Subject 1> \(S1\), as an off-screen narrator with a crisp, sweet voice, says in standard Mandarin, lively and engaging: <d>\[Chinese\] 东京有两张时间表。<\/d>/)
 assert.match(fields.detailed_description,/\(S1\), as an off-screen narrator with a crisp, sweet voice, says in standard Mandarin, lively and engaging: <d>\[Chinese\] 一张从天黑开始。<\/d>/)
 assert.match(fields.overall_soundscape,/^密集的脚步声和嘈杂的人声。电车进站。 Recorded close and clean/)
 assert.match(fields.subject_definitions,/<Audio 1> is the voice timbre reference for <Subject 1> \(S1\)\.$/m);assert.doesNotMatch(fields.detailed_description,/清脆甜美/)
 assert.ok(compilePrompt(narrated,fields))
 const visible=assemblePrompt(unit([beat('你好。','风声')],'on_screen'),{beats:['青青站定。']});assert.doesNotMatch(visible.detailed_description,/off-screen/)
 const behind=beat('你好。','风声');behind.dialogues[0].delivery.emotion='旁白，亲切';assert.match(assemblePrompt(unit([behind],'on_screen'),{beats:['青青背对镜头走远，画外音响起。']}).detailed_description,/青青背对镜头走远。 <Subject 1> \(S1\), as an off-screen narrator with a crisp, sweet voice, says in standard Mandarin, warm: <d>/)
 const {textPrompt}=await import('../src/node_box/video_render/runtime/text_prompt.js')
 const plain=textPrompt({asset_library:{character_looks:[]}},{material:{subjects:[],dialogues:[behind.dialogues[0]],speakers:[{label:'(S1)',name:'青青',voice_profile:{description:'清脆甜美'}}]}},{integrated_multimodal_description:'[Shot 1] 人群走过。 (S1), as an off-screen narrator with a crisp, sweet voice, says in standard Mandarin, warm: <d>[Chinese] 你好。</d>',overall_soundscape:'风声。',non_diegetic_music:'N/A'})
 assert.match(plain,/（画外音，旁白，亲切）：\{你好。\}/);assert.doesNotMatch(plain,/Mandarin|narrator|voice/)
 const silent=unit([beat('','风声')],'on_screen');silent.material.audio=[]
 const quiet=assemblePrompt(silent,{beats:['青青站定。']});assert.equal(quiet.summary,'[reference generation]');assert.match(quiet.overall_soundscape,/very quiet background\.$/)
 const none=unit([beat('','')],'on_screen');none.material.audio=[];assert.match(assemblePrompt(none,{beats:['青青站定。']}).overall_soundscape,/^只有画面里动作发出的自然声音。 Recorded/)
})
