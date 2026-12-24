import test from 'node:test'
import assert from 'node:assert/strict'
import {arrangeClips} from '../src/node_box/clip_arrangement/runtime/pipeline.js'
import {editProjectProduct} from '../src/drama_runtime/drama_document.js'
import {fixture} from './helpers/production-fixture.js'

let seq=0
const script_adaptation={data:{episodes:[{id:'e1'},{id:'e2'}]}}
const shot=(id,scene,durations,images=[],episode_id='e1')=>({id,episode_id,sequence:++seq,scene_id:scene,reference_images:images.map(image_id=>({image_id})),beats:durations.map((duration_seconds,i)=>({id:`${id}_b${i+1}`,duration_seconds}))})
const arrange=shots=>arrangeClips({script_adaptation,shot_design:{shots},clip_arrangement:{clips:[]}}).map(clip=>({seconds:clip.duration_seconds,from:clip.sources.map(row=>`${row.shot_id}:${row.beat_ids.length}`).join('+'),mode:clip.mode}))

test('同一镜头内尽量凑满15秒，分片数最少',()=>{
 assert.deepEqual(arrange([shot('a','s1',[5,5,5,5,5,5])]).map(row=>row.seconds),[15,15])
 assert.deepEqual(arrange([shot('a','s1',[7,7,7,7])]).map(row=>row.seconds),[14,14])
})

test('遇到镜头边界即切开，分片不跨镜头也不跨场景',()=>{
 assert.deepEqual(arrange([shot('a','s1',[6]),shot('b','s1',[6]),shot('c','s2',[5,5])]),[{seconds:6,from:'a:1',mode:'text'},{seconds:6,from:'b:1',mode:'text'},{seconds:10,from:'c:2',mode:'text'}])
})

test('不足4秒的零头先并入同场景相邻镜头，没有同场景可并时才跨场景，不整步失败',()=>{
 assert.deepEqual(arrange([shot('a','s1',[3]),shot('b','s1',[6]),shot('c','s2',[8])]).map(row=>row.from),['a:1+b:1','c:1'])
 assert.deepEqual(arrange([shot('a','s1',[8]),shot('b','s2',[3]),shot('c','s3',[14])]).map(row=>row.from),['a:1+b:1','c:1'])
 assert.throws(()=>arrange([shot('a','s1',[2])]),/无法组合成4～15秒的分片/)
})

test('含已绑定素材图的分片为参考生视频，否则为文生视频；内容未变的分片保留原编号',()=>{
 const shots=[shot('a','s1',[6],['img']),shot('b','s1',[6])],project={script_adaptation,shot_design:{shots},clip_arrangement:{clips:[]}}
 const first=arrangeClips(project);assert.deepEqual(first.map(clip=>clip.mode),['reference','text'])
 project.clip_arrangement.clips=first;assert.deepEqual(arrangeClips(project).map(clip=>clip.id),first.map(clip=>clip.id))
})

test('分片不跨集：各集独立凑段，集尾不足4秒的零头只在本集内合并；指定集时只重排该集',()=>{
 const shots=[shot('a','s1',[6]),shot('b','s1',[3]),shot('c','s1',[3],[],'e2'),shot('d','s1',[8],[],'e2')],project={script_adaptation,shot_design:{shots},clip_arrangement:{clips:[]}}
 const all=arrangeClips(project);assert.deepEqual(all.map(clip=>clip.sources.map(row=>row.shot_id).join('+')),['a+b','c+d']);assert.deepEqual(all.map(clip=>clip.sequence),[1,2])
 // 第1集已有人工改过模式的分片，只重排第2集时原样保留
 project.clip_arrangement.clips=all.map((clip,index)=>index?clip:{...clip,mode:'first_frame'})
 shots[3].beats.push({id:'d_b2',duration_seconds:9})
 const second=arrangeClips(project,'e2');assert.equal(second[0].id,all[0].id);assert.equal(second[0].mode,'first_frame')
 assert.deepEqual(second.slice(1).map(clip=>clip.duration_seconds),[11,9]);assert.deepEqual(second.map(clip=>clip.sequence),[1,2,3])
 assert.throws(()=>arrangeClips(project,'missing'),/指定集尚无分镜/)
 assert.throws(()=>arrange([shot('a','s1',[8]),shot('b','s1',[2],[],'e2')]),/第2集节拍无法组合/)
})

