import {element,showPanelDialog} from './ui/panel-dom.js'
import {requiredAssetIds,imageOutdated} from '../node_box/asset_preparation/ui/asset-definition.js'
// 各素材卡片里人工填写的图片要求：只保留在当前页面，页面重画后仍在。
const imageRequirements=new Map()
const names={characters:'人物',clothing:'服装',props:'道具',scenes:'场景',character_looks:'人物造型'}
export function productionControls({root,section,project,stage,command,request,run,openEditor,openFields,openFile,fileUrl,active,assetStates={},clipIds=null}){
 // clipIds给定时只显示这些分片（某一集），保存时仍提交全部分片。
 const shownClips=project.clip_arrangement.clips.filter(clip=>!clipIds||clipIds.has(clip.id))
 const button=(text,fn)=>{const b=element('button',text);b.type='button';b.onclick=async()=>{try{await fn()}catch(error){const notice=root.querySelector('[role=status]');if(notice){notice.textContent=error.message;notice.hidden=false}}};return b}
 const controls=element('div','','production-media-controls')
 const inputFile=(label,accept,action)=>{const field=element('input');field.type='file';field.accept=accept;field.hidden=true;field.setAttribute('aria-label',label);field.onchange=async()=>{const file=field.files?.[0];if(!file)return;try{if(file.size>48*1024*1024)throw new Error('文件最多48MiB');const bytes=new Uint8Array(await file.arrayBuffer());let data='';for(let i=0;i<bytes.length;i+=32768)data+=String.fromCharCode(...bytes.subarray(i,i+32768));await action(btoa(data),file.name)}catch(error){section.querySelector('[role=status]').textContent=error.message;section.querySelector('[role=status]').hidden=false}};const wrap=element('span');wrap.append(button(label,()=>field.click()),field);return wrap}
 const imageUrl=id=>`/api/drama/images/${encodeURIComponent(id)}`
 const thumbnail=(src,title)=>{
  const image=element('img');image.src=src;image.alt=title;image.loading='lazy'
  const preview=button('',()=>{
   const dialog=element('dialog','','production-image-preview'),full=element('img'),head=element('div','','section-head'),original=element('a','查看原图')
   const close=()=>{if(dialog.open)dialog.close();dialog.remove()}
   full.src=src;full.alt=title;original.href=src;original.target='_blank';original.rel='noopener';head.append(element('h3',title),button('关闭',close));dialog.setAttribute('aria-label',title+'大图');dialog.append(head,full,original);root.append(dialog);showPanelDialog(dialog)
   dialog.addEventListener('close',()=>dialog.remove(),{once:true})
  })
  preview.className='production-image-thumbnail';preview.setAttribute('aria-label','放大查看'+title);preview.append(image);return preview
 }
 const gallery=async(asset,onSelect)=>{
  const dialog=element('dialog','','production-gallery'),head=element('div','','section-head'),title=element('h3',`为${asset.name}选图`),grid=element('div','','production-gallery-grid'),footer=element('div','','node-ui-buttons'),error=element('p','','error');let offset=0,total=0
  const close=()=>{if(dialog.open)dialog.close();dialog.remove()},load=async()=>{try{const data=await request(`images?offset=${offset}&limit=20`);total=data.total;grid.replaceChildren();for(const image of data.items){const item=element('div'),choose=button('选用此图',async()=>{try{if(onSelect)await onSelect(image.id);else await command({kind:'image_select',stage:'asset_preparation',target_id:asset.id,image_id:image.id});close()}catch(e){error.textContent=e.message}});item.append(thumbnail(image.url,asset.name+'图片库候选'),choose);grid.append(item)}}catch(e){error.textContent=e.message}}
  head.append(title,button('关闭',close));footer.append(button('上一页',()=>{offset=Math.max(0,offset-20);return load()}),button('下一页',()=>{if(offset+20<total)offset+=20;return load()}));dialog.append(head,error,grid,footer);root.append(dialog);showPanelDialog(dialog);await load()
 }
 if(stage==='asset_preparation'){
  const addDefinition=kind=>{
   if(kind==='character_looks'){
    if(!project.asset_library.characters.length)throw new Error('请先添加人物定义')
    const modal=element('dialog','','production-editor production-media-modal'),form=element('div','','production-field-form'),name=element('input'),description=element('textarea'),character=element('select'),clothing=element('select'),props=element('select'),hair=element('input'),error=element('p','','error');clothing.multiple=props.multiple=true
    const field=(label,input)=>{const row=element('label',label);input.setAttribute('aria-label',label);row.append(input);form.append(row)}
    for(const [input,rows]of [[character,project.asset_library.characters],[clothing,project.asset_library.clothing],[props,project.asset_library.props]])for(const item of rows){const option=element('option',item.name);option.value=item.id;input.append(option)}
    field('造型名称',name);field('造型描述',description);field('人物',character);field('服装（可多选）',clothing);field('可选道具（可多选）',props);field('发型与妆容',hair)
    const close=()=>{if(modal.open)modal.close();modal.remove()};modal.append(element('h3','新增人物造型'),form,error,button('取消',close),button('保存',async()=>{try{const library=structuredClone(project.asset_library);library.character_looks.push({id:'look_'+crypto.randomUUID(),name:name.value.trim(),description:description.value,character_id:character.value,clothing_ids:[...clothing.selectedOptions].map(o=>o.value),prop_ids:[...props.selectedOptions].map(o=>o.value),hair_and_makeup:hair.value,image_ids:[],selected_image_id:null});await command({kind:'product',stage:'asset_preparation',value:library,expected_revision:project.node_states.asset_preparation.product_revision});close()}catch(cause){error.textContent=cause.message}}));root.append(modal);showPanelDialog(modal);return
   }
   openFields(`新增${names[kind]}`,{name:'',description:'',...(kind==='characters'?{voice_description:''}:{})},value=>{const library=structuredClone(project.asset_library),{voice_description,...definition}=value,item={id:kind+'_'+crypto.randomUUID(),...definition,image_ids:[],selected_image_id:null};if(kind==='characters')Object.assign(item,{voice_profile:{description:voice_description,reference_audio_ref:null,revision:0}});if(kind==='clothing')item.group_key='';if(kind==='scenes')Object.assign(item,{layout:'',entrances:'',landmarks:''});library[kind].push(item);return {kind:'product',stage:'asset_preparation',value:library,expected_revision:project.node_states.asset_preparation.product_revision}})
  }
  controls.append(element('p','本步骤可选：没有图片的镜头按文生视频生成，也可在分片中设置首尾帧；有图片的镜头按参考图生成。','meta production-asset-optional'))
  const add=element('div','','node-ui-buttons');for(const kind of Object.keys(names))add.append(button(`新增${names[kind]}`,()=>addDefinition(kind)));controls.append(add)
  const looks=new Map(project.asset_library.character_looks.map(look=>[look.id,look]))
  const needed=requiredAssetIds(project)
  const nameOf=(rows,id)=>rows.find(row=>row.id===id)?.name
  for(const groupKind of ['characters','scenes','clothing','props']){
   const assets=project.asset_library[groupKind],group=element('section','','production-asset-group');group.dataset.assetKind=groupKind;group.append(element('h4',groupKind==='characters'?'人物与造型':names[groupKind]));controls.append(group)
   if(!assets.length)group.append(element('p',`暂无${names[groupKind]}定义。`,'meta'))
   // 人物造型不单开卡片：造型图与操作都放在所属人物的卡片里。
   const entries=assets.map(asset=>[groupKind,asset])
   for(const [kind,asset] of entries){const own=kind==='characters'?project.asset_library.character_looks.filter(look=>look.character_id===asset.id):[],card=element('article','','production-card asset-work-card'),strip=element('div','','production-image-strip'),actions=element('div','','node-ui-buttons');card.dataset.assetId=asset.id;card.dataset.assetKind=kind;card.append(element('h4',asset.name),element('p',asset.description))
    // 人物描述下方逐行列出该人物的每套造型，并关联到具体的服装与道具。
    if(kind==='characters'){const linked=(rows,ids)=>ids.map(id=>`${nameOf(rows,id)}（${id}）`).join('、');project.asset_library.character_looks.filter(look=>look.character_id===asset.id).forEach((look,index)=>{const line=element('p',[`造型${index+1}：${look.name}`+(look.description?`，${look.description}`:''),`服装：${linked(project.asset_library.clothing,look.clothing_ids)||'未指定'}`,look.prop_ids.length?`道具：${linked(project.asset_library.props,look.prop_ids)}`:'',look.hair_and_makeup?`发型与妆容：${look.hair_and_makeup}`:''].filter(Boolean).join('；'),'meta production-character-look-line');line.dataset.lookId=look.id;card.append(line)})}
    // 出图任务的真实状态优先；失败时保留原有图片状态并说明原因。
    const statusOf=row=>{const generation=assetStates[row.id],base=row.selected_image_id?'已选用':row.image_ids.length?'已有图片':needed.has(row.id)?'待生成':'按需准备';return generation?.status==='running'?'生成中':generation?.status==='queued'?'排队中':generation?.status==='failed'?(row.image_ids.length?`${base} · 上次生成失败`:'生成失败'):base}
    const generation=assetStates[asset.id],status=statusOf(asset)
    const statusLine=element('p',`${names[kind]}图 · ${status}`,'production-asset-status');if(generation)statusLine.dataset.generation=generation.status
    card.append(statusLine);if(imageOutdated(project,kind,asset))card.append(element('p','资产描述已修改，现有图片按旧描述生成，可能需要重新生成。','meta production-asset-outdated'));if(generation?.status==='failed'&&generation.reason)card.append(element('p',`失败原因：${generation.reason}`,'error production-asset-failure'))
    const usedBy=[...project.shot_design.shots].sort((a,b)=>a.sequence-b.sequence).filter(shot=>shot.scene_id===asset.id||shot.props.some(prop=>prop.prop_id===asset.id)||shot.characters.some(character=>{const look=looks.get(character.look_id);return character.character_id===asset.id||character.look_id===asset.id||look?.clothing_ids.includes(asset.id)||look?.prop_ids.includes(asset.id)}))
    card.append(element('p',usedBy.length?'用于：'+usedBy.map(shot=>`镜头 ${String(shot.sequence).padStart(2,'0')}`).join('；'):'尚未关联镜头。','production-asset-usage'))
    // 卡位一排：参考图、（人物）基础图、实际图。每个卡位只显示当前使用的一张图：已选用的，否则最新一张。
    const imageTypes='image/png,image/jpeg,image/webp',current=row=>row.selected_image_id||row.image_ids.at(-1)||null
    const requirement=element('input');requirement.type='text';requirement.className='production-image-requirement';requirement.placeholder='图片要求';requirement.setAttribute('aria-label',`${asset.name}的图片要求`);requirement.value=imageRequirements.get(asset.id)||'';requirement.oninput=()=>imageRequirements.set(asset.id,requirement.value)
    const generate=input=>{const text=(imageRequirements.get(asset.id)||'').trim();return run('asset_preparation',text?{...input,image_requirement:text}:input)}
    const small=(text,fn,label)=>{const b=button(text,fn);b.classList.add('production-slot-button');b.setAttribute('aria-label',label);return b}
    // 导入先选来源：本地文件或素材库。
    const chooseSource=(title,picker,onLibrary)=>{const dialog=element('dialog','','production-editor production-import-source'),bar=element('div','','node-ui-buttons'),close=()=>{if(dialog.open)dialog.close();dialog.remove()};bar.append(button('从本地导入',()=>{close();picker.click()}),button('从素材库导入',()=>{close();return onLibrary()}),button('取消',close));dialog.setAttribute('aria-label',title);dialog.append(element('h3',title),bar);root.append(dialog);showPanelDialog(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true})}
    const slot=({role,title,caption,owner,imageId,onRemove,removeLabel,onFile,onLibrary,onGenerate,onEdit})=>{
     const box=element('div','','production-image-slot'),wrap=inputFile(`${title}：本地文件`,imageTypes,onFile),picker=wrap.querySelector('input'),open=()=>chooseSource(`导入${title}`,picker,onLibrary),bar=element('div','','production-slot-actions');wrap.hidden=true;box.dataset.slot=role;box.dataset.slotOwner=owner.id
     if(imageId){const frame=element('div','','production-image-frame'),remove=button('',onRemove);remove.classList.add('production-image-remove');remove.setAttribute('aria-label',removeLabel);remove.title=removeLabel;remove.innerHTML='<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6"/></svg>';frame.append(thumbnail(imageUrl(imageId),`${owner.name}${title}`),remove);box.append(frame)}
     else{const empty=button(`${role==='reference'?'参考图':role==='base'?'基础图':'实际图'}\n点击导入`,open);empty.classList.add('production-image-empty','production-image-import');empty.setAttribute('aria-label',`导入${title}`);box.append(empty)}
     box.append(element('p',caption,'production-image-caption'))
     if(onGenerate)bar.append(small('AI生成',onGenerate,`AI生成${title}`));if(imageId)bar.append(small('导入',open,`重新导入${title}`));if(onEdit)bar.append(small('编辑',onEdit,`编辑${title}`))
     box.append(bar,wrap);strip.append(box)
    }
    // 图片卡位（基础图或实际图）：导入后即使用；AI生成时后台按“原图、基础图、参考图”的顺序选参考。
    const slotStatus=row=>{const state=assetStates[row.id]?.status;return state==='running'?'生成中':state==='queued'?'排队中':state==='failed'?'生成失败':current(row)?'':needed.has(row.id)?'待生成':''}
    const imageSlot=(role,title,label,row,onEdit)=>{const imageId=current(row),status=slotStatus(row);slot({role,title,caption:label+(status?` · ${status}`:''),owner:row,imageId,removeLabel:'删除图片（素材库中仍保留）',onRemove:()=>command({kind:'image_remove',stage:'asset_preparation',target_id:row.id,image_id:imageId}),onFile:base64=>command({kind:'image_import',stage:'asset_preparation',target_id:row.id,base64}),onLibrary:()=>gallery(row),onGenerate:()=>generate({target_id:row.id,regenerate:true}),onEdit})}
    const editDefinition=(kind,asset)=>()=>openFields(kind==='character_looks'?'编辑造型定义':'编辑定义',{name:asset.name,description:asset.description,...(kind==='scenes'?{layout:asset.layout,entrances:asset.entrances,landmarks:asset.landmarks}:{}),...(kind==='character_looks'?{hair_and_makeup:asset.hair_and_makeup}:{}),...(kind==='characters'?{voice_description:asset.voice_profile.description}:{})},value=>{const library=structuredClone(project.asset_library),target=library[kind].find(a=>a.id===asset.id),{voice_description,...definition}=value;Object.assign(target,definition);if(kind==='characters'&&voice_description!==target.voice_profile.description){target.voice_profile.description=voice_description;target.voice_profile.revision++};return {kind:'product',stage:'asset_preparation',value:library,expected_revision:project.node_states.asset_preparation.product_revision}})
    {const reference=project.asset_references.find(row=>row.asset_id===asset.id)
     slot({role:'reference',title:'参考图',caption:'参考图',owner:asset,imageId:reference?.image_id||null,removeLabel:'移除参考图',onRemove:()=>command({kind:'reference_remove',stage:'asset_preparation',target_id:asset.id}),onFile:base64=>command({kind:'reference_import',stage:'asset_preparation',target_id:asset.id,base64}),onLibrary:()=>gallery(asset,imageId=>command({kind:'reference_import',stage:'asset_preparation',target_id:asset.id,image_id:imageId}))})}
    if(own.length){imageSlot('base','基础图','基础图',asset);own.forEach((look,index)=>imageSlot('actual',`造型${index+1}`,`造型${index+1}：${look.name}`,look,editDefinition('character_looks',look)))}
    else imageSlot('actual','实际图','实际图',asset)
    // 卡片按钮只保留定义编辑；多套造型的人物另有一键生成。
    actions.append(button('编辑定义',editDefinition(kind,asset)))
    if(own.length>1)actions.append(button(`AI生成全部（${own.length+1} 张）`,()=>generate({character_id:asset.id,regenerate:[asset,...own].every(row=>row.image_ids.length)})))
    card.append(strip,requirement,actions)
    own.forEach((look,index)=>{const state=assetStates[look.id]
     if(imageOutdated(project,'character_looks',look))card.append(element('p',`造型${index+1}的描述已修改，现有图片按旧描述生成，可能需要重新生成。`,'meta production-asset-outdated'))
     if(state?.status==='failed'&&state.reason)card.append(element('p',`造型${index+1}失败原因：${state.reason}`,'error production-asset-failure'))
    })
    group.append(card)
   }
  }
 }
 if(stage==='clip_arrangement'){
  const clips=shownClips,shots=new Map(project.shot_design.shots.map(shot=>[shot.id,shot])),named=(rows,id)=>rows.find(row=>row.id===id)?.name,brief=(text,size)=>text.length>size?text.slice(0,size)+'…':text
  if(clips.length){const total=clips.reduce((sum,clip)=>sum+clip.duration_seconds,0);controls.append(element('p',`共 ${clips.length} 个分片，总时长 ${total} 秒，平均每段 ${(total/clips.length).toFixed(1)} 秒；每段最长 15 秒。`,'meta production-clip-summary'))}
  for(const clip of shownClips){const card=element('article','','production-card'),mode=element('select'),first=element('input'),last=element('input');card.dataset.clipId=clip.id;card.append(element('h4',`分片 ${clip.sequence} · ${clip.duration_seconds}秒`))
   const used=clip.sources.map(row=>({shot:shots.get(row.shot_id),beats:row.beat_ids})).filter(row=>row.shot),sequences=used.map(row=>row.shot.sequence),scenes=[...new Set(used.map(row=>named(project.asset_library.scenes,row.shot.scene_id)).filter(Boolean))],people=[...new Set(used.flatMap(row=>row.shot.characters.map(item=>named(project.asset_library.characters,item.character_id))).filter(Boolean))]
   const actions=used.flatMap(row=>row.shot.beats.filter(beat=>row.beats.includes(beat.id)).map(beat=>beat.action)),hasImages=used.some(row=>row.shot.reference_images.length)
   card.append(element('p',[`场景：${scenes.join('、')||'未指定'}`,`镜头 ${sequences.length>1?`${sequences[0]}～${sequences.at(-1)}`:sequences[0]}`,`${actions.length} 个节拍`,people.length?`人物：${people.join('、')}`:''].filter(Boolean).join('；'),'meta production-clip-source'),element('p',brief(actions.join(' / '),160),'production-clip-actions'),element('p',clip.mode==='first_frame'?'模式：首尾帧（手动设置）':clip.mode==='reference'?'模式：参考生视频（所含镜头已绑定素材图）':hasImages?'模式：文生视频（手动设置）':'模式：文生视频（所含镜头没有素材图）','meta production-clip-mode'))
   ;mode.setAttribute('aria-label','视频模式');for(const [value,label]of [['reference','参考生视频'],['text','文生视频'],['first_frame','首尾帧']]){const option=element('option',label);option.value=value;mode.append(option)}mode.value=clip.mode;first.value=clip.first_image_id||'';last.value=clip.last_image_id||'';first.placeholder='首帧图片ID';last.placeholder='可选尾帧图片ID'
   card.append(mode,first,button('选首帧',()=>gallery({name:'首帧'},id=>{first.value=id})),last,button('选尾帧',()=>gallery({name:'尾帧'},id=>{last.value=id})),element('p','首尾帧模式与参考图片/音色样本互斥；更换模式后需重新生成本分片提示词。','meta'),button('保存分片模式',()=>{const clips=project.clip_arrangement.clips.map(c=>c.id===clip.id?{...c,mode:mode.value,first_image_id:mode.value==='first_frame'?first.value||null:null,last_image_id:mode.value==='first_frame'?last.value||null:null}:c);return command({kind:'product',stage:'clip_arrangement',value:{clips},expected_revision:project.node_states.clip_arrangement.product_revision})}));controls.append(card)
  }
 }
 if(stage==='video_render'){
  for(const clip of shownClips){const card=element('article','','production-card');card.append(element('h4',`分片 ${clip.sequence} · ${clip.duration_seconds}秒`))
   card.append(inputFile('导入视频候选','video/*',base64=>command({kind:'video_import',stage:'video_render',clip_id:clip.id,base64})),button('生成/重生成此分片',()=>run('video_render',{unit_id:clip.id,regenerate:true})))
   for(const take of project.videos.filter(v=>v.clip_id===clip.id)){const video=element('video');video.controls=true;video.preload='metadata';video.src=fileUrl(take.file_ref);card.append(video,element('p',`提示词版本 ${take.prompt_revision} · 实际 ${take.duration_seconds.toFixed(2)}秒 · ${take.status==='approved'?'已人工选用':take.status==='rejected'?'已拒绝':'待检查候选'}`),button(take.status==='approved'?'已选用此视频':'检查画面/对白/声线后选用',()=>command({kind:'video_select',stage:'video_render',take_id:take.id})),button('拒绝此候选',()=>command({kind:'video_reject',stage:'video_render',take_id:take.id}))) }
   for(const take of project.videos.filter(v=>v.clip_id===clip.id&&v.status==='approved')){
    const voice=element('select'),start=element('input'),end=element('input'),clean=element('input');voice.setAttribute('aria-label','提取声线所属人物');for(const character of project.asset_library.characters){const option=element('option',character.name);option.value=character.id;voice.append(option)}start.type=end.type='number';start.value='0';end.value=String(Math.min(3,take.duration_seconds));start.step=end.step='0.1';start.setAttribute('aria-label','声线截取起点');end.setAttribute('aria-label','声线截取终点');clean.type='checkbox';clean.setAttribute('aria-label','确认截取为单人干净声音');const label=element('label','确认这一段为单人干净声音');label.prepend(clean);card.append(voice,start,end,label,button('截取为人物音色样本',()=>command({kind:'voice_extract',stage:'asset_preparation',take_id:take.id,character_id:voice.value,start_seconds:Number(start.value),end_seconds:Number(end.value),confirmed_clean:clean.checked})))
   }
   controls.append(card)
  }
 }
 if(stage==='editing'){
  controls.append(button('按已选视频重建时间线',()=>run('editing',{use_existing:false})))
  if(project.editing.preview_ref){const video=element('video');video.controls=true;video.preload='metadata';video.src=fileUrl(project.editing.preview_ref);controls.append(element('h4','上次渲染预览'),video)}
  for(const timeline of project.editing.timelines){const card=element('article','','production-card');card.append(element('h4',timeline.name),button('按当前时间线重新渲染',()=>run('editing',{use_existing:true,timeline_id:timeline.id})),inputFile('添加后期音轨','audio/*',base64=>command({kind:'audio_import',stage:'editing',role:'track',timeline_id:timeline.id,base64})))
   for(const edit of timeline.clips){const take=project.videos.find(v=>v.id===edit.take_id);card.append(element('p',`片段 ${edit.id} · 实际素材 ${take?.duration_seconds.toFixed(2)}秒`,'meta'),button('编辑入出点、位置与淡入淡出',()=>openFields('编辑剪辑片段',{in_seconds:edit.in_seconds,out_seconds:edit.out_seconds,position_seconds:edit.position_seconds,fade_seconds:timeline.transitions.find(t=>t.clip_id===edit.id)?.duration_seconds||0},value=>{const editing=structuredClone(project.editing),target=editing.timelines.find(t=>t.id===timeline.id),clip=target.clips.find(c=>c.id===edit.id);clip.in_seconds=value.in_seconds;clip.out_seconds=value.out_seconds;clip.position_seconds=value.position_seconds;target.transitions=target.transitions.filter(t=>t.clip_id!==edit.id);if(value.fade_seconds>0)target.transitions.push({clip_id:edit.id,duration_seconds:value.fade_seconds});target.revision++;return {kind:'product',stage:'editing',value:editing,expected_revision:project.node_states.editing.product_revision}})))}
   card.append(button('按当前剪辑重新生成字幕',()=>command({kind:'regenerate_subtitles',stage:'editing',timeline_id:timeline.id})))
   if(timeline.subtitles_ref)card.append(button('编辑字幕',()=>openFile(timeline.subtitles_ref,'editing')))
   if(timeline.audio_tracks_ref)card.append(button('编辑音轨编排',()=>openFile(timeline.audio_tracks_ref,'editing')))
   controls.append(card)
  }
 }
 if(stage==='delivery'){
  const duration=element('input');duration.type='number';duration.min='4';duration.placeholder='可选：目标单集秒数（后期分集）';duration.setAttribute('aria-label','目标单集秒数');controls.append(duration,button('按设置分集并导出',()=>run('delivery',duration.value?{episode_seconds:Number(duration.value)}:{})))
  controls.append(button('编辑输出规格',()=>openFields('输出规格（宽高、帧率、字幕、响度）',project.delivery.settings,value=>({kind:'product',stage:'delivery',value:{episodes:project.episodes,delivery:{...project.delivery,settings:value}},expected_revision:project.node_states.delivery.product_revision}))))
  for(const item of project.delivery.exports){const card=element('article','','production-card'),video=element('video'),download=element('a','下载成片');video.controls=true;video.preload='metadata';video.src=fileUrl(item.file_ref);download.href=fileUrl(item.file_ref,true);download.download='';card.append(element('h4',project.episodes.find(e=>e.id===item.episode_id)?.title||'连续成片'),video,download,button('查看验证报告',()=>openFile(item.validation_report_ref,'delivery',{readOnly:true})));if(item.subtitles_ref){const subtitle=element('a','下载本集字幕');subtitle.href=fileUrl(item.subtitles_ref,true);subtitle.download='';card.append(subtitle)}controls.append(card)}
 }
 if(controls.childNodes.length)section.append(controls)
 return {dispose(){for(const dialog of root.querySelectorAll('.production-gallery,.production-media-modal,.production-image-preview')){if(dialog.open)dialog.close();dialog.remove()}}}
}
