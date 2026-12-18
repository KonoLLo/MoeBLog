import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const file = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8')
const worker = file('public/workers/venera-worker.js').replace(/^import .*$/m, '')
const compute = file('public/workers/venera-compute.js')

function runtime() {
  let reply, live = 0
  class Task {
    constructor(url) {
      assert.equal(url.href, 'https://example.org/workers/venera-compute.js?v=1')
      live++
    }
    postMessage(data) {
      const scope = {postMessage:value => this.onmessage({data:structuredClone(value)})}
      scope.self = scope
      vm.runInNewContext('(() => {' + compute + '})()', scope)
      scope.onmessage({data:structuredClone(data)})
    }
    terminate() { live-- }
  }
  const scope = {
    TextDecoder, TextEncoder, URL, AbortController, setTimeout, clearTimeout, Worker:Task,
    navigator:{language:'zh-CN'}, location:new URL('https://example.org/workers/venera-worker.js?v=1'),
    fetch:assert.fail, postMessage:value => { reply=structuredClone(value) },
  }
  scope.self = scope
  const api = vm.runInNewContext('(() => {' + worker +
    '\nreturn {chaptersToEpisodes, compute, sources, instanceMeta, image:()=>new ArrayBuffer(12)}})()', scope)
  async function send(message) {
    reply = undefined
    await scope.onmessage({data:{id:1,...message}})
    assert.equal(reply?.ok, true, reply?.error)
    return reply
  }
  return {...api, send, live:()=>live}
}

test('有序和分组目录保持原顺序与稳定 ID，拒绝重复及混合格式', () => {
  const rt = runtime()
  const parse = value => structuredClone(rt.chaptersToEpisodes(value))
  const rows = [{id:'20',title:'开篇'},{id:'3',title:'续篇'}]
  assert.deepEqual(parse(rows),rows)
  assert.deepEqual(parse([{title:'正篇',chapters:rows},{title:'番外',chapters:[rows[0]]}]),
    [...rows.map(x=>({...x,group:'正篇'})), {...rows[0],group:'番外'}])
  assert.deepEqual(parse({a:'开篇',b:'续篇'}),[{id:'a',title:'开篇'},{id:'b',title:'续篇'}])
  assert.deepEqual(parse({卷:{a:'第一章'}}),[{id:'a',title:'第一章',group:'卷'}])
  for(const bad of [[rows[0],rows[0]], [rows[0],{title:'组',chapters:[]}],
    [{id:'',title:'空'}], [{title:'组',chapters:[]},{title:'组',chapters:[]}]]) {
    assert.throws(()=>parse(bad), /有序目录/)
  }
})

test('源初始化前恢复有效设置，区分无分章与空目录，并兼容副标题和图片构造函数', async () => {
  const rt = runtime()
  const script = `class Demo extends ComicSource {
    key = 'demo'
    name = 'Demo'
    settings = {
      q:{title:'Quality',type:'select',default:'low',options:[{value:'low',text:'Low'},{value:'high',text:'High'}]},
      mode:{type:'switch',default:true}, secret:{type:'input'}
    }
    translation = {zh_CN:{Quality:'画质'}}
    init() { this.quality = this.loadSetting('q') }
    comic = {
      loadInfo: id => new ComicDetails({title:this.quality, subTitle:'副标题', chapters:id==='one'?null:[]}),
      loadEp: (id,ep) => ({images:ep===null?['full']:[]}),
      onImageLoad: () => new ImageLoadingConfig({method:'POST', data:'payload', headers:{X:'yes'}})
    }
  }`
  const res = await rt.send({cmd:'load', sources:[{key:'configured',script,settings:{q:'high',mode:false,secret:'ignore'}}]})
  assert.deepEqual(res.failed, [])
  assert.deepEqual(res.loaded[0].settings.map(s=>[s.title,s.value]),[['画质','high'],['mode',false]])
  const call = async (method,...args) => (await rt.send({cmd:'call',sourceKey:'demo',method,args})).result
  const info = await call('loadComicDetails','one')
  assert.equal(info.title,'high')
  assert.equal(info.subtitle,'副标题')
  assert.equal(info.subTitle,'副标题')
  const [ep] = (await call('loadEpisodes','one')).episodes
  assert.equal(ep.single,true)
  assert.deepEqual(await call('loadImages','one',ep.single?null:ep.id),{images:['full']})
  assert.deepEqual((await call('loadEpisodes','empty')).episodes,[])
  const net = rt.instanceMeta.get(rt.sources.get('demo')).net
  let request
  net.network.fetchBytes = async (method,url,headers,data) => {
    request = [method,url,headers.X,data]
    return {status:200,body:rt.image()}
  }
  const image = await call('__loadImage','https://example.org/image','one',null,false)
  assert.equal(image.buffer.byteLength,12)
  assert.deepEqual(request,['POST','https://example.org/image','yes','payload'])
})

