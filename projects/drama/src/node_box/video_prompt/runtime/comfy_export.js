import {voiceReference} from '../../video_render/runtime/voice_reference.js'
import {readFile} from 'node:fs/promises'
import {crc32} from 'node:zlib'
import {clipEpisodeId} from '../../clip_arrangement/runtime/pipeline.js'
import {promptTitle} from '../../../shared/production/production_stages.js'

const SIZES={
 '21:9':{width:1344,height:576,label:'21:9 (Ultrawide)'},
 '16:9':{width:1344,height:768,label:'16:9 (Widescreen)'},
 '4:3':{width:1024,height:768,label:'4:3 (Standard)'},
 '1:1':{width:768,height:768,label:'1:1 (Square)'},
 '3:4':{width:768,height:1024,label:'3:4 (Portrait Standard)'},
 '9:16':{width:768,height:1344,label:'9:16 (Portrait Widescreen)'},
}
const TEMPLATES={
 text:'video_minimax_h3_t2v.json',
 first_frame:'video_minimax_h3_i2v.json',
 reference:'video_minimax_h3_r2v.json',
}
const LORAS={
 turbo:{
  text:{name:'minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors',steps:8},
  first_frame:{name:'minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors',steps:8},
  reference:{name:'minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors',steps:4},
 },
}
const templateCache=new Map()

export const comfyLoraChoices=Object.freeze([
 {value:'turbo',label:'官方 Turbo LoRA'},
 {value:'none',label:'不使用 LoRA'},
])

export function comfyFileName(project,episodeId){
 const index=project.script_adaptation.data.episodes.findIndex(episode=>episode.id===episodeId)
 return `${project.basic_info.name}${index<0?'':` 第${index+1}集`} ComfyUI.zip`
}

export async function comfyExport({documents,images,project,episodeId,lora='turbo'}){
 if(!['turbo','none'].includes(lora))throw new TypeError('LoRA 选择无效')
 const episodes=project.script_adaptation.data.episodes,prompts=new Map(project.video_prompt.items.map(row=>[row.clip_id,row]))
 if(episodeId&&!episodes.some(episode=>episode.id===episodeId))throw new TypeError('指定的集不存在')
 const clips=[...project.clip_arrangement.clips].sort((a,b)=>a.sequence-b.sequence).filter(clip=>!episodeId||clipEpisodeId(project,clip)===episodeId)
 const ready=clips.filter(clip=>prompts.has(clip.id))
 if(!ready.length)throw new TypeError('尚无视频提示词')
 const files=[],notes=[`${project.basic_info.name} ComfyUI 导出`,'', '把各工作流 JSON 拖进已部署 MiniMax H3 的 ComfyUI。','把 input 目录中的文件复制到该 ComfyUI 的 input 目录。',lora==='turbo'?'本次已打开官方 Turbo LoRA：文生/首尾帧用 fl2v 8 步，多模态用 ref2v 4 步。对方机器需要同名 LoRA 文件。':'本次未启用 LoRA，按 20 步生成。','']
 for(const clip of clips){
  const prompt=prompts.get(clip.id)
  if(!prompt){notes.push(`【${promptTitle(clip,clip.mode)}】尚未生成提示词，已跳过`);continue}
  const episodeIndex=episodes.findIndex(episode=>episode.id===clipEpisodeId(project,clip))
  const folder=episodeIndex<0?'未分集':`第${episodeIndex+1}集`
  const text=(await documents.readArtifact(project.basic_info.id,prompt.prompt_ref)).toString()
  const media=await clipMedia({documents,images,project,clip,prompt})
  const workflow=await fillWorkflow({mode:prompt.mode||clip.mode,prompt:text,duration:clip.duration_seconds,aspect:project.basic_info.aspect_ratio,lora,media})
  const base=`${folder}/分片${String(clip.sequence).padStart(2,'0')}_${({text:'文生视频',first_frame:'首尾帧',reference:'参考生视频'})[clip.mode]||clip.mode}`
  files.push([`${base}.json`,Buffer.from(JSON.stringify(workflow))])
  for(const file of media.files)files.push([`input/${file.name}`,file.bytes])
  notes.push(`【${promptTitle(clip,prompt.mode||clip.mode)}】${base}.json`)
 }
 files.unshift(['使用说明.txt',Buffer.from(notes.join('\n')+'\n')])
 return {name:comfyFileName(project,episodeId),bytes:zipStore(files)}
}

