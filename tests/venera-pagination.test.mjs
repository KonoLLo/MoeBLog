import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
const text = readFileSync(new URL('../public/workers/venera-worker.js', import.meta.url), 'utf8')
const { cursorPage, normalizeExplore } = vm.runInNewContext(
  text.slice(text.indexOf('const cursorPages'), text.indexOf('function chaptersToEpisodes')) +
    ';({cursorPage,normalizeExplore})',
)
test('游标按条件隔离，末页不会重复加载', async () => {
  const calls = []
  const load = async (token) => {
    calls.push(token)
    return { comics: [{ id: 1 }], next: token ? null : 'two' }
  }
  assert.equal((await cursorPage('a', 1, load)).maxPage, null)
  assert.equal((await cursorPage('a', 2, load)).maxPage, 2)
  assert.equal((await cursorPage('a', 3, load)).comics.length, 0)
  await cursorPage('b', 1, load)
  assert.deepEqual(calls, [null, 'two', null])
})
test('新版方法使用各自的配置，旧版方法保留源实例', async () => {
  const modern = {
    comic: { label: '漫画', loadInfo() { return this.label }, loadEp() { return [this.label] } },
    search: { label: '搜索', load() { return [this.label] } },
    categoryComics: { label: '分类', load() { return this.label } },
  }
  const old = { label: '旧版', loadComicDetails() { return this.label }, loadImages() { return [this.label] } }
  let response
  const handle = vm.runInNewContext(
    text.slice(text.indexOf('const cursorPages'), text.indexOf('self.onmessage = async')) + ';handleMessage',
    { sources: new Map([['a', modern], ['b', old]]), respond(value) { response = value } },
  )
  async function call(method, sourceKey = 'a') {
    response = null
    await handle({ cmd: 'call', method, sourceKey, args: ['id'] })
    assert.equal(response.ok, true, response.error)
    return response.result
  }
  assert.equal(await call('loadComicDetails'), '漫画')
  assert.equal((await call('loadImages')).images[0], '漫画')
  assert.equal((await call('search')).comics[0], '搜索')
  assert.equal(await call('__categoryComics'), '分类')
  assert.equal(await call('loadComicDetails', 'b'), '旧版')
  assert.equal((await call('loadImages', 'b')).images[0], '旧版')
})

function imageReader(comic, fetchBytes) {
  const src = { comic }
  const instanceMeta = new Map([[src, {net: {runWithContext:(_referer,_signal,fn)=>fn(), fetchImage:fetchBytes}}]])
  const load = vm.runInNewContext(
    text.slice(text.indexOf('const MAX_IMAGE_ATTEMPTS'), text.indexOf('const uiMessages')) + ';loadImageBytes',
    { instanceMeta, TextDecoder, sleep: async () => {} },
  )
  return (thumb = false, signal) => load(src, 'original', 'book', 'ep', thumb, signal)
}

test('异步图片配置和备用线路在网络异常及伪图片响应后仍生效', async () => {
  const calls = []
  const bytes = new Uint8Array([137,80,78,71,13,10,26,10]).buffer
  const read = imageReader({
    async onImageLoad() {
      return {
        url: 'first', backup: 'second', headers: { A:'a' },
        async onLoadFailed() {
          return {url:this.backup, headers:{B:'b'}, onLoadFailed: () => ({url:'third'})}
        },
        onResponse: data => data.byteLength,
      }
    },
    async onThumbnailLoad() { return {url:'cover'} },
  }, async (_,url,headers) => {
    calls.push([url, headers.A, headers.B])
    if (url === 'first') throw new TypeError('network')
    const body = url === 'second' ? new TextEncoder().encode('<html>error</html>').buffer : bytes
    return {status:200, headers:{'content-type':'image/png'}, body}
  })
  assert.equal(await read(), 8)
  assert.deepEqual(calls, [['first','a',undefined],['second','a','b'],['third','a',undefined]])
  assert.equal(await read(true), bytes)
  assert.equal(calls.at(-1)[0], 'cover')
})

