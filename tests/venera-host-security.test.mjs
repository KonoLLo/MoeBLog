import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { digestBytes, hmacBytes } from '../public/vendor/venera-digest-4.2.0.js'

const read = name => readFileSync(new URL('../'+name,import.meta.url),'utf8')
const worker = read('public/workers/venera-worker.js').replace(/^import .*$/gm,'')
const compute = read('public/workers/venera-compute.js')
const capabilityNames=['postMessage','fetch','XMLHttpRequest','WebSocket','EventSource','importScripts','Worker','SharedWorker','caches','indexedDB','BroadcastChannel','WebTransport','RTCPeerConnection']
function runtime() {
  const calls=[], messages=[]
  const transport=async (url,init)=>{
    calls.push({url,init})
    if(url==='/api/comic/sign')return new Response(JSON.stringify({key:'fixture-'+calls.length,ttl:600}))
    if(url.startsWith('/proxy/fetch'))return new Response('fixture response')
    if(url==='https://example.org/api/comic/admin/sources/1/login-result')return new Response(JSON.stringify({savedToken:true,savedCookie:false}))
    assert.fail('unexpected mock transport: '+url)
  }
  const parent=Object.create(null)
  for(const name of capabilityNames)parent[name]=()=>assert.fail('unexpected guest capability use')
  const self=Object.assign(Object.create(parent),{
    TextEncoder,TextDecoder,URL,AbortController,AbortSignal,DOMException,ArrayBuffer,setTimeout,clearTimeout,digestBytes,hmacBytes,
    navigator:{language:'zh-CN'},location:new URL('https://example.org/workers/venera-worker.js'),
    fetch:transport,postMessage:value=>messages.push(structuredClone(value))
  })
  const scope={...self,self}
  const api=vm.runInNewContext('(() => {'+worker+'\nreturn {fetchKey,keyCache,createNetwork,sources}})()',scope)
  return {scope:self,parent,calls,messages,...api,dispatch:message=>self.onmessage({data:message})}
}

test('Venera 宿主网络和消息能力从全局及自身原型链封锁；宿主捕获的代理仍正常',async()=>{
  const rt=runtime()
  for(const name of capabilityNames) {
    assert.equal(typeof rt.scope[name],'undefined',name+' global')
    assert.equal(typeof rt.parent[name],'undefined',name+' inherited')
  }
  const net=rt.createNetwork('fixture')
  await net.network.get('https://example.org/data')
  assert.equal(rt.calls.length,2)
  assert.ok(rt.calls.every(c=>c.init.credentials==='omit'))
})
test('计算 Worker 禁止全局和继承的网络/消息能力但能正常返回同步结果',()=>{
  const parent=Object.create(null)
  for(const name of capabilityNames)parent[name]=()=>assert.fail('unexpected guest capability use')
  let value
  const self=Object.assign(Object.create(parent),{postMessage:res=>{value=res}})
  vm.runInNewContext('(() => {'+compute+'})()', {self})
  self.onmessage({data:{code:'(a,b)=>a+b',args:[2,3]}})
  assert.equal(value.value,5)
  for(const name of capabilityNames) {
    assert.equal(typeof self[name],'undefined',name+' global')
    assert.equal(typeof parent[name],'undefined',name+' inherited')
  }
})
test('签名缓存按 scheme+host+port、源和 Referer 独立且限制容量',async()=>{
  const rt=runtime()
  const a=await rt.fetchKey('https://example.org/a','https://ref.example.org/a','source')
  assert.equal(await rt.fetchKey('https://example.org/b','https://ref.example.org/a','source'),a)
  assert.notEqual(await rt.fetchKey('http://example.org/a','https://ref.example.org/a','source'),a)
  assert.notEqual(await rt.fetchKey('https://example.org/a','https://ref.example.org/b','source'),a)
  assert.notEqual(await rt.fetchKey('https://example.org/a','https://ref.example.org/a','other'),a)
  assert.notEqual(await rt.fetchKey('https://example.org:8443/a','https://ref.example.org/a','source'),a)
  for(let i=0;i<512;i++)await rt.fetchKey('https://example.org/a','https://ref.example.org/'+i,'source')
  assert.ok(rt.keyCache.size<=512)
})
test('独立后台登录仅批准同源保存端点含浏览器凭据，禁止重定向，不发布临时源',async()=>{
  const rt=runtime()
  const script="class Fixture extends ComicSource {key='private-fixture';account={login(){return {token:'fixture-token'}}}}"
  const body={cmd:'login',sourceKey:'private-fixture',script,account:'fixture',password:'fixture'}
  await rt.dispatch({id:1,...body,saveUrl:'https://evil.example.org/api/comic/admin/sources/1/login-result'})
  assert.equal(rt.messages.at(-1)?.ok,false)
  assert.equal(rt.calls.length,0)
  await rt.dispatch({id:2,...body,saveUrl:'/api/comic/admin/sources/1/login-result'})
  assert.equal(rt.messages.at(-1)?.ok,true,rt.messages.at(-1)?.error)
  assert.equal(rt.calls.length,1)
  assert.equal(rt.calls[0].init.credentials,'include')
  assert.equal(rt.calls[0].init.redirect,'error')
  assert.deepEqual(JSON.parse(rt.calls[0].init.body),{token:'fixture-token'})
  assert.equal(rt.messages.at(-1).savedToken,true)
  assert.equal(rt.sources.size,0)
  assert.ok(!JSON.stringify(rt.messages).includes('fixture-token'))
})
test('生产静态 Venera CSP 允许固定同源 digest/module/compute 和现有代理，不允许任意外部连接',()=>{
  const headers=read('public/_headers')
  const policy=path=>headers.split('\n').find((line,i,all)=>line.trim().startsWith('Content-Security-Policy:')&&all[i-1]===path)?.trim()??''
  assert.match(policy('/workers/venera-worker.js'),/script-src 'self' 'unsafe-eval'/)
  assert.match(policy('/workers/venera-worker.js'),/connect-src 'self'/)
  assert.match(policy('/workers/venera-worker.js'),/worker-src 'self'/)
  assert.match(policy('/workers/venera-compute.js'),/connect-src 'none'/)
  assert.match(policy('/workers/venera-compute.js'),/worker-src 'none'/)
})