async function clipMedia({documents,images,project,clip,prompt}){
 const files=[],pictures=[],audios=[]
 const addImage=async(imageId,name)=>{files.push({name,bytes:await images.read(imageId)});return name}
 if(clip.mode==='first_frame'){
  if(!clip.first_image_id)throw new TypeError(`分片 ${clip.sequence} 缺少首帧`)
  pictures.push(await addImage(clip.first_image_id,`clip${clip.sequence}_first.png`))
  if(clip.last_image_id)pictures.push(await addImage(clip.last_image_id,`clip${clip.sequence}_last.png`))
 }else if(clip.mode==='reference'){
  if(!prompt.reference_images.length)throw new TypeError(`分片 ${clip.sequence} 缺少参考图`)
  for(const [index,row] of prompt.reference_images.entries())pictures.push(await addImage(row.image_id,`clip${clip.sequence}_picture_${index+1}.png`))
  for(const [index,row] of prompt.voice_references.entries()){
   const name=`clip${clip.sequence}_audio_${index+1}.wav`
   files.push({name,bytes:await voiceReference(await documents.readArtifact(project.basic_info.id,row.audio_ref))});audios.push(name)
  }
 }
 return {files,pictures,audios,first:pictures[0],last:clip.mode==='first_frame'?pictures[1]:undefined}
}

async function loadTemplate(mode){
 const file=TEMPLATES[mode];if(!file)throw new TypeError('分片模式无法导出 ComfyUI')
 if(!templateCache.has(file))templateCache.set(file,JSON.parse(await readFile(new URL(`../templates/${file}`,import.meta.url),'utf8')))
 return structuredClone(templateCache.get(file))
}

export async function fillWorkflow({mode,prompt,duration,aspect,lora,media}){
 const size=SIZES[aspect]||SIZES['16:9'],turbo=lora==='turbo',spec=turbo?LORAS.turbo[mode]:null
 const workflow=await loadTemplate(mode)
 setResolution(workflow,size)
 if(mode==='reference')fillReference(workflow,{prompt,duration,size,turbo,spec,media})
 else fillSubgraph(workflow,{mode,prompt,duration,size,turbo,spec,media})
 return workflow
}

function setResolution(workflow,size){
 for(const node of workflow.nodes||[]){
  if(node.type!=='ResolutionSelector')continue
  node.widgets_values=[size.label,Number((size.width*size.height/1e6).toFixed(2)),32]
  node.widgets_values_named={aspect_ratio:size.label,megapixels:node.widgets_values[1],multiple:32}
 }
}