test('空图片触发恢复，退出阅读立即停止切换线路', async () => {
  const ctrl = new AbortController()
  let tries = 0, switched = 0
  const read = imageReader({
    onImageLoad: () => ({onLoadFailed() { switched++; return {url:'backup'} }}),
  }, async () => {
    if (++tries === 2) ctrl.abort()
    return {status:200, headers:{'content-type':'image/png'}, body:new ArrayBuffer(0)}
  })
  await assert.rejects(read(false, ctrl.signal), { name:'AbortError' })
  assert.equal(tries,2)
  assert.equal(switched,1)
})

test('图片处理返回子视图时只传输有效字节，不分离书源持有的原缓冲区', async () => {
  const original = Uint8Array.of(0,1,2,3,4,5,6,7,8,9)
  const read = imageReader({
    onImageLoad: () => ({onResponse: () => original.subarray(1,9)}),
  }, async () => ({status:200, headers:{}, body:original.buffer}))
  const result = await read()
  const sent = structuredClone(result, {transfer:[result]})
  assert.deepEqual([...new Uint8Array(sent)], [1,2,3,4,5,6,7,8])
  assert.equal(original.byteLength,10)
})

test('漫画图片脚本原地修改或抛错后均释放位图和画布', async () => {
  let closed = 0
  const canvases = []
  class Canvas {
    constructor(w,h) {this.width=w;this.height=h;canvases.push(this)}
    getContext(){return {drawImage(){}}}
    async convertToBlob(){return new Blob(['image'])}
  }
  const modify = vm.runInNewContext(text.slice(text.indexOf('class VeneraImage'), text.indexOf('function sourceImageModes')) +
    ';runModifyImage', { Blob, OffscreenCanvas:Canvas, createImageBitmap:async()=>({width:20,height:30,close(){closed++}}) })
  assert.equal((await modify(new ArrayBuffer(8), 'function modifyImage(img) {}')).byteLength,5)
  await assert.rejects(modify(new ArrayBuffer(8), 'function modifyImage(img) { throw Error("bad") }'), /bad/)
  await modify(new ArrayBuffer(8), `function modifyImage(img) {
    const tile = img.copyRange(0,0,10,10)
    return Image.empty(20,30).fillImageAt(0,0,tile)
  }`)
  await assert.rejects(modify(new ArrayBuffer(8),
    'function modifyImage(img) { Image.empty(10,10); throw Error("bad") }'), /bad/)
  assert.equal(closed,4)
  assert.deepEqual(canvases.map(c=>c.width),[0,0,0,0,0,0,0])
})

test('mixed 同时接收数组和分区对象', () => {
  const result = normalizeExplore({ data: [[{ id: 1 }], { title: 'B', comics: [{ id: 2 }] }] })
  assert.equal(result.parts[0].comics[0].id, 1)
  assert.equal(result.parts[1].title, 'B')
  const malformed = normalizeExplore({data:[null,{comics:'invalid'},{comics:[{id:'ok'}]},{id:'legacy'}],maxPage:2})
  assert.equal(malformed.maxPage,2)
  assert.deepEqual(JSON.parse(JSON.stringify(malformed.parts)),[{comics:[{id:'ok'}]},{comics:[{id:'legacy'}]}])
})

test('封面借用原图的连续换线回调，跳过不可用线路并终止重复地址', async () => {
  const bytes = Uint8Array.of(137,80,78,71,13,10,26,10).buffer
  for (const repeated of [false,true]) {
    const calls=[]
    let i=0
    const read=imageReader({
      onThumbnailLoad:()=>({headers:{Accept:'image/*'}}),
      onImageLoad:()=>({onLoadFailed:()=>({url:repeated?'original':'cdn'+(++i)})}),
    },async (_,url)=>{
      calls.push(url)
      return {status:url==='cdn4'?200:403,headers:{'content-type':'image/png'},body:bytes}
    })
    if(repeated)await assert.rejects(read(true))
    else assert.equal(await read(true),bytes)
    assert.deepEqual(calls,repeated?['original']:['original','cdn1','cdn2','cdn3','cdn4'])
  }
})


