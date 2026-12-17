type Named = { name: string }
export function matchEpisode(list: Named[], name: string) {
  const normalize = (s:string) => s.normalize('NFKC').replace(/\s/g,'').toLowerCase()
  const key = normalize(name)
  if (!key) return -1
  const exact = list.findIndex(e=>normalize(e.name) === key)
  if (exact >= 0) return exact
  const number = (s:string) => normalize(s).match(/^(?:第|ep?)?0*(\d+)(?:集|话|期)?$/)?.[1]
  const n = number(name)
  if (!n) return -1
  const matches = list.map((e,i)=>number(e.name)===n ? i : -1).filter(i=>i>=0)
  return matches.length === 1 ? matches[0] : -1
}

export function targetBuffer(mode:number, stalls:number, bandwidth:number) {
  if ([15,30,60,120].includes(mode)) return mode
  return stalls >= 2 ? 60 : bandwidth > 6000000 && !stalls ? 15 : 30
}

type Quality = { ms:number; stalls:number; kbps:number; at:number; failed:boolean }
export function rememberQuality(id:number, sample:Omit<Quality,'at'>) {
  try { localStorage.setItem('media.quality.'+id,JSON.stringify({...sample,at:Date.now()})) } catch {}
}
export function rank(id:number, detailMs:number) {
  try {
    const q: Quality = JSON.parse(localStorage.getItem('media.quality.'+id) || 'null')
    if (q && Date.now()-q.at < 6*3600_000) {
      return (q.failed ? 30000 : 0) + q.ms*.6 + q.stalls*1200 + 1200000/Math.max(500,q.kbps||1500) + .1*detailMs
    }
  } catch {}
  return 2000 + .3*detailMs
}

/** 只测用户选择的直连媒体。限量读取，服务端忽略 Range 也不下载整片。 */
export async function probeStream(url:string, signal:AbortSignal) {
  const start=performance.now()
  async function read(src:string, playlist:boolean) {
    const res = await fetch(src, { signal, credentials:'omit', referrerPolicy:'no-referrer',
      headers: playlist ? {} : { Range:'bytes=0-131071' } })
    if (!res.ok || !res.body) throw Error('媒体不可用')
    const stream=res.body.getReader()
    const decoder=new TextDecoder()
    let size=0, text=''
    try {
      while(size<131072) {
        const {done,value}=await stream.read()
        if(done) break
        size+=value.length
        if(playlist) text+=decoder.decode(value,{stream:true})
      }
    } finally { void stream.cancel().catch(()=>{}) }
    if(!size) throw Error('空响应')
    return {text,size,base:res.url}
  }
  let src=url
  if (/\.m3u8(?:[?#]|$)/i.test(url)) {
    for(let depth=0;depth<2;depth++) {
      const {text,base}=await read(src,true)
      if(!text.trimStart().startsWith('#EXTM3U')) throw Error('播放列表无效')
      const line=text.split(/\r?\n/).map(x=>x.trim()).find(x=>x && !x.startsWith('#'))
      if (!line) throw Error('空列表')
      src=new URL(line,base).href
      if(!src.startsWith('https://')) throw Error('不支持的分片')
      if(!text.includes('#EXT-X-STREAM-INF')) break
    }
  } else if(!/\.(mp4|webm|mov|m4v|ogg)(?:[?#]|$)/i.test(url)) throw Error('需要播放页解析')
  const segment=performance.now()
  const {size}=await read(src,false)
  return {ms:Math.round(performance.now()-start),kbps:Math.round(size*8/Math.max(1,performance.now()-segment))}
}
