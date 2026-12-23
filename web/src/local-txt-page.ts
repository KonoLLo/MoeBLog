// The only executable code in the isolated static reader. No networking,
// storage, site config, app shell, or externally supplied code.
import { parseLocalTxt, type LocalTxtBook, type TxtEncoding, TXT_MAX_BYTES } from './lib/localTxt'
const el=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T
const file=el<HTMLInputElement>('file')
const encoding=el<HTMLSelectElement>('encoding')
const notice=el('notice')
const detail=el('detail'),reader=el('reader'),prose=el('prose')
const chapters=el<HTMLSelectElement>('chapters')
const title=el('title'),chapterTitle=el('chapter-title'),page=el('page')
let book:LocalTxtBook|undefined,pending:FileReader|undefined,epoch=0,index=0,paged=false
const positions=new Map<number,{page:number;scroll:number}>()
const prev=el<HTMLButtonElement>('prev'),next=el<HTMLButtonElement>('next')
const pagePrev=el<HTMLButtonElement>('page-prev'),pageNext=el<HTMLButtonElement>('page-next')

function isolated(){
  return self.origin==='null'&&window.opener===null&&window.top===window
}
function stopRead(){
  epoch++
  if(pending?.readyState===FileReader.LOADING)pending.abort()
  pending=undefined
  file.value=''
}
function clearBook(){
  stopRead();book=undefined;positions.clear();index=0
  title.textContent='';chapterTitle.textContent='';prose.replaceChildren();chapters.replaceChildren()
  detail.hidden=true;reader.hidden=true;notice.textContent=''
  file.disabled=!isolated()
}
function pageState(){
  const width=Math.max(1,prose.clientWidth)
  const total=Math.max(1,Math.ceil(prose.scrollWidth/width))
  return {width,total,at:Math.min(total-1,Math.round(prose.scrollLeft/width))}
}
function showControls(){
  const s=pageState()
  page.textContent=paged?(s.at+1)+' / '+s.total:'滚动阅读'
  pagePrev.disabled=!paged||s.at===0
  pageNext.disabled=!paged||s.at>=s.total-1
  prev.disabled=index===0;next.disabled=!book||index>=book.chapters.length-1
}
function remember(){
  if(!book||reader.hidden)return
  const s=pageState()
  positions.set(index,{page:s.at,scroll:prose.scrollTop})
}
function renderChapter(to:number,resume=false){
  if(!book||!Number.isInteger(to)||to<0||to>=book.chapters.length)return
  remember();index=to
  const ch=book.chapters[to]
  chapterTitle.textContent=ch.name;chapters.value=String(to)
  const fragment=document.createDocumentFragment()
  for(const line of ch.paragraphs){const p=document.createElement('p');p.textContent=line;fragment.appendChild(p)}
  prose.replaceChildren(fragment);reader.hidden=false
  const offset=resume?positions.get(index):undefined
  prose.scrollLeft=paged?(offset?.page??0)*prose.clientWidth:0
  prose.scrollTop=paged?0:offset?.scroll??0
  showControls()
}
function turnPage(by:number){
  if(!book||!paged||reader.hidden)return
  const s=pageState()
  if(s.at+by<0||s.at+by>=s.total){renderChapter(index+by);return}
  prose.scrollLeft=(s.at+by)*s.width;showControls()
}
function setMode(){
  remember();paged=!paged;prose.classList.toggle('paged',paged)
  const remembered=positions.get(index)
  prose.scrollLeft=paged?(remembered?.page??0)*prose.clientWidth:0
  prose.scrollTop=paged?0:remembered?.scroll??0
  el('mode').textContent=paged?'切为滚动':'切为分页'
  showControls()
}
function attach(){
  if(!isolated()){
    notice.textContent='安全隔离未生效，已禁用文件读取。请直接在浏览器打开本站独立阅读地址。'
    return
  }
  file.disabled=false
  notice.textContent='安全隔离已启用；文件和阅读位置仅保留在这个窗口。'
  file.addEventListener('change',()=>{
    const chosen=file.files?.[0]
    if(!chosen||!isolated()){clearBook();return}
    clearBook()
    if(!/\.txt$/i.test(chosen.name)||!chosen.size||chosen.size>TXT_MAX_BYTES){
      notice.textContent='请选择非空 .txt 文件，最大 4 MiB。';return
    }
    const thisEpoch=epoch,selectedEncoding=encoding.value as TxtEncoding
    const load=new FileReader();pending=load
    notice.textContent='正在打开本地文件…'
    load.onerror=()=>{if(thisEpoch===epoch){pending=undefined;notice.textContent='无法读取文件。'}}
    load.onabort=()=>{if(thisEpoch===epoch){pending=undefined;notice.textContent='已取消。'}}
    load.onload=()=>{
      if(thisEpoch!==epoch||!isolated())return
      pending=undefined
      try{
        if(!(load.result instanceof ArrayBuffer))throw Error('无法读取文件')
        book=parseLocalTxt(chosen.name,new Uint8Array(load.result),selectedEncoding)
        title.textContent=book.title
        const options=document.createDocumentFragment()
        book.chapters.forEach((c,i)=>{const option=document.createElement('option');option.value=String(i);option.textContent=c.name;options.appendChild(option)})
        chapters.replaceChildren(options)
        detail.hidden=false;notice.textContent='已打开 '+book.chapters.length+' 节，仅本窗口可读。'
      }catch(error){clearBook();notice.textContent=error instanceof Error?error.message:'无法读取 TXT'}
    }
    load.readAsArrayBuffer(chosen)
  })
  el('open').addEventListener('click',()=>renderChapter(Number(chapters.value),true))
  chapters.addEventListener('change',()=>{if(!reader.hidden)renderChapter(Number(chapters.value),true)})
  el('return').addEventListener('click',()=>{remember();reader.hidden=true;prose.replaceChildren()})
  el('close').addEventListener('click',clearBook)
  prev.addEventListener('click',()=>renderChapter(index-1))
  next.addEventListener('click',()=>renderChapter(index+1))
  pagePrev.addEventListener('click',()=>turnPage(-1))
  pageNext.addEventListener('click',()=>turnPage(1))
  el('mode').addEventListener('click',setMode)
  el('night').addEventListener('click',()=>{
    const active=document.body.classList.toggle('night')
    el('night').setAttribute('aria-pressed',String(active))
  })
  el('font').addEventListener('change',event=>{
    const value=(event.target as HTMLSelectElement).value
    prose.classList.toggle('large',value==='large')
    prose.classList.toggle('small',value==='small')
    showControls()
  })
  prose.addEventListener('scroll',showControls,{passive:true})
  window.addEventListener('resize',showControls)
  document.addEventListener('keydown',e=>{
    if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.defaultPrevented||reader.hidden||
      (e.target instanceof Element&&e.target.closest('input,select,button')))return
    if(paged&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){e.preventDefault();turnPage(e.key==='ArrowLeft'?-1:1)}
  })
  window.addEventListener('pagehide',clearBook)
}
attach()