function fillSubgraph(workflow,{mode,prompt,duration,size,turbo,spec,media}){
 const node=(workflow.nodes||[]).find(row=>row.widgets_values_named?.prompt!=null||Array.isArray(row.widgets_values)&&row.widgets_values.length>=13&&typeof row.widgets_values[0]==='string'&&row.widgets_values[5]?.includes?.('minimax_h3_'))
 if(!node)throw new TypeError('官方模板缺少 MiniMax H3 子图')
 const named=node.widgets_values_named||{}
 named.prompt=prompt;named.width=size.width;named.height=size.height;named.value_1=duration
 named.value=turbo;named.lora_name=spec?.name||named.lora_name;named.strength_model_1=1;named.value_2=spec?.steps||8
 node.widgets_values_named=named
 node.widgets_values=[prompt,size.width,size.height,duration,named.noise_seed??node.widgets_values[4],named.unet_name,named.clip_name,named.vae_name,named.vae_name_1,turbo,named.lora_name,1,named.value_2,named.value_4,named.model_name,named.value_5,named.value_3,named.context_length,named.context_overlap,named.fuse_method,named.freenoise,named.sequential_steps,named.carry_frames,named.split_conds_to_windows]
 const subgraph=(workflow.definitions?.subgraphs||[])[0]
 if(subgraph){
  for(const inner of subgraph.nodes||[]){
   if(inner.type==='LoraLoaderModelOnly'&&spec){inner.widgets_values=[spec.name,1];inner.widgets_values_named={lora_name:spec.name,strength_model:1}}
  }
 }
 if(mode!=='first_frame')return
 const loaders=(workflow.nodes||[]).filter(row=>row.type==='LoadImage')
 if(!loaders[0]||!media.first)throw new TypeError('首尾帧模板缺少首帧加载')
 setLoadImage(loaders[0],media.first)
 if(media.last){
  const last=loaders[1]||cloneLoader(workflow,loaders[0],'LoadImage')
  setLoadImage(last,media.last)
  linkTo(workflow,last,node,'last_frame','IMAGE')
 }
}

function fillReference(workflow,{prompt,duration,size,turbo,spec,media}){
 const text=workflow.nodes.find(node=>node.type==='PrimitiveStringMultiline')
 const target=workflow.nodes.find(node=>node.type==='MiniMaxH3ReferenceToVideo')
 if(!text||!target)throw new TypeError('参考生视频模板不完整')
 text.widgets_values=[prompt];text.widgets_values_named={value:prompt}
 target.widgets_values=[prompt,size.width,size.height,durationFrames(duration),'match']
 target.widgets_values_named={prompt,width:size.width,height:size.height,length:durationFrames(duration),ref_image_size:'match'}
 const durationNode=workflow.nodes.find(node=>node.type==='PrimitiveFloat'&&/Duration/i.test(node.title||''))
 if(durationNode){durationNode.widgets_values=[duration];durationNode.widgets_values_named={value:duration}}
 const turboSwitch=workflow.nodes.find(node=>node.type==='PrimitiveBoolean'&&/Turbo/i.test(node.title||''))
 if(turboSwitch){turboSwitch.widgets_values=[turbo];turboSwitch.widgets_values_named={value:turbo}}
 const loraNode=workflow.nodes.find(node=>node.type==='LoraLoaderModelOnly')
 if(loraNode&&spec){loraNode.widgets_values=[spec.name,1];loraNode.widgets_values_named={lora_name:spec.name,strength_model:1}}
 const stepNode=workflow.nodes.find(node=>node.type==='PrimitiveInt'&&/Lightning/i.test(node.title||''))
 if(stepNode&&spec){stepNode.widgets_values=[spec.steps,'fixed'];stepNode.widgets_values_named={value:spec.steps,fixed:'fixed'}}
 replaceLoaders(workflow,target,'LoadImage',media.pictures,'ref_images.ref_image_','IMAGE')
 replaceLoaders(workflow,target,'LoadAudio',media.audios,'ref_audios.ref_audio_','AUDIO')
}

function durationFrames(seconds){const frames=Math.max(5,Math.round(seconds*24));return frames+(5-frames%17)%17}

function replaceLoaders(workflow,target,type,names,prefix,kind){
 const old=workflow.nodes.filter(node=>node.type===type)
 for(const node of old)removeNode(workflow,node.id)
 names.forEach((name,index)=>{
  const node=cloneLoader(workflow,old[0]||sampleLoader(type),type)
  if(type==='LoadImage')setLoadImage(node,name)
  else{node.widgets_values=[name];node.widgets_values_named={audio:name}}
  ensureInput(target,`${prefix}${index}`,kind)
  linkTo(workflow,node,target,`${prefix}${index}`,kind)
 })
}