test('不相邻的重复游标终止，回退页游标变化后不复用过时的后续 token',async()=>{
  const cycle=[]
  const loop=async token=>{
    cycle.push(token)
    return {comics:[{id:cycle.length}],next:token===null?'a':token==='a'?'b':'a'}
  }
  assert.equal((await cursorPage('cycle',1,loop)).maxPage,null)
  assert.equal((await cursorPage('cycle',2,loop)).maxPage,null)
  assert.equal((await cursorPage('cycle',3,loop)).maxPage,3)
  assert.equal((await cursorPage('cycle',50,loop)).maxPage,3)
  assert.deepEqual(cycle,[null,'a','b'])
  let changed=false
  const calls=[]
  const load=async token=>{
    calls.push(token)
    return {comics:[{id:token}],next:token===null?'a':token==='a'?(changed?'new':'old'):token+'-next'}
  }
  await cursorPage('changed',1,load)
  await cursorPage('changed',2,load)
  await cursorPage('changed',3,load)
  changed=true
  await cursorPage('changed',2,load)
  await cursorPage('changed',4,load)
  assert.deepEqual(calls,[null,'a','old','a','new','new-next'])
})

test('原版游标只接受有限原始字符串，畸形游标保留当前漫画且不得发出后页调用', async()=>{
  const values=[0,1,false,true,[],{},new String('wrapped'),'x'.repeat(8193),Symbol('private')]
  let invoked=0
  for (let i=0;i<values.length;i++) {
    const load=async token=>{assert.equal(token,null);invoked++;return {comics:[{id:'current'}],next:values[i]}}
    const key='invalid-'+i
    const result=await cursorPage(key,1,load)
    assert.equal(result.comics[0].id,'current')
    assert.equal(result.maxPage,1)
    assert.equal((await cursorPage(key,2,load)).comics.length,0)
  }
  assert.equal(invoked,values.length)
  let accesses=0
  const load=async()=>({comics:[{id:'safe'}],get next(){accesses++;throw Error('private')}})
  assert.equal((await cursorPage('accessor',1,load)).maxPage,1)
  assert.equal((await cursorPage('accessor',2,load)).comics.length,0)
  assert.equal(accesses,0)
})

test('合法不透明游标不修剪、转换或截断，显式第一页更新链',async()=>{
  const opaque='  %/页😊'+ 'x'.repeat(8192-7)
  assert.equal(opaque.length,8192)
  const calls=[]
  let invalid=false
  const load=async token=>{calls.push(token);return {comics:[{id:'valid'}],next:token===null?(invalid?{bad:true}:opaque):null}}
  assert.equal((await cursorPage('opaque',1,load)).maxPage,null)
  assert.equal((await cursorPage('opaque',2,load)).maxPage,2)
  assert.equal(calls[1],opaque)
  invalid=true
  assert.equal((await cursorPage('opaque',1,load)).maxPage,1)
  assert.equal((await cursorPage('opaque',2,load)).comics.length,0)
  invalid=false
  assert.equal((await cursorPage('opaque',1,load)).maxPage,null)
  assert.equal((await cursorPage('opaque',2,load)).maxPage,2)
  assert.deepEqual(calls,[null,opaque,null,null,opaque])
})

test('重载中间页的畸形游标立即淘汰后链，旧后页不能再次调用',async()=>{
  const calls=[]
  let changed=false
  const load=async token=>{
    calls.push(token)
    return {comics:[{id:'row'}],next:token===null?'one':token==='one'?(changed?Object.create(null):'two'):'three'}
  }
  await cursorPage('invalid-reload',1,load)
  await cursorPage('invalid-reload',2,load)
  await cursorPage('invalid-reload',3,load)
  changed=true
  const current=await cursorPage('invalid-reload',2,load)
  assert.equal(current.maxPage,2)
  assert.equal(current.comics[0].id,'row')
  assert.equal((await cursorPage('invalid-reload',3,load)).comics.length,0)
  assert.equal((await cursorPage('invalid-reload',4,load)).maxPage,2)
  assert.deepEqual(calls,[null,'one','two','one'])
})
