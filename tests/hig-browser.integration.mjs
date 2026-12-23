// Opt-in visual acceptance using an already installed ChromeDriver/Chrome.
// No browser downloads, external fetches, production data or deployed resources.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { spawn } from 'node:child_process'
import { setTimeout as pause } from 'node:timers/promises'

const dist = resolve('dist')
// Reuse the actual build's route-hint manifest; no extra build or runner.
// A source-admin selector must not be present in the entry or public-route CSS.
const builtHtml = await readFile(resolve(dist, 'index.html'), 'utf8')
const entryStyles = [...builtHtml.matchAll(/<link\b[^>]*\brel=["']stylesheet["'][^>]*\bhref=["'](\/assets\/[^"']+\.css)["']/g)].map(m => m[1].slice(1))
const routeManifest = builtHtml.match(/const files = (\{[^\n]+\})\[location\.pathname\.replace/)
assert.ok(entryStyles.length && routeManifest, 'built entry CSS and route-hint manifest missing')
const routeStyles = JSON.parse(routeManifest[1])
assert.ok(Array.isArray(routeStyles['/admin']), 'admin route hints missing')
const cssCache = new Map()
async function builtStyles(files) {
  const styles = files.filter(f => f.endsWith('.css'))
  for (const f of styles) if (!cssCache.has(f)) cssCache.set(f, await readFile(resolve(dist, f), 'utf8'))
  return styles.map(f => cssCache.get(f)).join('\n')
}
const marker = '.src-cfg-captcha'
assert.ok(!(await builtStyles(entryStyles)).includes(marker), 'admin source styles leaked into the entry bundle')
for (const [route, files] of Object.entries(routeStyles)) {
  if (route !== '/admin') assert.ok(!(await builtStyles(files)).includes(marker), 'admin source styles leaked into '+route)
}
const adminStyles = await builtStyles(routeStyles['/admin'])
assert.ok(adminStyles.includes('.adm-src') && adminStyles.includes(marker), 'admin source styles missing from lazy route')
console.log('PASS source admin CSS route-hint isolation')
const readerMarker='本站原创授权阅读示例'
const entryJs=builtHtml.match(/<script\b[^>]*\bsrc=["'](\/assets\/[^"']+\.js)["']/)?.[1]?.slice(1)
assert.ok(entryJs,'built public entry script missing')
async function hasReader(files){for(const file of files.filter(f=>f.endsWith('.js')))if((await readFile(resolve(dist,file),'utf8')).includes(readerMarker))return true;return false}
assert.equal(await hasReader([entryJs]),false,'private reader leaked into the public entry')
for(const [route,files] of Object.entries(routeStyles))if(route!=='/admin')assert.equal(await hasReader(files),false,'private reader leaked into '+route)
assert.equal(await hasReader(routeStyles['/admin']),true,'private reader absent from admin route')
console.log('PASS private reader JavaScript isolated to existing admin route')

const post = {slug:'fixture',title:'视觉验收文章',excerpt:'This is synthetic sample content.',category:'测试',tags:['验收'],pinned:false,views:0,comments:0,cover:null,createdAt:1700000000,content:'# 合成正文\n\n用于布局测试的独立文章。',aiSummary:null}
const sources = [{id:1,name:'本地视觉书源',source_url:'https://fixture.invalid',is_special:0,rule_json:JSON.stringify({
  bookSourceName:'本地视觉书源',bookSourceUrl:'https://fixture.invalid',searchUrl:'/search?q={{key}}',
  ruleSearch:{bookList:'$.items[*]',name:'$.name',author:'$.author',bookUrl:'$.url'},
  ruleBookInfo:{name:'$.name',author:'$.author',intro:'$.intro',tocUrl:'$.toc'},
  ruleToc:{chapterList:'$.chapters[*]',chapterName:'$.name',chapterUrl:'$.url'},
  ruleContent:{content:'$.content'}
})}]
const adminBookLoginFixtures=[
  ['website','原站网页样本','https://fixture.invalid/login'],
  ['native','原生登录样本',null],
  ['https-required','需 HTTPS 样本',null],
].map(([mode,name,page],i)=>({id:i+10,name,source_url:'https://fixture.invalid',rule_size:64,enabled:1,is_special:mode==='native'?1:0,headers_configured:0,cookie_configured:0,token_configured:mode==='website'?1:0,account_configured:0,password_configured:0,refresh_token_configured:0,relogin_required:0,has_account_login:0,login_mode:mode,login_page:page,rule_json:'{}'}))
const config = {site_name:'视觉验收',site_slogan:'合成数据',default_hue:'345',live2d_enabled:'false',custom_code_enabled:'false',analytics_enabled:'false',music_fixed:'false',comments_enabled:'false',hitokoto_fallback_text:'本地测试',hitokoto_api:'',book_default:'1'}
const video={siteId:1,siteName:'本地视频源',vodId:'fixture',name:'视觉验收视频',pic:null,remarks:'两集',year:'2026',category:'合成短片'}
const comicTitle='视觉验收漫画'
const comicScript=()=>`class VisualFixture extends ComicSource {
  name='本地漫画源'; key='visualfixture'; version='1'; url='https://fixture.invalid';
  async search(){return {comics:[{id:'visual',title:'视觉验收漫画',subTitle:'合成作品'}],maxPage:1}}
  async loadComicDetails(){return {id:'visual',title:'视觉验收漫画',subTitle:'合成作者',description:'合成的漫画详情。'}}
  async loadEpisodes(){return {episodes:[{id:'one',title:'第一话 本地测试'}]}}
  async loadImages(){return {images:[${JSON.stringify(root+'/fixture-comic.svg')}]}}
}`
function wav(){
  const n=8000*12, b=Buffer.alloc(44+n*2)
  b.write('RIFF',0); b.writeUInt32LE(b.length-8,4); b.write('WAVEfmt ',8)
  b.writeUInt32LE(16,16); b.writeUInt16LE(1,20); b.writeUInt16LE(1,22); b.writeUInt32LE(8000,24)
  b.writeUInt32LE(16000,28); b.writeUInt16LE(2,32); b.writeUInt16LE(16,34)
  b.write('data',36); b.writeUInt32LE(n*2,40); return b
}
let admin = false
let guardAdminWrites = false
let readerDemoEnabled=false
const readerDemoChanges=[]
const unexpectedAdminWrites = []
const api = p => {
  if (p === '/api/site-config') return config
  if (p === '/api/auth/me') return {admin}
  if (p === '/api/auth/login') { admin = true; return {ok:true} }
  if (p === '/api/auth/logout') { admin = false; return {ok:true} }
  if (p === '/api/blog/posts/fixture') return {post}
  if (p.endsWith('/comments')) return {comments:[],total:0}
  if (p === '/api/blog/meta') return {categories:[{category:'测试',n:1}],tags:[{name:'验收'}]}
  if (p.startsWith('/api/blog/')) return {posts:[post],total:1,size:10}
  if (p === '/api/monitor/nodes' || p === '/api/monitor/admin/nodes') return {nodes:[]}
  if (p === '/api/img/config') return {configured:false,backend:null,available:['webdav'],config:{backend:'webdav',webdavUrl:'',webdavUser:'',publicBase:'',tgChat:'',webdavPass:false,tgToken:false}}
  if (p === '/api/img/list') return {images:[]}
  if (p === '/api/extra/admin/albums') return {items:[]}
  if (p === '/api/drive/admin/config') return {url:'',user:'',urlFromEnv:false,tokenConfigured:false,passConfigured:false}
  if (p === '/api/ai/usage') return {day:'fixture',items:[{category:'write',used:0,limit:10},{category:'generate',used:0,limit:10},{category:'comment',used:0,limit:10}],totalUsed:0,totalLimit:30,ai:{keyConfigured:false,keyInDb:false,base:'',model:'',dailyLimit:'30'}}
  if (p === '/api/drive/list') return {files:[],total:0,provider:'fixture'}
  if (p === '/api/extra/albums') return {more:false,images:[],folders:[]}
  if (p === '/api/video/sites') return {sites:[{id:1,name:'本地视频源',is_special:0}]}
  if (p === '/api/video/source-levels' || p === '/api/comic/source-levels') return {sources:[{id:1,is_special:0}]}
  if (p === '/api/video/search') return {items:[video]}
  if (p === '/api/video/detail') return {detail:{...video,content:'视觉验收使用的合成简介。',sources:[{name:'本地合成线路',episodes:[{name:'第一集',url:root+'/fixture.wav'},{name:'第二集',url:root+'/fixture.wav'}]}],proxy:''}}
  if (p === '/api/comic/sources') return {sources:[{id:1,source_key:'visualfixture',name:'本地漫画源',script:comicScript(),is_special:0}]}
  if (p === '/api/video/admin/rules') return {rules:[]}
  if (p === '/api/reader-private/book-sessions/11/status') return {state:'ready',destination:'https://fixture-provider.example.com'}
  if (p === '/api/read/admin/sources') return {sources:adminBookLoginFixtures.map(({rule_json,...row})=>row)}
  if (/^\/api\/read\/admin\/sources\/1[012]\/config-summary$/.test(p)) {
    const {rule_json,...row}=adminBookLoginFixtures.find(row=>row.id===Number(p.split('/').at(-2)))
    const login_preview=row.login_mode==='native'?{kind:'static',rows:[{type:'label',label:'说明 1'},{type:'text',label:'账号'},{type:'password',label:'密码'},{type:'select',label:'线路',options:['主线路','选项 2']},{type:'toggle',label:'记住登录'},{type:'button',label:'登录'}]}:row.login_mode==='https-required'?{kind:'unavailable'}:{kind:'none'}
    return {source:{...row,login_preview}}
  }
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
    res.setHeader('Content-Security-Policy', "default-src 'self' data: blob:; connect-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'")
    if(u.pathname==='/fixture.wav'){res.setHeader('Content-Type','audio/wav');res.end(wav());return}
    if(u.pathname==='/fixture-comic.svg'){res.setHeader('Content-Type','image/svg+xml');res.end('<svg xmlns="http://www.w3.org/2000/svg" width="420" height="600" viewBox="0 0 420 600"><rect width="420" height="600" fill="#f5f2ea"/><rect x="30" y="30" width="360" height="250" rx="20" fill="#bcd7db"/><circle cx="210" cy="150" r="70" fill="#355f75"/><rect x="30" y="305" width="360" height="265" rx="20" fill="#f2cba7"/><path stroke="#8d583f" fill="none" stroke-width="12" d="M80 480L160 390 230 465 300 378 350 460"/></svg>');return}
    if(u.pathname==='/api/reader-private/settings'){
      if(!admin){res.writeHead(401).end();return}
      if(req.method==='POST'){
        const chunks=[];for await(const chunk of req)chunks.push(chunk)
        const input=JSON.parse(Buffer.concat(chunks).toString())
        assert.deepEqual(Object.keys(input),['enabled']);assert.equal(typeof input.enabled,'boolean')
        readerDemoEnabled=input.enabled;readerDemoChanges.push(input.enabled)
      }else assert.equal(req.method,'GET')
      res.setHeader('Content-Type','application/json;charset=utf-8');res.end(JSON.stringify({enabled:readerDemoEnabled}));return
    }
    if(guardAdminWrites && !['GET','HEAD'].includes(req.method) && !['/api/auth/login','/api/auth/logout'].includes(u.pathname)){
      unexpectedAdminWrites.push(req.method+' '+u.pathname)
      res.writeHead(403).end();return
    }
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
  if(!res.ok||value?.error)throw Object.assign(Error(value?.message||'WebDriver '+res.status),{wdCode:value?.error})
  return value
}
const sess=(path,body,method)=>wd('/session/'+session+path,body,method)
const js=(script,args=[])=>sess('/execute/sync',{script,args})
const cdp=(cmd,params)=>sess('/goog/cdp/execute',{cmd,params})
async function wait(script,description,args=[]){
  for(let i=0;i<60;i++){if(await js(script,args))return;await pause(150)}
  throw Error('Timed out: '+description)
}
const exists=sel=>'return !!document.querySelector('+JSON.stringify(sel)+')'
const visible=sel=>'return Array.from(document.querySelectorAll('+JSON.stringify(sel)+')).some(e=>e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0)'
const textIs=(sel,t)=>'return Array.from(document.querySelectorAll('+JSON.stringify(sel)+')).some(e=>e.textContent.includes('+JSON.stringify(t)+'))'
const retryableElementError=e=>['stale element reference','element click intercepted','element not interactable'].includes(e?.wdCode)
const elementId=element=>element['element-6066-11e4-a52e-4f735466cecf']
const visibleTarget=(sel,match='')=>js('return Array.from(document.querySelectorAll(arguments[0])).find(e=>e.isConnected&&e.getBoundingClientRect().width&&e.getBoundingClientRect().height&&(!arguments[1]||e.textContent.includes(arguments[1])))||null',[sel,match])
// A Vue leave transition can detach the prior DOM node. Never retry a cached
// WebDriver element ID; look up the same visible selector afresh on each retry.
async function withFreshTarget(sel,match,action){
  for(let i=0;i<8;i++){
    try{
      const element=await visibleTarget(sel,match)
      if(!element&&i>0&&i<7){await pause(100);continue}
      assert.ok(element,'visible target '+sel+' '+match)
      return await action(element)
    }catch(e){
      if(i===7||!retryableElementError(e))throw Error(sel+': '+e.message)
      await pause(100)
    }
  }
}
async function click(sel,match){
  await withFreshTarget(sel,match??'',element=>sess('/element/'+elementId(element)+'/click',{}))
}
async function fill(sel,value){
  await withFreshTarget(sel,'',async element=>{
    const old=await js('return arguments[0].value',[element])
    if(old!==value){
      // If an interrupted key action left a partial value, do not append a
      // second copy of the query on retry.
      if(old)await sess('/element/'+elementId(element)+'/clear',{})
      await sess('/element/'+elementId(element)+'/value',{text:value})
    }
    assert.equal(await js('return arguments[0].isConnected&&arguments[0].value===arguments[1]',[element,value]),true,'input received exact text')
  })
}
async function goto(path,sel){
  await sess('/url',{url:root+path});await wait(exists(sel),path+' '+sel)
}
const failures=[]
async function check(label,fn){
  try{await fn();console.log('PASS',label)}catch(e){failures.push(label+': '+e.message);console.error('FAIL',label,e.message)}
}
async function capture(label){
  // Only synthetic page viewport crops, no artifacts or sensitive data.
  const data=(await cdp('Page.captureScreenshot',{format:'jpeg',quality:20,clip:{x:0,y:0,width:390,height:844,scale:0.6}})).data
  if(Buffer.from(data,'base64').length<=10000)console.log('HIG_SYNTHETIC_JPEG '+label+' '+data)
  else console.log('Synthetic screenshot omitted: size cap '+label)
}
async function visualSemantics(){
  await sess('/actions',{actions:[{type:'key',id:'keyboard',actions:[{type:'keyDown',value:'\uE004'},{type:'keyUp',value:'\uE004'}]}]})
  const result=await js(`const root=document.documentElement,cs=getComputedStyle(root), c=document.createElement('canvas'), ctx=c.getContext('2d',{willReadFrequently:true});c.width=c.height=1;
  const lum=n=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=cs.getPropertyValue(n).trim();ctx.fillRect(0,0,1,1);const v=[...ctx.getImageData(0,0,1,1).data].slice(0,3).map(x=>x/255).map(x=>x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4);return v[0]*.2126+v[1]*.7152+v[2]*.0722}
  const contrast=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05)
  const control=document.activeElement; const focus=getComputedStyle(control)
  return {body:contrast('--text','--surface'),muted:contrast('--dim','--surface'),primary:contrast('--primary','--surface'),reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,transition:parseFloat(focus.transitionDuration),scroll:getComputedStyle(root).scrollBehavior,focus:focus.outlineStyle,focusWidth:parseFloat(focus.outlineWidth)}`)
  assert.ok(result.body>=4.5&&result.muted>=4.5&&result.primary>=4.5,JSON.stringify(result))
  assert.ok(result.reduced&&result.transition<=0.001&&result.scroll==='auto',JSON.stringify(result))
  assert.ok(result.focus==='solid'&&result.focusWidth>=2,JSON.stringify(result))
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
  await cdp('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.origin===${JSON.stringify(root)}&&!localStorage.getItem('music.favorites'))localStorage.setItem('music.favorites',JSON.stringify([{name:'本地合成音频',artist:'视觉验收',url:location.origin+'/fixture.wav',pic:'',lrc:'[00:00.00]合成歌词'},{name:'本地合成第二集',artist:'视觉验收',url:location.origin+'/fixture.wav?episode=2',pic:'',lrc:''}]))`})
  await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
  for(const [mode,width,height] of [['desktop',1440,900],['phone',390,844]]){
    await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:mode==='phone'})
    await cdp('Emulation.setTouchEmulationEnabled',{enabled:mode==='phone'})
    for(const theme of ['light','dark']){
      await goto('/','.site-nav')
      const actual=await js('return document.documentElement.dataset.theme')
      if(actual!==theme)await click('.site-nav button[aria-label="'+(theme==='dark'?'切到暗色':'切到亮色')+'"]')
      await wait('return document.documentElement.dataset.theme==='+JSON.stringify(theme),'theme '+theme)
      await check(mode+' '+theme+' focus, contrast and reduced motion',async()=>{await visualSemantics();if(mode==='phone')await capture('home-'+theme)})
      for(const [path,sel] of [['/','.home'],['/blog/','h1'],['/blog/post?slug=fixture','article'],['/video/','.searchbar'],['/comic/','.discovery'],['/read/','.discovery'],['/music/','main input'],['/drive/','h1'],['/gallery/','h1'],['/monitor/','h1'],['/play/','h1'],['/gba/','.emu-heading'],['/links/','h1'],['/about/','.profile'],['/tavern/','.tavern-page'],['/visual-fixture-missing','h1']]){
        await check(mode+' '+theme+' '+path,async()=>{await goto(path,sel);await wait(visible(sel),sel);assert.equal(await js('return document.documentElement.dataset.theme'),theme);await layout(path)})
      }
    }
    await check(mode+' navigation and blog search',async()=>{
      await goto('/','.site-nav');await wait(exists('.home .entry'),'article loaded')
      if(mode==='phone'){
        const drawerInput='.site-nav > div input[placeholder="搜索文章…"]'
        const overlayInput='input[placeholder="搜索文章…"]:not(.site-nav input)'
        await click('button[aria-label="菜单"]')
        await wait('return document.querySelector("button[aria-label=菜单]")?.getAttribute("aria-expanded")==="true"&&!!document.querySelector(arguments[0])','expanded menu',[drawerInput])
        await click('button[aria-label="菜单"]')
        // Both departing drawer and new overlay have the same placeholder.
        // Require actual removal, not just aria-expanded changing at leave start.
        await wait('return document.querySelector("button[aria-label=菜单]")?.getAttribute("aria-expanded")==="false"&&!document.querySelector(arguments[0])','closed and removed mobile menu',[drawerInput])
        await click('button[aria-label="搜索"]')
        await wait(visible(overlayInput),'overlay search')
        await wait('return document.activeElement===document.querySelector(arguments[0])','actual focused overlay input',[overlayInput])
        await fill(overlayInput,'fixture')
        assert.equal(await js('const input=document.querySelector(arguments[0]);if(!input?.isConnected||input.value!=="fixture"||!input.form)return false;input.form.requestSubmit();return true',[overlayInput]),true,'submit exact overlay search')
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
      await click('.rd-top-btn[aria-label="阅读设置"]');await wait(visible('.b-set-drawer'),'reader settings')
      await layout('reader settings')
      if(mode==='phone')await capture('reader-settings')
      await click('.b-set-drawer button[aria-label="关闭设置"]');await wait('return !document.querySelector(".b-set-drawer")','settings closed')
      await click('.rd-back');await wait(exists('.toc-list button'),'reader back')
    })
    await check(mode+' video detail controls',async()=>{
      await goto('/video/','.searchbar');await fill('.searchbar input','视觉验收视频');await click('.searchbar button[type=submit]')
      await wait(textIs('.mcard','视觉验收视频'),'video result');await click('.mcard','视觉验收视频')
      await wait(textIs('.v-title','视觉验收视频'),'video detail');await wait(textIs('.v-work','第一集'),'episode controls')
      await layout('video detail');if(mode==='phone')await capture('video-detail')
      await click('.v-topbar button','影院模式');await wait(exists('.v-work.cinema'),'cinema');await layout('cinema')
      await click('.v-topbar button','退出影院')
    })
    await check(mode+' comic original synthetic image reader',async()=>{
      await goto('/comic/','.discovery');await wait(textIs('.discovery .sel-btn','本地漫画源'),'comic fixture source')
      await fill('.searchbar input','视觉验收漫画');await click('.searchbar button[type=submit]')
      await wait(textIs('.mcard','视觉验收漫画'),'comic result');await click('.mcard','视觉验收漫画')
      await wait(exists('.c-eps button'),'comic chapter list');await click('.c-eps button','第一话')
      await wait('return [...document.querySelectorAll(".c-reader .c-pages img")].some(i=>i.complete&&i.naturalWidth===420)','synthetic comic panel')
      await layout('comic reader');if(mode==='phone')await capture('comic-reader')
    })
    await check(mode+' music saved track, audio and dock controls',async()=>{
      await goto('/music/','.music');await click('nav[aria-label="音乐功能"] button','收藏')
      await wait(textIs('.music .track','本地合成音频'),'music fixture track');await click('.music .track','本地合成音频')
      await wait(visible('.dock'),'music dock');await wait(exists('.dock button[aria-label="暂停"]'),'local audio playback');await click('.dock button[aria-label="展开播放器"]')
      await wait(visible('dialog[open].sheet'),'music sheet');await layout('music sheet')
      if(mode==='phone')await capture('music-sheet')
      await click('dialog.sheet button','队列');await wait(textIs('dialog.sheet','本地合成第二集'),'audio queue')
      await click('dialog.sheet button','设置');await wait(exists('dialog.sheet select'),'speed selector')
      await click('dialog.sheet button[aria-label="收起"]');await click('.dock button[aria-label="关闭播放器"]')
      await click('nav[aria-label="音乐功能"] button','听书');await wait(exists('input[placeholder="搜索有声书、评书…"]'),'audiobook tab');await layout('audiobook catalog')
    })
    await check(mode+' fixture admin login and controls',async()=>{
      admin=false
      await goto('/admin/','input[type=password]')
      await fill('input[type=password]','fixture-not-a-secret')
      await click('button[type=submit]','登录')
      await wait(exists('.adm-title'),'admin dashboard')
      await layout('admin')
      for(const name of ['视频源','漫画源','小说源','音乐源','站点设置','修改密码']){
        if(mode==='phone'){await click('button[aria-label="打开菜单"]');await wait(visible('.adm-drawer'),'admin drawer')}
        await click('.adm-nav button[aria-label="'+name+'"]');await wait(textIs('.adm-title',name),'admin '+name)
        await layout('admin '+name)
        if(['视频源','漫画源','小说源','音乐源'].includes(name)){
          await wait(exists('.adm-src'),'source admin panel '+name)
          assert.ok(await js('const s=getComputedStyle(document.querySelector(".adm-src")); return !!s.getPropertyValue("--src-bg").trim() && !!s.getPropertyValue("--src-paper").trim()'),'source admin palette missing: '+name)
        }
        if(mode==='phone'&&name==='小说源')await capture('admin-book-source')
      }
    })
  }
  // Separate focused backend visual matrix; no configuration or cache mutation.
  const adminPanels=[
    ['文章','article list','.adm-main','视觉验收文章'],['写文章','article title field','.adm-main input[placeholder="输入标题…"]',''],
    ['评论','comments empty state','.adm-main','没有评论'],['图床','image backend form','.adm-main h3','图床后端'],
    ['网盘对接','OpenList connection form','.adm-main h3','OpenList 连接'],['AI 接入','AI config','.adm-main h3','接入配置'],
    ['服务器监控','monitor form','.adm-main h3','添加节点'],
    ['视频源','video sources list','.adm-main h2','采集站列表'],['漫画源','comic sources list','.adm-main h2','书源列表'],
    ['小说源','book sources list','.adm-main h2','书源列表'],['音乐源','music sources list','.adm-main h2','音乐源列表'],
    ['修改密码','password form','.adm-main input[type=password]',''],['站点设置','settings tablist','.st-tabs[role=tablist]','']
  ]
  const settingTabs=[
    ['basic','站点基础'],['profile','个人资料'],['nav','导航菜单'],['home','首页文案'],['appearance','看板娘'],
    ['seo','SEO'],['content','博客与评论'],['code','统计代码'],['integrations','酒馆'],['maintenance','维护模式']
  ]
  async function chooseAdminPanel(mode,name){
    if(mode==='phone'){
      await wait(visible('button[aria-label="打开菜单"]'),'admin burger')
      await click('button[aria-label="打开菜单"]')
      await wait(visible('.adm-drawer'),'admin drawer')
    }
    await click('.adm-nav button[aria-label="'+name+'"]')
    await wait(textIs('.adm-title',name),'admin '+name)
    if(mode==='phone')await wait('return !document.querySelector(".adm-drawer")','admin menu closed')
  }
  async function verifySettingsTab(id,heading,focus=false){
    await wait('return document.querySelector("#st-tab-'+id+'")?.getAttribute("aria-selected")==="true"&&!!document.querySelector("#st-panel-'+id+'")','settings tab '+id)
    await wait(textIs('#st-panel-'+id+' h3',heading),'settings controls '+id)
    await wait('const b=document.querySelector("#st-tab-'+id+'"),s=document.querySelector(".st-tabs");if(!b||!s)return false;const r=b.getBoundingClientRect(),p=s.getBoundingClientRect();return r.left>=p.left-1&&r.right<=p.right+1','active tab revealed '+id)
    const state=await js(`const id=arguments[0],tab=document.querySelector('#st-tab-'+id),panel=document.querySelector('#st-panel-'+id),r=tab.getBoundingClientRect(),f=getComputedStyle(tab),tabs=[...document.querySelectorAll('.st-tabs [role=tab]')];return {
      role:panel.getAttribute('role'),label:panel.getAttribute('aria-labelledby'),control:tab.getAttribute('aria-controls'),
      selected:tabs.filter(x=>x.getAttribute('aria-selected')==='true').map(x=>x.dataset.tab),
      tabbable:tabs.filter(x=>x.tabIndex===0).map(x=>x.dataset.tab),count:tabs.length,
      width:r.width,height:r.height,focus:document.activeElement===tab,focusVisible:tab.matches(':focus-visible'),outline:f.outlineStyle,outlineWidth:parseFloat(f.outlineWidth),
      reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,motion:window.__adminHigScroll?.at(-1)
    }`,[id])
    assert.equal(state.role,'tabpanel');assert.equal(state.label,'st-tab-'+id);assert.equal(state.control,'st-panel-'+id)
    assert.deepEqual(state.selected,[id]);assert.deepEqual(state.tabbable,[id]);assert.equal(state.count,10)
    assert.ok(state.width>=43.9&&state.height>=43.9,'settings tab minimum 44px '+JSON.stringify(state))
    assert.ok(state.reduced&&state.motion==='instant','reduced motion tab reveal '+JSON.stringify(state))
    if(focus)assert.ok(state.focus&&state.focusVisible&&state.outline==='solid'&&state.outlineWidth>=2,'visible keyboard focus '+JSON.stringify(state))
    await layout('settings '+id)
  }
  async function pressKey(key){
    await sess('/actions',{actions:[{type:'key',id:'admin-keyboard',actions:[{type:'keyDown',value:key},{type:'keyUp',value:key}]}]})
  }
  guardAdminWrites=true
  for(const [mode,width,height] of [['desktop',1440,900],['phone',375,812]]){
    await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:mode==='phone'})
    await cdp('Emulation.setTouchEmulationEnabled',{enabled:mode==='phone'})
    for(const theme of ['light','dark']){
      await check('admin '+mode+' '+theme+' login and drawers',async()=>{
        await goto('/','.site-nav')
        if(await js('return document.documentElement.dataset.theme')!==theme)await click('.site-nav button[aria-label="'+(theme==='dark'?'切到暗色':'切到亮色')+'"]')
        await wait('return document.documentElement.dataset.theme==='+JSON.stringify(theme),'admin theme')
        admin=false
        await goto('/admin/','input[type=password]')
        await fill('input[type=password]','fixture-not-a-secret')
        await click('button[type=submit]','登录')
        await wait(exists('.adm-title'),'admin dashboard')
        assert.equal(await js('return document.documentElement.dataset.theme'),theme)
        // Observe only the effective scroll option, preserving native behavior.
        await js(`window.__adminHigScroll=[];const native=Element.prototype.scrollIntoView;Element.prototype.scrollIntoView=function(opts){if(this.matches('.st-tab'))window.__adminHigScroll.push(opts?.behavior);return native.call(this,opts)}`)
      })
      for(const [name,description,sel,expected] of adminPanels){
        await check('admin '+mode+' '+theme+' '+name,async()=>{
          await chooseAdminPanel(mode,name)
          await wait(expected?textIs(sel,expected):visible(sel),'render '+description)
          assert.equal(await js('return document.documentElement.dataset.theme'),theme)
          await layout('admin '+name)
          if(name==='小说源'&&mode==='desktop'&&theme==='light'){
            await click('#personal-reader-toggle','个人阅读设置')
            await wait(visible('#enable-reader-demo'),'default-off reader demo')
            assert.equal(await js('return !document.querySelector(".reader-private-demo")'),true)
            await click('#enable-reader-demo','开启个人阅读功能')
            await wait(visible('#enter-reader-demo'),'reader demo enabled')
            await click('#enter-reader-demo','展开原创授权示例')
            await wait(textIs('.reader-private-demo','本站原创授权阅读示例'),'actual Vue reader entry')
            assert.equal(await js(textIs('.reader-private-demo','不是外部书源')),true)
            await click('#enter-reader-demo','收起原创授权示例')
            await wait('return !document.querySelector(".reader-private-demo")','collapse example')
            assert.deepEqual(readerDemoChanges,[true])
            await click('#personal-reader-toggle','个人阅读设置')
            await wait('return !document.querySelector("#enter-reader-demo")','collapse settings')
            assert.deepEqual(readerDemoChanges,[true])
            await click('#personal-reader-toggle','个人阅读设置')
            await wait(visible('#enter-reader-demo'),'settings still enabled')
            await click('#disable-reader-demo','关闭个人阅读功能…')
            await wait(textIs('#reader-disable-warning','所有浏览器'),'explicit global revocation warning')
            assert.equal(await js(textIs('#reader-disable-warning','不会影响公开阅读')),true)
            assert.deepEqual(readerDemoChanges,[true])
            await click('#cancel-disable-reader','取消')
            await wait('return !document.querySelector("#reader-disable-warning")','cancel global revocation')
            assert.deepEqual(readerDemoChanges,[true])
            await click('#disable-reader-demo','关闭个人阅读功能…')
            await click('#confirm-disable-reader','确认关闭并撤销所有私人授权')
            await wait(visible('#enable-reader-demo'),'reader demo disabled again')
            assert.equal(await js('return !document.querySelector(".reader-private-demo")'),true)
            assert.deepEqual(readerDemoChanges,[true,false])
            await click('#personal-reader-toggle','个人阅读设置')
            console.log('PASS actual Vue: settings and owned demo fold without mutation; global revocation requires explicit confirmation')

            for(const [index,label] of ['原站网页登录','原生登录待适配','需 HTTPS 登录'].entries()){
              const row='.adm-src tbody tr:nth-child('+(index+1)+')'
              await wait(textIs(row,label),'login capability '+label)
              assert.equal(await js(textIs(row,'本站未验证')),true)
              await click(row+' .src-btn.accent','配置')
              await wait(textIs('.src-modal','本站未验证登录'),'unverified modal '+label)
              assert.equal(await js(textIs('.src-modal','不代表登录成功或已获得授权')),true)
              assert.equal(await js(textIs('.src-modal','请勿将个人网站会话复制到共享书源')),true)
              assert.equal(await js('return !!document.querySelector(".src-modal #src-cfg-account")&&!!document.querySelector(".src-modal #src-cfg-password")&&!!document.querySelector(".src-modal #src-cfg-token")'),true,'existing fields remain visible')
              assert.equal(await js('return !!document.querySelector(".src-modal .src-cfg-login a[target=_blank]")'),index===0)
              if(index===0)assert.equal(await js(textIs('.src-modal','已配置')),true,'stored token is not verified sign-in')
              if(index===1){
                await wait(textIs('.book-login-preview','登录表单结构预览'),'readonly preview')
                assert.equal(await js(textIs('.book-login-preview','不代表本站已登录')),true)
                assert.equal(await js(`return (()=>{const preview=document.querySelector('.book-login-preview');const controls=[...preview.querySelectorAll('input,select,button')];return controls.length===5&&controls.every(x=>x.disabled&&!x.name)&&!preview.querySelector('a,form')&&[...preview.querySelectorAll('input[type=text],input[type=password]')].every(x=>x.value==='')&&!preview.querySelector('input[type=checkbox]').checked&&preview.querySelector('select').selectedIndex===0&&preview.querySelector('button').type==='button'})()`),true,'preview controls are inert, blank, unnamed, and no links/forms')
                assert.equal(await js(textIs('.book-login-preview','选项 2')),true)
                console.log('PASS admin book login structural preview: disabled blank controls, placeholder options, no form values or external navigation')
                await click('#private-book-account-open','个人书源账号（私有）')
                await wait(visible('#private-book-login-page'),'private book clean login link')
                assert.equal(await js(`return (()=>{const a=document.querySelector('#private-book-login-page');const p=a.closest('section');return a.getAttribute('href')==='/api/reader-private/book-sessions/11/login-page'&&a.target==='_blank'&&a.rel.includes('noopener')&&a.rel.includes('noreferrer')&&!p.querySelector('input,textarea,form')})()`),true)
                assert.equal(await js(textIs('#private-book-account-status','尚未登录')),true)
                console.log('PASS real Vue private book account modal links only to a fresh clean credential document, no SPA credentials')

              }
              if(index===2)assert.equal(await js(textIs('.book-login-preview','无法预览')),true,'unsupported static preview')

              // Inspect only; never follow link or submit the form.
              await click('.src-modal button[aria-label="关闭弹窗"]')
              await wait('return !document.querySelector(".src-modal")','modal closed')
            }
          }
        })
      }
      // The final panel is settings; click every real tab in its visible scroller.
      for(const [id,heading] of settingTabs){
        await check('admin settings '+mode+' '+theme+' '+id,async()=>{
          await click('#st-tab-'+id)
          await verifySettingsTab(id,heading)
        })
      }
      await check('admin settings '+mode+' '+theme+' keyboard focus and wrapping',async()=>{
        // Establish a focus starting point, then use trusted key events.
        await js('document.querySelector("#st-tab-maintenance").focus({preventScroll:true})')
        await pressKey('\uE014');await verifySettingsTab('basic','站点基础',true)
        await pressKey('\uE012');await verifySettingsTab('maintenance','维护模式',true)
        await pressKey('\uE011');await verifySettingsTab('basic','站点基础',true)
        await pressKey('\uE010');await verifySettingsTab('maintenance','维护模式',true)
      })
    }
  }
  assert.deepEqual(unexpectedAdminWrites,[],'No configuration/cache/credential mutation may be attempted in backend visual checks')
  assert.equal(failures.length,0,failures.join('\n'))
}finally{
  if(session)await sess('',undefined,'DELETE').catch(()=>{})
  driver.kill()
  server.close()
}
