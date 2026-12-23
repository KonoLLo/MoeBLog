import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { ComicPageCache } from '../web/src/lib/comicPageCache.ts'
import { spreadEnd } from '../web/src/lib/comicReading.ts'
import { sniffImageMime } from '../src/modules/proxy/guards.ts'

test('漫画图片缓存同时限制数量与字节，切话清空，超大单图不挤出其他页', () => {
  for (const low of [true, false]) {
    const cache = new ComicPageCache(low)
    const count = low ? 4 : 8
    const max = (low ? 4 : 12) * 1024 * 1024
    const small = new Blob(['abc'])
    for (let i = 0; i < count; i++) cache.put(String(i), small)
    assert.equal(cache.get('0'), small)
    assert.equal(cache.get('0'), small)
    cache.put('0', cache.take('0'))
    cache.put('extra', small)
    assert.equal(cache.take('1'), undefined)
    assert.equal(cache.take('0'), small)
    cache.put('large', {size:max})
    assert.equal(cache.take('extra'), undefined)
    cache.put('huge', {size:max+1})
    assert.equal(cache.take('huge'), undefined)
    assert.equal(cache.take('large').size, max)
    cache.put('end', small)
    cache.clear()
    assert.equal(cache.take('end'), undefined)
  }
})

test('条漫滚出后移除图片并保留宽高比，回看复用压缩数据且释放旧 URL', async () => {
  const file = readFileSync(new URL('../web/src/components/ComicImage.vue', import.meta.url), 'utf8')
  const code = file.split('<script setup lang="ts">')[1].split('</script>')[0]
  const js = ts.transpile(code + '\nexport {wrap,real,aspect,onLoad,sniffType}', {target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS})
  for (const worker of [true, false]) {
    const component = {}, revoked = [], decodedEvents = []
    let mount, unmount, observe, restore, downloads = 0, slots = 0
    const shifts = []
    const props = {src:'a', worker, sourceKey:'test', pageCache:new ComicPageCache()}
    const modules = {
      vue:{ref:value=>({value}),watch(){},nextTick:fn=>restore=fn,onMounted:fn=>mount=fn,onBeforeUnmount:fn=>unmount=fn},
      '@/lib/imageQueue':{imageTiming(){},imageMargin:()=>100,acquireImageSlot:async()=>{slots++;return ()=>slots--}},
      '@/lib/comicWorker':{loadImage:async()=>{downloads++;return new ArrayBuffer(16)}},
    }
    vm.runInNewContext(js, {
      exports:component, require:id=>modules[id] || {}, defineProps:()=>props, defineEmits:()=> (name,value)=>{if(name==='decoded')decodedEvents.push(value)},
      withDefaults:p=>p, window:{innerHeight:600,setTimeout,scrollBy:opts=>shifts.push(opts.top)},clearTimeout,performance,AbortController,Blob,
      URL:{createObjectURL:URL.createObjectURL,revokeObjectURL:url=>{revoked.push(url);URL.revokeObjectURL(url)}},
      IntersectionObserver:class { constructor(cb){observe=cb} observe(){} disconnect(){} },
    })
    component.wrap.value = {getBoundingClientRect:()=>({top:20,bottom:800})}
    mount()
    const enter = async (expectedSlots = 1) => {
      observe([{isIntersecting:true}])
      await new Promise(resolve=>setImmediate(resolve))
      assert.ok(component.real.value)
      assert.equal(slots,expectedSlots)
      component.onLoad({target:{getAttribute:()=>component.real.value,naturalWidth:690,naturalHeight:1300}})
      assert.equal(slots,0)
    }
    await enter()
    assert.deepEqual(decodedEvents,[true])
    const first = component.real.value
    observe([{isIntersecting:true},{isIntersecting:false}])
    assert.equal(component.real.value,'')
    assert.deepEqual(decodedEvents,[true,false])
    assert.equal(component.aspect.value,'690 / 1300')
    let top = 0
    component.wrap.value = {
      getBoundingClientRect:()=>({top:-1100,bottom:-6}),
      nextElementSibling:{isConnected:true,getBoundingClientRect:()=>({top,bottom:top+1200})},
    }
    await enter(worker ? 0 : 1)
    // 一次由浏览器保持位置，另一次由组件补偿。
    if (worker) top += 1317
    restore()
    assert.deepEqual(shifts,worker ? [1317] : [])
    assert.equal(downloads,worker ? 1 : 0)
    const second = component.real.value
    unmount()
    assert.deepEqual(decodedEvents,[true,false,true,false])
    if (worker) {
      assert.notEqual(first,second)
      assert.deepEqual(revoked,[first,second])
    }
  }
})


