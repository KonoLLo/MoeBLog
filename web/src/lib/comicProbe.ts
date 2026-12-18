import {post} from './api'
import {callSource, imagePipeline, loadImage, type Comic} from './comicWorker'

export async function probeCatalog(key:string, signal:AbortSignal) {
  type Entry = {category:string;param:string|null;kind?:string;options?:unknown[]}
  const call = <T>(method:string,args:unknown[]=[]) => callSource<T>(key,method,args,undefined,signal,{fresh:true})
  const tree = await call<{parts:{items:Entry[]}[]}>('__categoryParts')
  const item = tree?.parts?.find(p=>p.items?.length)?.items[0]
  type List = {comics?:Comic[];parts?:{comics:Comic[]}[]}
  let result:List
  if (!item) {
    const pages = await call<{index:number}[]>('__explorePages')
    if (!pages?.length) return null
    result = await call<List>('__loadExplore',[pages[0].index,1])
  } else if (item.kind === 'search') {
    result = await call<List>('search',[item.category,item.options ?? [],1])
  } else if (item.kind === 'ranking') {
    result = await call<List>('__ranking',[item.param,1])
  } else {
    result = await call<List>('__categoryComics',[item.category,item.param,1])
  }
  return (result?.comics ?? result?.parts?.flatMap(p=>p.comics ?? []) ?? []).find(c=>c?.id && c.title) ?? null
}

// 不插入 DOM，不保存图片。取消和超时均中止正在加载的图片。
async function decode(url:string, signal:AbortSignal) {
  signal.throwIfAborted()
  const img = new Image()
  img.referrerPolicy = 'no-referrer'
  const stop = () => img.removeAttribute('src')
  signal.addEventListener('abort',stop,{once:true})
  try {
    img.src = url
    await img.decode()
    signal.throwIfAborted()
    if (!img.naturalWidth || !img.naturalHeight) throw Error('图片解码失败')
  } finally {
    signal.removeEventListener('abort',stop)
    stop()
  }
}

export async function probeFirstImage(key:string,id:string,ep:string|null,url:string,signal:AbortSignal) {
  if ((await imagePipeline(key,signal)).image) {
    const bytes = await loadImage(key,url,id,ep,false,signal)
    const temp = URL.createObjectURL(new Blob([bytes]))
    try { await decode(temp,signal) } finally { URL.revokeObjectURL(temp) }
    return '书源处理'
  }
  if (!/^https?:\/\//i.test(url)) throw Error('不支持的图片地址')
  try {
    await decode(url,signal)
    return '直连'
  } catch {
    signal.throwIfAborted()
    const signed = await post<{key:string}>('/api/comic/sign',{base:url,referer:'',sourceKey:key},{signal})
    await decode('/proxy/fetch?k='+encodeURIComponent(signed.key)+'&u='+encodeURIComponent(url),signal)
    return '代理'
  }
}
