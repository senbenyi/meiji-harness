import {promptContext} from '../../video_prompt/runtime/context.js'
import {parsePrompt,validateStoredReferences} from '../../video_prompt/runtime/h3_prompt.js'
import {textPrompt} from './text_prompt.js'
import {voiceReference} from './voice_reference.js'
import {videoUsesReferences} from '../../../settings/model-settings.js'
import {UnitProductionExecutor} from '../../shared/production/unit_executor.js'
import {uid,readJSON} from '../../shared/production/execution_support.js'
import {probeBytes} from '../../../shared/media/media.js'
import {upsert} from '../../../shared/text/source.js'
import {clipEpisodeId} from '../../clip_arrangement/runtime/pipeline.js'

/** 分片和提示词与提交时一致就用提交时的整份资料；任务停止后改过提示词再继续时，用当前资料。 */
function sameInput(submitted,current,clipId){
  const input=project=>{const {sequence:_sequence,transition:_transition,...clip}=project.clip_arrangement.clips.find(row=>row.id===clipId)||{};return JSON.stringify([clip,project.video_prompt.items.find(row=>row.clip_id===clipId)])}
  return input(submitted)===input(current)
}
/** 视频盒子：分片/声音预检、调用视频模型、下载技术校验，等待人工选用。 */
export class VideoProductionExecutor extends UnitProductionExecutor {
  constructor(service){super(service,['video_render'])}
  /** 提交任务时的项目：排队和生成期间改动共用资产或重画图片，不影响已提交的视频。 */
  async submitted(id,ref,current){return ref?readJSON(this.projects,id,ref):current}
  async createUnits(ctx,current,input){
    const snapshot_ref=ctx.task.metadata.snapshot_ref,project={...await this.submitted(current.basic_info.id,snapshot_ref,current),videos:current.videos}
    if(project.node_states.video_prompt.status!=='confirmed'&&!ctx.task.metadata.prompts_confirmed)throw new TypeError('请先完成并确认视频提示词；未通过或人工修改后请点“人工通过”')
    const selected=clip=>!input.unit_id||clip.id===input.unit_id||clipEpisodeId(project,clip)===input.unit_id
    if(input.unit_id&&!project.clip_arrangement.clips.some(selected))throw new TypeError('指定分片不存在')
    if(ctx.task.metadata.instruction?.trim())throw new TypeError('请先在视频提示词步骤应用补充意见，再生成视频')
    const clips=project.clip_arrangement.clips.filter(clip=>selected(clip)&&(input.regenerate||!project.videos.some(v=>v.clip_id===clip.id)))
    for(const clip of clips){const prompt=project.video_prompt.items.find(row=>row.clip_id===clip.id);if(!prompt)throw new TypeError('分片缺少已保存提示词');const unit=promptContext(project,clip);validateStoredReferences(unit,prompt);parsePrompt(unit,(await this.projects.documents.readArtifact(project.basic_info.id,prompt.prompt_ref)).toString())}
    return clips.map(clip=>({id:uid('unit'),snapshot_ref,clip_id:clip.id,take_id:uid('take'),operation_id:uid('op'),has_dialogue:clip.sources.some(s=>project.shot_design.shots.find(shot=>shot.id===s.shot_id).beats.some(b=>s.beat_ids.includes(b.id)&&b.dialogues.length))}))
  }
  requiresConfirmation(ctx,project){return ctx.previousResults.some(s=>s.result?.requires_confirmation)||project.clip_arrangement.clips.some(c=>!project.videos.some(v=>v.clip_id===c.id&&v.status==='approved'))}
  async executeUnit(ctx){
    const unit=await readJSON(this.projects,ctx.task.metadata.project_id,ctx.step.metadata.unit_ref)
    const service=this.service,{projects,images,models}=service,id=ctx.task.metadata.project_id,current=await projects.documents.read(id),submitted=await this.submitted(id,unit.snapshot_ref,current),project={...(sameInput(submitted,current,unit.clip_id)?submitted:current),videos:current.videos},clip=project.clip_arrangement.clips.find(c=>c.id===unit.clip_id),prompt=project.video_prompt.items.find(p=>p.clip_id===clip?.id)
    if(!clip||!prompt)throw new TypeError('分片缺少已保存提示词')
    const cached=project.videos.find(v=>v.id===unit.take_id);if(cached){await projects.documents.readArtifact(id,cached.file_ref);return this.acceptUnit(ctx,{saved:true,reused:true,take_id:cached.id,file_ref:cached.file_ref,requires_confirmation:cached.status!=='approved',input_snapshot_ref:cached.input_snapshot_ref})}
    if(ctx.task.metadata.instruction?.trim())throw new TypeError('请先在视频提示词步骤应用补充意见，再生成视频')
    const text=(await projects.documents.readArtifact(id,prompt.prompt_ref)).toString(),context=promptContext(project,clip)
    validateStoredReferences(context,prompt);const fields=parsePrompt(context,text)
    // 不能使用参考素材的模型只收文字：提示词在发送前转换，已保存的提示词和分片模式不变。
    const config=await models.read(),references=videoUsesReferences(config.video.model),mode=references?clip.mode:'text',imageIds=references?prompt.reference_images.map(r=>r.image_id):[],voices=references?prompt.voice_references:[]
    const options={mode,prompt:references?text:textPrompt(project,context,fields),duration:clip.duration_seconds,aspectRatio:project.basic_info.aspect_ratio}
    const actual_prompt_ref=await projects.documents.writeArtifact(id,options.prompt)
    const imageUrl=async imageId=>`data:image/png;base64,${(await images.read(imageId)).toString('base64')}`
    if(mode==='reference'){
      options.referenceImages=await Promise.all(prompt.reference_images.map(row=>imageUrl(row.image_id)))
      if(prompt.voice_references.length){let seconds=0;options.referenceAudios=[]
        for(const voice of prompt.voice_references){const bytes=await projects.documents.readArtifact(id,voice.audio_ref),media=await probeBytes(bytes,'wav',{signal:ctx.signal});if(!media.audio||media.duration<2||media.duration>15)throw new TypeError('音色样本需为2～15秒音频');seconds+=media.duration;options.referenceAudios.push(`data:audio/wav;base64,${(await voiceReference(bytes,{signal:ctx.signal})).toString('base64')}`)}
        if(seconds>15.05)throw new TypeError('音色参考合计不能超过15秒')
      }
    }else if(mode==='first_frame'){options.inputReference=await imageUrl(clip.first_image_id);if(clip.last_image_id)options.lastFrame=await imageUrl(clip.last_image_id)}
    const snapshotRef=await projects.documents.writeArtifact(id,JSON.stringify({memory_snapshot_ref:ctx.task.metadata.memory_snapshot_ref||null,clip,prompt,actual_prompt_ref,shots:project.shot_design.shots.filter(shot=>clip.sources.some(source=>source.shot_id===shot.id)),reference_image_ids:imageIds,voice_references:voices}),{extension:'json'})
    ctx.recordPrompt({model:config.video.model,messages:[{role:'user',content:JSON.stringify({snapshot_ref:snapshotRef})}],input:{snapshot_ref:snapshotRef}})
    const generated=await models.generateVideo({...options,requestId:unit.operation_id,signal:ctx.signal,record:service.recorder(ctx)})
    const bytes=await service.mediaClient.downloadVideo({url:generated.url,signal:ctx.signal,record:service.recorder(ctx)}),media=await probeBytes(bytes,'mp4',{signal:ctx.signal})
    if(!media.video||!media.audio&&unit.has_dialogue||!Number.isFinite(media.duration)||media.duration<=0||Math.abs(media.duration-clip.duration_seconds)>0.75)throw new TypeError('生成视频未通过技术验证（视频/对白音轨/时长）')
    const file_ref=await projects.documents.writeArtifact(id,bytes,{kind:'media',extension:'mp4'}),take={id:unit.take_id,clip_id:clip.id,mode,prompt_id:prompt.id,prompt_revision:prompt.revision,file_ref,duration_seconds:media.duration,input_snapshot_ref:snapshotRef,reference_image_ids:imageIds,voice_references:voices,status:'candidate'}
    await projects.documents.mutate(id,p=>{ctx.signal.throwIfAborted();p.videos=upsert(p.videos,[take]);p.node_states.video_render.product_revision++;p.node_states.video_render.status='partial';p.node_states.video_render.reason='技术校验通过，请检查画面、对白、声线与连续性后选用';return p})
    return this.acceptUnit(ctx,{saved:true,take_id:take.id,file_ref,remote_task_id:generated.taskId,snapshot_ref:snapshotRef,requires_confirmation:true,technical_validation:{video:true,audio:!!media.audio,duration_seconds:media.duration}})
  }
}
