import {uid} from '../../shared/production/execution_support.js'
import {upsert} from '../../../shared/text/source.js'
import {promptContext,clipView} from './context.js'
import {clipEpisodeId,clipTransition} from '../../clip_arrangement/runtime/pipeline.js'
import {compilePrompt,parsePrompt,validateStoredReferences} from './h3_prompt.js'
import {assemblePrompt} from './assemble.js'
export {goal,modelInput,modelInstructions} from './context.js'

// 单元校验期间已通过的分片（按单元暂存）；进程重启后丢失时模型重新提交即可。
const accepted=new Map()

/** 模型只交画面描述，程序组装成H3字段后逐片校验：通过的保留，未通过的连同原因一并退回。 */
export function compileCandidate(unit,project,output,{action,candidate}={}){
    if(!accepted.has(unit.id))accepted.set(unit.id,new Map(action==='revise'&&candidate?candidate.prompts.map(row=>[row.clip_id,row.prompt]):[]))
    const kept=accepted.get(unit.id),errors=[],failed=new Set()
    for(const row of output.prompts){
        const clip=unit.clips[row.clip_number-1]
        if(!clip){errors.push(`分片${row.clip_number}：本次没有这个分片`);continue}
        try{const fields=assemblePrompt(clip,row.prompt,{visual_style:unit.visual_style});compilePrompt(clip,fields);kept.set(clip.clip_id,fields)}catch(cause){failed.add(row.clip_number);errors.push(`分片${row.clip_number}：${cause.message}`)}
    }
    const missing=unit.clips.map((clip,index)=>kept.has(clip.clip_id)||failed.has(index+1)?null:index+1).filter(Boolean)
    if(missing.length)errors.push(`尚未提交：分片${missing.join('、')}`)
    if(errors.length)throw new TypeError(`已通过的分片已保留，只重新提交下列分片。${errors.join('；')}`)
    accepted.delete(unit.id)
    return {prompts:unit.clips.map(clip=>({clip_id:clip.clip_id,prompt:kept.get(clip.clip_id)}))}
}
export function applyCandidate(next,unit,output,files={}){
    const rows=output.prompts.map(row=>({clip:unit.clips.find(clip=>clip.clip_id===row.clip_id),prompt:row.prompt,ref:files.prompt_refs?.[row.clip_id]}))
    for(const {clip,prompt,ref} of rows){
        if(!clip)throw new TypeError('提示词对应的分片不在本次范围内')
        compilePrompt(clip,prompt)
        for(const voice of clip.required_voice_refs){const profile=next.asset_library.characters.find(c=>c.id===voice.character_id)?.voice_profile;if(profile?.reference_audio_ref!==voice.audio_ref||profile.revision!==voice.voice_revision)throw new TypeError('音色样本已变化，请重新生成提示词')}
        const old=next.video_prompt.items.find(p=>p.clip_id===clip.clip_id)
        next.video_prompt.items=upsert(next.video_prompt.items,[{id:old?.id||clip.output_id,clip_id:clip.clip_id,mode:clip.mode,revision:(old?.revision||0)+1,prompt_ref:ref||old?.prompt_ref||'artifacts/dry-run.txt',reference_images:clip.material.pictures.map(({image_id,label})=>({image_id,role:label})),voice_references:clip.required_voice_refs}])
    }
}
async function storedPrompt(projects,project,clip){
    const prompt=project.video_prompt.items.find(p=>p.clip_id===clip.clip_id);if(!prompt)return null
    try{validateStoredReferences(clip,prompt);return parsePrompt(clip,(await projects.documents.readArtifact(project.basic_info.id,prompt.prompt_ref)).toString())}catch{return null}
}
export async function prepareText(projects,project,input){
    for(const speaker of new Set(project.shot_design.shots.flatMap(s=>s.beats.flatMap(b=>b.dialogues.map(d=>d.speaker_id))))){const voice=project.asset_library.characters.find(c=>c.id===speaker).voice_profile;if(!voice.description.trim()&&!voice.reference_audio_ref)throw new TypeError('发声人物缺少稳定声线设定，请在素材阶段补齐')}
    if(project.node_states.clip_arrangement.status!=='confirmed'||!project.clip_arrangement.clips.length)throw new TypeError('请先确认分片编排')
    const clips=[...project.clip_arrangement.clips].sort((a,b)=>a.sequence-b.sequence)
    // 每个分片一个单元：指定集ID只做该集的分片，指定分片ID只做该片，否则全部分片；每片只带与上一片的衔接方式。
    const only=clips.some(clip=>clip.id===input.unit_id)?input.unit_id:null
    const episodes=project.script_adaptation.data.episodes,groups=new Map()
    for(const clip of clips){const id=clipEpisodeId(project,clip);if(!only&&input.unit_id&&input.unit_id!=='script'&&id!==input.unit_id)continue;if(!groups.has(id))groups.set(id,[]);groups.get(id).push(clip)}
    if(!groups.size)throw new TypeError('指定单元不存在')
    const units=[]
    for(const [episodeId,rows] of groups){
        const contexts=rows.map(clip=>({output_id:uid('prompt'),...promptContext(project,clip)})),stored=await Promise.all(contexts.map(context=>storedPrompt(projects,project,context)))
        // 修改和审核只处理已有提示词的分片；生成默认只写还没有有效提示词的分片，全部已有或要求重新生成时写全部。
        let selected=contexts.map((context,index)=>({context,index}))
        if(only)selected=selected.filter(row=>row.context.clip_id===only)
        if(input.revise||input.review)selected=selected.filter(row=>stored[row.index])
        else if(!only&&!input.regenerate&&stored.some(Boolean)&&stored.some(row=>!row))selected=selected.filter(row=>!stored[row.index])
        if(!selected.length)continue
        const index=episodes.findIndex(episode=>episode.id===episodeId)
        // 每次模型调用只写一个分片：本集每个选中的分片各一个单元，带上一片结尾和衔接方式。
        for(const row of selected){
            const clip=rows[row.index]
            const transition=clip.transition||clipTransition(project,row.index?rows[row.index-1]:null,clip)
            units.push({id:uid('unit'),kind:'episode_prompts',context_mode:'complete',episode_id:episodeId??'unassigned',episode_number:index+1,episode_title:episodes[index]?.title||'',aspect_ratio:project.basic_info.aspect_ratio,visual_style:project.basic_info.visual_style,source_spans:[],
                clips:[{...row.context,view:clipView(project,row.context,1,null,transition,clip.sequence)}]})
        }
    }
    if(!units.length)throw new TypeError(input.revise||input.review?'尚无可修改的提示词':'指定单元不存在')
    return units
}
export async function currentCandidate(projects,projectId,unit,project){
    const rows=[]
    for(const clip of unit.clips){
        const prompt=project.video_prompt.items.find(p=>p.clip_id===clip.clip_id);if(!prompt)throw new TypeError('本分片尚无可修改提示词')
        validateStoredReferences(clip,prompt)
        rows.push({clip_id:clip.clip_id,prompt:parsePrompt(clip,(await projects.documents.readArtifact(projectId,prompt.prompt_ref)).toString())})
    }
    return {prompts:rows}
}
export async function writeCandidateFiles(projects,projectId,output,unit){
    const prompt_refs={}
    for(const row of output.prompts)prompt_refs[row.clip_id]=await projects.documents.writeArtifact(projectId,compilePrompt(unit.clips.find(clip=>clip.clip_id===row.clip_id),row.prompt))
    return {prompt_refs}
}