test('执行分片编排后直接完成且不接受人工确认；手动改模式保存后仍为完成，分片须覆盖全部节拍',async t=>{
 const f=await fixture(t);for(const stage of ['source_analysis','script_adaptation','shot_design','clip_arrangement'])await f.run(stage)
 const p=await f.project(),node=p.node_states.clip_arrangement;assert.equal(node.status,'confirmed');assert.ok(p.clip_arrangement.clips.length)
 await assert.rejects(f.edit({kind:'confirm_stage',stage:'clip_arrangement',expected_revision:node.product_revision}),/分片编排由程序完成，不提供人工确认/)
 const next=editProjectProduct(p,'clip_arrangement',{clips:p.clip_arrangement.clips},{expectedRevision:node.product_revision});assert.equal(next.node_states.clip_arrangement.status,'confirmed')
 assert.throws(()=>editProjectProduct(p,'clip_arrangement',{clips:[]},{expectedRevision:node.product_revision}),/分片需按顺序覆盖每个节拍且不重复/)
})

test('分片或分镜变化后清理失效的下游：未变分片的提示词保留，消失分片的提示词被清除，重新编排不再因悬空引用失败',async t=>{
 const {pruneClipProducts}=await import('../src/node_box/shared/production/downstream.js'),{assertProjectDocument}=await import('../src/drama_runtime/drama_document.js')
 const f=await fixture(t);for(const stage of ['script_adaptation','shot_design','clip_arrangement','video_prompt'])await f.run(stage,stage==='script_adaptation'?{regenerate:true}:{})
 const before=await f.project(),clips=before.clip_arrangement.clips;assert.ok(clips.length>=2);assert.equal(before.video_prompt.items.length,clips.length)
 // 分镜少了一个节拍：引用它的分片及其提示词被清除，其余保留，文档仍然合法。
 const cut=structuredClone(before),gone=clips.at(-1),beat=gone.sources.at(-1).beat_ids.at(-1);for(const shot of cut.shot_design.shots)shot.beats=shot.beats.filter(row=>row.id!==beat)
 assert.deepEqual(pruneClipProducts(cut),{clips:1,prompts:1,videos:0});assertProjectDocument(cut)
 assert.deepEqual(cut.video_prompt.items.map(row=>row.clip_id),clips.slice(0,-1).map(row=>row.id));assert.equal(cut.node_states.clip_arrangement.status,'partial');assert.equal(cut.node_states.video_prompt.status,'partial')
 // 没有变化时什么都不动。
 const same=structuredClone(before);assert.deepEqual(pruneClipProducts(same),{clips:0,prompts:0,videos:0});assert.deepEqual(same,before)
 // 人工改了节拍时长导致分片重组：重新编排成功，沿用原ID的分片保留提示词。
 await f.projects.documents.mutate(before.basic_info.id,p=>{const first=p.shot_design.shots[0].beats[0];first.duration_seconds=Math.min(15,first.duration_seconds+6);return p})
 await f.run('clip_arrangement');const after=await f.project(),ids=new Set(after.clip_arrangement.clips.map(row=>row.id))
 assert.ok(after.video_prompt.items.every(row=>ids.has(row.clip_id)));for(const clip of clips)if(ids.has(clip.id))assert.ok(after.video_prompt.items.some(row=>row.clip_id===clip.id))
})

test('分片带衔接方式：本集首片开场，同镜头延续，同场景切镜带人物结束状态，换场景，跨集重新开场',()=>{
 const ch=(state)=>[{character_id:'c1',presence:'on_screen',ending_state:state}]
 const shots=[{...shot('a','s1',[10,10]),characters:ch('站在门口')},{...shot('b','s1',[8]),characters:[]},{...shot('c','s2',[8]),characters:[]},{...shot('d','s2',[8],[],'e2'),characters:[]}]
 shots[0].beats[0].action='推门而入'
 const project={script_adaptation,shot_design:{shots},clip_arrangement:{clips:[]},asset_library:{characters:[{id:'c1',name:'张飞'}],scenes:[{id:'s2',name:'后院'}]}}
 const clips=arrangeClips(project)
 assert.deepEqual(clips.map(clip=>clip.transition.type),['start','continue','cut','scene_change','start'])
 assert.match(clips[1].transition.description,/上一片结尾：推门而入/)
 assert.match(clips[2].transition.description,/张飞：站在门口/)
 assert.match(clips[3].transition.description,/“后院”/)
 // 同一来源镜头里下一片换了景别：按切镜衔接，不要求机位不变。
 shots[0].beats[0].shot_size='远景';shots[0].beats[1].shot_size='中景'
 assert.equal(arrangeClips(project)[1].transition.type,'cut')
})