test('compute 使用独立线程，无法直接联网或引用源上下文，拒绝异步计算并回收任务',async()=>{
  const rt=runtime()
  assert.equal(await rt.compute('(a,b)=>a+b',2,3),5)
  assert.deepEqual(await rt.compute('()=>[typeof fetch,typeof Worker,typeof ComicSource]'),
    ['undefined','undefined','undefined'])
  await assert.rejects(rt.compute('async()=>42'),/同步计算/)
  await assert.rejects(rt.compute(()=>42),/函数字符串/)
  assert.equal(rt.live(),0)
})

test('本机偏好按配置标识隔离，保留 false，过滤无效值，兼容损坏存储',()=>{
  const source=file('web/src/lib/comicWorker.ts')
  const js=ts.transpile(source.slice(source.indexOf('const settingsKey'),source.indexOf('export interface Comic {'))+
    '\nexport {readSourceSettings}',{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS})
  const saved = new Map(), api={}
  vm.runInNewContext(js,{exports:api,localStorage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)}})
  api.saveSourceSettings({key:'source',configuredKey:'a',settings:[
    {key:'compact',value:false,options:[{value:false}]},{key:'invalid',value:'other',options:[]}]})
  assert.deepEqual(structuredClone(api.readSourceSettings('a')),{compact:false})
  assert.deepEqual(structuredClone(api.readSourceSettings('source')),{})
  saved.set([...saved.keys()][0],'{')
  assert.deepEqual(structuredClone(api.readSourceSettings('a')),{})
})

test('缩略图处理失败切换线路，备用 GET 不带 POST 内容，不执行正文重排', async()=>{
  const rt = runtime()
  const script = `class Covers extends ComicSource {
    key = 'cover'
    comic = {
      onThumbnailLoad: () => ({
        method:'POST', data:'body',
        onResponse() { throw Error('invalid') },
        modifyImage:'throw Error("unexpected")',
        onLoadFailed: async () => ({url:'backup'})
      })
    }
  }`
  await rt.send({cmd:'load', sources:[{key:'cover',script}]})
  const requests = []
  const src = rt.sources.get('cover')
  rt.instanceMeta.get(src).net.network.fetchBytes = async (method,url,headers,body) => {
    requests.push([method,url,body])
    return {status:200,body:rt.image()}
  }
  const res = await rt.send({cmd:'call',sourceKey:'cover',method:'__loadImage',args:['original','c',null,true]})
  assert.equal(res.result.buffer.byteLength,12)
  assert.deepEqual(requests,[['POST','original','body'],['GET','backup',undefined]])
})

test('初始化可读取登录标志，Cookie 源不会得到 Token 占位符，重载清除状态', async () => {
  const rt = runtime()
  const script = `class Source extends ComicSource {
    key = 'demo'
    init() { this.initial = this.isLogged }
  }`
  for (const config of [{hasToken:true}, {hasCookie:true}, {}]) {
    const response = await rt.send({cmd:'load',sources:[{script,key:'demo',...config}]})
    assert.deepEqual(response.failed, [])
    const source = rt.sources.get('demo')
    assert.equal(source.initial, !!(config.hasCookie || config.hasToken))
    assert.equal(source.loadData('token'),config.hasToken ? '__MOE_SRC_TOKEN__' : null)
    assert.equal(source.loadData('cookie'),null)
  }
})

test('图片 AES-CFB 分段反馈兼容标准实现，支持不完整尾段', async () => {
  const {createCipheriv} = await import('node:crypto')
  const rt = runtime()
  const script = `class Source extends ComicSource {
    key = 'demo'
    convert = Convert
  }`
  await rt.send({cmd:'load', sources:[{key:'demo',script}]})
  const api = rt.sources.get('demo').convert
  const key = Buffer.alloc(16,3), iv = Buffer.alloc(16,9)
  const plain = Buffer.from('Test image payload that ends with a partial segment')
  for (const [name, step] of [['aes-128-cfb8',1],['aes-128-cfb',16]]) {
    const cipher = createCipheriv(name,key,iv)
    const encrypted = Buffer.concat([cipher.update(plain),cipher.final()])
    assert.deepEqual(Buffer.from(api.decryptAesCfb(encrypted,key,iv,step)),plain)
    assert.deepEqual(Buffer.from(api.encryptAesCfb(plain,key,iv,step)),encrypted)
  }
  assert.throws(()=>api.decryptAesCfb(plain,key,iv,-1),/AES-CFB/)
})
