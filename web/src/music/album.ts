
export type Album = {albumId:string; title:string; artist?:string; artwork?:string; worksNum?:number}
type Track = { id:string; track:string; name:string; artist?:string; duration?:string; formats?:string }
type Directory = { songnum:string; musiclist:Track[] }

async function request(id:string, page:number, size:number,loginHash?:string):Promise<Directory>{
  if(!/^\d+$/.test(id))throw Error('专辑编号无效')
  const url='https://search.kuwo.cn/r.s?pn='+page+'&rn='+size+'&stype=albuminfo&albumid='+id+'&show_copyright_off=0&encoding=utf&vipver=MUSIC_9.1.0'
  const response=await fetch('/api/music/request',{
    method:'POST', headers:{'Content-Type':'application/json'}, credentials:'omit',
    body:JSON.stringify({url,method:'GET',headers:{},body:'',...(loginHash?{loginId:'kwting',hash:loginHash}:{})}),signal:AbortSignal.timeout(12000)
  })
  if(!response.ok)throw Error('目录加载失败')
  const {default:JSON5}=await import('json5')
  return JSON5.parse(await response.text())
}

// Kuwo replicas can return opposite orders for the same album. Index each batch
// in canonical order, using track only for direction (deleted tracks leave gaps).
export function albumDirectory(album:Album, load=request, loginHash?:string){
  let total=0, reversed=false
  const entries=new Map<number,Track>()
  const clean=(s:string)=>String(s||'').replaceAll('&nbsp;',' ').replaceAll('&amp;','&')
  return async (page:number,size:number,desc:boolean)=>{
    const offset=(page-1)*size
    const index=(i:number)=>desc?total-1-i:i
    let expectedReverse=reversed
    const tried=new Set<string>()
    for(let attempt=0;attempt<6;attempt++){
      let missing=offset
      while(missing<Math.min(total,offset+size)&&entries.has(index(missing)))missing++
      if(total&&missing>=Math.min(total,offset+size))break
      // Keep the same direction for a second probe when replicas alternate.
      if(attempt%2===0)expectedReverse=reversed
      const target=total?(expectedReverse?total-1-index(missing):index(missing)):0
      let count=size*2
      while(tried.has(count+':'+Math.floor(target/count)))count+=size
      const pn=Math.floor(target/count)
      tried.add(count+':'+pn)
      const data=await load(String(album.albumId),pn,count,loginHash)
      const list=data.musiclist
      if(!Number.isSafeInteger(+data.songnum)||+data.songnum<1||!list?.length)throw Error('专辑目录为空')
      if(total!==+data.songnum)entries.clear()
      total=+data.songnum
      if(list.length>1) reversed=Number(list[0].track)>Number(list[list.length-1].track)
      else if(total>1) reversed=(Number(list[0].track)>total/2)!==(pn*count>=total/2)
      list.forEach((track,i)=>entries.set(reversed?total-1-pn*count-i:pn*count+i,track))
    }
    const tracks=[]
    for(let i=offset;i<Math.min(offset+size,total);i++){
      const t=entries.get(index(i))
      if(!t?.id||!t.name)throw Error('目录顺序暂不稳定，请重试')
      tracks.push({id:'kwting_song_'+t.id,songId:String(t.id),title:clean(t.name),
        artist:clean(t.artist||album.artist||''),artwork:album.artwork,albumId:album.albumId,
        albumName:album.title,duration:Number(t.duration),formats:t.formats,index:index(i),total})
    }
    return {total,tracks}
  }
}
