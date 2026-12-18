import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
import ts from 'typescript'

const read = path => readFileSync(new URL('../'+path, import.meta.url),'utf8')
const source = read('public/workers/venera-worker.js')
test('带有备用配置的图片拒绝响应不重复请求，普通请求和限流仍退避',async()=>{
  for(const [status, fallback, count] of [[403,true,1],[403,false,3],[429,true,3],[503,true,3]]) {
    let calls=0
    const net=vm.runInNewContext(source.slice(source.indexOf('function cookieHostOf('),source.indexOf('class VeneraImage'))+
      ';createNetwork("a").network',{URL, waitHostCooldown:async()=>{},markHostThrottled(){},sleep:async()=>{},
      fetchKey:async()=>'test', nativeFetch:async()=>{ calls++;return new Response('test',{status}) }})
    const result=await net.fetchBytes('GET','https://example.org/1',{},null,undefined,fallback)
    assert.equal(result.status,status)
    assert.equal(calls,count)
  }
})

function probe(worker,fail=false) {
  const api={}, events=[]
  const mod={imagePipeline:async()=>({image:worker}),loadImage:async(...args)=>{
    events.push(args[2],args[3]);return new ArrayBuffer(12)
  },post:async()=>({key:'x'})}
  const js=ts.transpile(read('web/src/lib/comicProbe.ts'),{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS})
  vm.runInNewContext(js,{exports:api,require:()=>mod,Blob,
    URL:{createObjectURL:()=>'blob:test',revokeObjectURL:()=>events.push('revoked')},
    Image:class {
      naturalWidth=100
      naturalHeight=200
      async decode(){events.push(this.src);if(fail||this.src.startsWith('https:'))throw Error('bad')}
      removeAttribute(){events.push('stop')}
    }})
  return {api,events,mod}
}
test('首图直连失败后只尝试一次代理，解码失败不能标为成功',async()=>{
  const {api,events}=probe(false)
  const args=['source','comic',null,'https://example.org/img',new AbortController().signal]
  assert.equal(await api.probeFirstImage(...args),'代理')
  assert.equal(events.length,4)
  assert.match(events[2],/^\/proxy\/fetch/)
  await assert.rejects(probe(false,true).api.probeFirstImage(...args),/bad/)
})
test('书源处理的首图保留单章空 ID，解码成功或失败后都释放临时 URL',async()=>{
  for(const fail of [false,true]){
    const {api,events}=probe(true,fail)
    const result=api.probeFirstImage('source','comic',null,'opaque',new AbortController().signal)
    if(fail)await assert.rejects(result,/bad/)
    else assert.equal(await result,'书源处理')
    assert.deepEqual(events,['comic',null,'blob:test','stop','revoked'])
  }
})
test('未提供分类的源使用发现分区并读取分组作品',async()=>{
  const {api,mod}=probe(false)
  mod.callSource=async (_,name,args)=>{
    if(name==='__categoryParts')return {parts:[]}
    if(name==='__explorePages')return [{index:2}]
    assert.equal(name,'__loadExplore')
    assert.equal(args.join(','),'2,1')
    return {parts:[{comics:[{id:'ok',title:'demo'}]}]}
  }
  assert.equal((await api.probeCatalog('key',new AbortController().signal)).id,'ok')
})
