import {deliveryWords,voiceWords} from './voice_words.js'

// 视频提示词由程序组装：模型只写每个镜头的画面描述，结构、切镜、对白、声音和多模态说明全部由程序按分片资料生成。

const stamp=value=>{const ms=Math.round(value*1000);return `${String(Math.floor(ms/60000)).padStart(2,'0')}:${String(Math.floor(ms/1000)%60).padStart(2,'0')}.${String(ms%1000).padStart(3,'0')}`}
const sentence=text=>{const value=String(text||'').trim();return !value?'':/[。！？.!?]$/.test(value)?value:value+'。'}
// “旁白为画外音”这类说明不是画面，写进正文会被念出来。
const withoutNarration=text=>String(text||'').replace(/[^，。！？；]*(?:旁白|画外音)[^，。！？；]*[，。！？；]?/g,'').replace(/，+$/,'')
// 特效是画面信息，写进镜头描述，不能混进环境声；“无”之类的占位不写。
const visualEffect=text=>/^(?:无|没有|N\/A)[。.]?$/i.test(String(text||'').trim())?'':text
const unique=list=>[...new Set(list.map(row=>String(row||'').trim()).filter(Boolean))]

/** 按节拍顺序划分镜头：来源镜头变化、或景别/机位/运动变化即切镜；时间为此前节拍时长之和。 */
export function planShots(material){
 const plan=[];let time=0
 for(const shot of material.shots)for(const [index,beat]of shot.beats.entries()){
  const last=plan.at(-1),key=[beat.shot_size,beat.camera,beat.camera_movement].join('|')
  if(!last||index===0||last.key!==key)plan.push({key,start:time,shot,beats:[]})
  plan.at(-1).beats.push(beat);time+=beat.duration_seconds||0
 }
 return plan.map((row,index)=>({...row,start:index?row.start:0}))
}

/** 模型写的画面描述里不该有的结构标记：由程序统一生成，这里清掉。 */
function cleanVisual(text){
 return String(text||'')
  .replace(/<d>[\s\S]*?<\/d>/g,'')
  .replace(/\[Shot \d+\]\s*(?:At \d{2}:\d{2}\.\d{3},?)?/g,'')
  .replace(/\bAt \d{2}:\d{2}\.\d{3},?/g,'')
  .replace(/(?:<Subject \d+>\s*)?\(S\d+\)\s*[：:]?/g,'')
  .replace(/\b(?:cut(?:s)?\s+to)\b/gi,'转到').replace(/切(?:到|至|回)/g,'转到')
  .replace(/\b(?:img|char|character|scene|shot|clip)_[A-Za-z0-9_-]+/g,'')
  .replace(/\s+/g,' ').trim()
}

const nameParts=text=>String(text||'').split(/[\/／]/).map(row=>row.trim()).filter(Boolean)
/**
 * 机位和构图里的人物。画面正文用<Subject N>指代同一个人，机位再写名字会被画成另一个人，所以统一成编号；
 * 两个以上人物同框时，去掉“隔着某人肩膀拍”的写法（某人肩后、过肩、前景虚化的肩和头发），否则那个人会在前景和座位上各出现一次。
 */
