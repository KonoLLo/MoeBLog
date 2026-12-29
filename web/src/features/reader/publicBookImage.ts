import { publicImageUrl } from '@/features/book/source/legadoAddress.ts'
import { throwIfAborted } from '@/lib/abort.ts'
import { sniffImageMime } from '@shared/image/sniffImageMime'

export const MAX_PUBLIC_IMAGE_BYTES = 8 * 1024 * 1024
const MIME = new Set(['image/jpeg','image/png','image/gif','image/webp','image/avif','image/bmp'])

/** Anonymous direct CORS image read, never uses source config, Worker proxy,
 * credentials, a Referer, or redirects. Enforce raster bytes and size. */
export async function fetchPublicBookImage(raw:string,signal?:AbortSignal,request:typeof fetch=fetch):Promise<Blob>{
  throwIfAborted(signal)
  const url=publicImageUrl(raw)
  if(!url)throw Error('不是可直接读取的公开图片')
  const res=await request(url,{method:'GET',mode:'cors',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
    headers:{Accept:'image/avif,image/webp,image/png,image/jpeg,image/gif,image/bmp'},signal})
  const cancel=()=>res.body?.cancel().catch(()=>undefined)
  if(!res.ok||res.redirected){void cancel();throw Error('图片源未返回可用的公开资源')}
  const type=(res.headers.get('content-type')??'').split(';')[0].trim().toLowerCase()
  if(type&&!MIME.has(type)&&type!=='application/octet-stream'){void cancel();throw Error('图片源响应不是公开栅格图片')}
  const len=Number(res.headers.get('content-length')??'0')
  if(Number.isFinite(len)&&len>MAX_PUBLIC_IMAGE_BYTES){void cancel();throw Error('图片超出大小限制')}
  if(!res.body)throw Error('图片没有可读取的响应')
  const reader=res.body.getReader()
  const chunks:Uint8Array[]=[]
  let size=0
  try{
    for(;;){
      throwIfAborted(signal)
      const {done,value}=await reader.read()
      if(done)break
      if(!value)continue
      size+=value.byteLength
      if(size>MAX_PUBLIC_IMAGE_BYTES)throw Error('图片超出大小限制')
      chunks.push(value)
    }
    throwIfAborted(signal)
  }catch(e){void reader.cancel().catch(()=>undefined);throw e}
  finally{reader.releaseLock()}
  const bytes=new Uint8Array(size)
  let at=0
  for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.byteLength}
  const sniff=sniffImageMime(bytes.buffer)
  if(!sniff||!MIME.has(sniff)||(type&&type!=='application/octet-stream'&&type!==sniff))throw Error('图片媒体类型无效或不匹配')
  return new Blob([bytes.buffer],{type:sniff})
}
