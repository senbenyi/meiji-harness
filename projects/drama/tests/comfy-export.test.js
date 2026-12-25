import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './helpers/production-fixture.js'
import {fillWorkflow,readZip,comfyExport} from '../src/node_box/video_prompt/runtime/comfy_export.js'

const workflowOf=(files,suffix)=>JSON.parse([...files.entries()].find(([name])=>name.endsWith(suffix))[1].toString())
const subgraph=workflow=>workflow.nodes.find(node=>node.widgets_values_named?.prompt!=null)

test('按模式填写官方模板：Turbo 写入当前两份 LoRA，关闭时不打开 turbo',async()=>{
 const text=await fillWorkflow({mode:'text',prompt:'雨夜街道',duration:5,aspect:'16:9',lora:'turbo',media:{files:[],pictures:[]}})
 const textNode=subgraph(text);assert.equal(textNode.widgets_values_named.prompt,'雨夜街道');assert.equal(textNode.widgets_values_named.value_1,5);assert.equal(textNode.widgets_values_named.width,1344);assert.equal(textNode.widgets_values_named.value,true);assert.equal(textNode.widgets_values_named.lora_name,'minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors');assert.equal(textNode.widgets_values_named.value_2,8)
 const plain=await fillWorkflow({mode:'text',prompt:'雨夜街道',duration:5,aspect:'9:16',lora:'none',media:{files:[],pictures:[]}})
 assert.equal(subgraph(plain).widgets_values_named.value,false);assert.equal(subgraph(plain).widgets_values_named.width,768)
 const frames=await fillWorkflow({mode:'first_frame',prompt:'首尾帧提示',duration:6,aspect:'16:9',lora:'turbo',media:{first:'clip1_first.png',last:'clip1_last.png',pictures:['clip1_first.png','clip1_last.png']}})
 assert.deepEqual(frames.nodes.filter(node=>node.type==='LoadImage').map(node=>node.widgets_values[0]),['clip1_first.png','clip1_last.png'])
 const reference=await fillWorkflow({mode:'reference',prompt:'参考提示',duration:8,aspect:'16:9',lora:'turbo',media:{pictures:['clip2_picture_1.png'],audios:['clip2_audio_1.wav']}})
 assert.equal(reference.nodes.find(node=>node.type==='LoraLoaderModelOnly').widgets_values[0],'minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors')
 assert.equal(reference.nodes.find(node=>node.type==='PrimitiveBoolean'&&/Turbo/i.test(node.title||'')).widgets_values[0],true)
 assert.equal(reference.nodes.find(node=>node.type==='PrimitiveInt'&&/Lightning/i.test(node.title||'')).widgets_values[0],4)
 assert.deepEqual(reference.nodes.filter(node=>node.type==='LoadImage').map(node=>node.widgets_values[0]),['clip2_picture_1.png'])
 assert.deepEqual(reference.nodes.filter(node=>node.type==='LoadAudio').map(node=>node.widgets_values[0]),['clip2_audio_1.wav'])
})

test('导出 ComfyUI ZIP：有提示词的分片生成工作流，缺提示词跳过，错误参数拒绝',async t=>{
 const f=await fixture(t),get=(query='')=>fetch(`${f.api}/production-comfy?session_id=${f.context.sessionId}${query}`)
 for(const stage of ['source_analysis','script_adaptation','asset_design','shot_design','clip_arrangement'])await f.run(stage)
 {const response=await get();assert.notEqual(response.status,200);assert.match(await response.text(),/尚无视频提示词/)}
 await f.run('video_prompt')
 const p=await f.project(),clips=[...p.clip_arrangement.clips].sort((a,b)=>a.sequence-b.sequence)
 const response=await get(),bytes=Buffer.from(await response.arrayBuffer()),files=readZip(bytes)
 assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/zip/)
 assert.ok(response.headers.get('content-disposition').includes(encodeURIComponent('全流程测试 ComfyUI.zip')))
 assert.ok(files.has('使用说明.txt'))
 const jsonName=[...files.keys()].find(name=>name.endsWith('.json'));assert.ok(jsonName)
 const workflow=JSON.parse(files.get(jsonName).toString()),node=subgraph(workflow)
 const prompt=(await f.projects.documents.readArtifact(f.context.projectId,p.video_prompt.items.find(row=>row.clip_id===clips[0].id).prompt_ref)).toString()
 assert.equal(node.widgets_values_named.prompt,prompt);assert.equal(node.widgets_values_named.lora_name,'minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors')
 {const none=readZip(Buffer.from(await (await get('&lora=none')).arrayBuffer()));assert.equal(subgraph(JSON.parse(none.get(jsonName).toString())).widgets_values_named.value,false)}
 {const bad=await get('&lora=style');assert.notEqual(bad.status,200);assert.match(await bad.text(),/LoRA 选择无效/)}
 {const missing=await get('&unit_id=episode_none');assert.notEqual(missing.status,200);assert.match(await missing.text(),/指定的集不存在/)}
 await f.projects.documents.mutate(f.context.projectId,next=>{next.video_prompt.items=next.video_prompt.items.filter(row=>row.clip_id!==clips[1].id);return next})
 const skipped=readZip(Buffer.from(await (await get()).arrayBuffer()))
 assert.equal([...skipped.keys()].filter(name=>name.endsWith('.json')).length,clips.length-1)
 assert.match(skipped.get('使用说明.txt').toString(),/尚未生成提示词，已跳过/)
})

