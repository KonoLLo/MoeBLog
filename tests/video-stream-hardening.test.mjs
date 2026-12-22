import assert from 'node:assert/strict'
import test from 'node:test'
import {registerHooks} from 'node:module'
import {Hono} from 'hono'
const hook=registerHooks({resolve(s,c,next){return c.parentURL?.endsWith('.ts')&&s.startsWith('.')&&!s.endsWith('.ts')?next(s+'.ts',c):next(s,c)}})
const {readBoundedBody,withIdleStreamTimeout}=await import('../src/lib/net.ts')
const {makeStreamKey,parseStreamKey,handleStream}=await import('../src/modules/video/proxy.ts')
hook.deregister()

test('bounded response: rejects inaccurate size, declared overflow and stall, cancels reader and releases lock',async()=>{
  const raw=new Response(new Uint8Array(4),{headers:{'Content-Length':'2'}})
  assert.equal((await readBoundedBody(raw,4)).byteLength,4)
  assert.equal(raw.body.locked,false)
  let cancelled=0
  const tooBig=new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(5))},cancel(){cancelled++}}),{headers:{'Content-Length':'2'}})
  await assert.rejects(readBoundedBody(tooBig,4),/响应过大/)
  assert.equal(cancelled,1);assert.equal(tooBig.body.locked,false)
  const declared=new Response(new ReadableStream({cancel(){cancelled++}}),{headers:{'Content-Length':'100'}})
  await assert.rejects(readBoundedBody(declared,4),/响应过大/)
  assert.equal(cancelled,2)
  const stalled=new Response(new ReadableStream({cancel(){cancelled++}}))
  await assert.rejects(readBoundedBody(stalled,4,15),/响应超时/)
  assert.equal(cancelled,3);assert.equal(stalled.body.locked,false)
})

test('idle timeout only while waiting, long pause does not terminate; cancelling pending read releases upstream',async()=>{
  let cancelled=false
  const idle=new ReadableStream({cancel(){cancelled=true}})
  await assert.rejects(withIdleStreamTimeout(idle,15).getReader().read(),/视频源响应超时/)
  assert.equal(cancelled,true);assert.equal(idle.locked,false)
  let n=0
  const flowing=new ReadableStream({pull(c){if(n++<2)c.enqueue(new Uint8Array([n]));else c.close()}})
  const reader=withIdleStreamTimeout(flowing,15).getReader()
  assert.equal((await reader.read()).value[0],1)
  await new Promise(r=>setTimeout(r,40))
  assert.equal((await reader.read()).value[0],2)
  assert.equal((await reader.read()).done,true)
  assert.equal(flowing.locked,false)
  let reason
  const pending=new ReadableStream({cancel(v){reason=v}})
  const p=withIdleStreamTimeout(pending,100).getReader()
  const read=p.read();await p.cancel('seek')
  assert.equal((await read).done,true)
  assert.equal(reason,'seek');assert.equal(pending.locked,false)
})

