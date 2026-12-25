// 音色和语气的中文说明换成固定的英文短词。视频模型会把提示词里的中文说明当台词念出来，所以这些说明不能以中文出现。
// 只收常用词；没有对应词的说明不写进提示词，音色由参考录音决定，资料里的中文原文不变。

const voices=[
 [/老年|老人|苍老/,'elderly'],[/中年/,'middle-aged'],[/少年|少女|孩子|儿童|童声/,'youthful'],[/年轻|青年/,'young adult'],
 [/女性|女声|女孩|少女/,'female'],[/男性|男声|男孩/,'male'],
 [/中高音|高音/,'higher-pitched'],[/中低音|低音|低沉/,'low-pitched'],
 [/清脆/,'crisp'],[/甜美|甜/,'sweet'],[/明亮|清亮/,'bright'],[/温润|温暖|柔和|温和/,'warm'],[/轻柔/,'soft'],[/沙哑/,'slightly husky'],[/醇厚|浑厚|沉实/,'rich'],[/清朗|清晰|干净/,'clear'],
 [/主持人|播讲|播音/,'polished television-host'],
]
const tones=[
 [/亲切|温和|温柔/,'warm'],[/笑意|微笑|含笑|带笑/,'smiling'],[/热情|兴奋|激动/,'excited'],[/感染力|生动|起伏/,'lively and engaging'],[/好奇/,'curious'],[/幽默|调侃|自嘲/,'playful'],
 [/平静|平和|沉静|安静|平实/,'calm'],[/冷静|客观|克制/,'composed'],[/认真|郑重|严肃|肃穆/,'serious'],[/坚定|笃定/,'firm'],[/感慨|惋惜|怀念|痛惜/,'wistful'],[/悲伤|难过|哽咽|哭/,'sad'],[/疲惫/,'tired'],[/愤怒|生气|怒/,'angry'],[/紧张|害怕|恐惧|惊恐/,'tense'],[/焦急|着急|急切/,'urgent'],
]
const paces=[[/偏慢|缓慢|放慢|很慢|^慢|语速慢/,'slowly'],[/偏快|略快|稍快|很快|急促|^快|语速快/,'at a brisk pace']]
const volumes=[[/耳语|悄声/,'in a whisper'],[/轻声|很轻|偏轻|偏低|低音量|放轻|^轻/,'softly'],[/大声|高声|喊|响亮/,'loudly']]

/** 去掉“不、没有、只有末句”一类分句：它们说的是反面或局部，按字面取词会取反。 */
const clauses=text=>String(text||'').split(/[，。；、;,\s]+/).filter(part=>part&&!/^(?:不|没|无|别|避免)|末句|后半|后一句|最后|收住/.test(part))
const pick=(text,table,limit)=>{const parts=clauses(text);return table.filter(([pattern])=>parts.some(part=>pattern.test(part))).map(([,word])=>word).slice(0,limit)}

export const voiceWords=text=>pick(text,voices,7).join(', ')
export function deliveryWords(delivery={}){
 return [...pick(delivery.emotion,tones,3),...pick(delivery.pace,paces,1),...pick(delivery.volume,volumes,1)].join(', ')
}