test('图片解码卡住不触发 load 时超时释放名额并重试，且支持 mif1 兼容品牌 AVIF', async () => {
  const file = readFileSync(new URL('../web/src/components/ComicImage.vue', import.meta.url), 'utf8')
  const code = file.split('<script setup lang="ts">')[1].split('</script>')[0]
  const js = ts.transpile(code + '\nexport {wrap,real,aspect,onLoad,sniffType}', {target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS})
  const component = {}
  let mount, unmount, observe, downloads = 0, slots = 0
  let timers = [], nextId = 0, cleared = new Set()
  const fakeWindow = {
    innerHeight: 600,
    setTimeout(fn, ms) { const id = ++nextId; timers.push({id, fn, ms}); return id },
    clearTimeout(id) { cleared.add(id) },
    scrollBy() {},
  }
  const props = {src:'a', worker:true, sourceKey:'test', pageCache:new ComicPageCache()}
  const modules = {
    vue:{ref:value=>({value}),watch(){},nextTick:fn=>fn,onMounted:fn=>mount=fn,onBeforeUnmount:fn=>unmount=fn},
    '@/lib/imageQueue':{imageTiming(){},imageMargin:()=>100,acquireImageSlot:async()=>{slots++;let done=false;return ()=>{if(!done){done=true;slots--}}}},
    '@/lib/comicWorker':{loadImage:async()=>{downloads++;return new ArrayBuffer(16)}},
  }
  vm.runInNewContext(js, {
    exports:component, require:id=>modules[id] || {}, defineProps:()=>props, defineEmits:()=>()=>{},
    withDefaults:p=>p, window:fakeWindow, clearTimeout:id=>cleared.add(id), performance, AbortController, Blob,
    URL:{createObjectURL:URL.createObjectURL,revokeObjectURL:()=>{}},
    IntersectionObserver:class { constructor(cb){observe=cb} observe(){} disconnect(){} },
  })
  component.wrap.value = {getBoundingClientRect:()=>({top:20,bottom:800})}
  mount()
  observe([{isIntersecting:true}])
  await new Promise(resolve=>setImmediate(resolve))
  assert.ok(component.real.value)
  assert.equal(slots,1)
  const deadline = [...timers].reverse().find(t=>t.ms===15000 && !cleared.has(t.id))
  assert.ok(deadline)
  deadline.fn()
  assert.equal(slots,0)
  assert.equal(component.real.value,'')
  const retry = [...timers].reverse().find(t=>t.ms===700 && !cleared.has(t.id))
  assert.ok(retry)
  retry.fn()
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(downloads,2)
  assert.equal(slots,1)
  unmount()
  assert.equal(slots,0)

  const avif = new Uint8Array(28)
  const dv = new DataView(avif.buffer)
  dv.setUint32(0, 28)
  avif.set([0x66,0x74,0x79,0x70], 4)
  avif.set([0x6d,0x69,0x66,0x31], 8)
  avif.set([0x61,0x76,0x69,0x66], 16)
  avif.set([0x6d,0x69,0x66,0x31], 20)
  avif.set([0x6d,0x69,0x61,0x66], 24)
  assert.equal(component.sniffType(avif.buffer), 'image/avif')
  assert.equal(sniffImageMime(avif.buffer), 'image/avif')
})

test('图片管线查询必须明确返回布尔值，错误状态不能伪装为无 hook', async () => {
  const transport = readFileSync(new URL('../web/src/lib/comicWorker.ts', import.meta.url), 'utf8')
  const body = transport.slice(transport.indexOf('export async function imagePipeline('), transport.indexOf('/**', transport.indexOf('export async function imagePipeline(')))
  const exports = {}, sandbox = {
    exports, sourceRevision: 1, TTL: {static: 1}, CALL_TIMEOUT: 1,
    cached: (_key, _ttl, run, signal) => run(signal),
    send: async () => ({ result: { image: false, thumb: false } }),
  }
  vm.runInNewContext(ts.transpile(body, {target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}), sandbox)
  assert.equal((await exports.imagePipeline('fixture')).image, false)
  sandbox.send = async () => ({ result: { image: true, thumb: false } })
  assert.equal((await exports.imagePipeline('fixture')).image, true)
  for (const result of [undefined, {}, {image:'false',thumb:false}, {image:false}]) {
    sandbox.send = async () => ({ result })
    await assert.rejects(exports.imagePipeline('fixture'), /无法确认漫画图片处理方式/)
  }
  const view = readFileSync(new URL('../web/src/views/ComicView.vue', import.meta.url), 'utf8')
  const mode = view.slice(view.indexOf('async function imagePipelineFor('),view.indexOf('type ReaderContext'))
  const scope = {
    exports: {}, imagePipeline: async () => ({image:false}),
    isAbortError: e => e?.name === 'AbortError',
  }
  vm.runInNewContext(ts.transpile(mode + '\nexport {imagePipelineFor}', {target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}), scope)
  assert.equal(await scope.exports.imagePipelineFor('fixture'), false)
  scope.imagePipeline = async () => ({image:true})
  assert.equal(await scope.exports.imagePipelineFor('fixture'), true)
  for (const message of ['书源响应超时','sensitive error URL or token']) {
    scope.imagePipeline = async () => { throw new Error(message) }
    await assert.rejects(scope.exports.imagePipelineFor('fixture'), e => e.message === '无法确认漫画图片处理方式，请重试。')
  }
  const abort = new DOMException('cancelled','AbortError')
  scope.imagePipeline = async () => { throw abort }
  await assert.rejects(scope.exports.imagePipelineFor('fixture'), e=>e===abort)
  const cancellation = new AbortController()
  cancellation.abort()
  const cancelled = new Error('cancelled before response')
  scope.imagePipeline = async () => { throw cancelled }
  await assert.rejects(scope.exports.imagePipelineFor('fixture', cancellation.signal),e=> e===cancelled)
})


