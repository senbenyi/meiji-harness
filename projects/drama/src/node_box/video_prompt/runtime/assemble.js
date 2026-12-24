// 视频提示词由程序组装：模型只写每个镜头的画面描述，结构、切镜、对白、声音和多模态说明全部由程序按分片资料生成。

const stamp=value=>{const ms=Math.round(value*1000);return `${String(Math.floor(ms/60000)).padStart(2,'0')}:${String(Math.floor(ms/1000)%60).padStart(2,'0')}.${String(ms%1000).padStart(3,'0')}`}
const sentence=text=>{const value=String(text||'').trim();return !value?'':/[。！？.!?]$/.test(value)?value:value+'。'}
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

function dialogueLine(material,line,mode){
 const speaker=material.speakers.find(row=>row.character_id===line.speaker_id),language=/[\u3400-\u9fff]/.test(line.text)?'Chinese':'Original language'
 const delivery=line.delivery||{},manner=unique([delivery.emotion,delivery.pace&&`语速${delivery.pace}`,delivery.volume&&`音量${delivery.volume}`]).join('，')
 return `${mode==='reference'&&speaker.subject?speaker.subject+' ':''}${speaker.label}${manner?`（${manner}）`:''}：<d>[${language}] ${line.text}</d>`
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
 const blocks=plan.map((row,index)=>{
  const head=index?`[Shot ${index+1}] At ${stamp(row.start)}, `:'[Shot 1] '
  const first=row.beats[0],camera=sentence(cleanVisual(unique([first.shot_size,first.camera,first.camera_movement,first.composition]).join('，')))
  const parts=row.beats.map(beat=>{const visual=sentence(cleanVisual(texts[at++]))||sentence(beat.action);return [visual,...beat.dialogues.map(line=>dialogueLine(material,line,unit.mode))].filter(Boolean).join(' ')})
  return head+camera+parts.join(' ')
 })
 const lead=sentence(visual_style)
 const body=[lead,...blocks].filter(Boolean).join('\n')
 const beats=material.shots.flatMap(shot=>shot.beats)
 const soundscape=unique(beats.flatMap(beat=>[beat.effects,beat.soundscape])).join('，')
 const music=unique(beats.map(beat=>beat.music)).join('；')
 const sound={overall_soundscape:sentence(soundscape)||'环境声自然。',non_diegetic_music:music||'N/A'}
 if(unit.mode!=='reference')return {integrated_multimodal_description:body,...sound}
 const appears=label=>{const shots=plan.map((row,index)=>index+1).filter(index=>blocks[index-1].includes(label));return shots.length?shots.map(n=>`[Shot ${n}]`).join(', '):'[Shot 1]'}
 const subject_definitions=[
  ...material.subjects.map(subject=>`${subject.label} is ${subject.name}, shown in ${subject.pictures.join(' and ')}.`),
  ...material.audio.map(audio=>`${audio.label} provides the voice for ${audio.subject||'unreferenced speaker'} ${audio.speaker}.`),
 ].join('\n')
 const summary=`[reference generation${material.audio.length?' + audio reference':''}] ${sentence(beats.map(beat=>beat.action).filter(Boolean).join('').slice(0,200))}`.trim()
 const retention_analysis=[
  ...material.subjects.map(subject=>`${subject.label} (appears in ${appears(subject.label)}): fully_preserved - appearance, costume and identity.`),
  ...material.audio.map(audio=>`${audio.label}: reference - vocal identity.`),
 ].join('\n')
 return {subject_definitions,summary,retention_analysis,detailed_description:body,...sound}
}
