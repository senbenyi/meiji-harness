import {element,showPanelDialog} from './ui/panel-dom.js'
import {renderShotDetail} from '../node_box/shot_design/ui/shot-list.js'
import {requiredAssetIds,currentImageId,outdatedShots,shotsVoided,costumeGaps,imageOutdated,personalClothing,relatedAssets,assetDefinition} from '../node_box/asset_preparation/ui/asset-definition.js'
// 详情页里填写的图片要求和展开的折叠项：只保留在当前页面，页面重画后仍在。
const imageRequirements=new Map(),openFolds=new Set()
const names={characters:'人物',clothing:'服装',props:'道具',scenes:'场景',character_looks:'人物造型'}
const newVideo=src=>{const video=element('video');video.controls=true;video.preload='metadata';video.src=src;return video}
export function productionControls({video:videoFor=newVideo,actives=null,assetKind=null,root,section,project,stage,command,request,run,openEditor,openFields,openFile,fileUrl,active,assetStates={},clipIds=null,episode=null,openImageRules,assetDetail=null,openAsset,assetToolbar=null,imageError=''}={}){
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
  const imageTypes='image/png,image/jpeg,image/webp',current=currentImageId,library=project.asset_library,retired=new Set(project.asset_retention.ids)
  const saveLibrary=next=>({kind:'product',stage:'asset_preparation',value:next,expected_revision:project.node_states.asset_preparation.product_revision})
  const nameParts=name=>name.split(/[\/／]/).map(part=>part.trim()).concat(name)
  const looksOf=character=>library.character_looks.filter(look=>look.character_id===character.id)
  const clothingOf=character=>library.clothing.filter(row=>personalClothing(library,row)&&nameParts(character.name).includes(row.group_key.trim()))
  // 人物造型新增与编辑共用一个弹框：造型只含名称、基础特征、衣服和可选道具，归属所在人物；道具可逐个删除。
  const lookEditor=(look,owner)=>{
   const modal=element('dialog','','production-editor production-media-modal production-look-editor'),form=element('div','','production-field-form'),name=element('input'),description=element('textarea'),costume=element('textarea'),chips=element('div','','production-look-props'),adder=element('select'),error=element('p','','error'),bar=element('div','','node-ui-buttons')
   const field=(label,input)=>{const row=element('label',label);input.setAttribute('aria-label',label);row.append(input);form.append(row)}
   let props=[...(look?.prop_ids||[])]
   const paintProps=()=>{
    chips.replaceChildren();for(const id of props){const prop=library.props.find(row=>row.id===id),chip=element('span',prop?.name||'已删除的道具','production-look-prop'),remove=button('×',()=>{props=props.filter(item=>item!==id);paintProps()});remove.setAttribute('aria-label',`删除道具：${prop?.name||id}`);chip.append(remove);chips.append(chip)}
    if(!props.length)chips.append(element('span','无','meta'))
    adder.replaceChildren(element('option','添加道具…'));adder.firstChild.value='';for(const prop of library.props.filter(row=>!props.includes(row.id))){const option=element('option',prop.name);option.value=prop.id;adder.append(option)}adder.hidden=adder.options.length<2
   }
   adder.onchange=()=>{if(adder.value){props.push(adder.value);paintProps()}}
   name.value=look?.name||'';description.value=look?.description||'';costume.value=look?.costume||''
   field('造型名称',name);field('基础特征（外貌、身材、发型妆容）',description);field('衣服',costume)
   {const row=element('div','','production-look-props-field');row.append(element('span','可选道具'),chips);adder.setAttribute('aria-label','添加可选道具');row.append(adder);form.append(row)}
   paintProps()
   const close=()=>{if(modal.open)modal.close();modal.remove()}
   bar.append(button('取消',close),button('保存',async()=>{try{if(!name.value.trim())throw new Error('请填写造型名称');const next=structuredClone(library),fields={name:name.value.trim(),description:description.value,character_id:owner.id,costume:costume.value,prop_ids:props};if(look)Object.assign(next.character_looks.find(row=>row.id===look.id),fields);else next.character_looks.push({id:'look_'+crypto.randomUUID(),...fields,image_ids:[],selected_image_id:null});await command(saveLibrary(next));close()}catch(cause){error.textContent=cause.message}}))
   modal.setAttribute('aria-label',look?'编辑造型':'新增造型');modal.append(element('h3',look?`编辑${owner.name}的造型：${look.name}`:`为${owner.name}新增造型`),form,error,bar);root.append(modal);showPanelDialog(modal)
  }
  const editDefinition=(kind,asset)=>openFields('编辑资料',{name:asset.name,description:asset.description,...(kind==='clothing'?{group_key:asset.group_key}:{}),...(kind==='scenes'?{layout:asset.layout,entrances:asset.entrances,landmarks:asset.landmarks}:{}),...(kind==='characters'?{voice_description:asset.voice_profile.description}:{})},value=>{const next=structuredClone(library),target=next[kind].find(row=>row.id===asset.id),{voice_description,...definition}=value;Object.assign(target,definition);if(kind==='characters'&&voice_description!==target.voice_profile.description){target.voice_profile.description=voice_description;target.voice_profile.revision++}return saveLibrary(next)})
  const addDefinition=kind=>openFields(`新增${names[kind]}`,{name:'',description:'',...(kind==='characters'?{voice_description:''}:{}),...(kind==='clothing'?{group_key:''}:{})},value=>{const next=structuredClone(library),{voice_description,...definition}=value,item={id:kind+'_'+crypto.randomUUID(),...definition,image_ids:[],selected_image_id:null};if(kind==='characters')Object.assign(item,{voice_profile:{description:voice_description,reference_audio_ref:null,revision:0}});if(kind==='scenes')Object.assign(item,{layout:'',entrances:'',landmarks:''});next[kind].push(item);return saveLibrary(next)})
  const chooseSource=(title,picker,onLibrary)=>{const dialog=element('dialog','','production-editor production-import-source'),bar=element('div','','node-ui-buttons'),close=()=>{if(dialog.open)dialog.close();dialog.remove()};bar.append(button('从本地导入',()=>{close();picker.click()}),button('从素材库导入',()=>{close();return onLibrary()}),button('取消',close));dialog.setAttribute('aria-label',title);dialog.append(element('h3',title),bar);root.append(dialog);showPanelDialog(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true})}
  // 旧分镜不能说明还缺哪些图。
  const needed=shotsVoided(project)?new Set():requiredAssetIds(project),costumeMissing=look=>!look.image_ids.length&&look.costume?costumeGaps(look.costume):[]
  // 出图任务的真实状态优先；其次是缺图、描述已改。没有需要注意的返回空。
  const imageStatus=(kind,row)=>{const state=assetStates[row.id]?.status;return state==='running'?{key:state,label:'生成中'}:state==='queued'?{key:state,label:'排队中'}:state==='failed'?{key:state,label:'生成失败'}:!current(row)?needed.has(row.id)?{key:'missing',label:'待生成'}:{key:'none',label:'未出图'}:imageOutdated(project,kind,row)?{key:'outdated',label:'描述已改，可重出'}:null}
  const badge=status=>{const tag=element('span',status.label,'asset-badge');tag.dataset.status=status.key;return tag}
  // 个人服装归到所属人物里，“群像”只放人群统一服装和未归属的服装；按所属人群排在一起。
  const kindOf=id=>Object.keys(names).find(kind=>library[kind].some(row=>row.id===id))
  const listed=kind=>{const rows=library[kind].filter(row=>kind!=='clothing'||!personalClothing(library,row));const ordered=kind==='clothing'?[...new Set(rows.map(row=>row.group_key||''))].flatMap(key=>rows.filter(row=>(row.group_key||'')===key)):rows;return [...ordered.filter(row=>!retired.has(row.id)),...ordered.filter(row=>retired.has(row.id))]}

  // 列表：只有结果图、名称、造型或描述；其余内容和操作都在详情页。
  const renderList=()=>{
   for(const kind of ['characters','scenes','clothing','props'].filter(kind=>!assetKind||kind===assetKind)){
    const group=element('section','','production-asset-group');group.dataset.assetKind=kind;let lastGroup=null,retiredTitle=false
    for(const asset of listed(kind)){
     if(retired.has(asset.id)){if(!retiredTitle){retiredTitle=true;group.append(element('h5','不再收录（只有旧分镜还在用，重新生成分镜后自动移除）','production-asset-group-title'))}}
     else if(kind==='clothing'&&(asset.group_key||'')!==lastGroup){lastGroup=asset.group_key||'';group.append(element('h5',lastGroup||'通用服装','production-asset-group-title'))}
     const row=button('',()=>openAsset(asset.id)),copy=element('span','','asset-row-copy'),title=element('span','','asset-row-title'),imageId=current(asset),status=imageStatus(kind,asset),looks=kind==='characters'?looksOf(asset):[]
     row.className='asset-row';row.dataset.assetId=asset.id;row.dataset.assetKind=kind;row.setAttribute('aria-label',`查看${asset.name}`)
     const thumb=element('span',imageId?'':'无图','asset-row-image');if(imageId){const image=element('img');image.src=imageUrl(imageId);image.alt=asset.name+'结果图';image.loading='lazy';thumb.append(image)}
     title.append(element('strong',asset.name));if(retired.has(asset.id))title.append(badge({key:'retired',label:'不再收录'}));if(status&&!(retired.has(asset.id)&&status.key==='none'))title.append(badge(status));if(looks.some(look=>costumeMissing(look).length))title.append(badge({key:'gaps',label:'造型待补充'}))
     copy.append(title,element('span',asset.description||'暂无描述','asset-row-text'));if(looks.length)copy.append(element('span','造型：'+looks.map(look=>look.name).join('、'),'asset-row-looks'))
     row.append(thumb,copy);group.append(row)
    }
    controls.append(group)
   }
  }

  // 详情：左侧结果图，右侧参考图、图片要求和生成；下面是资料、造型和用途。人物的每套造型可切换后单独出图。
  const renderDetail=(kind,asset)=>{
   const siblings=listed(kind),index=siblings.findIndex(row=>row.id===asset.id),looks=kind==='characters'?looksOf(asset):[],own=kind==='characters'?[[kind,asset],...looks.map(look=>['character_looks',look])]:[[kind,asset]]
   const [targetKind,target]=own.find(([,row])=>row.id===assetDetail.target)||own[0],lookIndex=looks.indexOf(target),label=lookIndex<0?'结果图':`造型${lookIndex+1}结果图`
   const page=element('div','','asset-detail');page.dataset.assetId=asset.id
   const head=element('div','','asset-detail-head'),back=button('← 返回列表',()=>openAsset(null)),pager=element('div','','asset-detail-pager');back.classList.add('asset-detail-back')
   for(const [text,step]of [['上一个',-1],['下一个',1]]){const next=siblings[index+step],b=button(text,()=>openAsset(next.id));b.disabled=index<0||!next;if(next)b.title=next.name;pager.append(b)}
   head.append(back,element('h3',asset.name),pager);page.append(head)
   if(own.length>1){
    const tabs=element('nav','','library-tabs asset-detail-targets');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','选择人物图或造型图')
    own.forEach(([,row],position)=>{const selected=row===target,tab=button(position?`造型${position}：${row.name}`:'人物图',()=>openAsset(asset.id,row.id));tab.dataset.target=row.id;tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;tab.onkeydown=event=>{const move={ArrowRight:1,ArrowLeft:-1}[event.key];if(!move)return;event.preventDefault();openAsset(asset.id,own[(position+move+own.length)%own.length][1].id)};tabs.append(tab)});page.append(tabs)
   }
   const panel=element('section','','asset-detail-image'),result=element('div','','asset-detail-result'),work=element('div','','asset-detail-work'),notice=element('p',imageError,'error');panel.dataset.target=target.id;notice.setAttribute('role','status');notice.hidden=!imageError
   const attempt=fn=>async()=>{notice.hidden=true;try{await fn()}catch(cause){notice.textContent=cause.message;notice.hidden=false}}
   const importer=(title,onFile,onLibrary)=>{const wrap=inputFile(`${title}：本地文件`,imageTypes,onFile);wrap.hidden=true;work.append(wrap);return ()=>chooseSource(title,wrap.querySelector('input'),onLibrary)}
   const imageId=current(target),status=imageStatus(targetKind,target),generation=assetStates[target.id],busy=['running','queued'].includes(generation?.status)
   if(imageId)result.append(thumbnail(imageUrl(imageId),`${asset.name}${label}`));else result.append(element('p',busy?status.label+'…':lookIndex<0?'还没有图片':'未单独出图，视频里按造型文字换装','asset-detail-empty'))
   const importImage=importer('导入图片',base64=>command({kind:'image_import',stage:'asset_preparation',target_id:target.id,base64}),()=>gallery(target)),resultBar=element('div','','asset-detail-buttons')
   resultBar.append(button(imageId?'导入替换':'导入图片',importImage));if(imageId){const remove=button('移除图片',attempt(()=>command({kind:'image_remove',stage:'asset_preparation',target_id:target.id,image_id:imageId})));remove.title='素材库中仍保留';resultBar.append(remove)}
   result.append(resultBar)
   // 造型没有自己的参考图时沿用人物的参考图。
   const ownReference=project.asset_references.find(row=>row.asset_id===target.id),reference=ownReference||(lookIndex<0?null:project.asset_references.find(row=>row.asset_id===asset.id)),referenceBox=element('div','','asset-detail-reference'),referenceBar=element('div','','asset-detail-buttons')
   const importReference=importer('添加参考图',base64=>command({kind:'reference_import',stage:'asset_preparation',target_id:target.id,base64}),()=>gallery(target,id=>command({kind:'reference_import',stage:'asset_preparation',target_id:target.id,image_id:id})))
   if(reference)referenceBox.append(thumbnail(imageUrl(reference.image_id),`${asset.name}参考图`))
   referenceBar.append(button(ownReference?'更换参考图':'添加参考图',importReference));if(ownReference)referenceBar.append(button('移除参考图',attempt(()=>command({kind:'reference_remove',stage:'asset_preparation',target_id:target.id}))))
   referenceBox.append(referenceBar)
   const requirement=element('textarea','','production-image-requirement');requirement.rows=2;requirement.placeholder=kind==='scenes'?'例如：雨后，地面有反光':['props','clothing'].includes(kind)?'例如：换成正面角度':'例如：换成侧身站立';requirement.setAttribute('aria-label','图片要求');requirement.value=imageRequirements.get(target.id)||'';requirement.oninput=()=>imageRequirements.set(target.id,requirement.value)
   const start=button(status&&busy?status.label+'…':imageId?'重新生成':'生成图片',attempt(()=>{const text=(imageRequirements.get(target.id)||'').trim();return run('asset_preparation',{target_id:target.id,regenerate:true,...(text?{image_requirement:text}:{})})}));start.classList.add('production-primary');start.disabled=busy
   work.append(element('h4',reference&&!ownReference?'参考图（可选，正在沿用人物的参考图）':'参考图（可选）'),referenceBox,element('h4','图片要求（可选）'),requirement,start)
   if(status&&!busy&&status.key!=='none')work.append(badge(status));if(generation?.status==='failed'&&generation.reason)work.append(element('p',`失败原因：${generation.reason}`,'error production-asset-failure'))
   work.append(notice);panel.append(result,work);page.append(panel)
   const block=(title,...buttons)=>{const box=element('section','','asset-detail-block'),top=element('div','','asset-detail-block-head');top.append(element('h4',title),...buttons);box.append(top);page.append(box);return box}
   const line=(box,label,value)=>{if(!value)return;const row=element('p','','asset-detail-line');row.append(element('span',label),element('span',value));box.append(row)}
   const info=block('资料',button('编辑资料',()=>editDefinition(kind,asset)));info.classList.add('asset-detail-info')
   line(info,'描述',asset.description||'暂无描述');if(kind==='characters')line(info,'声音特点',asset.voice_profile.description);if(kind==='clothing')line(info,'所属人群',asset.group_key);if(kind==='scenes'){line(info,'固定布局',asset.layout);line(info,'出入口',asset.entrances);line(info,'固定地标',asset.landmarks)}
   if(kind==='characters'){
    const box=block('造型',button('新增造型',()=>lookEditor(null,asset)));if(!looks.length)box.append(element('p','暂无造型。','meta'))
    looks.forEach((look,position)=>{
     const item=element('div','','asset-detail-look'),top=element('div','','asset-detail-block-head'),edit=button('编辑造型',()=>lookEditor(look,asset)),gaps=costumeMissing(look);item.dataset.lookId=look.id;edit.setAttribute('aria-label',`编辑造型${position+1}：${look.name}`);top.append(element('h5',`造型${position+1}：${look.name}`),edit);item.append(top)
     line(item,'衣服',look.costume||'未填写');line(item,'基础特征',look.description);line(item,'可选道具',look.prop_ids.map(id=>library.props.find(row=>row.id===id)?.name||'已删除').join('、'))
     if(gaps.length)item.append(element('p',`衣服没写${gaps.join('、')}，视频里可能沿用参考图原来的，请补上。`,'production-look-gaps'))
     box.append(item)
    })
    for(const cloth of clothingOf(asset)){const item=element('div','','asset-detail-look'),top=element('div','','asset-detail-block-head');item.dataset.clothingId=cloth.id;top.append(element('h5',`服装：${cloth.name}`),button('编辑服装',()=>editDefinition('clothing',cloth)));item.append(top);line(item,'描述',cloth.description);box.append(item)}
   }
   const fold=(key,title,fill)=>{const box=element('details','','asset-detail-fold');box.append(element('summary',title));let filled=false;const show=()=>{if(filled)return;filled=true;fill(box)};box.open=openFolds.has(key);if(box.open)show();box.ontoggle=()=>{openFolds[box.open?'add':'delete'](key);if(box.open)show()};page.append(box)}
   const lookMap=new Map(library.character_looks.map(look=>[look.id,look])),usedBy=[...project.shot_design.shots].sort((a,b)=>a.sequence-b.sequence).filter(shot=>shot.scene_id===asset.id||shot.props.some(prop=>prop.prop_id===asset.id)||shot.characters.some(actor=>actor.character_id===asset.id||lookMap.get(actor.look_id)?.prop_ids.includes(asset.id))),outdated=outdatedShots(project),old=usedBy.filter(shot=>outdated.has(shot)).length
   if(retired.has(asset.id))page.append(element('p','这项资产已不再收录，只有旧分镜还在用。重新生成分镜后会自动移除，不需要再出图。','production-asset-usage'))
   if(usedBy.length)fold('usage',`用于 ${usedBy.length} 个镜头${!old?'':old===usedBy.length?'（按旧分镜统计）':`（其中 ${old} 个是旧分镜）`}`,box=>box.append(...(old?[element('p','旧分镜等待重新生成，重做后这里会更新。','meta')]:[]),element('p',usedBy.map(shot=>`镜头 ${String(shot.sequence).padStart(2,'0')}`).join('、'),'production-asset-usage')))
   else page.append(element('p','尚未用于任何镜头。','production-asset-usage'))
   fold('basis','查看生图依据（发给图片模型的资料和规则）',box=>{
    const rules=element('pre','正在加载生图规则…','production-generate-rules');box.append(element('h4','资料'),element('pre',assetDefinition({kind:targetKind,asset:target,related:relatedAssets(project,targetKind,target)}),'production-generate-materials'),element('h4','生图规则'),rules,button('编辑生图规则',()=>openImageRules?.()))
    if(request)void request('production-rules?stage=asset_preparation').then(data=>{const rows=data.effective?.generate||[];rules.textContent=rows.length?rows.map((row,position)=>`${position+1}. ${row.text}`).join('\n\n'):'（未配置生图规则）'}).catch(cause=>{rules.textContent=cause.message||'生图规则加载失败'})
    else rules.textContent='规则读取接口不可用'
   })
   controls.append(page)
  }
  const openKind=assetDetail&&kindOf(assetDetail.id)
  if(openKind)renderDetail(openKind,library[openKind].find(row=>row.id===assetDetail.id));else{assetToolbar?.append(button(`新增${names[assetKind]}`,()=>addDefinition(assetKind)));renderList()}
 }
 if(stage==='clip_arrangement'){
  const clips=shownClips,shots=new Map(project.shot_design.shots.map(shot=>[shot.id,shot])),named=(rows,id)=>rows.find(row=>row.id===id)?.name
  if(clips.length){const total=clips.reduce((sum,clip)=>sum+clip.duration_seconds,0);controls.append(element('p',`共 ${clips.length} 个分片，总时长 ${total} 秒，平均每段 ${(total/clips.length).toFixed(1)} 秒；每段最长 15 秒。`,'meta production-clip-summary'))}
  for(const clip of shownClips){const card=element('article','','production-card'),mode=element('select'),first=element('input'),last=element('input');card.dataset.clipId=clip.id;card.append(element('h4',`分片 ${clip.sequence} · ${clip.duration_seconds}秒`))
   const used=clip.sources.map(row=>({shot:shots.get(row.shot_id),beats:row.beat_ids})).filter(row=>row.shot),sequences=used.map(row=>row.shot.sequence),scenes=[...new Set(used.map(row=>named(project.asset_library.scenes,row.shot.scene_id)).filter(Boolean))],people=[...new Set(used.flatMap(row=>row.shot.characters.map(item=>named(project.asset_library.characters,item.character_id))).filter(Boolean))]
   const actions=used.flatMap(row=>row.shot.beats.filter(beat=>row.beats.includes(beat.id)).map(beat=>beat.action)),hasImages=used.some(row=>row.shot.reference_images.length)
   card.append(element('p',[`场景：${scenes.join('、')||'未指定'}`,`镜头 ${sequences.length>1?`${sequences[0]}～${sequences.at(-1)}`:sequences[0]}`,`${actions.length} 个节拍`,people.length?`人物：${people.join('、')}`:''].filter(Boolean).join('；'),'meta production-clip-source'))
   // 逐个来源镜头展示完整分镜信息（场面调度、人物位置朝向、所含节拍的景别机位运动构图与声画），只读。
   for(const row of used){const detail=element('section','','production-clip-shot');detail.dataset.shotId=row.shot.id;detail.append(element('h5',`镜头 ${String(row.shot.sequence).padStart(2,'0')} · ${named(project.asset_library.scenes,row.shot.scene_id)||'未指定场景'}`,'production-clip-shot-title'));renderShotDetail(detail,row.shot,project,{beatIds:row.beats});card.append(detail)}
   if(clip.transition)card.append(element('p',`衔接：${({start:'本集开场',continue:'同一镜头延续',cut:'同场景切镜',scene_change:'换场景'})[clip.transition.type]}。${clip.transition.description}`,'meta production-clip-transition'))
   card.append(element('p',clip.mode==='first_frame'?'模式：首尾帧（手动设置）':clip.mode==='reference'?'模式：参考生视频（所含镜头已绑定素材图）':hasImages?'模式：文生视频（手动设置）':'模式：文生视频（所含镜头没有素材图）','meta production-clip-mode'))
   ;mode.setAttribute('aria-label','视频模式');for(const [value,label]of [['reference','参考生视频'],['text','文生视频'],['first_frame','首尾帧']]){const option=element('option',label);option.value=value;mode.append(option)}mode.value=clip.mode;first.value=clip.first_image_id||'';last.value=clip.last_image_id||'';first.placeholder='首帧图片ID';last.placeholder='可选尾帧图片ID'
   card.append(mode,first,button('选首帧',()=>gallery({name:'首帧'},id=>{first.value=id})),last,button('选尾帧',()=>gallery({name:'尾帧'},id=>{last.value=id})),element('p','首尾帧模式与参考图片/音色样本互斥；更换模式后需重新生成本分片提示词。','meta'),button('保存分片模式',()=>{const clips=project.clip_arrangement.clips.map(c=>c.id===clip.id?{...c,mode:mode.value,first_image_id:mode.value==='first_frame'?first.value||null:null,last_image_id:mode.value==='first_frame'?last.value||null:null}:c);return command({kind:'product',stage:'clip_arrangement',value:{clips},expected_revision:project.node_states.clip_arrangement.product_revision})}));controls.append(card)
  }
 }
 if(stage==='video_render'){
  // 执行中的视频任务覆盖哪些分片：指定分片、指定集或全部；补缺时已出候选的分片不再算生成中。
  // 执行中和排队的视频任务都算：任一任务覆盖该分片即显示生成中。
  const jobs=(actives||(active?[active]:[])).filter(row=>row?.task?.node_type==='video_render').map(row=>({...row.task.metadata?.options,episode_ids:row.task.metadata?.episode_ids}))
  const episodeOf=clip=>project.shot_design.shots.find(shot=>shot.id===clip.sources[0]?.shot_id)?.episode_id??null
  const generating=clip=>jobs.some(job=>(!job.unit_id&&(!job.episode_ids||job.episode_ids.includes(episodeOf(clip)))||job.unit_id===clip.id||episodeOf(clip)===job.unit_id)&&(!!job.regenerate||!project.videos.some(v=>v.clip_id===clip.id)))
  const clipButton=clip=>{if(!generating(clip))return button('生成/重生成此分片',()=>run('video_render',{unit_id:clip.id,regenerate:true}));const b=element('button','生成中…','production-generating');b.type='button';b.disabled=true;b.setAttribute('aria-busy','true');const spinner=element('span','','original-summary-loading');spinner.setAttribute('aria-hidden','true');b.prepend(spinner);return b}
  for(const clip of shownClips){const card=element('article','','production-card');card.append(element('h4',`分片 ${clip.sequence} · ${clip.duration_seconds}秒`))
   card.append(inputFile('导入视频候选','video/*',base64=>command({kind:'video_import',stage:'video_render',clip_id:clip.id,base64})),clipButton(clip))
   for(const take of project.videos.filter(v=>v.clip_id===clip.id)){const video=videoFor(fileUrl(take.file_ref));card.append(video,element('p',`提示词版本 ${take.prompt_revision} · 实际 ${take.duration_seconds.toFixed(2)}秒 · ${take.status==='approved'?'已人工选用':take.status==='rejected'?'已拒绝':'待检查候选'}`),button(take.status==='approved'?'已选用此视频':'检查画面/对白/声线后选用',()=>command({kind:'video_select',stage:'video_render',take_id:take.id})),button('拒绝此候选',()=>command({kind:'video_reject',stage:'video_render',take_id:take.id}))) }
   for(const take of project.videos.filter(v=>v.clip_id===clip.id&&v.status==='approved')){
    const voice=element('select'),start=element('input'),end=element('input'),clean=element('input');voice.setAttribute('aria-label','提取声线所属人物');for(const character of project.asset_library.characters){const option=element('option',character.name);option.value=character.id;voice.append(option)}start.type=end.type='number';start.value='0';end.value=String(Math.min(3,take.duration_seconds));start.step=end.step='0.1';start.setAttribute('aria-label','声线截取起点');end.setAttribute('aria-label','声线截取终点');clean.type='checkbox';clean.setAttribute('aria-label','确认截取为单人干净声音');const label=element('label','确认这一段为单人干净声音');label.prepend(clean);card.append(voice,start,end,label,button('截取为人物音色样本',()=>command({kind:'voice_extract',stage:'asset_preparation',take_id:take.id,character_id:voice.value,start_seconds:Number(start.value),end_seconds:Number(end.value),confirmed_clean:clean.checked})))
   }
   controls.append(card)
  }
 }
 if(stage==='delivery'){
  // 合成视频：本集已生成的分片按顺序拼成一个，已选用的优先，否则用最新候选；没生成的分片跳过，不必等全部生成完。
  const clips=shownClips.slice().sort((a,b)=>a.sequence-b.sequence),takeOf=clip=>{const takes=project.videos.filter(v=>v.clip_id===clip.id&&v.status!=='rejected');return takes.find(v=>v.status==='approved')||takes.at(-1)||null},ready=clips.filter(takeOf).length
  if(episode){
   const compose=button('合成视频',()=>run('delivery',{unit_id:episode.id}));compose.className='production-primary';compose.disabled=!ready
   controls.append(compose,element('p',ready?`本集 ${clips.length} 个分片，已生成 ${ready} 个；合成时按分片顺序拼接已生成的视频（已选用的优先，否则用最新候选），未生成的分片跳过。`:clips.length?`本集 ${clips.length} 个分片都还没有生成视频，生成后即可合成。`:'本集还没有分片，请先完成分片编排和视频生成。','meta production-compose-hint'))
  }
  controls.append(button('编辑输出规格',()=>openFields('输出规格（宽高、帧率、字幕、响度）',project.delivery.settings,value=>({kind:'product',stage:'delivery',value:{episodes:project.episodes,delivery:{...project.delivery,settings:value}},expected_revision:project.node_states.delivery.product_revision}))))
  for(const item of project.delivery.exports.filter(row=>!episode||row.episode_id===episode.id)){const card=element('article','','production-card'),video=videoFor(fileUrl(item.file_ref)),download=element('a','下载成片');download.href=fileUrl(item.file_ref,true);download.download='';card.append(element('h4',`${project.script_adaptation.data.episodes.find(e=>e.id===item.episode_id)?.title||project.episodes.find(e=>e.id===item.episode_id)?.title||'连续成片'} · 合成视频`),video,download,button('查看验证报告',()=>openFile(item.validation_report_ref,'delivery',{readOnly:true})));if(item.subtitles_ref){const subtitle=element('a','下载本集字幕');subtitle.href=fileUrl(item.subtitles_ref,true);subtitle.download='';card.append(subtitle)}controls.append(card)}
 }
 if(controls.childNodes.length)section.append(controls)
 return {dispose(){for(const dialog of root.querySelectorAll('.production-gallery,.production-media-modal,.production-image-preview,.production-import-source')){if(dialog.open)dialog.close();dialog.remove()}}}
}