function sampleLoader(type){
 if(type==='LoadAudio')return {id:0,type:'LoadAudio',pos:[-990,6400],size:[650,120],flags:{},order:10,mode:0,properties:{'Node name for S&R':'LoadAudio',cnr_id:'comfy-core'},inputs:[],outputs:[{name:'AUDIO',type:'AUDIO',links:[]}],widgets_values:[''],widgets_values_named:{audio:''}}
 return {id:0,type:'LoadImage',pos:[-990,5990],size:[650,400],flags:{},order:10,mode:0,properties:{'Node name for S&R':'LoadImage',cnr_id:'comfy-core'},inputs:[],outputs:[{name:'IMAGE',type:'IMAGE',links:[]},{name:'MASK',type:'MASK',links:null}],widgets_values:['','image'],widgets_values_named:{image:'',upload:'image'}}
}

function cloneLoader(workflow,sample,type){
 const node=structuredClone(sample);node.id=++workflow.last_node_id;node.type=type;node.pos=[(sample.pos?.[0]||0),(sample.pos?.[1]||0)+workflow.nodes.length*20]
 if(node.outputs)for(const output of node.outputs)output.links=output.links?[]:output.links
 workflow.nodes.push(node);return node
}

function setLoadImage(node,name){node.widgets_values=[name,'image'];node.widgets_values_named={image:name,upload:'image'}}

function ensureInput(node,name,type){
 if(node.inputs.some(input=>input.name===name))return
 node.inputs.push({label:name.split('.').at(-1),name,shape:7,type,link:null})
}

function linkTo(workflow,from,to,inputName,type){
 const slot=to.inputs.findIndex(input=>input.name===inputName)
 if(slot<0)throw new TypeError(`模板缺少输入 ${inputName}`)
 const id=++workflow.last_link_id
 workflow.links.push([id,from.id,0,to.id,slot,type])
 to.inputs[slot].link=id
 const output=from.outputs[0];output.links=[...(output.links||[]),id]
}

function removeNode(workflow,id){
 const dropped=new Set((workflow.links||[]).filter(link=>link[1]===id||link[3]===id).map(link=>link[0]))
 workflow.links=(workflow.links||[]).filter(link=>!dropped.has(link[0]))
 workflow.nodes=workflow.nodes.filter(node=>node.id!==id)
 for(const node of workflow.nodes){
  for(const input of node.inputs||[])if(dropped.has(input.link))input.link=null
  for(const output of node.outputs||[])if(output.links)output.links=output.links.filter(link=>!dropped.has(link))
 }
}

export function zipStore(files){
 const locals=[],centrals=[];let offset=0
 for(const [name,data] of files){
  const filename=Buffer.from(name),body=Buffer.isBuffer(data)?data:Buffer.from(data),crc=crc32(body)>>>0
  const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x800,6);local.writeUInt16LE(0,8);local.writeUInt32LE(crc,14);local.writeUInt32LE(body.length,18);local.writeUInt32LE(body.length,22);local.writeUInt16LE(filename.length,26)
  const chunk=Buffer.concat([local,filename,body]);locals.push(chunk)
  const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x800,8);central.writeUInt16LE(0,10);central.writeUInt32LE(crc,16);central.writeUInt32LE(body.length,20);central.writeUInt32LE(body.length,24);central.writeUInt16LE(filename.length,28);central.writeUInt32LE(offset,42)
  centrals.push(Buffer.concat([central,filename]));offset+=chunk.length
 }
 const directory=Buffer.concat(centrals),end=Buffer.alloc(22)
 end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16)
 return Buffer.concat([...locals,directory,end])
}

export function readZip(bytes){
 const files=new Map();let offset=0
 while(offset+30<=bytes.length&&bytes.readUInt32LE(offset)===0x04034b50){
  const nameLen=bytes.readUInt16LE(offset+26),extra=bytes.readUInt16LE(offset+28),size=bytes.readUInt32LE(offset+18)
  const name=bytes.subarray(offset+30,offset+30+nameLen).toString(),start=offset+30+nameLen+extra
  files.set(name,bytes.subarray(start,start+size));offset=start+size
 }
 return files
}
