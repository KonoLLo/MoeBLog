import { validThumbnail, imageDimensions, MAX_SOURCE_EDGE, MAX_SOURCE_PIXELS, MAX_THUMB_BYTES, MAX_THUMB_EDGE } from '../../../src/lib/imageThumbnail'

/** Only explicit, locally selected raster files; no fetch or remote decoding. */
export async function makeThumbnail(file:File):Promise<Blob|null>{
  if(file.size>10*1024*1024||typeof createImageBitmap!=='function')return null
  let bitmap:ImageBitmap|undefined
  try{
    const info=imageDimensions(new Uint8Array(await file.slice(0,256*1024).arrayBuffer()))
    if(!info||Math.max(info.width,info.height)>MAX_SOURCE_EDGE||info.width*info.height>MAX_SOURCE_PIXELS)return null
    bitmap=await createImageBitmap(file)
    if(Math.max(bitmap.width,bitmap.height)>MAX_SOURCE_EDGE||bitmap.width*bitmap.height>MAX_SOURCE_PIXELS)return null
    const scale=Math.min(1,MAX_THUMB_EDGE/Math.max(bitmap.width,bitmap.height))
    const canvas=document.createElement('canvas')
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale))
    const ctx=canvas.getContext('2d');if(!ctx)return null
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
    async function encode(mime:'image/webp'|'image/jpeg'){
      const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,mime,0.76))
      if(!blob||blob.type!==mime||blob.size>MAX_THUMB_BYTES||blob.size>=file.size)return null
      // Keep the browser and Worker checks identical. Some encoders attach
      // metadata to WebP previews; never upload a known incompatible preview.
      const checked=validThumbnail(new Uint8Array(await blob.arrayBuffer()))
      return checked?.mime===mime?blob:null
    }
    const webp=await encode('image/webp')
    if(webp)return webp
    ctx.globalCompositeOperation='destination-over'
    ctx.fillStyle='#f5f5f5'
    ctx.fillRect(0,0,canvas.width,canvas.height)
    return await encode('image/jpeg')
  }catch{return null}finally{bitmap?.close()}
}

export function originalOnPreviewError(event:Event,original:string|null|undefined){
  const img=event.target as HTMLImageElement
  if(!original)return
  if(img.hasAttribute('srcset')){img.removeAttribute('srcset');return}
  if(img.getAttribute('src')!==original)img.src=original
}
