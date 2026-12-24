import {pruneClipProducts} from '../../shared/production/downstream.js'
import {readScript} from '../../../shared/text/script.js'
import {pruneRetained,episodeAssetIds} from '../../asset_design/runtime/pipeline.js'
import {projectNodeStates} from '../../../shared/production/production_stages.js'
import {uid} from '../../shared/production/execution_support.js'
import {upsert} from '../../../shared/text/source.js'
import {assetView,candidateView,compileCandidate as compileContent} from './model_content.js'
export {candidateView}
export {goal,modelInput,modelInstructions} from './context.js'
export function compileCandidate(unit,project,output,options){return compileContent(unit,project,output,{...options,mergeRevision})}

/** 修订基于已冻结的完整候选合并，未提及镜头不会被删除。 */
export function mergeRevision(unit,candidate,patch){
    const base=structuredClone(candidate),changes=structuredClone(patch)
    const existing=new Map(base.shots.map(shot=>[shot.id,shot]))
    const operations=new Set()
    for(const [kind,rows] of [['update',changes.shot_updates],['add',changes.shot_additions],['remove',changes.shot_removals]]){
        const seen=new Set()
        for(const row of rows){
            const id=kind==='remove'?row.shot_id:row.id
            if(seen.has(id))throw new TypeError('修订操作ID重复：'+id)
            if(operations.has(id))throw new TypeError('同一镜头的修订操作冲突：'+id)
            seen.add(id);operations.add(id)
            if(kind==='add'&&existing.has(id))throw new TypeError('新增镜头ID已存在：'+id)
            if(kind!=='add'&&!existing.has(id))throw new TypeError('待修订镜头ID不存在：'+id)
        }
    }
    const removed=new Set(changes.shot_removals.map(row=>row.shot_id)),updates=new Map(changes.shot_updates.map(row=>[row.id,row]))
    let shots=[...base.shots.sort((a,b)=>a.sequence-b.sequence).filter(shot=>!removed.has(shot.id)).map(shot=>updates.get(shot.id)||shot),...changes.shot_additions]
    if(!shots.length)throw new TypeError('修订后的全篇镜头必须非空')
    if(changes.shot_order.length){
        const ids=new Map(shots.map(shot=>[shot.id,shot]))
        if(changes.shot_order.length!==shots.length||new Set(changes.shot_order).size!==shots.length||changes.shot_order.some(id=>!ids.has(id)))throw new TypeError('shot_order必须完整且不重复地列出修订后的全部镜头ID')
        shots=changes.shot_order.map(id=>ids.get(id))
    }
    for(const kind of Object.keys(base.assets))base.assets[kind]=upsert(base.assets[kind],changes.assets[kind])
    return {assets:base.assets,shots:shots.map((shot,index)=>({...shot,sequence:index+1}))}
}