test('actual Hono stream route: signed HLS, child segment, Range seek, unknown long media, cache constraints and unchanged host eligibility',async t=>{
  const originalFetch=globalThis.fetch, originalCaches=globalThis.caches
  t.after(()=>{globalThis.fetch=originalFetch;globalThis.caches=originalCaches})
  const cached=new Map(), jobs=[], calls=[]
  globalThis.caches={default:{
    async match(req){return cached.get(req.url)?.clone()},
    async put(req,res){cached.set(req.url,res.clone())},
  }}
  const origin='https://media.example.org'
  const cdn='https://cdn.example.org'
  const db={prepare(){return{async all(){return{results:[]}}}}}
  const env={DB:db,STREAM_SECRET:'local-fixture-video'}
  const app=new Hono()
  app.get('/proxy/stream/:key',handleStream)
  const req=async(path,headers={})=>app.request('https://fixture.invalid'+path,{headers},env,{waitUntil(p){jobs.push(p)}})
  const sign=async(url,referer='',hosts=[])=>'/proxy/stream/'+await makeStreamKey(env,db,url,referer,300,hosts)
  globalThis.fetch=async(raw,init)=>{
    const u=new URL(raw), range=init.headers.get('range')
    calls.push({origin:u.origin,path:u.pathname,range})
    if(u.pathname==='/master.m3u8')return new Response('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:4,\n'+cdn+'/segment.ts\n',{headers:{'Content-Type':'application/vnd.apple.mpegurl'}})
    if(u.pathname==='/huge.m3u8')return new Response(new Uint8Array(2*1024*1024+1),{headers:{'Content-Type':'application/vnd.apple.mpegurl','Content-Length':'1'}})
    if(u.pathname==='/redirect.mp4')return new Response(null,{status:302,headers:{Location:cdn+'/segment.ts'}})
    if(u.pathname==='/long.mp4')return new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array([1,2,3]));c.close()}}),{headers:{'Content-Type':'video/mp4'}})
    if(range)return new Response(new Uint8Array(10).fill(7),{status:206,headers:{'Content-Type':'video/mp4','Content-Range':'bytes 10-19/100','Content-Length':'10'}})
    return new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'video/mp2t','Content-Length':'3','Cache-Control':u.pathname==='/private.ts'?'private, no-store':'public, max-age=3600'}})
  }
  const playlist=await req(await sign(origin+'/master.m3u8'))
  assert.equal(playlist.status,200);assert.match(playlist.headers.get('Cache-Control'),/no-store/)
  const body=await playlist.text()
  assert.ok(body.startsWith('#EXTM3U'));assert.match(body,/URI="\/proxy\/stream\//)
  const segment=body.split('\n').find(x=>x.startsWith('/proxy/stream/'))
  assert.ok(segment)
  const child=new URL(segment,'https://fixture.invalid')
  const key=child.pathname.split('/').pop()
  assert.ok((await parseStreamKey(env,db,key)).hosts.includes('cdn.example.org'))
  const segmentRes=await req(segment)
  assert.equal(segmentRes.status,200);assert.deepEqual([...new Uint8Array(await segmentRes.arrayBuffer())],[1,2,3])
  await Promise.all(jobs)
  const afterSegment=calls.length
  assert.equal((await req(segment)).status,200)
  assert.equal(calls.length,afterSegment,'public small segment is reusable')
  const distinctReferer=await sign(cdn+'/segment.ts','https://other.example.org/ref')
  assert.equal((await req(distinctReferer)).status,200)
  assert.equal(calls.length,afterSegment+1,'cache must distinguish referer variants')
  const video=await sign(origin+'/movie.mp4')
  const seek=await req(video,{Range:'bytes=10-19'})
  assert.equal(seek.status,206);assert.equal(seek.headers.get('Content-Range'),'bytes 10-19/100')
  assert.equal(seek.headers.get('Content-Length'),'10');assert.match(seek.headers.get('Cache-Control'),/no-store/)
  assert.equal((await seek.arrayBuffer()).byteLength,10)
  const beforeInvalid=calls.length
  assert.equal((await req(video,{Range:'bytes=1-2,4-5'})).status,416)
  assert.equal((await req(video+'?u='+encodeURIComponent('https://other.example.org/movie.mp4'))).status,403)
  assert.equal((await req('/proxy/stream/invalid')).status,403)
  assert.equal(calls.length,beforeInvalid)
  const long=await req(await sign(origin+'/long.mp4'))
  assert.equal(long.status,200);assert.match(long.headers.get('Cache-Control'),/no-store/)
  assert.deepEqual([...new Uint8Array(await long.arrayBuffer())],[1,2,3])
  for (const path of ['/private.ts','/segment.ts?token=local-fixture','/redirect.mp4']) {
    const url=await sign(origin+path)
    const count=cached.size
    const result=await req(url);assert.equal(result.status,200);assert.match(result.headers.get('Cache-Control'),/no-store/)
    await result.arrayBuffer();await Promise.all(jobs)
    assert.equal(cached.size,count)
  }
  assert.equal((await req(await sign(origin+'/huge.m3u8'))).status,502)
})