test('沉浸页码仅在当前有效解码页隐藏控件时显示；双页范围、错误空章节和关闭状态', () => {
  const source = readFileSync(new URL('../web/src/views/ComicView.vue', import.meta.url),'utf8')
  const body=source.slice(source.indexOf('const showImmersivePage = computed('),source.indexOf('const progressPct = computed('))
  const scope={
    computed:fn=>({get value(){return fn()}}),
    immersivePageNumber:{value:true},chromeVisible:{value:false},loadingEp:{value:false},err:{value:''},
    images:{value:Array.from({length:274},()=>null)},page:{value:136},rprefs:{pages:0},
    decodedReaderPages:new Set([136]),singleCover:{value:false},spreadEnd
  }
  const badge=vm.runInNewContext(body+';showImmersivePage',scope)
  assert.equal(badge.value,true)
  scope.chromeVisible.value=true;assert.equal(badge.value,false)
  scope.chromeVisible.value=false
  scope.immersivePageNumber.value=false;assert.equal(badge.value,false)
  scope.immersivePageNumber.value=true
  scope.loadingEp.value=true;assert.equal(badge.value,false)
  scope.loadingEp.value=false
  scope.err.value='fixture error';assert.equal(badge.value,false)
  scope.err.value=''
  scope.decodedReaderPages.delete(136);assert.equal(badge.value,false)
  scope.decodedReaderPages.add(136);assert.equal(badge.value,true)
  scope.rprefs.pages=1;assert.equal(badge.value,true)
  scope.rprefs.pages=2;assert.equal(badge.value,false)
  scope.decodedReaderPages.add(137);assert.equal(badge.value,true)
  scope.page.value=273;scope.decodedReaderPages.add(273);assert.equal(badge.value,true)
  scope.page.value=0;scope.singleCover.value=true
  scope.decodedReaderPages.clear();scope.decodedReaderPages.add(0);assert.equal(badge.value,true)
  scope.singleCover.value=false;assert.equal(badge.value,false)
  scope.images.value=[];assert.equal(badge.value,false)
  const savePrefs=source.slice(source.indexOf('function savePrefs(field:'),source.indexOf('function onScroll()'))
  assert.doesNotMatch(savePrefs,/immersivePageNumber/)
})


test('侧点翻页会话开关保留旧默认、关闭只显隐而不改变方向或缩放守卫', () => {
  const source=readFileSync(new URL('../web/src/views/ComicView.vue', import.meta.url),'utf8')
  const code=source.slice(source.indexOf('function comicTap('),source.indexOf('let swipe:',source.indexOf('function comicTap(')))
  const calls=[],scope={tocOpen:{value:false},setOpen:{value:false},ignoreClickUntil:0,
    rprefs:{pages:2,rtl:false,zoom:100},chromeVisible:{value:true},tapToTurnPages:{value:true},
    tapZone:e=>e.zone,verticalGestureActive:()=>false,goPage:n=>calls.push(n)}
  const tap=vm.runInNewContext(ts.transpile(code,{target:ts.ScriptTarget.ES2022})+';comicTap',scope)
  const click=zone=>tap({zone,timeStamp:1})
  click(1);assert.deepEqual(calls,[1])
  scope.rprefs.rtl=true;click(1);assert.deepEqual(calls,[1,-1])
  scope.tapToTurnPages.value=false
  click(1);assert.equal(scope.chromeVisible.value,false);assert.deepEqual(calls,[1,-1])
  click(-1);assert.equal(scope.chromeVisible.value,true);assert.deepEqual(calls,[1,-1])
  click(0);assert.equal(scope.chromeVisible.value,false)
  scope.rprefs.zoom=150;click(1);assert.equal(scope.chromeVisible.value,false)
  scope.rprefs.zoom=100;click(null);assert.equal(scope.chromeVisible.value,false)
  scope.setOpen.value=true;click(0);assert.equal(scope.chromeVisible.value,false)
  scope.setOpen.value=false;scope.rprefs.pages=0;click(1);assert.equal(scope.chromeVisible.value,false)
  click(0);assert.equal(scope.chromeVisible.value,true)
  const savePrefs=source.slice(source.indexOf('function savePrefs(field:'),source.indexOf('function onScroll()'))
  assert.doesNotMatch(savePrefs,/tapToTurnPages/)
})