export function cameraText(clauses,subjects,onScreen){
 const names=subjects.flatMap(subject=>nameParts(subject.name).map(name=>({name,label:subject.label}))).sort((a,b)=>b.name.length-a.name.length)
 // “中野站”“中野区”这类地名不是人物。
 const label=text=>names.reduce((value,row)=>value.replace(new RegExp(row.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?![站区駅路通町坂])','g'),()=>row.label),text)
 const texts=clauses.map(clause=>label(String(clause||'').trim())),shoulder=/过肩|越肩/,over=texts.some(text=>shoulder.test(text))
 const blocked=row=>onScreen.some(item=>row.includes(item))&&(/肩后|肩侧|肩部|肩背|的肩|发侧|后发|发丝/.test(row.replace(/头肩/g,''))||over&&/身后侧|后脑/.test(row))
 return texts.map(text=>{
  if(onScreen.length<2||!shoulder.test(text)&&!text.split(/[，,；;。]/).some(blocked))return text
  return text.split(/[，,；;。]/).map(row=>row.replace(/背面(?:过|越)肩|(?:过|越)肩/g,'').trim()).filter(row=>row&&!blocked(row)).join('，')
 }).filter(Boolean)
}

/** 换装文字：只写画面里看得到的部分。近景、特写省掉裤子和鞋，中景省掉鞋，否则镜头会被拉远去拍它们。 */
export function visibleWardrobe({description='',costume=''},shotSize=''){
 const parts=text=>String(text||'').split(/[，,；;。]/).map(row=>row.trim()).filter(Boolean)
 const size=String(shotSize||''),full=/全景|远景|全身/.test(size),close=!full&&/近景|特写|胸/.test(size),shoes=/鞋|靴|袜|脚/,lower=/下身|下装|裤|半身裙/,whole=/连体裤|背带裤|连衣裤/
 const all=parts(costume),shown=all.filter(row=>full||!shoes.test(row)&&(!close||!lower.test(row)||whole.test(row)))
 return {hair:parts(description).filter(row=>/发(?!福|胖|育)|刘海|妆/.test(row)&&!/^(?:适?用于|用在)/.test(row)),costume:shown.length?shown:all}
}

/**
 * 对白前的发声说明全部用英文：谁在说、是否画外音、固定音色、用普通话说，以及这一句的情绪、语速和音量。
 * 写成中文时，不论放在台词旁边还是主体定义里，模型都可能把说明念进台词。
 */
function dialogueLine(material,line,mode,offScreen=false){
 const speaker=material.speakers.find(row=>row.character_id===line.speaker_id),chinese=/[\u3400-\u9fff]/.test(line.text)
 const voice=voiceWords(speaker.voice_profile?.description),delivery=deliveryWords(line.delivery)
 const role=[offScreen&&'as an off-screen narrator',voice&&`with a ${voice} voice`].filter(Boolean).join(' ')
 return `${mode==='reference'&&speaker.subject?speaker.subject+' ':''}${speaker.label}${role?`, ${role},`:''} says${chinese?' in standard Mandarin':''}${delivery?`, ${delivery}`:''}: <d>[${chinese?'Chinese':'Original language'}] ${line.text}</d>`
}

/** 画外音：人物不出镜，或本人出镜但这一句是旁白（写在语气或只有一个说话人的动作里）。 */
function narrated(shot,beat,line){
 if(shot.characters?.find(actor=>actor.character_id===line.speaker_id)?.presence==='voice_only')return true
 const text=[line.delivery?.emotion,new Set(beat.dialogues.map(row=>row.speaker_id)).size===1&&beat.action].filter(Boolean).join('，')
 return /旁白|画外音/.test(text)
}

/** 给模型的节拍清单：每个节拍写一段画面；镜头合并、镜头语言和对白由程序处理。 */
export function beatPlanView(material){
 return planShots(material).flatMap((row,shotIndex)=>{let time=row.start;return row.beats.map(beat=>{const item={beat:0,shot:shotIndex+1,start_seconds:time,duration_seconds:beat.duration_seconds,action:beat.action,dialogue_by_program:beat.dialogues.length>0};time+=beat.duration_seconds||0;return item})}).map((row,index)=>({...row,beat:index+1}))
}

/** 模型交的段数与节拍数不一致时由程序对齐，不退回：多出的并入最后一个节拍，不足的用分镜动作补。 */
export function alignVisuals(count,visuals){
 const join=list=>list.map(row=>row.trim()).filter(Boolean).join(' ')
 if(visuals.length<=count)return Array.from({length:count},(_,index)=>visuals[index]??'')
 return [...visuals.slice(0,count-1),join(visuals.slice(count-1))]
}

/**
 * 把模型按节拍写的画面组装成当前模式的H3字段。draft为{beats:[每个节拍的画面…]}（兼容旧的shots）。
 * 程序写：视听风格首句、按机位合并的[Shot N]与切镜时间、镜头语言、各节拍对白、环境声、配乐，以及多模态的主体定义、摘要、保留说明。
 */
export function assemblePrompt(unit,draft,{visual_style=''}={}){
 const material=unit.material,plan=planShots(material),list=Array.isArray(draft?.beats)?draft.beats:Array.isArray(draft?.shots)?draft.shots:null
 if(!list)throw new TypeError('H3提示词：prompt.beats须为每个节拍的画面描述数组')
 const total=plan.reduce((sum,row)=>sum+row.beats.length,0),texts=alignVisuals(total,list.map(row=>String(row??'')))
 let at=0
 // 参考图穿的是另一套衣服时，在人物出现处写明本镜头的衣服和发型；已写过的不重复，换了造型重新写全。
 const wardrobe=material.wardrobe||[],worn=new Map()
 const outfit=(row,shotSize)=>{
  const state=worn.get(row.subject)?.look_id===row.look_id?worn.get(row.subject):{look_id:row.look_id,written:new Set()},shown=visibleWardrobe(row,shotSize)
  const fresh=list=>list.filter(part=>!state.written.has(part)),hair=fresh(shown.hair),costume=fresh(shown.costume)
  for(const part of [...hair,...costume])state.written.add(part)
  worn.set(row.subject,state)
  return [costume.length&&`穿着${costume.join('，').replace(/下身(?:是|为|穿着?|搭配?)?/g,'')}`,...hair].filter(Boolean).join('，')
 }
 const people=unit.mode==='reference'?(material.subjects||[]).filter(subject=>subject.sources?.some(source=>['characters','character_looks'].includes(source.kind))):[]
 const blocks=plan.map((row,index)=>{
  const onScreen=people.filter(subject=>row.shot.characters?.some(actor=>actor.character_id===subject.asset_id&&actor.presence!=='voice_only')).map(subject=>subject.label)
  const head=index?`[Shot ${index+1}] At ${stamp(row.start)}, `:'[Shot 1] '
  const first=row.beats[0],camera=sentence(cleanVisual(unique([first.shot_size,...cameraText([first.camera,first.camera_movement,first.composition],people,onScreen),...row.beats.map(beat=>visualEffect(beat.effects))]).join('，')))
  const visuals=row.beats.map(beat=>sentence(cleanVisual(withoutNarration(texts[at++])))||sentence(withoutNarration(beat.action)))
  for(const item of wardrobe.filter(item=>item.shot_id===row.shot.id)){
   // 画面写的是人物名字时，把第一处换成编号，避免同一人写成两个人。
   if(!visuals.some(text=>text.includes(item.subject)))for(const name of item.names||[]){const at=visuals.findIndex(text=>text.includes(name));if(at>=0){visuals[at]=visuals[at].replace(name,()=>item.subject);break}}
   const target=visuals.findIndex(text=>text.includes(item.subject))
   // 正文没提到该人物时，到它所在来源镜头的最后一段仍未写过才单独补一句。
   const pending=!worn.has(item.subject)&&!plan.slice(index+1).some(next=>next.shot.id===row.shot.id)
   if(target<0&&!pending)continue
   const text=outfit(item,first.shot_size);if(!text)continue
   if(target<0)visuals[0]=`${item.subject}${text}。${visuals[0]}`
   else visuals[target]=visuals[target].replace(item.subject,()=>`${item.subject}（${text}）`)
  }
  const parts=row.beats.map((beat,beatIndex)=>{const visual=visuals[beatIndex];return [visual,...beat.dialogues.map(line=>dialogueLine(material,line,unit.mode,narrated(row.shot,beat,line)))].filter(Boolean).join(' ')})
  return head+camera+parts.join(' ')
 })
 const lead=sentence(visual_style)
 const body=[lead,...blocks].filter(Boolean).join('\n')
 const beats=material.shots.flatMap(shot=>shot.beats)
 // 视频里只生成台词和与画面同步的动作声；人群、车流等持续底声由后期按场景铺，视频模型生成的底声发闷，而且每片音量不同，接不上。
 const actions=unique(beats.map(beat=>beat.soundscape)).map(sentence).join('')||'只有画面里动作发出的自然声音。'
 const close='Recorded close and clean: only sounds made by the visible actions are heard, crisp, natural and in sync with the picture, over a very quiet background.'
 const music=unique(beats.map(beat=>beat.music)).join('；')
 const sound={overall_soundscape:`${actions} ${close}`,non_diegetic_music:music||'N/A'}
 if(unit.mode!=='reference')return {integrated_multimodal_description:body,...sound}
 const appears=label=>{const shots=plan.map((row,index)=>index+1).filter(index=>blocks[index-1].includes(label));return shots.length?shots.map(n=>`[Shot ${n}]`).join(', '):'[Shot 1]'}
 const subject_definitions=[
  ...material.subjects.map(subject=>`${subject.label} is ${subject.name}, shown in ${subject.pictures.join(' and ')}.`),
  ...material.audio.map(audio=>`${audio.label} is the voice timbre reference for ${audio.subject||'unreferenced speaker'} ${audio.speaker}.`),
 ].join('\n')
 // 摘要只留任务类型：写了画面动作，模型会把它当旁白念出来。
 const summary=`[reference generation${material.audio.length?' + audio reference':''}]`
 const retention_analysis=[
  ...material.subjects.map(subject=>`${subject.label} (appears in ${appears(subject.label)}): ${wardrobe.some(row=>row.subject===subject.label)?'partially_preserved - only face, body shape and identity are preserved; all clothing in the picture, including inner layers, collar and accessories, and its hairstyle are removed and replaced by those described in the text.':'fully_preserved - appearance, costume and identity.'}`),
  ...material.audio.map(audio=>`${audio.label}: reference - vocal identity.`),
 ].join('\n')
 return {subject_definitions,summary,retention_analysis,detailed_description:body,...sound}
}
