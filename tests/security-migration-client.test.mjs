import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

test('小说客户端按 origin/Referer 缓存签名，只在本地无效签名标记时重签重发一次',async()=>{
  const raw=readFileSync(new URL('../web/src/lib/bookSource.ts',import.meta.url),'utf8')
  const start=raw.slice(raw.indexOf('const keyCache'),raw.indexOf('/** fetch 的 text()'))
  const decode=raw.slice(raw.indexOf('async function decodeBody'),raw.indexOf('async function getText'))
  const req=raw.slice(raw.indexOf('const getPending'),raw.indexOf('/** 源站请求一律走本站转发'))
  let signCount=0,proxyCount=0,invalid=true,ordinaryForbidden=false
  const seen=[]
  const fetch=async(url,init)=>{
    if(url==='/api/read/sign'){
      signCount++
      const body=JSON.parse(init.body)
      seen.push(body)
      return Response.json({key:'key-'+signCount,ttl:600})
    }
    proxyCount++
    assert.equal(init.method,'POST')
    assert.equal(init.body,'q=fixture')
    if(invalid){invalid=false;return new Response('旧签名',{status:403,headers:{'X-Moe-Key-Invalid':'1'}})}
    if(ordinaryForbidden)return new Response('forbidden',{status:403})
    return new Response('fixture',{status:200})
  }
  const js=ts.transpileModule(start+decode+req+'\n;({fetchKey,requestRaw})',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText
  const api=vm.runInNewContext(js,{URL,TextDecoder,fetch,encodeURIComponent,abs:(v,base)=>new URL(v,base).href,
    throwIfAborted:s=>s?.throwIfAborted(),runShared:(_map,_key,load,signal)=>load(signal)})
  const origin='https://fiction.example.org'
  const opt={method:'POST',body:'q=fixture',headers:{}}
  const ok=await api.requestRaw(origin+'/search',origin+'/',opt,1,'fixture')
  assert.equal(ok.status,200)
  assert.equal(signCount,2);assert.equal(proxyCount,2)
  ordinaryForbidden=true
  const denied=await api.requestRaw(origin+'/search',origin+'/',opt,1,'fixture')
  assert.equal(denied.status,403)
  assert.equal(signCount,2);assert.equal(proxyCount,3)
  await api.fetchKey('http://fiction.example.org/search',origin+'/',1,'fixture')
  await api.fetchKey(origin+'/search',origin+'/different',1,'fixture')
  assert.equal(signCount,4)
  assert.equal(seen[2].base,'http://fiction.example.org/search')
  assert.equal(seen[3].referer,origin+'/different')
})

test('漫画客户端签名按完整 origin 分离，HTTP/HTTPS 不会共用同主机缓存',async()=>{
  const raw=readFileSync(new URL('../public/workers/venera-worker.js',import.meta.url),'utf8')
  const part=raw.slice(raw.indexOf('const keyCache'),raw.indexOf('/** fetch 的 text()'))
  let calls=0
  const api=vm.runInNewContext(part+'\n;({fetchKey})',{URL,AbortController,setTimeout,clearTimeout,sleep:async()=>{},
    nativeFetch:async()=>Response.json({key:'fixture-'+(++calls),ttl:600})})
  const a=await api.fetchKey('https://manga.example.org/a','https://manga.example.org','source')
  const b=await api.fetchKey('http://manga.example.org/a','https://manga.example.org','source')
  assert.notEqual(a,b)
  assert.equal(await api.fetchKey('https://manga.example.org/b','https://manga.example.org','source'),a)
  assert.equal(calls,2)
})
