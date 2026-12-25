/**
 * 把已保存的H3提示词按Seedance官方提示词指南组装成只发文字时使用的内容：不改保存的提示词，只在发送前转换。
 * 参考编号换成名称，图片与音频编号去掉，人物、造型、场景的外观和声线用素材库文字补上。
 */
export function textPrompt(project,context,fields){
 const {subjects,speakers}=context.material,library=project.asset_library
 const speakerName=label=>speakers.find(row=>row.label===label)?.name??''
 const subjectName=label=>subjects.find(row=>row.label===label)?.name??''
 const plain=text=>text
  .replace(/<d>\[[^\]]+\]\s*([\s\S]*?)<\/d>/g,'“$1”')
  .replace(/unreferenced speaker (\(S\d+\))/g,(_,label)=>speakerName(label))
  .replace(/(<Subject \d+>)\s*\(S\d+\)/g,(_,label)=>subjectName(label))
  .replace(/<Subject \d+>/g,subjectName)
  .replace(/[（(]?<(?:Picture|Audio) \d+>[）)]?/g,'')
  .replace(/\s*\(S\d+\)/g,'')
  .replace(/[ \t]{2,}/g,' ').trim()
 const looks=[]
 for(const subject of subjects){
  // 参考图穿的是另一套时，外观按本片实际造型写。
  const wardrobe=(context.material.wardrobe||[]).filter(row=>row.subject===subject.label)
  if(wardrobe.length){looks.push(`${subject.name}：${[...new Set(wardrobe.map(row=>[row.description,row.costume].filter(Boolean).join('，')))].join('；')}`);continue}
  const details=subject.sources.map(source=>{const look=source.kind==='character_looks'?library.character_looks.find(row=>row.character_id===subject.asset_id&&row.name===source.name):null;return [source.description,look?.costume].filter(Boolean).join('，')})
  const text=[...new Set(details.filter(Boolean))].join('；');if(text)looks.push(`${subject.name}：${text}`)
 }
 const voices=new Map(speakers.filter(row=>row.voice_profile.description?.trim()).map(row=>[row.name,row.voice_profile.description]))
 const names=[...new Set([...subjects.map(row=>row.name),...voices.keys()])]
 const subjectLines=names.map(name=>{const look=looks.find(row=>row.startsWith(name+'：'))?.slice(name.length+1),voice=voices.get(name);return `${name}：${[look,voice&&`声线${voice}`].filter(Boolean).join('；')}`}).filter(line=>!line.endsWith('：'))
 // Seedance官方指南：多镜头按“镜头1/镜头2”写，切镜写“镜头切到”，不写精确秒数；台词放{}，音效放<>，配乐放（）。
 // 发声说明在H3提示词里是英文短词，这里换回分镜写的中文语气。
 const lines=context.material.dialogues||[];let spoken=0
 const body=(fields.detailed_description??fields.integrated_multimodal_description).replace(/(\(S\d+\))(, (?:as an off-screen narrator|with a )[^:<]*?,)? says(?: in standard Mandarin)?[^:<]*: (?=<d>)/g,(_,label,role='')=>{const delivery=lines[spoken++]?.delivery||{},manner=[/off-screen/.test(role)&&'画外音',delivery.emotion,delivery.pace&&`语速${delivery.pace}`,delivery.volume&&`音量${delivery.volume}`].filter(Boolean).join('，');return `${label}${manner?`（${manner}）`:''}：`}).replace(/<d>\[[^\]]+\]\s*([\s\S]*?)<\/d>/g,'{$1}')
 const parts=body.split(/\[Shot (\d+)\](?:\s*At \d{2}:\d{2}\.\d{3},?)?\s*/)
 const lead=plain(parts[0]),shots=[]
 for(let i=1;i<parts.length;i+=2){const text=plain(parts[i+1]);if(text)shots.push(`镜头${shots.length+1}：${shots.length?'镜头切到，':''}${text}`)}
 const sound=plain(fields.overall_soundscape),music=plain(fields.non_diegetic_music)
 return [
  subjectLines.length&&`主体：\n${subjectLines.join('\n')}`,
  lead,
  shots.join('\n'),
  sound&&sound!=='N/A'&&`音效：<${sound}>`,
  music&&music!=='N/A'&&`配乐：（${music}）`,
  '保持无字幕，不要生成水印，不要生成Logo。',
 ].filter(Boolean).join('\n\n')
}
