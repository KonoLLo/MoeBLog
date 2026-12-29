/** Shared bounded header inspection; no image decoder in the Worker. */
export const MAX_THUMB_BYTES = 128 * 1024
export const MAX_THUMB_EDGE = 480
export const MAX_SOURCE_PIXELS = 16_000_000
export const MAX_SOURCE_EDGE = 8192
const ascii = (b: Uint8Array, offset: number, s: string) => offset + s.length <= b.length && [...s].every((c,i)=>b[offset+i]===c.charCodeAt(0))
export function imageDimensions(b: Uint8Array): {mime:string;width:number;height:number}|null {
  const v=new DataView(b.buffer,b.byteOffset,b.byteLength)
  const result=(mime:string,width:number,height:number)=>width>0&&height>0?{mime,width,height}:null
  if(b.length>=24&&b[0]===137&&ascii(b,1,'PNG')&&b[4]===13&&b[5]===10&&b[6]===26&&b[7]===10&&v.getUint32(8)===13&&ascii(b,12,'IHDR'))return result('image/png',v.getUint32(16),v.getUint32(20))
  if(b.length>=24&&ascii(b,0,'RIFF')&&ascii(b,8,'WEBP')){
    let canvas:{width:number;height:number}|null=null
    for(let p=12,count=0;p+8<=b.length&&count++<64;){
      const size=v.getUint32(p+4,true),data=p+8
      if(ascii(b,p,'ANIM')||ascii(b,p,'ANMF'))return null
      if(ascii(b,p,'VP8X')){
        if(size!==10||data+10>b.length||b[data]&2||canvas)return null
        canvas={width:1+b[data+4]+(b[data+5]<<8)+(b[data+6]<<16),height:1+b[data+7]+(b[data+8]<<8)+(b[data+9]<<16)}
      }
      let frame:{mime:string;width:number;height:number}|null=null
      if(ascii(b,p,'VP8 ')&&size>=10&&data+10<=b.length&&b[data+3]===0x9d&&b[data+4]===1&&b[data+5]===0x2a)frame=result('image/webp',v.getUint16(data+6,true)&0x3fff,v.getUint16(data+8,true)&0x3fff)
      if(ascii(b,p,'VP8L')&&size>=5&&data+5<=b.length&&b[data]===0x2f){const bits=v.getUint32(data+1,true);frame=result('image/webp',1+(bits&0x3fff),1+((bits>>>14)&0x3fff))}
      if(frame)return !canvas||(frame.width===canvas.width&&frame.height===canvas.height)?frame:null
      p=data+size+(size%2)
    }
    return null
  }
  if(b[0]!==255||b[1]!==216)return null
  for(let p=2;p+4<=b.length;){
    if(b[p++]!==255)return null
    while(b[p]===255)p++
    const m=b[p++]
    if(m===0xda||m===0xd9||p+2>b.length)return null
    const n=v.getUint16(p)
    if(n<2||p+n>b.length)return null
    if([0xc0,0xc1,0xc2].includes(m)&&n>=8)return result('image/jpeg',v.getUint16(p+5),v.getUint16(p+3))
    p+=n
  }
  return null
}

/** Uploaded WebP previews must contain exactly one static image frame and no trailing chunks. */
export function validThumbnail(b:Uint8Array){
  const dims=imageDimensions(b)
  if(!dims||!['image/jpeg','image/webp'].includes(dims.mime)||Math.max(dims.width,dims.height)>MAX_THUMB_EDGE)return null
  if(dims.mime==='image/jpeg')return b[b.length-2]===255&&b[b.length-1]===217?dims:null
  const v=new DataView(b.buffer,b.byteOffset,b.byteLength)
  if(v.getUint32(4,true)+8!==b.length)return null
  let frames=0,p=12,count=0
  while(p+8<=b.length&&count++<64){
    const n=v.getUint32(p+4,true)
    if(ascii(b,p,'VP8 ')||ascii(b,p,'VP8L'))frames++
    else if(!ascii(b,p,'VP8X')&&!ascii(b,p,'ALPH'))return null
    p+=8+n+(n%2)
  }
  return p===b.length&&frames===1?dims:null
}
