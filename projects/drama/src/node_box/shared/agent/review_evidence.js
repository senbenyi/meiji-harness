// 只比较文字和数字：忽略空白、标点和引号；相邻数字之间保留间隔，避免“1、20”与“120”混同。
const normalize=text=>text.normalize('NFKC').replace(/\\[nrt"\\/]/g,' ').replace(/(\d)[\s\p{P}\p{S}]+(?=\d)/gu,'$1\u0000').replace(/[\s\p{P}\p{S}]/gu,'').toLowerCase()
/** 资料展开成“字段名：内容”的纯文本，引用正文或字段值都能直接比较。 */
const plain=value=>Array.isArray(value)?value.map(plain).join('\n'):value&&typeof value==='object'?Object.entries(value).map(([key,item])=>`${key}：${plain(item)}`).join('\n'):String(value??'')
const digit=char=>/\d/.test(char||'')

/** 从指定位置查找片段，返回结束位置；片段首尾的数字必须完整，“10”不能匹配“100”。 */
function find(source,part,from=0){
  for(let at=source.indexOf(part,from);at>=0;at=source.indexOf(part,at+1)){
    const end=at+part.length
    if(!(digit(part[0])&&digit(source[at-1]))&&!(digit(part.at(-1))&&digit(source[end])))return end
  }
  return -1
}

/** 引文是否出自给定资料：整段连续，或用省略号、换行隔开的各段都在同一份资料中按顺序出现。 */
export function evidenceMatcher(materials){
  const sources=materials.map(value=>normalize(plain(value)))
  return evidence=>{
    const whole=normalize(evidence)
    if(!whole)return false
    if(sources.some(source=>find(source,whole)>=0))return true
    const parts=evidence.split(/…+|\.{3,}|\n|\\n/).map(normalize).filter(Boolean)
    // 过短的片段容易碰巧命中，不能作为拼接引文的依据。
    if(parts.length<2||parts.some(part=>part.length<4))return false
    return sources.some(source=>{let at=0;return parts.every(part=>(at=find(source,part,at))>=0)})
  }
}
