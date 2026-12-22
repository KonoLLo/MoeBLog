import test from 'node:test'
import assert from 'node:assert/strict'
import { parsePreviewEntry, previewEntries, previewRasterSize, allowedPreviewSize, previewBounds, MAX_PREVIEW_ITEMS, decodePreview } from '../web/src/lib/comicPreview.ts'

const base='https://media.example.org/sheet.png'
test('crop 后缀从 URL 严格拆开；原像素单轴/双轴、原顺序与页索引保留',()=>{
  assert.deepEqual(parsePreviewEntry(base+'@x=2-10&y=4-14',7),{url:base,index:7,x:{start:2,end:10},y:{start:4,end:14}})
  assert.deepEqual(parsePreviewEntry('//media.example.org/sheet@2x.png@y=0.5-4.5',2),{url:'https://media.example.org/sheet@2x.png',index:2,y:{start:0.5,end:4.5}})
  assert.deepEqual(parsePreviewEntry(base+'?w=400@x=0-100',0),{url:base+'?w=400',index:0,x:{start:0,end:100}})
  const list=previewEntries([base,null,base+'@x=0-2',base+'@x=2-4',base])
  assert.deepEqual(list.entries.map(x=>x.index),[0,2,3,4])
  assert.equal(list.skipped,1)
  assert.equal(previewEntries(Array.from({length:500},()=>base)).entries.length,MAX_PREVIEW_ITEMS)
  assert.equal(previewEntries(Array.from({length:500},()=>base)).truncated,true)
})

test('拒绝私网/凭据/认证参数/HTML SVG/畸形裁剪，不能把非法 suffix 发送到上游',()=>{
  for(const url of [
    'http://media.example.org/sheet.png','https://user:pass@media.example.org/a.png','https://127.0.0.1/a.png',
    'https://media.example.org/private/a.png','https://media.example.org/a.png?token=secret',
    'https://media.example.org/a.svg','https://media.example.org/a.html','https://media.example.org/a.gif','https://media.example.org/a.avif','file:///a.png','data:image/png;base64,AA==',
    base+'@x=-1-3',base+'@x=0-0',base+'@x=2-1',base+'@x=0-1&x=1-2',base+'@x=0-1&z=0-2',
    base+'@x=0-1&y=0-2&extra',base+'@x=0-Infinity',base+'@x=0-999999999',base+'@y=0e0-1',
    base+'@x=0-2.png',base+'@x=0-2@x=0-1'
  ])assert.equal(parsePreviewEntry(url,0),null,url)
})

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNYxcAAAAICAKtef57WAAAAAElFTkSuQmCC','base64')
const fakePngChunk=(type,data=Buffer.alloc(0))=>{
  const head=Buffer.alloc(8);head.writeUInt32BE(data.length);head.write(type,4)
  return Buffer.concat([head,data,Buffer.alloc(4)])
}
test('解码前验证实际声明尺寸；静态 PNG 拒绝重复头、动画和伪造超大图',async()=>{
  assert.deepEqual(previewRasterSize(png,'image/png'),{width:1,height:1})
  assert.equal(previewRasterSize(png,'image/gif'),null)
  const large=Buffer.from(png);large.writeUInt32BE(100000,16)
  assert.equal(allowedPreviewSize(previewRasterSize(large,'image/png')),false)
  assert.equal(previewRasterSize(Buffer.concat([png.subarray(0,33),fakePngChunk('acTL',Buffer.alloc(8)),png.subarray(33)]),'image/png'),null)
  assert.equal(previewRasterSize(Buffer.concat([png.subarray(0,33),png.subarray(8,33),png.subarray(33)]),'image/png'),null)
  assert.equal(previewRasterSize(png.subarray(0,24),'image/png'),null)
  let decodes=0
  const previous=globalThis.createImageBitmap
  globalThis.createImageBitmap=async()=>{decodes++;throw Error('should not be decoded')}
  try{await assert.rejects(decodePreview(new Blob([large],{type:'image/png'}),new AbortController().signal),/过大/);assert.equal(decodes,0)}
  finally{if(previous)globalThis.createImageBitmap=previous;else delete globalThis.createImageBitmap}
})

test('缩略图只允许有界静态 JPEG/WebP，拒绝第二个尺寸头、DNL 和 WebP 画布不匹配',()=>{
  const jpeg=Buffer.from([0xff,0xd8,0xff,0xc0,0,8,8,0,2,0,3,1,0xff,0xda,0,2,5,0xff,0xd9])
  assert.deepEqual(previewRasterSize(jpeg,'image/jpeg'),{width:3,height:2})
  assert.equal(previewRasterSize(Buffer.concat([jpeg.subarray(0,-2),jpeg.subarray(2,-2),jpeg.subarray(-2)]),'image/jpeg'),null)
  assert.equal(previewRasterSize(Buffer.concat([jpeg.subarray(0,-2),Buffer.from([0xff,0xdc,0,4,0,2]),jpeg.subarray(-2)]),'image/jpeg'),null)
  const riff=(chunks)=>{
    const body=Buffer.concat([Buffer.from('WEBP'),...chunks]),head=Buffer.alloc(8)
    head.write('RIFF');head.writeUInt32LE(body.length,4)
    return Buffer.concat([head,body])
  }
  const webpChunk=(name,data)=>{
    const head=Buffer.alloc(8);head.write(name);head.writeUInt32LE(data.length,4)
    return Buffer.concat([head,data,Buffer.alloc(data.length&1)])
  }
  const codec=Buffer.alloc(5);codec[0]=0x2f;codec.writeUInt32LE(3|(1<<14),1)
  assert.deepEqual(previewRasterSize(riff([webpChunk('VP8L',codec)]),'image/webp'),{width:4,height:2})
  const canvas=Buffer.alloc(10);canvas[4]=5;canvas[7]=1
  assert.equal(previewRasterSize(riff([webpChunk('VP8X',canvas),webpChunk('VP8L',codec)]),'image/webp'),null)
  canvas[4]=3;canvas[0]=2
  assert.equal(previewRasterSize(riff([webpChunk('VP8X',canvas),webpChunk('VP8L',codec)]),'image/webp'),null)
  assert.equal(previewRasterSize(Buffer.from('GIF89a'),'image/gif'),null)
})

test('依据实际图片尺寸拒绝越界，不钳位；单轴全幅、输出尺寸有界',()=>{
  const entry=parsePreviewEntry(base+'@x=0-200',0)
  assert.deepEqual(previewBounds(entry,{width:400,height:800}),{x:0,y:0,width:200,height:800,outWidth:80,outHeight:320})
  assert.equal(previewBounds(entry,{width:199,height:800}),null)
  assert.equal(previewBounds(parsePreviewEntry(base+'@y=0-3',0),{width:2,height:2}),null)
  assert.equal(allowedPreviewSize({width:8192,height:8192}),false)
  assert.equal(allowedPreviewSize({width:8193,height:1}),false)
  assert.equal(allowedPreviewSize({width:2000,height:3000}),true)
  assert.equal(allowedPreviewSize({width:2000,height:3000},4_000_000),false)
})
