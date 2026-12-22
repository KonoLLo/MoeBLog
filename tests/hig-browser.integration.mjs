// Opt-in visual acceptance using an already installed ChromeDriver/Chrome.
// No browser downloads, external fetches, production data or deployed resources.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { spawn } from 'node:child_process'
import { setTimeout as pause } from 'node:timers/promises'

const dist = resolve('dist')
const post = {slug:'fixture',title:'视觉验收文章',excerpt:'This is synthetic sample content.',category:'测试',tags:['验收'],pinned:false,views:0,comments:0,cover:null,createdAt:1700000000000,content:'# 合成正文\n\n用于布局测试的独立文章。',aiSummary:null}
const sources = [{id:1,name:'本地视觉书源',source_url:'https://fixture.invalid',is_special:0,rule_json:JSON.stringify({
  bookSourceName:'本地视觉书源',bookSourceUrl:'https://fixture.invalid',searchUrl:'/search?q={{key}}',
  ruleSearch:{bookList:'$.items[*]',name:'$.name',author:'$.author',bookUrl:'$.url'},
  ruleBookInfo:{name:'$.name',author:'$.author',intro:'$.intro',tocUrl:'$.toc'},
  ruleToc:{chapterList:'$.chapters[*]',chapterName:'$.name',chapterUrl:'$.url'},
  ruleContent:{content:'$.content'}
})}]
const config = {site_name:'视觉验收',site_slogan:'合成数据',default_hue:'345',live2d_enabled:'false',custom_code_enabled:'false',analytics_enabled:'false',music_fixed:'false',comments_enabled:'false',hitokoto_fallback_text:'本地测试',hitokoto_api:'',book_default:'1'}
let admin = false
const api = p => {
  if (p === '/api/site-config') return config
  if (p === '/api/auth/me') return {admin}
  if (p === '/api/auth/login') { admin = true; return {ok:true} }
  if (p === '/api/auth/logout') { admin = false; return {ok:true} }
  if (p === '/api/blog/posts/fixture') return {post}
  if (p.endsWith('/comments')) return {comments:[]}
  if (p === '/api/blog/meta') return {categories:[{category:'测试',n:1}],tags:[{name:'验收'}]}
  if (p.startsWith('/api/blog/')) return {posts:[post],total:1,size:10}
  if (p === '/api/monitor/nodes') return {nodes:[]}
  if (p === '/api/drive/list') return {files:[],total:0,provider:'fixture'}
  if (p === '/api/extra/albums') return {more:false,images:[],folders:[]}
  if (p === '/api/read/sources') return {sources}
  if (p === '/api/read/source-levels') return {sources:[{id:1,is_special:0}]}
  if (p === '/api/read/sign') return {key:'synthetic',ttl:3600}
  return {items:[],list:[],sites:[],sources:[],categories:[],days:[],groups:[],tracks:[],plugins:[],images:[],links:[],total:0,hasNext:false}
}
function proxy(u) {
  const target = new URL(u)
  assert.equal(target.hostname,'fixture.invalid','only synthetic host is accepted')
  if (target.pathname === '/search') return {items:[{name:'视觉验收小说',author:'合成作者',url:'/book'}]}
  if (target.pathname === '/book') return {name:'视觉验收小说',author:'合成作者',intro:'本地合成作品',toc:'/toc'}
  if (target.pathname === '/toc') return {chapters:[{name:'第1章 本地正文',url:'/chapter'}]}
  if (target.pathname === '/chapter') return {content:'这是合成章节正文，用于测试阅读器的布局与字号。'.repeat(20)}
  return {}
}
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2','.json':'application/json'}
const server=createServer(async(req,res)=>{
  try{
    const u=new URL(req.url,'http://127.0.0.1')
    res.setHeader('Content-Security-Policy', "default-src 'self' data: blob:; connect-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'")
    if(u.pathname.startsWith('/api/')||u.pathname==='/proxy/fetch'){
      res.setHeader('Content-Type','application/json;charset=utf-8')
      res.end(JSON.stringify(u.pathname==='/proxy/fetch'?proxy(u.searchParams.get('u')):api(u.pathname)))
      return
    }
    if(u.pathname.startsWith('/proxy/')) {res.writeHead(404).end();return}
    let file=resolve(dist,'.'+decodeURIComponent(u.pathname))
    assert.ok(file===dist||file.startsWith(dist+sep))
    try{if(!(await stat(file)).isFile()) file=resolve(dist,'index.html')}catch{
      if(extname(file)){res.writeHead(404).end();return}
      file=resolve(dist,'index.html')
    }
    res.setHeader('Content-Type',(mime[extname(file)]||'application/octet-stream')+';charset=utf-8')
    res.end(await readFile(file))
  }catch{res.writeHead(404).end()}
})
await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
const root='http://127.0.0.1:'+server.address().port
const driverPort=9515
const driver=spawn('chromedriver',['--port='+driverPort,'--allowed-ips=127.0.0.1'],{stdio:'ignore'})
let driverError
driver.on('error',e=>driverError=e)
const endpoint='http://127.0.0.1:'+driverPort
let session
async function wd(path,body,method=body===undefined?'GET':'POST'){
  const res=await fetch(endpoint+path,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(20000)})
  const {value}=await res.json()
  if(!res.ok||value?.error)throw Error(value?.message||'WebDriver '+res.status)
  return value
}
const sess=(path,body,method)=>wd('/session/'+session+path,body,method)
const js=(script,args=[])=>sess('/execute/sync',{script,args})
const cdp=(cmd,params)=>sess('/goog/cdp/execute',{cmd,params})
async function wait(script,description){
  for(let i=0;i<60;i++){if(await js(script))return;await pause(150)}
  throw Error('Timed out: '+description)
}
const exists=sel=>'return !!document.querySelector('+JSON.stringify(sel)+')'
const visible=sel=>'return Array.from(document.querySelectorAll('+JSON.stringify(sel)+')).some(e=>e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0)'
const textIs=(sel,t)=>'return Array.from(document.querySelectorAll('+JSON.stringify(sel)+')).some(e=>e.textContent.includes('+JSON.stringify(t)+'))'
async function click(sel,match){
  const element=await js('return Array.from(document.querySelectorAll(arguments[0])).find(e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height&&(!arguments[1]||e.textContent.includes(arguments[1])))||null',[sel,match??''])
  assert.ok(element,'visible click target '+sel+' '+(match??''))
  await sess('/element/'+element['element-6066-11e4-a52e-4f735466cecf']+'/click',{})
}
async function fill(sel,value){
  const element=await js('return Array.from(document.querySelectorAll(arguments[0])).find(e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height)||null',[sel])
  assert.ok(element,'visible input '+sel)
  await sess('/element/'+element['element-6066-11e4-a52e-4f735466cecf']+'/value',{text:value})
}
async function goto(path,sel){
  await sess('/url',{url:root+path});await wait(exists(sel),path+' '+sel)
}
const failures=[]
async function check(label,fn){
  try{await fn();console.log('PASS',label)}catch(e){failures.push(label+': '+e.message);console.error('FAIL',label,e.message)}
}
async function layout(label){
  const m=await js('return {inner:innerWidth,width:document.documentElement.scrollWidth,theme:document.documentElement.dataset.theme,nav:[...document.querySelectorAll(".site-nav .ico")].filter(e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height).map(e=>({label:e.getAttribute("aria-label"),w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height}))}')
  assert.ok(m.width<=m.inner+2,label+' horizontal overflow '+JSON.stringify(m))
  for(const b of m.nav)assert.ok(b.w>=(m.inner<=639?43.9:39.9)&&b.h>=(m.inner<=639?43.9:39.9),label+' small nav control '+JSON.stringify(b))
  console.log(label,JSON.stringify(m))
}
try{
  for(let i=0;i<50;i++){
    if(driverError)throw driverError
    if(await fetch(endpoint+'/status').then(r=>r.ok).catch(()=>false))break
    await pause(100)
  }
  const result=await wd('/session',{capabilities:{alwaysMatch:{browserName:'chrome','goog:chromeOptions':{args:['--headless=new','--disable-background-networking','--disable-dev-shm-usage','--no-first-run','--no-default-browser-check','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']}}}})
  session=result.sessionId
  assert.ok(session)
  console.log('Chrome',result.capabilities.browserVersion)
  // Block cross-origin DNS and network even if default decorative services are configured.
  await cdp('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.origin===${JSON.stringify(root)} && !localStorage.getItem('moehub_prefs'))localStorage.setItem('moehub_prefs',JSON.stringify({wallpaper:'solid',petals:false,decor:false,carousel:false,wave:false,glass:false,dark:false}))`})
  await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
  for(const [mode,width,height] of [['desktop',1440,900],['phone',390,844]]){
    await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:mode==='phone'})
    await cdp('Emulation.setTouchEmulationEnabled',{enabled:mode==='phone'})
    for(const theme of ['light','dark']){
      await goto('/','.site-nav')
      const actual=await js('return document.documentElement.dataset.theme')
      if(actual!==theme)await click('.site-nav button[aria-label="'+(theme==='dark'?'切到暗色':'切到亮色')+'"]')
      await wait('return document.documentElement.dataset.theme==='+JSON.stringify(theme),'theme '+theme)
      for(const [path,sel] of [['/','.home'],['/blog/','h1'],['/blog/post?slug=fixture','article'],['/video/','.searchbar'],['/comic/','.discovery'],['/read/','.discovery'],['/music/','main input'],['/drive/','h1'],['/gallery/','h1'],['/monitor/','h1'],['/play/','h1'],['/gba/','.emu-heading'],['/links/','h1'],['/about/','.profile'],['/tavern/','.tavern-page'],['/visual-fixture-missing','h1']]){
        await check(mode+' '+theme+' '+path,async()=>{await goto(path,sel);await wait(visible(sel),sel);assert.equal(await js('return document.documentElement.dataset.theme'),theme);await layout(path)})
      }
    }
    await check(mode+' navigation and blog search',async()=>{
      await goto('/','.site-nav');await wait(exists('.home .entry'),'article loaded')
      if(mode==='phone'){
        await click('button[aria-label="菜单"]');await wait('return document.querySelector("button[aria-label=菜单]").getAttribute("aria-expanded")==="true"','expanded menu')
        await click('button[aria-label="菜单"]')
        await click('button[aria-label="搜索"]')
        await wait(visible('input[placeholder="搜索文章…"]'),'overlay search')
        await fill('input[placeholder="搜索文章…"]','fixture')
        await js('document.activeElement.form.requestSubmit()')
      }else{
        await click('.site-nav a[href="/video/"]')
        await wait('return location.pathname==="/video/"','video navigation')
        await fill('input[aria-label="搜索文章"]','fixture')
        await js('document.activeElement.form.requestSubmit()')
      }
      await wait('return location.pathname.startsWith("/blog") && new URLSearchParams(location.search).get("q")==="fixture"','search navigation')
      await wait(textIs('main','视觉验收文章'),'search result')
    })
    await check(mode+' synthetic reader',async()=>{
      await goto('/read/','.discovery')
      await wait('return document.querySelector(\'.discovery .sel-btn\')?.textContent.includes(\'本地视觉书源\')','source loaded')
      await fill('.searchbar input','视觉验收小说')
      await click('.searchbar button[type=submit]')
      await wait(textIs('.book-results .mcard','视觉验收小说'),'book search result')
      await click('.book-results .mcard','视觉验收小说')
      await wait(exists('.toc-list button'),'chapter list')
      await click('.toc-list button','第1章')
      await wait(textIs('.b-reader','这是合成章节正文'),'reader body')
      await layout('reader')
      const size=await js('const r=document.querySelector(".rd-back").getBoundingClientRect();return [r.width,r.height]')
      assert.ok(size.every(n=>n>=43.9),'reader back button '+size)
      await click('.rd-back');await wait(exists('.toc-list button'),'reader back')
    })
    await check(mode+' fixture admin login and controls',async()=>{
      admin=false
      await goto('/admin/','input[type=password]')
      await fill('input[type=password]','fixture-not-a-secret')
      await click('button[type=submit]','登录')
      await wait(exists('.adm-title'),'admin dashboard')
      await layout('admin')
      if(mode==='phone'){await click('button[aria-label="打开菜单"]');await wait(visible('.adm-drawer'),'admin drawer')}
    })
  }
  assert.equal(failures.length,0,failures.join('\n'))
}finally{
  if(session)await sess('',undefined,'DELETE').catch(()=>{})
  driver.kill()
  server.close()
}
