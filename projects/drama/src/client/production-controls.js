import {element,showPanelDialog} from './ui/panel-dom.js'
import {renderShotDetail} from '../node_box/shot_design/ui/shot-list.js'
import {requiredAssetIds,costumeGaps,imageOutdated,personalClothing,relatedAssets,assetDefinition,kindNames} from '../node_box/asset_preparation/ui/asset-definition.js'
// 各素材卡片里人工填写的图片要求：只保留在当前页面，页面重画后仍在。
const imageRequirements=new Map()
// 生图弹窗在页面重画后按这个目标重新打开，便于生成完成后继续人工核对结果图。
let generateSession=null
const names={characters:'人物',clothing:'服装',props:'道具',scenes:'场景',character_looks:'人物造型'}
const newVideo=src=>{const video=element('video');video.controls=true;video.preload='metadata';video.src=src;return video}
export function productionControls({video:videoFor=newVideo,actives=null,assetKind=null,root,section,project,stage,command,request,run,openEditor,openFields,openFile,fileUrl,active,assetStates={},clipIds=null,episode=null,openImageRules}={}){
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
  // 人物造型新增与编辑共用一个弹框：造型只含名称、基础特征、衣服和可选道具，归属所在人物；道具可逐个删除。
  const lookEditor=(look=null,characterId=null)=>{
   const owner=project.asset_library.characters.find(row=>row.id===(look?.character_id||characterId))
   if(!owner)throw new Error('请在人物卡片上新增造型')
   const modal=element('dialog','','production-editor production-media-modal production-look-editor'),form=element('div','','production-field-form'),name=element('input'),description=element('textarea'),costume=element('textarea'),chips=element('div','','production-look-props'),adder=element('select'),error=element('p','','error')
   const field=(label,input)=>{const row=element('label',label);input.setAttribute('aria-label',label);row.append(input);form.append(row)}
   let props=[...(look?.prop_ids||[])]
   const paintProps=()=>{
    chips.replaceChildren();for(const id of props){const prop=project.asset_library.props.find(row=>row.id===id),chip=element('span',prop?.name||'已删除的道具','production-look-prop'),remove=button('×',()=>{props=props.filter(item=>item!==id);paintProps()});remove.setAttribute('aria-label',`删除道具：${prop?.name||id}`);chip.append(remove);chips.append(chip)}
    if(!props.length)chips.append(element('span','无','meta'))
    adder.replaceChildren(element('option','添加道具…'));adder.firstChild.value='';for(const prop of project.asset_library.props.filter(row=>!props.includes(row.id))){const option=element('option',prop.name);option.value=prop.id;adder.append(option)}adder.hidden=adder.options.length<2
   }
   adder.onchange=()=>{if(adder.value){props.push(adder.value);paintProps()}}
   name.value=look?.name||'';description.value=look?.description||'';costume.value=look?.costume||''
   field('造型名称',name);field('基础特征（外貌、身材、发型妆容）',description);field('衣服',costume)
   {const row=element('div','','production-look-props-field');row.append(element('span','可选道具'),chips);adder.setAttribute('aria-label','添加可选道具');row.append(adder);form.append(row)}
   paintProps()
   const close=()=>{if(modal.open)modal.close();modal.remove()}
   modal.append(element('h3',look?`编辑${owner.name}的造型：${look.name}`:`为${owner.name}新增造型`),form,error,button('取消',close),button('保存',async()=>{try{if(!name.value.trim())throw new Error('请填写造型名称');const library=structuredClone(project.asset_library),fields={name:name.value.trim(),description:description.value,character_id:owner.id,costume:costume.value,prop_ids:props};if(look)Object.assign(library.character_looks.find(row=>row.id===look.id),fields);else library.character_looks.push({id:'look_'+crypto.randomUUID(),...fields,image_ids:[],selected_image_id:null});await command({kind:'product',stage:'asset_preparation',value:library,expected_revision:project.node_states.asset_preparation.product_revision});close()}catch(cause){error.textContent=cause.message}}))
   root.append(modal);showPanelDialog(modal)
  }
  // 卡片上的介绍文字可就地编辑：点文字或“编辑介绍”出现文本框，保存只改这一项的描述。
  const inlineDescription=(kind,asset)=>{
   const box=element('div','','production-inline-description'),text=element('p',asset.description||'（暂无介绍，点击填写）','production-inline-text'),edit=button('编辑介绍',()=>open())
   text.tabIndex=0;text.title='点击编辑介绍';text.setAttribute('role','button');text.setAttribute('aria-label',`编辑${asset.name}的介绍`);edit.classList.add('production-inline-edit-button')
   const open=()=>{
    const input=element('textarea','','production-inline-input'),bar=element('div','','node-ui-buttons'),error=element('p','','error');input.value=asset.description;input.setAttribute('aria-label',`${asset.name}的介绍`);input.rows=Math.max(3,Math.ceil(asset.description.length/40))
    bar.append(button('保存介绍',async()=>{try{const library=structuredClone(project.asset_library);library[kind].find(row=>row.id===asset.id).description=input.value.trim();await command({kind:'product',stage:'asset_preparation',value:library,expected_revision:project.node_states.asset_preparation.product_revision})}catch(cause){error.textContent=cause.message}}),button('取消',()=>box.replaceChildren(text,edit)))
    box.replaceChildren(input,bar,error);input.focus()
   }
   text.onclick=open;text.onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();open()}}
   box.append(text,edit);return box
  }
  const addDefinition=kind=>{
   if(kind==='character_looks')return lookEditor()
   openFields(`新增${names[kind]}`,{name:'',description:'',...(kind==='characters'?{voice_description:''}:{}),...(kind==='clothing'?{group_key:''}:{})},value=>{const library=structuredClone(project.asset_library),{voice_description,...definition}=value,item={id:kind+'_'+crypto.randomUUID(),...definition,image_ids:[],selected_image_id:null};if(kind==='characters')Object.assign(item,{voice_profile:{description:voice_description,reference_audio_ref:null,revision:0}});if(kind==='scenes')Object.assign(item,{layout:'',entrances:'',landmarks:''});library[kind].push(item);return {kind:'product',stage:'asset_preparation',value:library,expected_revision:project.node_states.asset_preparation.product_revision}})
  }
  if(!assetKind)controls.append(element('p','本步骤可选：没有图片的镜头按文生视频生成，也可在分片中设置首尾帧；有图片的镜头按参考图生成。','meta production-asset-optional'))
  const add=element('div','','node-ui-buttons');for(const kind of Object.keys(names).filter(kind=>kind!=='character_looks'&&(!assetKind||kind===assetKind)))add.append(button(`新增${names[kind]}`,()=>addDefinition(kind)));controls.append(add)
  const looks=new Map(project.asset_library.character_looks.map(look=>[look.id,look]))
  const needed=requiredAssetIds(project)
  const nameOf=(rows,id)=>rows.find(row=>row.id===id)?.name
  const imageTypes='image/png,image/jpeg,image/webp',current=row=>row.selected_image_id||row.image_ids.at(-1)||null
  const locate=id=>{for(const kind of Object.keys(names)){const asset=project.asset_library[kind].find(row=>row.id===id);if(asset)return {kind,asset}}return null}
  const chooseSource=(title,picker,onLibrary)=>{const dialog=element('dialog','','production-editor production-import-source'),bar=element('div','','node-ui-buttons'),close=()=>{if(dialog.open)dialog.close();dialog.remove()};bar.append(button('从本地导入',()=>{close();picker.click()}),button('从素材库导入',()=>{close();return onLibrary()}),button('取消',close));dialog.setAttribute('aria-label',title);dialog.append(element('h3',title),bar);root.append(dialog);showPanelDialog(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true})}
  const openGenerateDialog=(targetId,requirementOwnerId=targetId)=>{
   const found=locate(targetId);if(!found){generateSession=null;return}
   generateSession={targetId,requirementOwnerId}
   const {kind,asset}=found,resultId=current(asset),generation=assetStates[asset.id],reference=project.asset_references.find(row=>row.asset_id===asset.id)||(kind==='character_looks'?project.asset_references.find(row=>row.asset_id===asset.character_id):null)
   const modal=element('dialog','','production-editor production-generate-dialog'),head=element('div','','section-head'),pair=element('div','','production-generate-pair'),materials=element('section','','production-generate-block'),rules=element('section','','production-generate-block'),requirement=element('input'),ruleText=element('pre','正在加载生图规则…','production-generate-rules'),actions=element('div','','node-ui-buttons'),error=element('p','','error'),status=element('p','','meta')
   const close=()=>{generateSession=null;if(modal.open)modal.close();modal.remove()}
   modal.setAttribute('aria-label',`生成${asset.name}的图`);head.append(element('h3',`生成${kindNames[kind]}「${asset.name}」`),button('关闭',close))
   const figure=(label,imageId,empty)=>{const box=element('figure','','production-generate-figure');box.append(element('figcaption',label));if(imageId)box.append(thumbnail(imageUrl(imageId),`${asset.name}${label}`));else box.append(element('p',empty,'meta production-generate-empty'));return box}
   const referenceBox=figure('参考图',reference?.image_id||null,'尚未导入参考图')
   const importWrap=inputFile('参考图：本地文件',imageTypes,base64=>command({kind:'reference_import',stage:'asset_preparation',target_id:asset.id,base64})),picker=importWrap.querySelector('input')
   importWrap.hidden=true
   referenceBox.append(button(reference?'重新导入参考图':'导入参考图',()=>chooseSource('导入参考图',picker,()=>gallery(asset,imageId=>command({kind:'reference_import',stage:'asset_preparation',target_id:asset.id,image_id:imageId})))),importWrap)
   if(reference)referenceBox.append(button('移除参考图',()=>command({kind:'reference_remove',stage:'asset_preparation',target_id:reference.asset_id})))
   pair.append(referenceBox,figure('结果图',resultId,generation?.status==='running'?'正在生成结果图':generation?.status==='queued'?'结果图排队中':'尚未生成结果图'))
   requirement.type='text';requirement.className='production-image-requirement';requirement.placeholder='图片要求';requirement.setAttribute('aria-label',`${asset.name}的图片要求`);requirement.value=imageRequirements.get(requirementOwnerId)||'';requirement.oninput=()=>imageRequirements.set(requirementOwnerId,requirement.value)
   materials.append(element('h4','基础原始资料'),element('pre',assetDefinition({kind,asset,related:relatedAssets(project,kind,asset)}),'production-generate-materials'),requirement)
   rules.append(element('h4','生图规则'),ruleText,button('编辑生图规则',()=>openImageRules?.()))
   status.textContent=generation?.status==='failed'?(generation.reason?`上次生成失败：${generation.reason}`:'上次生成失败'):'生成完成后请在此人工核对结果图。'
   const start=button(resultId?'重新生成':'开始生成',async()=>{try{const text=(imageRequirements.get(requirementOwnerId)||'').trim();await run('asset_preparation',text?{target_id:asset.id,regenerate:true,image_requirement:text}:{target_id:asset.id,regenerate:true})}catch(cause){error.textContent=cause.message}})
   start.classList.add('production-primary');start.disabled=generation?.status==='running'||generation?.status==='queued';actions.append(start,button('关闭',close))
   modal.append(head,pair,materials,rules,status,error,actions);root.append(modal);showPanelDialog(modal)
   if(request)void request('production-rules?stage=asset_preparation').then(data=>{if(!modal.isConnected)return;const rows=data.effective?.generate||[];ruleText.textContent=rows.length?rows.map((row,index)=>`${index+1}. ${row.text}`).join('\n\n'):'（未配置生图规则）'}).catch(cause=>{if(modal.isConnected)ruleText.textContent=cause.message||'生图规则加载失败'})
   else ruleText.textContent='规则读取接口不可用'
  }
  // assetKind给定时（资产设定分类的类型tab）只显示该类型。
  for(const groupKind of ['characters','scenes','clothing','props'].filter(kind=>!assetKind||kind===assetKind)){
   // 个人服装归到所属人物卡片里，“群像”只放人群统一服装和未归属的服装。
   const assets=project.asset_library[groupKind].filter(row=>groupKind!=='clothing'||!personalClothing(project.asset_library,row)),group=element('section','','production-asset-group');group.dataset.assetKind=groupKind;group.append(element('h4',groupKind==='characters'?'人物与造型':groupKind==='clothing'?'群像':names[groupKind]));controls.append(group)
   if(!assets.length&&!assetKind)group.append(element('p',`暂无${names[groupKind]}定义。`,'meta'))
   // 人物造型不单开卡片：造型图与操作都放在所属人物的卡片里。
   // 服装按group（所属人物或群像人群）分组，未填写的归为通用服装。
   const groupOrder=[...new Set(assets.map(row=>row.group_key||''))],entries=(groupKind==='clothing'?groupOrder.flatMap(key=>assets.filter(row=>(row.group_key||'')===key)):assets).map(asset=>[groupKind,asset])
   let lastGroup=null
   for(const [kind,asset] of entries){if(kind==='clothing'&&(asset.group_key||'')!==lastGroup){lastGroup=asset.group_key||'';group.append(element('h5',lastGroup||'通用服装','production-asset-group-title'))}const own=kind==='characters'?project.asset_library.character_looks.filter(look=>look.character_id===asset.id):[],card=element('article','','production-card asset-work-card'),strip=element('div','','production-image-strip'),actions=element('div','','node-ui-buttons');card.dataset.assetId=asset.id;card.dataset.assetKind=kind;card.append(element('h4',asset.name),inlineDescription(kind,asset))
    // 人物描述下方逐行列出该人物的每套造型，并关联到具体的服装与道具。
    if(kind==='characters'){const ownClothing=project.asset_library.clothing.filter(row=>personalClothing(project.asset_library,row)&&asset.name.split(/[\/／]/).map(name=>name.trim()).concat(asset.name).includes(row.group_key.trim()));ownClothing.forEach(cloth=>{const line=element('p',`服装：${cloth.name}`+(cloth.description?`，${cloth.description}`:''),'meta production-character-clothing-line'),edit=button('编辑服装',()=>editDefinition('clothing',cloth)());edit.classList.add('production-inline-edit-button');edit.setAttribute('aria-label',`编辑服装：${cloth.name}`);line.dataset.clothingId=cloth.id;line.append(edit);card.append(line)})}
    if(kind==='characters'){const linked=(rows,ids)=>ids.map(id=>nameOf(rows,id)||'已删除').join('、');project.asset_library.character_looks.filter(look=>look.character_id===asset.id).forEach((look,index)=>{const line=element('p',[`造型${index+1}：${look.name}`,look.description?`基础特征：${look.description}`:'',`衣服：${look.costume||'未填写'}`,look.prop_ids.length?`可选道具：${linked(project.asset_library.props,look.prop_ids)}`:''].filter(Boolean).join('；'),'meta production-character-look-line');line.dataset.lookId=look.id;const edit=button('编辑造型',()=>lookEditor(look));edit.classList.add('production-inline-edit-button');edit.setAttribute('aria-label',`编辑造型${index+1}：${look.name}`);line.append(edit);card.append(line)})}
    // 出图任务的真实状态优先；失败时保留原有图片状态并说明原因。
    const statusOf=row=>{const generation=assetStates[row.id],base=row.selected_image_id?'已选用':row.image_ids.length?'已有图片':needed.has(row.id)?'待生成':'按需准备';return generation?.status==='running'?'生成中':generation?.status==='queued'?'排队中':generation?.status==='failed'?(row.image_ids.length?`${base} · 上次生成失败`:'生成失败'):base}
    const generation=assetStates[asset.id],status=statusOf(asset)+(own.length?'，造型用文字换装':'')
    const statusLine=element('p',`${names[kind]}图 · ${status}`,'production-asset-status');if(generation)statusLine.dataset.generation=generation.status
    card.append(statusLine);if(imageOutdated(project,kind,asset))card.append(element('p','资产描述已修改，现有图片按旧描述生成，可能需要重新生成。','meta production-asset-outdated'));if(generation?.status==='failed'&&generation.reason)card.append(element('p',`失败原因：${generation.reason}`,'error production-asset-failure'))
    const usedBy=[...project.shot_design.shots].sort((a,b)=>a.sequence-b.sequence).filter(shot=>shot.scene_id===asset.id||shot.props.some(prop=>prop.prop_id===asset.id)||shot.characters.some(character=>{const look=looks.get(character.look_id);return character.character_id===asset.id||character.look_id===asset.id||look?.prop_ids.includes(asset.id)}))
    card.append(element('p',usedBy.length?'用于：'+usedBy.map(shot=>`镜头 ${String(shot.sequence).padStart(2,'0')}`).join('；'):'尚未关联镜头。','production-asset-usage'))
    // 卡位一排：参考图、实际图（人物图一张，造型图可选）。每个卡位只显示当前使用的一张图：已选用的，否则最新一张。
    const requirement=element('input');requirement.type='text';requirement.className='production-image-requirement';requirement.placeholder='图片要求';requirement.setAttribute('aria-label',`${asset.name}的图片要求`);requirement.value=imageRequirements.get(asset.id)||'';requirement.oninput=()=>imageRequirements.set(asset.id,requirement.value)
    const small=(text,fn,label)=>{const b=button(text,fn);b.classList.add('production-slot-button');b.setAttribute('aria-label',label);return b}
    const slot=({role,title,caption,owner,imageId,onRemove,removeLabel,onFile,onLibrary,onGenerate,onEdit})=>{
     const box=element('div','','production-image-slot'),wrap=inputFile(`${title}：本地文件`,imageTypes,onFile),picker=wrap.querySelector('input'),open=()=>chooseSource(`导入${title}`,picker,onLibrary),bar=element('div','','production-slot-actions');wrap.hidden=true;box.dataset.slot=role;box.dataset.slotOwner=owner.id
     if(imageId){const frame=element('div','','production-image-frame'),remove=button('',onRemove);remove.classList.add('production-image-remove');remove.setAttribute('aria-label',removeLabel);remove.title=removeLabel;remove.innerHTML='<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6"/></svg>';frame.append(thumbnail(imageUrl(imageId),`${owner.name}${title}`),remove);box.append(frame)}
     else{const empty=button(`${role==='reference'?'参考图':'实际图'}\n点击导入`,open);empty.classList.add('production-image-empty','production-image-import');empty.setAttribute('aria-label',`导入${title}`);box.append(empty)}
     box.append(element('p',caption,'production-image-caption'))
     if(onGenerate)bar.append(small('AI生成',onGenerate,`AI生成${title}`));if(imageId)bar.append(small('导入',open,`重新导入${title}`));if(onEdit)bar.append(small('编辑',onEdit,`编辑${title}`))
     box.append(bar,wrap);strip.append(box)
    }
    // 实际图卡位：导入后即使用；AI生成时后台按“原图、同一人物的其他造型、参考图”的顺序选参考。
    const slotStatus=row=>{const state=assetStates[row.id]?.status;return state==='running'?'生成中':state==='queued'?'排队中':state==='failed'?'生成失败':current(row)?'':needed.has(row.id)?'待生成':''}
    const imageSlot=(role,title,label,row,onEdit)=>{const imageId=current(row),status=slotStatus(row);slot({role,title,caption:label+(status?` · ${status}`:''),owner:row,imageId,removeLabel:'删除图片（素材库中仍保留）',onRemove:()=>command({kind:'image_remove',stage:'asset_preparation',target_id:row.id,image_id:imageId}),onFile:base64=>command({kind:'image_import',stage:'asset_preparation',target_id:row.id,base64}),onLibrary:()=>gallery(row),onGenerate:()=>openGenerateDialog(row.id,asset.id),onEdit})}
    const editDefinition=(kind,asset)=>()=>kind==='character_looks'?lookEditor(asset):openFields('编辑定义',{name:asset.name,description:asset.description,...(kind==='clothing'?{group_key:asset.group_key}:{}),...(kind==='scenes'?{layout:asset.layout,entrances:asset.entrances,landmarks:asset.landmarks}:{}),...(kind==='characters'?{voice_description:asset.voice_profile.description}:{})},value=>{const library=structuredClone(project.asset_library),target=library[kind].find(a=>a.id===asset.id),{voice_description,...definition}=value;Object.assign(target,definition);if(kind==='characters'&&voice_description!==target.voice_profile.description){target.voice_profile.description=voice_description;target.voice_profile.revision++};return {kind:'product',stage:'asset_preparation',value:library,expected_revision:project.node_states.asset_preparation.product_revision}})
    {const reference=project.asset_references.find(row=>row.asset_id===asset.id)
     slot({role:'reference',title:'参考图',caption:'参考图',owner:asset,imageId:reference?.image_id||null,removeLabel:'移除参考图',onRemove:()=>command({kind:'reference_remove',stage:'asset_preparation',target_id:asset.id}),onFile:base64=>command({kind:'reference_import',stage:'asset_preparation',target_id:asset.id,base64}),onLibrary:()=>gallery(asset,imageId=>command({kind:'reference_import',stage:'asset_preparation',target_id:asset.id,image_id:imageId}))})}
    imageSlot('actual',kind==='characters'?'人物图':'实际图',kind==='characters'?'人物图（简单衣服）':'实际图',asset)
    if(own.length){own.forEach((look,index)=>imageSlot('actual',`造型${index+1}`,`造型${index+1}：${look.name}${look.image_ids.length?'':' · 用文字换装'}`,look,editDefinition('character_looks',look)))}
    // 每个人物只需要一张人物图；某套造型要单独出图时，用该卡位自己的AI生成。
    actions.append(button('编辑定义',editDefinition(kind,asset)))
    if(kind==='characters')actions.append(button('新增造型',()=>lookEditor(null,asset.id)))
    card.append(strip,requirement,actions)
    own.forEach((look,index)=>{const state=assetStates[look.id],gaps=look.costume?costumeGaps(look.costume):[]
     if(!look.image_ids.length&&gaps.length)card.append(element('p',`造型${index+1}的衣服没写${gaps.join('、')}，视频里可能沿用参考图原来的，请在“编辑造型”补上。`,'meta production-look-gaps'))
     if(imageOutdated(project,'character_looks',look))card.append(element('p',`造型${index+1}的描述已修改，现有图片按旧描述生成，可能需要重新生成。`,'meta production-asset-outdated'))
     if(state?.status==='failed'&&state.reason)card.append(element('p',`造型${index+1}失败原因：${state.reason}`,'error production-asset-failure'))
    })
    group.append(card)
   }
  }
  if(generateSession)openGenerateDialog(generateSession.targetId,generateSession.requirementOwnerId)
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
 return {dispose({keepGenerate=false}={}){if(!keepGenerate)generateSession=null;for(const dialog of root.querySelectorAll('.production-gallery,.production-media-modal,.production-image-preview,.production-generate-dialog,.production-import-source')){if(dialog.open)dialog.close();dialog.remove()}}}
}
