import { makeThumbnail } from './imageThumbnail'

export const GALLERY_BATCH_LIMIT=20
const MAX_IMAGE_BYTES=10*1024*1024
export interface GalleryUploadResult {name:string;ok:boolean;message?:string;warning?:string;skipped?:boolean}

/** Keep decoding and upload sequential to bound memory and outbound concurrency. */
export async function uploadGalleryBatch(files:File[],target:string,telegramPreview:boolean,progress:(current:number,total:number,name:string)=>void):Promise<GalleryUploadResult[]>{
  if(files.length>GALLERY_BATCH_LIMIT)throw new Error(`一次最多选择 ${GALLERY_BATCH_LIMIT} 张图片`)
  const results:GalleryUploadResult[]=[]
  let authorized=true
  for(const [i,file] of files.entries()){
    progress(i+1,files.length,file.name)
    if(!authorized){results.push({name:file.name,ok:false,skipped:true,message:'登录失效，尚未上传'});continue}
    try{
      if(!file.size||file.size>MAX_IMAGE_BYTES)throw new Error(file.size?'单张不能超过 10 MB':'图片文件为空')
      const fd=new FormData()
      fd.append('file',file)
      fd.append('backend',target)
      if(target!=='telegram'||telegramPreview){
        const thumb=await makeThumbnail(file)
        if(thumb){
          fd.append('thumbnail',thumb,thumb.type==='image/jpeg'?'preview.jpg':'preview.webp')
          if(target==='telegram')fd.append('telegramThumbnail','1')
        }
      }
      const response=await fetch('/api/img/upload',{method:'POST',body:fd})
      if(response.status===401)authorized=false
      const data=await response.json().catch(()=>null) as {ok?:boolean;error?:string;thumbnailWarning?:string}|null
      if(!response.ok||!data?.ok)throw new Error(data?.error||`上传未确认（HTTP ${response.status}），请先检查图片库`)
      results.push({name:file.name,ok:true,...(data.thumbnailWarning?{warning:data.thumbnailWarning}:{})})
    }catch(e){results.push({name:file.name,ok:false,message:e instanceof Error?e.message:'上传失败'})}
  }
  return results
}
