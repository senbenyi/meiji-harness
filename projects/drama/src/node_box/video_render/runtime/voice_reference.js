import {readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {command,withTemporary} from '../../../shared/media/media.js'

const bed=fileURLToPath(new URL('../assets/voice_bed.m4a',import.meta.url))
/**
 * 发送前的音色样本：统一人声响度，并在下面垫一层很轻的街头环境声。
 * 样本完全干净时，视频模型会连同“死寂”一起学过去，台词间没有背景声；垫过之后街景的环境声能连续，安静室内也不会混进人群声。
 * 只在发送时处理，项目里保存的样本仍是干净人声。
 */
export async function voiceReference(bytes,{signal}={}){
 return withTemporary(async root=>{
  const input=join(root,'voice'),output=join(root,'voice.wav');await writeFile(input,bytes)
  await command('ffmpeg',['-v','error','-i',input,'-stream_loop','-1','-i',bed,'-filter_complex','[0:a]aresample=48000,aformat=channel_layouts=mono,loudnorm=I=-20:TP=-2:LRA=11,aresample=48000[voice];[1:a]aresample=48000,aformat=channel_layouts=mono,volume=5dB[bed];[voice][bed]amix=inputs=2:duration=first:normalize=0[mix]','-map','[mix]','-ar','48000','-ac','1','-c:a','pcm_s16le','-y',output],{signal})
  return readFile(output)
 })
}
