import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './helpers/production-fixture.js'
import {refreshStale,clearStale,assertUpstreamFresh} from '../src/drama_runtime/stale.js'
import {ClearStaleTool,ProductionContextTool,VisualStyleTool} from '../src/main_agent/tools/production_tools.js'

const ready=async t=>{const f=await fixture(t);for(const stage of ['script_adaptation','shot_design','clip_arrangement','video_prompt'])await f.run(stage,stage==='script_adaptation'?{regenerate:true}:{});return f}
const stale=p=>p.stale_steps.map(row=>row.stage)

test('上级修改后下级过期：只标记该集已有内容的下级，原因写明是哪个上级；其他集和没有内容的步骤不受影响',async t=>{
 const f=await ready(t),p=await f.project(),episode=p.script_adaptation.data.episodes[0].id;assert.deepEqual(p.stale_steps,[])
 // 分镜改动：分片、提示词过期（还没有视频，不标视频）
 const shots=structuredClone(p);shots.shot_design.shots[0].beats[0].action+='（改）';refreshStale(p,shots)
 assert.deepEqual(shots.stale_steps,[{episode_id:episode,stage:'clip_arrangement',reason:'分镜已修改'},{episode_id:episode,stage:'video_prompt',reason:'分镜已修改'}])
 // 程序维护的序号、修订号和参考图绑定不算分镜变化
 const bound=structuredClone(p);bound.shot_design.shots[0].revision++;bound.shot_design.shots[0].sequence=9;assert.deepEqual(refreshStale(p,bound).stale_steps,[])
 // 剧本该集改动：资产、分镜及以下全部过期
 const script=structuredClone(p);script.script_adaptation.data.episodes[0].title+='改';assert.deepEqual(stale(refreshStale(p,script)),['asset_design','shot_design','clip_arrangement','video_prompt'])
 // 资产文字改动：用到它的集从分镜起过期；只换参考图：从分片起过期
 const used=p.shot_design.shots[0].characters[0].character_id,text=structuredClone(p);text.asset_library.characters.find(row=>row.id===used).description+='，左眉有疤'
 assert.deepEqual(stale(refreshStale(p,text)),['shot_design','clip_arrangement','video_prompt']);assert.equal(text.stale_steps[0].reason,'资产设定已修改')
 const portrait=structuredClone(p);portrait.asset_library.characters.find(row=>row.id===used).image_ids.push('img_new');assert.deepEqual(stale(refreshStale(p,portrait)),['clip_arrangement','video_prompt'],'造型没有单独的图时，用的是人物参考图')
 const own=structuredClone(p);own.asset_library.character_looks.filter(row=>row.character_id===used).forEach(row=>row.image_ids.push('img_own'));const ownNext=structuredClone(own);ownNext.asset_library.characters.find(row=>row.id===used).image_ids.push('img_new');assert.deepEqual(refreshStale(own,ownNext).stale_steps,[],'造型都有自己的图时，人物参考图不影响下级')
 const image=structuredClone(p);image.asset_library.character_looks.find(row=>row.character_id===used).image_ids.push('img_new');assert.deepEqual(refreshStale(p,image).stale_steps.map(row=>[row.stage,row.reason]),[['clip_arrangement','参考素材已变化'],['video_prompt','参考素材已变化']])
 // 没被用到的资产改动不影响任何集
 const other=structuredClone(p);other.asset_library.props.push({id:'prop_unused',name:'闲置',description:'没有镜头使用',image_ids:[],selected_image_id:null});assert.deepEqual(refreshStale(p,other).stale_steps,[])
 // 提示词改动：没有视频时没有下级可过期
 const prompt=structuredClone(p);prompt.video_prompt.items[0].prompt_ref='artifacts/other.txt';assert.deepEqual(refreshStale(p,prompt).stale_steps,[])
})

test('过期的上一步不能作为下一步输入；重做完成或人工确认后取消标记，下级继续过期',async t=>{
 const f=await ready(t),before=await f.project(),episode=before.script_adaptation.data.episodes[0].id
 await f.projects.documents.mutate(before.basic_info.id,p=>{p.shot_design.shots[0].beats[0].action+='（人工改动）';return p})
 let p=await f.project();assert.deepEqual(stale(p),['clip_arrangement','video_prompt'])
 assert.throws(()=>assertUpstreamFresh(p,'video_prompt',episode),/第1集的分片编排已过期（分镜已修改）/);assert.doesNotThrow(()=>assertUpstreamFresh(p,'clip_arrangement',episode))
 await assert.rejects(f.production.run('video_prompt',{unit_id:episode},{...f.context,requestId:'blocked'}),/分片编排已过期/)
 // 重做分片：分片不再过期，提示词仍过期
 await f.run('clip_arrangement',{unit_id:episode});p=await f.project();assert.deepEqual(stale(p),['video_prompt'])
 // 主Agent读取过期清单，并在确认后取消标记
 const exec={agent:{session:{id:f.context.sessionId}},callId:'stale-read'},context=JSON.parse(await new ProductionContextTool(f.projects).execute({},exec))
 assert.deepEqual(context.stale_steps,[{episode_id:episode,episode_number:1,stage:'video_prompt',stage_title:'视频提示词',reason:'分镜已修改'}])
 const cleared=JSON.parse(await new ClearStaleTool(f.projects).execute({stage:'video_prompt',episode_id:episode,reason:'只改了动作措辞，提示词仍然对应'},{...exec,callId:'stale-clear'}))
 assert.deepEqual(cleared,{cleared:true,remaining:[]});assert.deepEqual((await f.project()).stale_steps,[])
 await assert.rejects(f.edit({kind:'clear_stale',stage:'video_prompt',episode_id:episode}),/没有过期标记/)
 const copy=structuredClone(before);copy.stale_steps=[{episode_id:episode,stage:'shot_design',reason:'资产设定已修改'}];assert.equal(clearStale(copy,'shot_design',['other']),0);assert.equal(clearStale(copy,'shot_design'),1)
})

test('会话修改整体视觉风格：只改这一项，已有提示词标为过期；内容相同时不保存',async t=>{
 const f=await ready(t),before=await f.project(),exec=callId=>({agent:{session:{id:f.context.sessionId}},callId}),tool=new VisualStyleTool(f.projects)
 const result=JSON.parse(await tool.execute({visual_style:'霓虹色彩浓郁，灯光层次丰富'},exec('style-1'))),p=await f.project()
 assert.equal(result.saved,true);assert.deepEqual(p.basic_info,{...before.basic_info,visual_style:'霓虹色彩浓郁，灯光层次丰富'})
 assert.deepEqual(p.stale_steps.map(row=>[row.stage,row.reason]),[['video_prompt','视觉基调已修改']])
 await assert.rejects(tool.execute({visual_style:'霓虹色彩浓郁，灯光层次丰富'},exec('style-2')),/完全相同/)
})

test('后台正在整理记忆时编辑会等它完成再保存，不报“任务正在执行”',async t=>{
 const f=await fixture(t),id=f.context.projectId,memory=f.production.memoryMaintenance;let done,saved=false
 memory.background.set(id,new Promise(resolve=>{done=resolve}))
 const work=new VisualStyleTool(f.projects).execute({visual_style:'冷色夜景'},{agent:{session:{id:f.context.sessionId}},callId:'style-wait'}).then(()=>{saved=true})
 await new Promise(resolve=>setTimeout(resolve,100));assert.equal(saved,false)
 memory.background.delete(id);done();await work;assert.equal((await f.project()).basic_info.visual_style,'冷色夜景')
})