function silentWav(seconds,rate=16000){
 const data=Buffer.alloc(seconds*rate*2),head=Buffer.alloc(44)
 head.write('RIFF',0);head.writeUInt32LE(36+data.length,4);head.write('WAVEfmt ',8);head.writeUInt32LE(16,16);head.writeUInt16LE(1,20);head.writeUInt16LE(1,22);head.writeUInt32LE(rate,24);head.writeUInt32LE(rate*2,28);head.writeUInt16LE(2,32);head.writeUInt16LE(16,34);head.write('data',36);head.writeUInt32LE(data.length,40)
 return Buffer.concat([head,data])
}

test('音色样本发送前垫一层很轻的环境声，时长不变，完全静音处也有声音',async()=>{
 const {voiceReference}=await import('../src/node_box/video_render/runtime/voice_reference.js')
 const {probeBytes}=await import('../src/shared/media/media.js')
 const output=await voiceReference(silentWav(8)),media=await probeBytes(output,'wav')
 assert.equal(media.audio.channels,1);assert.ok(Math.abs(media.duration-8)<0.05)
 const start=output.indexOf('data')+8,rms=(from,to)=>{let sum=0,count=0;for(let i=start+from*96000;i<start+to*96000;i+=2){sum+=output.readInt16LE(i)**2;count++}return Math.sqrt(sum/count)/32768}
 for(const at of [0,3,7])assert.ok(rms(at,at+1)>0.005&&rms(at,at+1)<0.1)
})

test('多模态和首尾帧导出带上对应素材文件',async()=>{
 const png=Buffer.from('png'),wav=silentWav(2)
 const project={basic_info:{id:'p',name:'素材',aspect_ratio:'16:9'},script_adaptation:{data:{episodes:[{id:'e1',title:'一'}]}},shot_design:{shots:[{id:'s1',episode_id:'e1'},{id:'s2',episode_id:'e1'}]},clip_arrangement:{clips:[{id:'c1',sequence:1,duration_seconds:5,mode:'first_frame',first_image_id:'img_first',last_image_id:'img_last',sources:[{shot_id:'s1'}]},{id:'c2',sequence:2,duration_seconds:5,mode:'reference',sources:[{shot_id:'s2'}]}]},video_prompt:{items:[{clip_id:'c1',mode:'first_frame',prompt_ref:'a',reference_images:[],voice_references:[]},{clip_id:'c2',mode:'reference',prompt_ref:'b',reference_images:[{image_id:'img_ref'}],voice_references:[{audio_ref:'voice.wav'}]}]}}
 const documents={readArtifact:async(_,ref)=>Buffer.from(ref==='voice.wav'?wav:ref==='a'?'首尾帧正文':'参考正文')}
 const images={read:async id=>Buffer.from(id)}
 const packed=await comfyExport({documents,images,project,lora:'turbo'}),files=readZip(packed.bytes)
 assert.equal(files.get('input/clip1_first.png').toString(),'img_first');assert.equal(files.get('input/clip2_picture_1.png').toString(),'img_ref');assert.equal(files.get('input/clip2_audio_1.wav').toString('ascii',0,4),'RIFF')
 assert.equal(workflowOf(files,'首尾帧.json').nodes.find(node=>node.type==='LoadImage').widgets_values[0],'clip1_first.png')
 assert.equal(workflowOf(files,'参考生视频.json').nodes.find(node=>node.type==='LoadAudio').widgets_values[0],'clip2_audio_1.wav')
 assert.equal(png.length,3)
})
