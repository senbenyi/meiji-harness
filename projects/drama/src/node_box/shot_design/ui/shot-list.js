import {element} from '../../../client/ui/panel-dom.js'

const time=seconds=>seconds>=60?`${Math.floor(seconds/60)} 分 ${Number((seconds%60).toFixed(1))} 秒`:`${Number(seconds.toFixed(1))} 秒`
const button=(label,action)=>{const control=element('button',label);control.type='button';control.onclick=action;return control}
const field=(parent,label,text)=>{if(text){const row=element('p','','production-shot-field'),name=element('strong',label+'：');row.append(name,document.createTextNode(text));parent.append(row)}}
const assetNames=project=>new Map(Object.values(project.asset_library).flat().map(asset=>[asset.id,asset.name]))
const duration=items=>items.reduce((total,shot)=>total+shot.beats.reduce((sum,beat)=>sum+beat.duration_seconds,0),0)

// 渲染一个镜头的场面调度、人物与节拍详情。分镜页传编辑回调；分片卡片不传回调（只读），并用beatIds只显示本分片所含节拍，节拍编号仍按镜头内顺序。
export function renderShotDetail(card,shot,project,{beatIds=null,editBeat=null,editDialogue=null,showDuration=false,names=assetNames(project)}={}){
 const scene=shot.scene_id?names.get(shot.scene_id):'未指定场景'
 field(card,'场景',[scene,shot.area].filter(Boolean).join(' · '));field(card,'背景',shot.background);field(card,'光线',shot.lighting);field(card,'机位侧',shot.camera_side)
 if(!shot.characters.length)field(card,'人物','无出场人物')
 for(const row of shot.characters){const voiceOnly=row.presence==='voice_only';field(card,voiceOnly?'画外音':'人物',[names.get(row.character_id)+(row.look_id?`（${names.get(row.look_id)}）`:''),...(voiceOnly?['不出现在画面里']:[row.position&&'位置：'+row.position,row.facing&&'朝向：'+row.facing,row.opening_state&&'开场：'+row.opening_state,row.ending_state&&'结束：'+row.ending_state])].filter(Boolean).join('；'))}
 field(card,'群众与次要人物',shot.extras);field(card,'道具',shot.props.map(row=>names.get(row.prop_id)).join('、'));if(showDuration)field(card,'预计时长',time(duration([shot])))
 shot.beats.forEach((beat,index)=>{
  if(beatIds&&!beatIds.includes(beat.id))return
  const block=element('section','','production-shot-beat'),heading=element('div','','section-head');heading.append(element('h5',`节拍 ${index+1} · ${time(beat.duration_seconds)}`));if(editBeat)heading.append(button('编辑动作与声画',()=>editBeat(shot,beat)));block.append(heading)
  for(const [key,label]of [['action','动作'],['shot_size','景别'],['camera','机位与角度'],['camera_movement','运动'],['composition','构图'],['scene_changes','场景变化'],['effects','特效']])field(block,label,beat[key])
  for(const line of beat.dialogues){
   const dialogue=element('div','','production-shot-dialogue');field(dialogue,names.get(line.speaker_id),line.text)
   const delivery=Object.entries({emotion:'情绪',volume:'音量',pace:'语速',breath:'气息'}).filter(([key])=>line.delivery[key]).map(([key,label])=>label+'：'+line.delivery[key]).join(' · ')
   field(dialogue,'表演',delivery);if(editDialogue)dialogue.append(button('编辑对白',()=>editDialogue(shot,line)));block.append(dialogue)
  }
  field(block,'环境声',beat.soundscape);field(block,'配乐',beat.music);card.append(block)
 })
}

/** 镜头里没有对上资产的名称：场景留空时原写法在区域里，造型留空时原写法在开场状态里。 */
export function unmatchedNames(shot,project){
 const {characters,character_looks:looks}=project.asset_library,rows=[]
 if(!shot.scene_id)rows.push(`没有关联场景${shot.area?`（分镜写的是“${shot.area}”）`:''}，视频不会带场景图。可点“编辑镜头”选择场景。`)
 for(const row of shot.characters){
  if(row.look_id||row.presence==='voice_only'||!looks.some(look=>look.character_id===row.character_id))continue
  const written=/^造型：([^，]+)/.exec(row.opening_state)?.[1]
  rows.push(`${characters.find(item=>item.id===row.character_id)?.name}没有关联造型${written?`（分镜写的是“${written}”）`:''}，视频提示词不会写入造型的衣服。可用“按意见修改现有产物”补上。`)
 }
 return rows
}

export function renderShotList(section,project,{editShot,editBeat,editDialogue,episodeId=null,episodeLabel=''}){
 // 指定集时只显示这一集的镜头，镜头编号仍是全片编号。
 const shots=[...project.shot_design.shots].filter(shot=>!episodeId||shot.episode_id===episodeId).sort((a,b)=>a.sequence-b.sequence)
 const names=assetNames(project)
 const number=shot=>String(shot.sequence).padStart(2,'0')
 section.append(element('p',`${episodeLabel||'完整剧本'} · ${shots.length} 个镜头 · 预计 ${time(duration(shots))}`,'production-shot-summary'))
 const items=shots,group=element('div','','production-shot-group'),unmatched=new Map(shots.map(shot=>[shot,unmatchedNames(shot,project)]).filter(([,rows])=>rows.length))
 if(unmatched.size)section.append(element('p',`${unmatched.size} 个镜头的场景或造型没有关联到资产：镜头 ${[...unmatched.keys()].map(number).join('、')}`,'production-shot-unmatched'))
 if(!items.length)group.append(element('p','暂无镜头。','production-empty'))
  for(const shot of items){
   const card=element('article','','production-card production-shot-card'),scene=shot.scene_id?names.get(shot.scene_id):'未指定场景',head=element('div','','section-head')
   head.append(element('h4',`镜头 ${number(shot)} · ${scene}`),button('编辑镜头',()=>editShot(shot)));card.append(head);for(const text of unmatched.get(shot)||[])card.append(element('p',text,'production-shot-unmatched'))
   renderShotDetail(card,shot,project,{editBeat,editDialogue,showDuration:true,names})
   group.append(card)
  }
 section.append(group)
}