export function applyCandidate(next,unit,output,files={}){
    const added=['clothing','props'].flatMap(kind=>(output.assets[kind]||[]).filter(asset=>!(next.asset_library[kind]||[]).some(row=>row.id===asset.id)).map(asset=>asset.name))
    if(added.length)projectNodeStates(next).asset_design.reason=`分镜新增资产：${added.join('、')}`
    for(const kind of Object.keys(next.asset_library)){const merged=output.assets[kind].map(asset=>{const old=next.asset_library[kind].find(row=>row.id===asset.id);if(!old)return asset;return {...asset,image_ids:[...new Set([...old.image_ids,...asset.image_ids])],selected_image_id:old.selected_image_id??asset.selected_image_id, ...(kind==='characters'?{voice_profile:{...asset.voice_profile,reference_audio_ref:asset.voice_profile.reference_audio_ref??old.voice_profile.reference_audio_ref,revision:Math.max(old.voice_profile.revision,asset.voice_profile.revision)}}:{})}});next.asset_library[kind]=upsert(next.asset_library[kind],merged)}
    if(output.shots.some(s=>s.beats.some(b=>b.duration_seconds>15)))throw new TypeError('单节拍不能超过15秒，请按实际动作分成可独立表达的节拍')
    // 一个节拍只有一个机位：机位字段里写了切换，说明应拆成两个节拍。
    for(const shot of output.shots)shot.beats.forEach((beat,index)=>{if(/切到|切至|切回|切换到|切换至|随后切|再切|接着切/.test([beat.shot_size,beat.camera,beat.camera_movement,beat.composition].join('\n')))throw new TypeError(`镜头 ${shot.sequence} 节拍 ${index+1} 的机位里写了切换。一个节拍只写一个机位，切到新机位请另起一个节拍`)})
    if(!output.shots.length)throw new TypeError('分镜必须非空')
    const existing=next.shot_design.shots
    if(new Set(output.shots.map(s=>s.id)).size!==output.shots.length||new Set(output.shots.map(s=>s.sequence)).size!==output.shots.length)throw new TypeError('本集镜头ID和sequence必须唯一')
    const normalized=output.shots.map(shot=>({...shot,episode_id:unit.episode_id,revision:(existing.find(s=>s.id===shot.id)?.revision||0)+1,script_revision:projectNodeStates(next).script_adaptation.product_revision})).sort((a,b)=>a.sequence-b.sequence)
    // 只替换本集镜头，其他集保留；全片按集顺序连续编号，已不存在的集的镜头排在最后。
    const order=next.script_adaptation.data.episodes.map(episode=>episode.id),rank=id=>{const index=order.indexOf(id);return index<0?order.length:index}
    const others=existing.filter(shot=>shot.episode_id!==unit.episode_id).sort((a,b)=>a.sequence-b.sequence)
    next.shot_design.shots=[...others,...normalized].map((shot,index)=>({shot,index})).sort((a,b)=>rank(a.shot.episode_id)-rank(b.shot.episode_id)||a.index-b.index).map(({shot},index)=>({...shot,sequence:index+1}))
    pruneRetained(next)
    pruneClipProducts(next)
}
export async function prepareText(projects,project,input){
 if(!project.script_adaptation.data.episodes.length)throw new TypeError('请先完成剧本改编')
 if(projectNodeStates(project).script_adaptation.status!=='confirmed')throw new TypeError('剧本改编还没有通过，请到“剧本改编”点“人工通过”，或审核通过后再继续')
 if(!['confirmed','draft'].includes(projectNodeStates(project).asset_design.status)||!project.asset_library.characters.length&&!project.asset_library.scenes.length)throw new TypeError('请先完成资产设定，分镜只引用资产设定中的人物、场景、道具和服装')
 // 分镜按集执行：指定集只做这一集；不指定时逐集各做一次（审核和修改只处理已有分镜的集）。
 const episodes=project.script_adaptation.data.episodes,selected=input.unit_id&&input.unit_id!=='script'?episodes.filter(episode=>episode.id===input.unit_id):episodes.filter(episode=>!(input.revise||input.review)||project.shot_design.shots.some(shot=>shot.episode_id===episode.id))
 if(!selected.length)throw new TypeError(input.unit_id&&input.unit_id!=='script'?'指定集不存在':'全篇尚无可修改分镜')
 return selected.map(episode=>({id:uid('unit'),kind:'shots',context_mode:'complete',episode_id:episode.id}))
}
/** 当前分镜及其引用到的资产定义。 */
export async function currentCandidate(projects,projectId,unit,project){
 const shots=project.shot_design.shots.filter(shot=>shot.episode_id===unit.episode_id).sort((a,b)=>a.sequence-b.sequence).map((shot,index)=>({...shot,sequence:index+1}));if(!shots.length)throw new TypeError('本集尚无可修改分镜')
 const ids=new Set(shots.flatMap(s=>[s.scene_id,...s.characters.flatMap(c=>[c.character_id,c.look_id]),...s.props.map(p=>p.prop_id)]).filter(Boolean))
 for(const look of project.asset_library.character_looks.filter(l=>ids.has(l.id)))for(const id of [look.character_id,...look.prop_ids])ids.add(id)
 return {assets:Object.fromEntries(Object.entries(project.asset_library).map(([kind,rows])=>[kind,rows.filter(row=>ids.has(row.id))])),shots}
}
/** 资产设定当前收录的资产：不含暂留的旧资产及指向它们的造型。 */
export function currentAssets(project){
 const retained=new Set(project.asset_retention.ids)
 return Object.fromEntries(Object.entries(project.asset_library).map(([kind,rows])=>[kind,rows.filter(row=>!retained.has(row.id)&&!(kind==='character_looks'&&[row.character_id,...row.prop_ids].some(id=>retained.has(id))))]))
}
/** 开始时冻结完整剧本正文与资产设定，生成、审核和修订共用同一份资料。 */
export async function prepareUnit(ctx,project,unit){
 const script=await readScript(this.projects.documents,project)
 if(!script.episodes.length)throw new TypeError('完整剧本不存在')
 ctx.signal.throwIfAborted()
 const index=script.episodes.findIndex(episode=>episode.id===unit.episode_id);if(index<0)throw new TypeError('指定集不存在')
 const episode=script.episodes[index],ids=episodeAssetIds(project,unit.episode_id),all=currentAssets(project)
 // 本集做过资产提取时只给本集的资产及这些人物的造型，否则给全剧资产。
 const assets=ids?Object.fromEntries(Object.entries(all).map(([kind,rows])=>[kind,rows.filter(row=>kind==='character_looks'?ids.has(row.character_id):ids.has(row.id))])):all
 const previous=index?script.episodes[index-1]:null
 const prepared={...unit,context_mode:'complete',material:{script:{title:script.title,episode_number:index+1,episode_count:script.episodes.length,episodes:[{title:episode.title,scenes:episode.scenes}],...(previous?{previous_episode_ending:previous.scenes.at(-1).body.slice(-300)}:{})},assets:assetView(project.asset_library,assets),frame:{aspect_ratio:project.basic_info.aspect_ratio},visual_style:project.basic_info.visual_style}}
 const unitRef=await this.projects.documents.writeArtifact(project.basic_info.id,JSON.stringify(prepared),{extension:'json'})
 return {unit:prepared,unitRef}
}
export async function writeCandidateFiles(){return {}}
export function afterCommit(next){next.node_states.reference_binding.product_revision++}
