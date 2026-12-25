import {createReadStream} from 'node:fs'
import {stat} from 'node:fs/promises'
import {pipeline} from 'node:stream/promises'

const BODY_LIMIT=140*1024*1024

/** 视频测试接口：列表、提交、取消、读取素材与结果。调用方先完成宿主鉴权；不需要短剧或会话。 */
export function createVideoTestRoutes(service,json){
  return async(req,res,url)=>{
    const path=url.pathname.slice('/api/drama/video-tests'.length)
    if(!path&&req.method==='GET')return json(res,200,{items:await service.list()})
    if(!path&&req.method==='POST'){
      if(req.headers['x-drama-request']!=='1')return json(res,403,{message:'缺少面板请求标识'})
      const chunks=[];let size=0
      for await(const chunk of req){size+=chunk.length;if(size>BODY_LIMIT)return json(res,413,{message:'素材合计不能超过 100MB'});chunks.push(chunk)}
      const {request_id,...input}=JSON.parse(Buffer.concat(chunks).toString())
      return json(res,202,{item:await service.submit(input,request_id)})
    }
    const cancel=/^\/(vt_[a-f0-9-]{36})\/cancel$/.exec(path)
    if(cancel&&req.method==='POST'){
      if(req.headers['x-drama-request']!=='1')return json(res,403,{message:'缺少面板请求标识'})
      return json(res,202,{item:await service.cancel(cancel[1])})
    }
    const matched=/^\/(vt_[a-f0-9-]{36})\/([a-z0-9-]+\.[a-z0-9]+)$/.exec(path)
    if(!matched||req.method!=='GET')return json(res,404,{message:'端点不存在'})
    const file=await service.file(matched[1],matched[2]),{size}=await stat(file.path)
    const headers={'content-type':file.mime,'cache-control':'private, max-age=86400','accept-ranges':'bytes'}
    if(url.searchParams.get('download')==='1')headers['content-disposition']=`attachment; filename="${matched[1]}.mp4"`
    const range=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range||'')
    let start=0,end=size-1,status=200
    if(range&&(range[1]||range[2])){
      start=range[1]?Number(range[1]):Math.max(0,size-Number(range[2]))
      if(range[1]&&range[2])end=Math.min(Number(range[2]),size-1)
      if(start>end){res.writeHead(416,{'content-range':`bytes */${size}`});res.end();return}
      status=206;headers['content-range']=`bytes ${start}-${end}/${size}`
    }
    res.writeHead(status,{...headers,'content-length':end-start+1})
    // 播放器拖动进度时会中断旧请求，属于正常情况。
    await pipeline(createReadStream(file.path,{start,end}),res).catch(error=>{if(error.code!=='ERR_STREAM_PREMATURE_CLOSE')res.destroy()})
  }
}
