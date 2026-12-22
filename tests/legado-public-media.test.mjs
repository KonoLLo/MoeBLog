import assert from 'node:assert/strict'
import test from 'node:test'
import { publicAudioUrl, publicImageUrl, publicImagePages } from '../web/src/lib/legadoAddress.ts'
import { fetchPublicBookImage, MAX_PUBLIC_IMAGE_BYTES } from '../web/src/lib/publicBookImage.ts'

const valid='https://img.example.org/pages/01.webp?w=800'
const png=new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,0])
test('公开图片列表保留顺序与重复页，不跳过受保护或不支持的地址',()=>{
  assert.equal(publicImageUrl(valid),valid)
  assert.deepEqual(publicImagePages(JSON.stringify([valid,'https://img.example.org/02.jpg',valid])),[valid,'https://img.example.org/02.jpg',valid])
  assert.deepEqual(publicImagePages(valid+'\nhttps://img.example.org/02.jpg'),[valid,'https://img.example.org/02.jpg'])
  for(const raw of [
    'http://img.example.org/a.jpg','https://a:b@img.example.org/a.jpg','https://img.example.org/a.svg',
    'https://img.example.org/a.jpg?token=abc','https://img.example.org/a.jpg?anything=abc','https://img.example.org/private/a.jpg',
    'https://img.example.org/%70rivate/a.jpg','https://img.example.org/a%2fb.jpg','https://127.0.0.1/a.jpg',
    'https://img.example.org/a.jpg#x','file:///a.jpg','data:image/png;base64,AA=='
  ]){
    assert.equal(publicImageUrl(raw),null,raw)
    assert.throws(()=>publicImagePages(JSON.stringify([valid,raw])),/非公开/)
  }
  assert.throws(()=>publicImagePages(JSON.stringify(Array.from({length:201},()=>valid))),/数量/)
  assert.throws(()=>publicImagePages('[]'),/数量/)
  assert.throws(()=>publicImagePages('[invalid]'),/格式/)
})
test('公开音频新增常见有声书扩展名，不开放 HLS、凭据或受保护内容',()=>{
  for(const ext of ['m4b','oga','weba'])assert.equal(publicAudioUrl('https://audio.example.org/book.'+ext),'https://audio.example.org/book.'+ext)
  assert.equal(publicAudioUrl('https://audio.example.org/stream.m3u8'),null)
  assert.equal(publicAudioUrl('https://audio.example.org/book.m4b?token=secret'),null)
})
test('直接栅格读取匿名 CORS、禁止重定向，无 Cookie/代理/Referer，校验实际字节',async()=>{
  const url='https://img.example.org/01.png'
  let calls=0
  const blob=await fetchPublicBookImage(url,undefined,async(target,init)=>{
    calls++;assert.equal(target,url)
    assert.equal(init.credentials,'omit');assert.equal(init.redirect,'error');assert.equal(init.mode,'cors');assert.equal(init.referrerPolicy,'no-referrer')
    assert.equal(init.method,'GET')
    return new Response(png,{headers:{'Content-Type':'image/png'}})
  })
  assert.equal(blob.type,'image/png');assert.equal(blob.size,png.length);assert.equal(calls,1)
  await assert.rejects(fetchPublicBookImage(url,undefined,async()=>new Response(png,{headers:{'Content-Type':'image/jpeg'}})),/类型/)
  await assert.rejects(fetchPublicBookImage(url,undefined,async()=>new Response('<html>登录</html>',{headers:{'Content-Type':'text/html'}})),/栅格/)
  await assert.rejects(fetchPublicBookImage(url,undefined,async()=>new Response('invalid',{headers:{'Content-Type':'image/png'}})),/类型/)
  await assert.rejects(fetchPublicBookImage(url,undefined,async()=>new Response(png,{headers:{'Content-Type':'image/png','content-length':String(MAX_PUBLIC_IMAGE_BYTES+1)}})),/大小/)
  let cancelled=false
  const oversized=new ReadableStream({pull(controller){controller.enqueue(new Uint8Array(MAX_PUBLIC_IMAGE_BYTES+1))},cancel(){cancelled=true}})
  await assert.rejects(fetchPublicBookImage(url,undefined,async()=>new Response(oversized,{headers:{'Content-Type':'image/png'}})),/大小/)
  assert.equal(cancelled,true)
  const controller=new AbortController();controller.abort()
  await assert.rejects(fetchPublicBookImage(url,controller.signal,async()=>assert.fail('aborted image must not fetch')),{name:'AbortError'})
  await assert.rejects(fetchPublicBookImage('https://img.example.org/x.svg',undefined,async()=>assert.fail('invalid image must not fetch')),/公开/)
})

// Component contract check. Actual render/scroll interactions still require browser acceptance.
test('阅读组件公开图片入口使用专用匿名模式且错误不回落代理',async()=>{
  const {readFileSync}=await import('node:fs')
  const img=readFileSync(new URL('../web/src/components/ComicImage.vue',import.meta.url),'utf8')
  const view=readFileSync(new URL('../web/src/views/BookView.vue',import.meta.url),'utf8')
  assert.match(img,/if\(props\.publicOnly\)\{\s*fetchPublicBookImage/)
  assert.match(img,/async function viaProxy\(\)\s*\{\s*if\(props\.publicOnly\)return/)
  assert.match(img,/if \(props\.publicOnly\)\{scheduleRetry\(token\);return\}/)
  assert.match(view,/chapterImageResources\(src,chapter,\{signal,fresh\}\)/)
  assert.match(view,/<ReaderImage[\s\S]*?:src=\"url\" public-only/)
  assert.match(view,/function audioAllowed/)
})
