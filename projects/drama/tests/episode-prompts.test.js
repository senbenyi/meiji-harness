import test from 'node:test'
import assert from 'node:assert/strict'
import {prepareText,compileCandidate} from '../src/node_box/video_prompt/runtime/pipeline.js'
import {modelInput} from '../src/node_box/video_prompt/runtime/context.js'
import {outputContract} from '../src/node_box/shared/agent/contracts.js'
import {fixture,mockClipPrompt} from './helpers/production-fixture.js'

const ready=async t=>{const f=await fixture(t);for(const stage of ['source_analysis','script_adaptation','asset_design','shot_design','clip_arrangement'])await f.run(stage);return f}
const promptCalls=f=>f.requests.filter(row=>row.path==='/chat/completions'&&String(row.body.messages[0].content).startsWith('你执行视频提示词/'))

test('生成提示词按集建单元：固定输入只含本集分片资料，一次调用写完整集，随后一次调用审核整集',async t=>{
 const f=await ready(t),p=await f.project(),clips=p.clip_arrangement.clips;assert.ok(clips.length>=2)
 const units=await prepareText(f.projects,p,{});assert.equal(units.length,1);assert.equal(units[0].episode_id,p.script_adaptation.data.episodes[0].id);assert.equal(units[0].clips.length,clips.length)
 assert.deepEqual(Object.keys(outputContract('video_prompt',units[0],'generate').properties),['prompts'])
 const input=modelInput({metadata:{},unit:units[0],action:'generate',candidate:null,rules:'',issues:[]})
 assert.deepEqual(Object.keys(input),['episode','frame','clips','current_prompts','rules','user_requirements','review_feedback','scope','operation'])
 {const shot=input.clips[0].shots[0];for(const key of ['area','background','lighting','camera_side','extras'])assert.ok(Object.hasOwn(shot,key),key);for(const key of ['shot_size','camera','camera_movement','composition'])assert.ok(Object.hasOwn(shot.beats[0],key),key);if(shot.characters[0])for(const key of ['presence','position','facing','ending_state'])assert.ok(Object.hasOwn(shot.characters[0],key),key);assert.equal(typeof input.frame.aspect_ratio,'string')}
 assert.deepEqual(input.clips.map(clip=>clip.clip_number),clips.map((_,index)=>index+1));assert.ok(input.clips[0].descriptions.some(row=>row.type==='人物'&&row.name==='张飞'))
 assert.equal(input.clips[0].previous_clip_ending,undefined);assert.equal(typeof input.clips[1].previous_clip_ending,'string')
 assert.ok(!/"(?:id|[a-z_]+_id)":/.test(JSON.stringify(input)),'模型输入不含内部ID')
 await f.run('video_prompt');const done=await f.project(),calls=promptCalls(f)
 assert.equal(calls.length,2);assert.match(calls[0].body.messages[0].content,/视频提示词\/generate/);assert.match(calls[1].body.messages[0].content,/视频提示词\/review/)
 {const review=JSON.parse(calls[1].body.messages[1].content);assert.equal(review.input.current_prompts.length,clips.length,'审核一次看到整集全部分片的提示词')}
 assert.equal(done.video_prompt.items.length,clips.length);assert.equal(done.node_states.video_prompt.status,'confirmed')
 // 人工发起审核时仍调用模型审核
 await f.run('video_prompt',{review:true});assert.ok(promptCalls(f).some(row=>/视频提示词\/review/.test(row.body.messages[0].content)))
 // 指定分片ID只处理这一片，仍是所在集的单元；非首片带上一片结尾用于衔接
 const single=await prepareText(f.projects,await f.project(),{unit_id:clips[1].id,regenerate:true});assert.equal(single.length,1);assert.deepEqual(single[0].clips.map(clip=>clip.clip_id),[clips[1].id]);assert.equal(single[0].episode_id,p.script_adaptation.data.episodes[0].id);assert.equal(typeof single[0].clips[0].view.previous_clip_ending,'string')
})

test('整集提示词逐片校验：未通过的分片连同原因退回，已通过的保留，只重交未通过的即可',async t=>{
 const f=await ready(t),p=await f.project(),[unit]=await prepareText(f.projects,p,{}),views=unit.clips.map(clip=>clip.view)
 const good=views.map(view=>({clip_number:view.clip_number,prompt:mockClipPrompt(view)})),bad=structuredClone(good);const key=Object.keys(bad[1].prompt)[0];bad[1].prompt[key]=bad[1].prompt[key].replace('[Shot 1]','')
 assert.throws(()=>compileCandidate(unit,p,{prompts:bad},{action:'generate'}),error=>/已通过的分片已保留/.test(error.message)&&/分片2：/.test(error.message)&&!/分片1：/.test(error.message))
 const fixed=compileCandidate(unit,p,{prompts:[good[1]]},{action:'generate'});assert.deepEqual(fixed.prompts.map(row=>row.clip_id),unit.clips.map(clip=>clip.clip_id))
 assert.throws(()=>compileCandidate({...unit,id:'other'},p,{prompts:[good[0]]},{action:'generate'}),/尚未提交：分片2/)
 // 修改时未提交的分片沿用原提示词
 const revised=compileCandidate({...unit,id:'revise'},p,{prompts:[good[0]]},{action:'revise',candidate:fixed});assert.equal(revised.prompts.length,unit.clips.length)
})

test('已有有效提示词的分片默认不重写，要求重新生成或全部已有时写全部',async t=>{
 const f=await ready(t);await f.run('video_prompt');let p=await f.project()
 assert.equal((await prepareText(f.projects,p,{}))[0].clips.length,p.clip_arrangement.clips.length)
 p.video_prompt.items=p.video_prompt.items.slice(1)
 const missing=await prepareText(f.projects,p,{});assert.equal(missing[0].clips.length,1);assert.equal(missing[0].clips[0].clip_id,p.clip_arrangement.clips[0].id)
 assert.equal((await prepareText(f.projects,p,{regenerate:true}))[0].clips.length,p.clip_arrangement.clips.length)
 assert.equal((await prepareText(f.projects,p,{review:true}))[0].clips.length,p.clip_arrangement.clips.length-1)
})
