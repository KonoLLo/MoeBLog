/** User-selected local text only. No network, persistence or markup execution. */
export const TXT_MAX_BYTES=4*1024*1024
const MAX_CHARS=16*1024, MAX_PARAGRAPHS=256, MAX_CHAPTERS=2048
export type TxtEncoding='auto'|'gb18030'
export interface LocalTxtChapter { name:string; paragraphs:string[] }
export interface LocalTxtBook { title:string; chapters:LocalTxtChapter[] }

function decode(bytes:Uint8Array,encoding:TxtEncoding):string {
  if(!bytes.length||bytes.length>TXT_MAX_BYTES)throw Error('TXT 文件为空或超过 4 MiB')
  let charset:string=encoding==='gb18030'?'gb18030':'utf-8'
  if(bytes[0]===0xff&&bytes[1]===0xfe)charset='utf-16le'
  else if(bytes[0]===0xfe&&bytes[1]===0xff)charset='utf-16be'
  else if(bytes[0]===0xef&&bytes[1]===0xbb&&bytes[2]===0xbf)charset='utf-8'
  let text:string
  try{text=new TextDecoder(charset,{fatal:true}).decode(bytes)}catch{throw Error('无法解码 TXT，请选择正确的 UTF-8/UTF-16 BOM 或 GB18030 编码')}
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)||!text.trim())throw Error('文件不是有效的纯文本 TXT')
  return text.replace(/\r\n?|\u2028|\u2029/g,'\n')
}

/** Fixed short heading rules (never user-supplied regex). Subdivide huge chapters. */
export function parseLocalTxt(name:string,bytes:Uint8Array,encoding:TxtEncoding='auto'):LocalTxtBook {
  if(!/\.txt$/i.test(name))throw Error('请选择 .txt 纯文本文件；暂不支持 EPUB 或其他格式')
  const text=decode(bytes,encoding)
  const chapters:LocalTxtChapter[]=[]
  let heading='',paragraphs:string[]=[],chars=0,part=1
  function flush(){
    if(!paragraphs.length)return
    if(chapters.length>=MAX_CHAPTERS)throw Error('TXT 分章数量过多，请选择较小的文本')
    chapters.push({name:heading?heading+(part>1?'（续 '+part+'）':''):'第 '+(chapters.length+1)+' 节',paragraphs})
    paragraphs=[];chars=0;part++
  }
  function append(line:string){
    for(let start=0;start<line.length;){
      let end=Math.min(start+1024,line.length)
      if(end<line.length&&/[\uD800-\uDBFF]/.test(line[end-1]))end--
      const paragraph=line.slice(start,end)
      if(chars+paragraph.length>MAX_CHARS||paragraphs.length>=MAX_PARAGRAPHS)flush()
      paragraphs.push(paragraph);chars+=paragraph.length;start=end
    }
  }
  for(let start=0;start<text.length;){
    const end=text.indexOf('\n',start)
    const value=text.slice(start,end<0?text.length:end).trim()
    start=end<0?text.length:end+1
    if(!value)continue
    if(value.length<=96&&/^(?:第\s*[零〇一二三四五六七八九十百千万两\d]{1,16}\s*[章节回卷部篇](?:\s|[：:、.\-]|$)|chapter\s+\d{1,8}(?:\s|[：:、.\-]|$))/i.test(value)){
      flush();heading=value;part=1
    }
    append(value)
  }
  flush()
  if(!chapters.length)throw Error('TXT 文件没有可读正文')
  const title=name.replace(/\.txt$/i,'').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,96)||'本地 TXT'
  return {title,chapters}
}

/** Only locally-generated paragraph tags; every file character is escaped. */
export function localTxtHtml(chapter:LocalTxtChapter):string {
  return chapter.paragraphs.map(line=>'<p>'+line.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')+'</p>').join('')
}
