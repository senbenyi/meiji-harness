import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './helpers/production-fixture.js'
import {promptsText} from '../src/node_box/video_prompt/runtime/export.js'

test('导出视频提示词：按分片顺序合并保存的全文，缺少的分片写明未生成，没有提示词时报错',async t=>{
 const f=await fixture(t),get=(query='')=>fetch(`${f.api}/production-prompts?session_id=${f.context.sessionId}${query}`)
 for(const stage of ['source_analysis','script_adaptation','asset_design','shot_design','clip_arrangement'])await f.run(stage)
 {const response=await get();assert.notEqual(response.status,200);assert.match(await response.text(),/尚无视频提示词/)}
 await f.run('video_prompt')
 const p=await f.project(),clips=[...p.clip_arrangement.clips].sort((a,b)=>a.sequence-b.sequence);assert.ok(clips.length>=2)
 const bodies=await Promise.all(clips.map(async clip=>(await f.projects.documents.readArtifact(f.context.projectId,p.video_prompt.items.find(row=>row.clip_id===clip.id).prompt_ref)).toString()))
 const response=await get(),text=await response.text()
 assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/text\/plain; charset=utf-8/)
 assert.ok(response.headers.get('content-disposition').includes(encodeURIComponent('全流程测试 视频提示词.txt')))
 assert.match(text,/^全流程测试 视频提示词\n\n第1集 /)
 let at=0;for(const [index,body]of bodies.entries()){const title=text.indexOf(`【分片 ${clips[index].sequence} · `,at);assert.ok(title>=at);const found=text.indexOf(body,title);assert.ok(found>title);at=found+body.length}
 const episode=p.script_adaptation.data.episodes[0],single=await get(`&unit_id=${episode.id}`)
 assert.ok(single.headers.get('content-disposition').includes(encodeURIComponent('全流程测试 第1集 视频提示词.txt')));assert.equal(await single.text(),text)
 {const missing=await get('&unit_id=episode_none');assert.notEqual(missing.status,200);assert.match(await missing.text(),/指定的集不存在/)}
 await f.projects.documents.mutate(f.context.projectId,next=>{next.video_prompt.items=next.video_prompt.items.filter(row=>row.clip_id!==clips[1].id);return next})
 assert.match(await (await get()).text(),new RegExp(`【分片 ${clips[1].sequence} · [^】]+】\\n\\n（尚未生成提示词）`))
})

test('导出多集：指定集只含该集，超过16000字的正文不截断',async()=>{
 const long='长'.repeat(40000),clip=(id,sequence,shot)=>({id,sequence,duration_seconds:5,mode:'text',sources:[{shot_id:shot}]})
 const project={basic_info:{id:'p',name:'双集'},script_adaptation:{data:{episodes:[{id:'e1',title:'出发'},{id:'e2',title:'归来'}]}},shot_design:{shots:[{id:'s1',episode_id:'e1'},{id:'s2',episode_id:'e2'}]},clip_arrangement:{clips:[clip('c2',2,'s2'),clip('c1',1,'s1')]},video_prompt:{items:[{clip_id:'c2',mode:'text',prompt_ref:'b'},{clip_id:'c1',mode:'text',prompt_ref:'a'}]}}
 const documents={readArtifact:async(_,ref)=>Buffer.from(ref==='a'?'第一片正文':long)}
 const all=await promptsText(documents,project),second=await promptsText(documents,project,'e2')
 assert.ok(all.indexOf('第1集 出发')<all.indexOf('第一片正文')&&all.indexOf('第一片正文')<all.indexOf('第2集 归来'));assert.ok(all.includes(long))
 assert.ok(second.includes(long)&&!second.includes('第一片正文')&&!second.includes('第1集'))
})
