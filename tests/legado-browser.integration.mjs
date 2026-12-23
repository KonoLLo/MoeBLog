// Opt-in, existing GitHub-hosted Ubuntu runner only; no browser downloads.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createServer } from 'vite'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer as createHttpServer } from 'node:http'
import { connect as connectTcp } from 'node:net'

// Original deterministic fixtures, no external content or credentials.
const text = ('A public-domain synthetic passage for browser acceptance. ').repeat(15)
const documents = {
  '/search': '<div class="book"><a href="/book">Fixture reader</a><span>Test author</span></div>',
  '/book': '<main><h1>Fixture reader</h1><a class="toc" href="/toc">Contents</a></main>',
  '/toc': '<ul><li><a href="/chapter">Chapter one</a></li></ul>',
  '/chapter': '<article><p>'+text+'</p></article>',
}
const wav = Buffer.alloc(44+16000*2*5)
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8)
wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22)
wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34)
wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
for(let i=0;i<16000*5;i++)wav.writeInt16LE(Math.round(1000*Math.sin(2*Math.PI*440*i/16000)),44+i*2)
// Original local audio fixture assets (generated with FFmpeg, never downloaded).
// Preserve aliases by serving the same validated container bytes at distinct URLs.
const audioFixtures=[
  [
    "vorbis-ogg",
    "vorbis.ogg",
    "vorbis.ogg",
    "audio/ogg; codecs=vorbis"
  ],
  [
    "vorbis-oga",
    "vorbis.oga",
    "vorbis.ogg",
    "audio/ogg"
  ],
  [
    "opus-ogg",
    "opus.ogg",
    "opus.ogg",
    "audio/ogg; codecs=opus"
  ],
  [
    "opus-alias",
    "sample.opus",
    "opus.ogg",
    "audio/ogg; codecs=opus"
  ],
  [
    "opus-weba",
    "sample.weba",
    "opus.weba",
    "audio/webm; codecs=opus"
  ],
  [
    "aac-m4b",
    "sample.m4b",
    "aac.m4b",
    "audio/mp4; codecs=mp4a.40.2"
  ],
  [
    "aac-m4a",
    "sample.m4a",
    "aac.m4b",
    "audio/mp4"
  ],
  [
    "mp3",
    "sample.mp3",
    "tone.mp3",
    "audio/mpeg"
  ],
  [
    "aac-adts",
    "sample.aac",
    "tone.aac",
    "audio/aac"
  ],
  [
    "flac",
    "sample.flac",
    "tone.flac",
    "audio/flac"
  ]
].map(([id,path,file,mime])=>{
  const bytes=readFileSync(new URL('./fixtures/legado-audio/'+file,import.meta.url))
  assert.ok(bytes.length>0&&bytes.length<65536,'audio fixture size cap')
  return {id,path,file,mime,bytes,url:'https://media.example.org/formats/'+path}
})
const audioFixtureDigests={
  "vorbis.ogg": "89fabf40f4a4dc5231e295da5bac0182948fc8e2afaed119c43b563a6e1e8514",
  "opus.ogg": "38208cd0b2dfba8cf03aba1ca30201eab71d9394b5db1722c283f82c98360855",
  "opus.weba": "6a4f5b2f65c246e8032167918e4dcbc8f0f247402a7b0ebae419be793cb369b3",
  "aac.m4b": "5474e5bd00299ef2098be91a7ffa1def054cfb0f08a6485426bfea9dc1645871",
  "tone.mp3": "a9da28ddfa8405a281bf2407a1910c2b721fbdb32466b6d2b1a036c8a3a91ffa",
  "tone.aac": "143c158ff8b73be9aa6ce19dd9b2a15e618cafad80f3448863d936655c2cd4c2",
  "tone.flac": "75fc6b507a236b9f5b66ade8999d891274629ac8b9446c4c5ed07474de56e54f"
}
for(const f of audioFixtures)assert.equal(createHash('sha256').update(f.bytes).digest('hex'),audioFixtureDigests[f.file])
const received=[]
const uiHits=[]
const uiModes=[['text',0,'合成文字书'],['image',2,'合成图片书'],['audio',1,'合成音频书'],['volumehtml',0,'合成HTML分卷书'],['volumejson',0,'合成JSON分卷书'],['volumeonly',0,'合成仅卷目录书'],['dirhtml',0,'合成正向目录书'],['dirjson',0,'合成反向目录书']]
const sources=uiModes.map(([mode,type,title],i)=>({id:i+1,name:title+'源',source_url:'https://catalog.example.org/ui-'+mode,is_special:0,rule_json:JSON.stringify({
  bookSourceName:title+'源',bookSourceUrl:'https://catalog.example.org/ui-'+mode,bookSourceType:type,searchUrl:'https://catalog.example.org/ui-'+mode+'/search?q={{key}}&page={{page}}',
  ruleSearch:{bookList:'$.items[*]',name:mode==='text'?'<js>java.getString("class.title.-1@text",result.markup)</js>':'$.name',author:mode==='text'?'<js>java.getString("tag.p@children.1@text",result.authorMarkup)</js>':'$.author',bookUrl:'$.url'},ruleBookInfo:{name:mode==='text'?'<js>java.getString("class.title[1,0]@text",result.markup).split("\\n")[0]</js>':'$.name',author:'$.author',intro:'$.intro',tocUrl:'$.toc'},
  ruleToc:{chapterList:'$.chapters[*]',chapterName:mode==='text'?'<js>java.getStringList(".prefix@text%%.suffix@text",result.interleaveMarkup).join(" ")</js>':'$.name',chapterUrl:'$.url',isVip:'$.vip'},ruleContent:{content:mode==='text'?'<js>java.getStringList("$.left[*]%%$.right[*]",result).join("\\n")</js>':'$.content',...(mode!=='image'?{subContent:'$.note'}:{})}
})}))
// Two independent ordinary sources: HTML and JSON directory protocol.
for(const source of sources.filter(s=>/ui-volume/.test(s.source_url))){
  const rule=JSON.parse(source.rule_json)
  rule.ruleToc=source.source_url.endsWith('volumehtml')?
    {chapterList:'li',chapterName:'span@text',chapterUrl:'a@href',isVolume:'data-volume',nextTocUrl:'a.next@href'}:
    {chapterList:'$.chapters[*]',chapterName:'$.name',chapterUrl:'$.url',isVolume:'$.volume',nextTocUrl:'$.next'}
  rule.ruleContent=source.source_url.endsWith('volumehtml')?{content:'@css: .content@all',replaceRegex:'##替换标记##<img src="https://media.example.org/forbidden-all.png"><strong>替换后文字</strong>'}:{content:'$.content'}
  source.rule_json=JSON.stringify(rule)
}
const volumeReverse=sources.find(s=>s.source_url.endsWith('volumejson'))
{const rule=JSON.parse(volumeReverse.rule_json);rule.ruleToc.chapterList='-$.chapters[*]';rule.ruleToc.reverse=false;volumeReverse.rule_json=JSON.stringify(rule)}
for(const source of sources.filter(s=>/ui-dir/.test(s.source_url))){
  const rule=JSON.parse(source.rule_json)
  rule.ruleToc=source.source_url.endsWith('dirhtml')?
    {chapterList:'+@css: ul > li',chapterName:'span@text',chapterUrl:'a@href',nextTocUrl:'a.next@href',reverse:true}:
    {chapterList:'-@json: $.chapters[*]',chapterName:'$.name',chapterUrl:'$.url',nextTocUrl:'$.next',reverse:false}
  const html=source.source_url.endsWith('dirhtml')
  const fields=html?{name:'span.name@text',author:'span.author@text',bookUrl:'a@href'}:{name:'$.name',author:'$.author',bookUrl:'$.url'}
  rule.ruleSearch={bookList:html?'+@css: li.book':'-@json: $.items[*]',...fields}
  rule.ruleExplore={bookList:html?'-@css: li.book':'+@json: $.items[*]',...fields}
  rule.exploreUrl='方向分类::'+source.source_url+'/discover?page={{page}}'
  rule.ruleBookInfo.coverUrl='$.cover' // would otherwise cause automatic detail-fetch fallback
  rule.ruleContent={content:html?'.first@text%%.second@text%%.third@text':'$.first[*]%%$.second[*]%%$.third[*]'}
  source.rule_json=JSON.stringify(rule)
}
const uiConfig={site_name:'隔离阅读测试',site_slogan:'合成内容',default_hue:'345',live2d_enabled:'false',custom_code_enabled:'false',analytics_enabled:'false',music_fixed:'false',comments_enabled:'false',hitokoto_fallback_text:'本地测试',hitokoto_api:'',book_default:'-1'}
function uiDocument(url){
  const m=/^\/ui-(text|audio|image|volumehtml|volumejson|volumeonly|dirhtml|dirjson)\/(search|discover|book|toc2|toc|chapter|v1c1|v1c2|v2c1|v2c2|d1|d2|d3|protected|slow-lrc|formats\/[a-z0-9-]+)$/.exec(url.pathname)
  assert.ok(m,'unknown UI fixture address');const [,mode,part]=m,title=uiModes.find(x=>x[0]===mode)[2],prefix='/ui-'+mode+'/'
  uiHits.push([mode,part]);assert.notEqual(part,'protected','VIP chapter must not be resolved')
  if((part==='search'||part==='discover')&&mode.startsWith('dir')){
    const items=url.searchParams.get('page')==='1'?[{name:title,author:'合成作者',url:prefix+'book'},{name:title+'乙',author:'合成作者乙',url:prefix+'book-alt'},{name:'不应出现的重复书名',author:'合成作者',url:prefix+'book'},{name:'缺地址',author:'合成作者',url:''}]:[]
    if(mode==='dirhtml')return '<html><body><ul>'+items.map(row=>'<li class="book"><span class="name">'+row.name+'</span><span class="author">'+row.author+'</span>'+(row.url?'<a href="'+row.url+'">链接</a>':'')+'</li>').join('')+'</ul></body></html>'
    return {items}
  }
  if(part==='search')return {items:url.searchParams.get('page')==='1'?[{name:mode==='text'?'wrong title':title,author:mode==='text'?'wrong author':'合成作者',markup:'<p class=title>wrong</p><p class=title>'+title+'</p>',authorMarkup:'<p><b>wrong</b><b>合成作者</b></p>',url:prefix+'book'}]:[]}
  if(part==='book')return {name:mode==='text'?'wrong detail':title,markup:'<p class=title>wrong</p><p class=title>'+title+'</p>',author:'合成作者',intro:'用于浏览器验收的原创内容',toc:prefix+'toc'}
  if(mode.startsWith('dir')){
    if(part==='toc'||part==='toc2'){
      const rows=part==='toc'?[{name:'第3章 方向三',url:prefix+'d3'},{name:'第1章 方向一',url:prefix+'d1'}]:
        [{name:'第1章 方向一',url:prefix+'d1'},{name:'第2章 方向二',url:prefix+'d2'}]
      const next=part==='toc'?prefix+'toc2':''
      if(mode==='dirhtml')return '<html><body><ul>'+rows.map(r=>'<li><span>'+r.name+'</span><a href="'+r.url+'">链接</a></li>').join('')+'</ul>'+(next?'<a class="next" href="'+next+'">下一页</a>':'')+'</body></html>'
      return {chapters:rows,next}
    }
    assert.ok(/^d[123]$/.test(part),'only real chapter body')
    const first=['方向实际正文'+part.slice(1)+'，原创长篇验收文字。'.repeat(25*45),'正文交错甲二']
    const second=['正文交错乙一','正文交错乙二','不应出现的普通交错尾项']
    const third=['正文交错丙一 <i id=never-injected>纯文字</i>']
    if(mode==='dirhtml')return '<html><body>'+Object.entries({first,second,third}).flatMap(([cls,lines])=>lines.map(line=>'<p class="'+cls+'">'+line.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')+'</p>')).join('')+'</body></html>'
    return {first,second,third}
  }
  if(mode.startsWith('volume')){
    const row=(name,url,volume=false)=>({name,url,volume})
    if(mode==='volumeonly'){assert.equal(part,'toc','only volume directory may be requested');return {chapters:[row('只有卷标题','',true)]}}
    if(part==='toc'||part==='toc2'){
      const rows=mode==='volumejson'?(part==='toc'?
        [row('重复卷名','',true),row('第2章 二卷乙',prefix+'v2c2'),row('第1章 二卷甲',prefix+'v2c1'),row('普通缺URL','')]:
        [row('第1章 二卷甲',prefix+'v2c1'),row('重复卷名',prefix+'forbidden-volume',true),row('第2章 一卷乙',prefix+'v1c2'),row('第1章 一卷甲',prefix+'v1c1')]):
        (part==='toc'?[row('重复卷名','',true),row('第1章 一卷甲',prefix+'v1c1'),row('第2章 一卷乙',prefix+'v1c2'),row('普通缺URL','')]:
        [row('第2章 一卷乙',prefix+'v1c2'),row('重复卷名',prefix+'forbidden-volume',true),row('第1章 二卷甲',prefix+'v2c1'),row('第2章 二卷乙',prefix+'v2c2')])
      const next=part==='toc'?prefix+'toc2':''
      if(mode==='volumehtml')return '<html><body><ul>'+rows.map(r=>'<li data-volume="'+r.volume+'"><span>'+r.name+'</span>'+(r.url?'<a href="'+r.url+'">链接</a>':'')+'</li>').join('')+'</ul>'+(next?'<a class="next" href="'+next+'">下一页</a>':'')+'</body></html>'
      return {chapters:rows,next}
    }
    const label={v1c1:'原创一卷第一章',v1c2:'原创一卷第二章',v2c1:'原创二卷第一章',v2c2:'原创二卷第二章'}[part]
    assert.ok(label,'only actual readable chapter may be fetched')
    if(mode==='volumehtml')return '<html><body><div class="content" onclick="window.__allInjected=true"><p class="discard"><b>文字强调</b><i>文字斜体</i><br>替换标记<a href="https://media.example.org/forbidden-all">链接文字</a> &lt;原始字面量&gt;</p><script>window.__allInjected=true;不应出现的脚本</script><img src="https://media.example.org/forbidden-all.png" onerror="window.__allInjected=true"><iframe src="https://media.example.org/forbidden-all"></iframe><div hidden>不应出现的隐藏内容</div>'+('<p>'+label+'，测试正文。'.repeat(24)+'</p>').repeat(55)+'</div></body></html>'
    return {content:(label+'，测试正文。'.repeat(24)+'\n').repeat(55)}
  }
  if(part==='toc')return {chapters:[{name:mode==='text'?'wrong chapter':'第1章 '+title,markup:'<p>wrong</p><p>第1章 '+title+'</p>',interleaveMarkup:'<p class=prefix>第1章</p><p class=suffix>'+title+'</p><p class=suffix>不应出现的目录尾项</p>',url:prefix+'chapter',vip:false},...(mode==='text'?[]:[{name:'第2章 会员禁用测试',url:prefix+'protected',vip:true}]),...(mode==='audio'?[...audioFixtures.map((f,i)=>({name:'第'+(i+3)+'章 '+f.id,url:prefix+'formats/'+f.id,vip:false})),{name:'缓慢歌词取消测试',url:prefix+'slow-lrc',vip:false}]:[])]}
  if(part==='slow-lrc')return {content:'https://media.example.org/ui.wav',note:'[00:00.00]不得延迟回填歌词'}
  if(part.startsWith('formats/')){
    assert.equal(mode,'audio')
    const f=audioFixtures.find(f=>f.id===part.slice(8))
    assert.ok(f,'unknown audio format fixture')
    return {content:f.url}
  }
  if(mode==='text')return {content:'错误旧正文',left:['这是合成章节正文，用于实际阅读器验收。'.repeat(30),'交错正文第二行甲'],right:['交错正文第一行乙','交错正文第二行乙','不应出现的正文尾项'],note:['这是首次响应的合成副文','副文 & 原创说明']}
  return {content:mode==='image'?JSON.stringify(['https://media.example.org/ui.png']):'https://media.example.org/ui.wav',...(mode==='audio'?{note:'[00:00.00]原创歌词开场\n[00:01.00]原创歌词中段\n[00:03.00]原创歌词尾段'}:{})}
}
const uiMedia=[]
const fail=[]
const fixture = {
  name:'isolated-reader-fixtures',
  configureServer(server) {
    server.middlewares.use((req,res,next)=>{
      const u=new URL(req.url,'http://127.0.0.1')
      const send=(body,type,status=200)=>{res.writeHead(status,{'content-type':type,'cache-control':'no-store'});res.end(body)}
      if(u.pathname==='/__browser_acceptance')return send('<!doctype html><meta charset="utf-8"><title>Reader acceptance</title><body></body>','text/html')
      const apiFixture={'/api/site-config':uiConfig,'/api/auth/me':{admin:false},'/api/read/sources':{sources},'/api/read/source-levels':{sources:sources.map(({id,is_special})=>({id,is_special}))},'/api/cover-list':{covers:[]}}
      if(Object.hasOwn(apiFixture,u.pathname))return send(JSON.stringify(apiFixture[u.pathname]),'application/json')
      if(u.pathname==='/api/read/sign'&&req.method==='POST'){
        let body='';req.on('data',x=>body+=x);req.on('end',()=>{
          try{
            const b=JSON.parse(body);assert.equal(new URL(b.base).origin,'https://catalog.example.org')
            assert.match(b.sourceKey,/^https:\/\/catalog\.example\.org(?:\/ui-(text|audio|image|volumehtml|volumejson|volumeonly|dirhtml|dirjson))?$/);send('{"key":"fixture","ttl":600}','application/json')
          }catch{fail.push('invalid sign request');send('denied','text/plain',403)}
        });return
      }
      if(u.pathname==='/proxy/fetch'){
        try{
          const url=new URL(u.searchParams.get('u'));assert.equal(url.origin,'https://catalog.example.org')
          assert.equal(u.searchParams.get('k'),'fixture');assert.equal(req.method,'GET')
          if(url.pathname.startsWith('/ui-')){
            const data=uiDocument(url),body=typeof data==='string'?data:JSON.stringify(data);if(url.pathname==='/ui-audio/slow-lrc'){setTimeout(()=>{if(!res.destroyed)send(body,'application/json; charset=utf-8')},1500);return}
            return send(body,typeof data==='string'?'text/html; charset=utf-8':'application/json; charset=utf-8')
          }
          assert.ok(Object.hasOwn(documents,url.pathname));received.push(url.pathname)
          return send(documents[url.pathname],'text/html; charset=utf-8')
        }catch{fail.push('invalid proxy request');return send('denied','text/plain',403)}
      }
      if(u.pathname==='/__sample.wav')return send(wav,'audio/wav')
      if(u.pathname.startsWith('/api/')||u.pathname.startsWith('/proxy/')){fail.push('unexpected API');return send('denied','text/plain',403)}
      // Vite modules and the actual static book-source sandbox.
      next()
    })
  },
}
const version = execFileSync('google-chrome',['--version'],{encoding:'utf8'}).trim()
const driverVersion=execFileSync('chromedriver',['--version'],{encoding:'utf8'}).trim()
console.log(version,driverVersion)
const vite=await createServer({plugins:[fixture],server:{host:'127.0.0.1',port:4176,strictPort:true,hmr:false}})
let driver,session,cdpSocket
const wd=async(path,method='GET',body)=>{
  const response=await fetch('http://127.0.0.1:9515'+path,{method,headers:{'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(90000)})
  const result=await response.json()
  if(!response.ok||result.value?.error)throw Error('ChromeDriver '+path+': '+JSON.stringify(result.value))
  return result.value
}
try {
  await vite.listen()
  driver=spawn('chromedriver',['--port=9515'],{stdio:'inherit'})
  let ready=false
  for(let i=0;i<80;i++){
    try{if((await wd('/status')).ready){ready=true;break}}catch{}
    await delay(100)
  }
  assert.ok(ready,'preinstalled ChromeDriver did not start')
  const created=await wd('/session','POST',{capabilities:{alwaysMatch:{
    browserName:'chrome','goog:chromeOptions':{args:['--headless=new','--disable-dev-shm-usage','--disable-background-networking','--disable-sync','--no-first-run','--no-default-browser-check','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']}
  }}})
  session='/session/'+created.sessionId
  const debuggerAddress=created.capabilities['goog:chromeOptions'].debuggerAddress
  assert.match(debuggerAddress,/^localhost:\d+$|^127\.0\.0\.1:\d+$/)
  const pages=await fetch('http://'+debuggerAddress+'/json/list').then(r=>r.json())
  const target=pages.find(p=>p.type==='page');assert.ok(target)
  cdpSocket=new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((ok,bad)=>{cdpSocket.addEventListener('open',ok,{once:true});cdpSocket.addEventListener('error',bad,{once:true})})
  let cdpSeq=0;const pending=new Map()
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{const id=++cdpSeq;pending.set(id,{resolve,reject});cdpSocket.send(JSON.stringify({id,method,params}))})
  // A tiny original 1x1 PNG. Serve media to Chrome's real network stack (CDP interception),
  // not a replacement of HTMLMediaElement/image/fetch. No requests leave this runner.
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNYxcAAAAICAKtef57WAAAAAElFTkSuQmCC','base64')
  cdpSocket.addEventListener('message',async event=>{
    const msg=JSON.parse(event.data)
    if(msg.id){const p=pending.get(msg.id);pending.delete(msg.id);if(p)(msg.error?p.reject(msg.error):p.resolve(msg.result));return}
    if(msg.method!=='Fetch.requestPaused')return
    const {request,requestId}=msg.params
    try{
      const isImage=request.url==='https://media.example.org/ui.png',isAudio=request.url==='https://media.example.org/ui.wav'
      const format=audioFixtures.find(f=>f.url===request.url)
      if((!isImage&&!isAudio&&!format)||request.method!=='GET')throw Error('unexpected intercepted resource')
      assert.ok(!Object.keys(request.headers).some(k=>/^(cookie|authorization)$/i.test(k)))
      if(isImage)assert.ok(!Object.keys(request.headers).some(k=>/^referer$/i.test(k)))
      uiMedia.push(request.url)
      const bytes=isImage?png:format?format.bytes:wav
      const mime=isImage?'image/png':format?format.mime:'audio/wav'
      const headers=[{name:'Content-Type',value:mime},{name:'Access-Control-Allow-Origin',value:'*'},{name:'Cache-Control',value:'no-store'}]
      let body=bytes,responseCode=200
      if(format||isAudio){
        headers.push({name:'Accept-Ranges',value:'bytes'})
        const range=Object.entries(request.headers).find(([name])=>/^range$/i.test(name))?.[1]
        if(range){
          const match=/^bytes=(\d*)-(\d*)$/.exec(range)
          let start,end
          if(match){
            if(match[1]){
              start=Number(match[1]);end=match[2]?Math.min(Number(match[2]),bytes.length-1):bytes.length-1
            }else if(match[2]){
              const n=Number(match[2]);start=Math.max(0,bytes.length-n);end=bytes.length-1
            }
          }
          if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>end||start>=bytes.length){
            responseCode=416;body=Buffer.alloc(0);headers.push({name:'Content-Range',value:'bytes */'+bytes.length})
          }else{
            responseCode=206;body=bytes.subarray(start,end+1);headers.push({name:'Content-Range',value:'bytes '+start+'-'+end+'/'+bytes.length})
          }
        }
      }
      headers.push({name:'Content-Length',value:String(body.length)})
      await cdp('Fetch.fulfillRequest',{requestId,responseCode,responseHeaders:headers,body:body.toString('base64')})
    }catch(error){fail.push(String(error));await cdp('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'}).catch(()=>{})}
  })
  await cdp('Fetch.enable',{patterns:[{urlPattern:'https://media.example.org/*',requestStage:'Request'}]})
  // Unreachable local proxy + DNS denial prevent accidental external requests.
  await wd(session+'/timeouts','POST',{script:60000,pageLoad:30000})
  await wd(session+'/url','POST',{url:'http://127.0.0.1:4176/__browser_acceptance'})
  const result=await wd(session+'/execute/async','POST',{args:[],script:`
    const done=arguments[arguments.length-1];
    (async()=>{
      const ck=(value,label)=>{if(!value)throw Error(label)}
      const book=await import('/src/lib/bookSource.ts');
      const {evalBookSourceJs}=await import('/src/lib/bookSourceSandbox.ts');
      const {fetchPublicBookImage}=await import('/src/lib/publicBookImage.ts');
      const html='<div><a href="/a"><b>Native bridge</b></a></div>';
      const js=await evalBookSourceJs('JSON.stringify([java.getString("a b@text"),java.getString("@xpath://a/@href",null,true)])',html,'https://catalog.example.org/');
      ck(JSON.stringify(JSON.parse(js))===JSON.stringify(['Native bridge','https://catalog.example.org/a']),'native CSS/XPath/JS bridge');
      const ix='<section><p class=title>A</p><p class=title>B</p></section><section><p class=title>C</p><p class=title>D</p></section>';
      const selected=await evalBookSourceJs('JSON.stringify([java.getStringList("class.title[2,0,2,99]@text"),java.getStringList("tag.section@children.-1@text"),java.getStringList("class.title!1@text"),java.getElement("class.title.-1").text()])',ix,'https://catalog.example.org/');
      ck(JSON.stringify(JSON.parse(selected))===JSON.stringify([['C','A'],['B','D'],['A','C','D'],'D']),'native indexed selector bridge');
      const zig='<p class="left">甲</p><p class="left">乙</p><p class="right">一</p><p class="right">二</p><p class="right">尾</p><p class="third">末</p>';
      const interleaved=await evalBookSourceJs('JSON.stringify([java.getStringList(".left@text%%.right@text%%.third@text"),java.getElements(".missing%%.left").size(),java.getStringList(".missing@text%%.left@text")])',zig,'https://catalog.example.org/');
      ck(JSON.stringify(JSON.parse(interleaved))===JSON.stringify([['甲','一','末','乙','二'],0,['甲','乙']]),'native CSS interleave and empty column semantics');
      const jsonInterleave=await evalBookSourceJs('JSON.stringify(java.getStringList("$.empty[*]%%$.left[*]%%$.right[*]"))',JSON.stringify({empty:[],left:['甲','乙'],right:['一','二','尾']}),'https://catalog.example.org/');
      ck(JSON.stringify(JSON.parse(jsonInterleave))===JSON.stringify(['甲','一','乙','二']),'native JSON interleave semantics');

      const source={bookSourceUrl:'https://catalog.example.org',bookSourceType:0,
       searchUrl:'https://catalog.example.org/search?q={{key}}',
       ruleSearch:{bookList:'.book',name:'<js>java.getString("a@text")</js>',author:'span@text',bookUrl:'a@href'},
       ruleBookInfo:{name:'h1@text',tocUrl:'.toc@href'},
       ruleToc:{chapterList:'li',chapterName:'a@text',chapterUrl:'a@href'},
       ruleContent:{content:'article@html'}};
      const books=await book.search(source,'fixture');ck(books.length===1&&books[0].name==='Fixture reader','search result');
      const info=await book.bookInfo(source,books[0].url);ck(info.name==='Fixture reader','book detail');
      const chapters=await book.toc(source,books[0].url,info.tocUrl);ck(chapters.length===1&&chapters[0].name==='Chapter one','TOC');
      const body=await book.chapterContent(source,chapters[0]);ck(body.includes('synthetic passage'),'text chapter body');
      const audio=await book.chapterMediaResource({bookSourceUrl:'https://catalog.example.org',bookSourceType:1},{name:'Sample',url:'https://media.example.org/sample.wav',mediaKind:'audio'});
      ck(audio.url==='https://media.example.org/sample.wav','public audio resolver');
      // Substitute only our own locally generated WAV; verify the browser actually plays.
      const el=new Audio('/__sample.wav');el.id='fixture-audio';el.muted=true;document.body.append(el);
      const button=document.createElement('button');button.id='fixture-play';button.textContent='Play fixture';document.body.append(button);
      button.addEventListener('click',()=>{el.play().then(()=>button.dataset.play='ok',error=>button.dataset.play=String(error))},{once:true});
      const image=await book.chapterImageResources({bookSourceUrl:'https://catalog.example.org',bookSourceType:2},{name:'Sample image',url:'https://media.example.org/sample.png',mediaKind:'image'});
      ck(image.urls.length===1&&image.urls[0]==='https://media.example.org/sample.png','public image resolver');
      const canvas=document.createElement('canvas');canvas.width=2;canvas.height=3;canvas.getContext('2d').fillRect(0,0,2,3);
      const png=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      let fetched=false;
      const verified=await fetchPublicBookImage(image.urls[0],undefined,async(url,init)=>{
        ck(url===image.urls[0]&&init.credentials==='omit'&&init.redirect==='error'&&init.referrerPolicy==='no-referrer','anonymous image request');
        fetched=true;return new Response(png,{headers:{'content-type':'image/png'}});
      });
      const img=new Image();const blob=URL.createObjectURL(verified);
      try{img.src=blob;document.body.append(img);await img.decode();ck(fetched&&img.naturalWidth===2&&img.naturalHeight===3,'actual PNG browser decode');}
      finally{URL.revokeObjectURL(blob)}
      return {checks:['CSS, XPath and sandbox JS','search/detail/TOC/text','public audio resolver','image resolver/byte guard plus PNG browser decode']};
    })().then(value=>done({value}),error=>done({error:String(error.stack||error)}));
  `})
  assert.ok(!result.error,result.error)
  const element=await wd(session+'/element','POST',{using:'css selector',value:'#fixture-play'})
  await wd(session+'/element/'+element['element-6066-11e4-a52e-4f735466cecf']+'/click','POST',{})
  const playback=await wd(session+'/execute/async','POST',{args:[],script:`
    const done=arguments[arguments.length-1],el=document.getElementById('fixture-audio'),button=document.getElementById('fixture-play');
    const end=Date.now()+5000;
    (function check(){
      if(button.dataset.play&&button.dataset.play!=='ok')return done({error:button.dataset.play});
      if(el.currentTime>0&&el.readyState>=2&&el.duration>0){const t=el.currentTime;el.pause();return done({time:t,duration:el.duration})}
      if(Date.now()>end)return done({error:'WAV did not decode/play after user click'});
      setTimeout(check,50)
    })();
  `})
  assert.ok(playback.time>0,JSON.stringify(playback))
  result.value.checks.push('WAV browser playback after real WebDriver click')
  result.value.playback=playback
  // Actual Vue app (desktop viewport) with no production config; all clicks are
  // WebDriver user gestures and use the real discovery/TOC/reader/player UI.
  await cdp('Page.addScriptToEvaluateOnNewDocument',{source:"if(location.origin==='http://127.0.0.1:4176'&&!localStorage.getItem('moehub_prefs'))localStorage.setItem('moehub_prefs',JSON.stringify({wallpaper:'solid',petals:false,decor:false,carousel:false,wave:false,glass:false,dark:false}))"})
  await wd(session+'/window/rect','POST',{width:1440,height:900})
  const js=(script,args=[])=>wd(session+'/execute/sync','POST',{script,args})
  const wait=async(script,label,args=[])=>{
    for(let i=0;i<120;i++){if(await js(script,args))return;await delay(100)}
    throw Error('UI timeout: '+label+'; page='+String(await js('return document.body.innerText.slice(0,1200)')))
  }
  const selector=async(sel,match='')=>{
    const el=await js('return Array.from(document.querySelectorAll(arguments[0])).find(e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height&&(!arguments[1]||e.textContent.includes(arguments[1])))||null',[sel,match])
    assert.ok(el,'missing visible UI element '+sel+' '+match);return el['element-6066-11e4-a52e-4f735466cecf']
  }
  const click=async(sel,match='')=>{
    const id=await selector(sel,match)
    const element={'element-6066-11e4-a52e-4f735466cecf':id}
    await js('arguments[0].scrollIntoView({block:"center",behavior:"instant"})',[element])
    await wait('const e=arguments[0],r=e.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return !!h&&(e===h||e.contains(h))','clickable '+sel+' '+match,[element])
    console.log('UI click',sel,match)
    await wd(session+'/element/'+id+'/click','POST',{})
  }
  const openBook=async(title,volumeOnly=false)=>{
    await wd(session+'/url','POST',{url:'http://127.0.0.1:4176/read/'})
    await wait('return !!document.querySelector(".discovery .sel-btn")','discovery loaded')
    await click('.discovery .sel-btn')
    await wait('return !!document.querySelector("[role=option]")','source menu')
    await click('[role=option]',title+'源')
    const field=await selector('.searchbar input')
    await wd(session+'/element/'+field+'/value','POST',{text:title})
    await click('.searchbar button[type=submit]')
    await wait('return [...document.querySelectorAll(".book-results .mcard")].some(e=>e.textContent.includes(arguments[0]))','search '+title,[title])
    if(title==='合成文字书')assert.equal(await js('return [...document.querySelectorAll(".book-results .mcard")].some(e=>e.textContent.includes("合成作者"))'),true,'indexed author in actual card')
    if(title==='合成正向目录书'||title==='合成反向目录书'){
      const mode=title==='合成正向目录书'?'dirhtml':'dirjson'
      await delay(150)
      assert.equal(uiHits.filter(([m,p])=>m===mode&&p==='book').length,0,'signed search must not auto-fetch detail for missing cover')
      const expected=title==='合成正向目录书'?[title,title+'乙']:[title+'乙',title]
      assert.deepEqual(await js('return [...document.querySelectorAll(".book-results .mcard .mname")].map(e=>e.textContent.trim())'),expected,'actual signed search order and dedup')
      console.log('PASS Legado actual Vue signed static search bookList '+title)
    }
    await click(title==='合成反向目录书'?'.book-results .mcard:nth-child(2)':'.book-results .mcard',title)
    await wait('return document.querySelector(".book-detail h1")?.textContent.includes(arguments[0])&&!!document.querySelector(arguments[1])','TOC '+title,[title,volumeOnly?'.toc-list h3[data-volume]':'.toc-list button'])
  }
  await openBook('合成文字书')
  assert.equal(await js('return [...document.querySelectorAll(".toc-list button")].some(e=>e.textContent.includes("第1章 合成文字书"))&&!document.querySelector(".toc-list").textContent.includes("不应出现的目录尾项")'),true,'actual interleaved directory title')
  await click('.toc-list button','第1章')
  await wait('return document.querySelector(".b-reader .prose")?.textContent.includes("这是合成章节正文")','actual text render')
  assert.equal(await js('const t=document.querySelector(".b-reader .prose").textContent;return t.indexOf("这是合成章节正文")<t.indexOf("交错正文第一行乙")&&t.indexOf("交错正文第一行乙")<t.indexOf("交错正文第二行甲")&&t.indexOf("交错正文第二行甲")<t.indexOf("交错正文第二行乙")&&!t.includes("不应出现的正文尾项")&&!t.includes("错误旧正文")'),true,'actual interleaved chapter text and first-column anchor')
  console.log('PASS Legado JS pure %% interleave on actual Vue directory and chapter text')
  assert.equal(await js('const t=document.querySelector(".b-reader .prose").textContent;return t.indexOf("交错正文第二行乙")<t.indexOf("这是首次响应的合成副文")&&t.indexOf("这是首次响应的合成副文")<t.indexOf("副文 & 原创说明")&&t.split("这是首次响应的合成副文").length===2'),true,'text supplement appended once to actual reader')
  assert.equal(uiHits.filter(([mode,part])=>mode==='text'&&part==='chapter').length,1,'supplement must not add a chapter request')
  console.log('PASS Legado text-only local subContent appended once on actual Vue reader with no additional fetch')

  await click('.rd-back');await wait('return !!document.querySelector(".toc-list button")','back to directory')
  for(const [mode,title,expected] of [['dirhtml','合成正向目录书',['合成正向目录书乙','合成正向目录书']],['dirjson','合成反向目录书',['合成反向目录书','合成反向目录书乙']]]){
    await wd(session+'/url','POST',{url:'http://127.0.0.1:4176/read/'})
    await wait('return !!document.querySelector(".discovery .sel-btn")','signed discovery setup')
    await click('.discovery .sel-btn');await wait('return !!document.querySelector("[role=option]")','signed discovery menu')
    await click('[role=option]',title+'源')
    await wait('return [...document.querySelectorAll(".discovery .ed-heading")].some(e=>e.textContent.includes("方向分类")&&e.textContent.includes(arguments[0]))','signed discovery preview',[title])
    await click('.discovery .d-nav button','分类')
    await wait('return document.querySelectorAll(".mcard .mname").length===2','signed category rendered')
    assert.deepEqual(await js('return [...document.querySelectorAll(".mcard .mname")].map(e=>e.textContent.trim())'),expected,'actual signed category order and dedup')
    assert.ok(uiHits.some(([m,part])=>m===mode&&part==='discover'))
    await delay(150)
    assert.equal(uiHits.filter(([m,p])=>m===mode&&p==='book').length,0,'signed category must not auto-fetch detail for missing cover')
    console.log('PASS Legado actual Vue signed static discovery bookList '+mode)
  }
  for(const [mode,title,order,bodyPart] of [
    ['dirhtml','合成正向目录书',['第3章 方向三','第1章 方向一','第2章 方向二'],'d3'],
    ['dirjson','合成反向目录书',['第2章 方向二','第1章 方向一','第3章 方向三'],'d2']
  ]){
    const start=uiHits.length
    await openBook(title)
    await wait('return document.querySelectorAll(".toc-list button").length===3','signed prefix pagination deduplicated')
    assert.deepEqual(await js('return [...document.querySelectorAll(".toc-list button")].map(e=>e.textContent.trim())'),order,'explicit source direction wins numeric sort and legacy reverse')
    await click('.toc-list button',order[0])
    await wait('return document.querySelector(".b-reader .prose")?.textContent.includes(arguments[0])','actual directed chapter body',['方向实际正文'+bodyPart.slice(1)])
    assert.equal(await js('const t=document.querySelector(".b-reader .prose").textContent;const words=["方向实际正文","正文交错乙一","正文交错丙一","正文交错甲二","正文交错乙二"];return words.every((word,i)=>t.includes(word)&&(!i||t.indexOf(words[i-1])<t.indexOf(word)))&&!t.includes("不应出现的普通交错尾项")&&t.includes("<i id=never-injected>纯文字</i>")&&!document.querySelector(".b-reader .prose #never-injected")'),true,'actual static text interleave order, anchor and literal markup')
    console.log('PASS Legado '+mode+' static ordinary main text %% interleave with first-column anchor')
    const hits=uiHits.slice(start).filter(([m])=>m===mode).map(([,p])=>p)
    for(const part of ['toc','toc2',bodyPart])assert.equal(hits.filter(p=>p===part).length,1,'existing request count '+mode+' '+part)
    await click('.rd-back')
    await wait('return !!document.querySelector(".toc-list button")','directed chapter return')
    console.log('PASS Legado '+mode+' original signed static directory prefix, explicit order, pagination dedup and actual chapter content')
  }
  for(const [mode,title] of [['volumehtml','合成HTML分卷书'],['volumejson','合成JSON分卷书']]){
    const start=uiHits.length
    await openBook(title)
    await wait('return document.querySelectorAll(".toc-list [data-toc-row]").length===6','actual paginated volume directory')
    const expected=['重复卷名','第1章 一卷甲','第2章 一卷乙','重复卷名','第1章 二卷甲','第2章 二卷乙']
    assert.deepEqual(await js('return [...document.querySelectorAll(".toc-list [data-toc-row]")].map(e=>e.textContent.trim())'),expected)
    assert.equal(await js('return document.querySelectorAll(".toc-list h3[data-volume]").length===2&&document.querySelectorAll(".toc-list button[data-volume],.toc-list a[data-volume]").length===0&&!document.querySelector(".toc-list").textContent.includes("普通缺URL")'),true,'headings are noninteractive, ordinary missing URL rejected')
    await click('.toc-list button','一卷乙')
    await wait('return document.querySelector(".b-reader .prose")?.textContent.includes("原创一卷第二章")','read actual first volume chapter')
    if(mode==='volumehtml'){
      assert.equal(await js('const p=document.querySelector(".b-reader .prose");return p.querySelectorAll("p").length===56&&p.querySelector("strong")?.textContent==="文字强调"&&p.querySelector("em")?.textContent==="文字斜体"&&!!p.querySelector("br")&&p.textContent.includes("替换后文字链接文字 <原始字面量>")&&!p.textContent.includes("不应出现")&&!p.querySelector("img,a,iframe,script,[onclick],[src],[href],[class]")&&!window.__allInjected'),true,'actual @all text-only layout and resource rejection')
      assert.equal(uiMedia.filter(u=>u.includes("forbidden-all")).length,0,'text @all must not request resources')
      assert.deepEqual(fail,[],'no blocked resource requests from text @all')
      assert.equal(uiHits.filter(([m,p])=>m===mode&&p==='v1c2').length,1,'existing text chapter requested once')
      console.log('PASS Legado actual Vue static @all text layout, literal markup, no active tags or additional requests')
    }
    await click('.rd-action','目录')
    await wait('return document.querySelectorAll(".b-toc-list h4[data-volume]").length===2&&document.querySelectorAll(".b-toc-list [data-volume] button,.b-toc-list button[data-volume]").length===0','noninteractive volume headings in reader drawer')
    await click('.rd-drawer-close')
    await js('window.scrollTo({top:document.documentElement.scrollHeight,behavior:"instant"})')
    for(let i=0;i<30&&!uiHits.some(([m,p])=>m===mode&&p==='v2c1');i++)await delay(100)
    assert.equal(uiHits.filter(([m,p])=>m===mode&&p==='v2c1').length,1,'prefetch selects next real chapter across volume')
    await click('.rd-action','下一章')
    await wait('return document.querySelector(".b-reader .prose")?.textContent.includes("原创二卷第一章")','next crosses volume')
    await click('.rd-action','上一章')
    await wait('return document.querySelector(".b-reader .prose")?.textContent.includes("原创一卷第二章")','previous crosses volume')
    await wait('return Object.values(JSON.parse(localStorage.getItem("moehub_book_progress")||"{}")).some(x=>x.bookUrl.includes(arguments[0])&&x.chapterUrl?.endsWith("/v1c2"))','actual chapter progress recorded',[mode])
    const rec=await js('return Object.values(JSON.parse(localStorage.getItem("moehub_book_progress")||"{}")).find(x=>x.bookUrl.includes(arguments[0]))',[mode])
    assert.ok(rec?.chapterUrl?.endsWith('/v1c2')&&!rec.chapter.includes('重复卷名'),'only actual chapter is recorded')
    await click('.rd-back')
    await wait('return !!document.querySelector(".toc-list button")','volume reader back')
    await click('.book-actions button','继续阅读')
    await wait('return document.querySelector(".b-reader .prose")?.textContent.includes("原创一卷第二章")','resume actual chapter, never a volume')
    await click('.rd-back')
    await wait('return !!document.querySelector(".toc-list button")','resumed volume reader back')
    // Existing next-chapter prefetch can also prepare v2c2, but no chapter is fetched twice.
    const hits=uiHits.slice(start).filter(([m])=>m===mode).map(([,p])=>p)
    for(const part of ['toc','toc2','v1c2','v2c1'])assert.equal(hits.filter(p=>p===part).length,1,mode+' '+part)
    assert.equal(hits.filter(p=>p==='v1c1'||p==='forbidden-volume').length,0)
    assert.ok(hits.filter(p=>p==='v2c2').length<=1)
    console.log('PASS Legado '+mode+' volume headings preserved through pagination, same name/reset numbers, inert directory/drawer, prefetch/next/prev across groups, no volume request')
  }
  await openBook('合成仅卷目录书',true)
  assert.equal(await js('return document.querySelectorAll(".toc-list h3[data-volume]").length===1&&!document.querySelector(".toc-list button,.book-actions button")&&document.querySelector(".book-detail").textContent.includes("没有可阅读章节")'),true,'volume-only source cannot initiate reading')
  const onlyHits=uiHits.filter(([m])=>m==='volumeonly').map(([,p])=>p)
  assert.deepEqual(onlyHits.filter(p=>p!=='search'),['book','toc'],'only-volume directory must not fetch any chapter')
  assert.ok(onlyHits.filter(p=>p==='search').length>=1&&onlyHits.filter(p=>p==='search').length<=2,'ordinary search pagination stays bounded')
  console.log('PASS only-volume actual Vue directory shows no reading action and no chapter request')
  await openBook('合成图片书')
  assert.equal(await js('return [...document.querySelectorAll(".toc-list button")].find(e=>e.textContent.includes("会员禁用"))?.disabled'),true)
  await click('.toc-list button','第1章')
  await wait('return [...document.querySelectorAll(".b-reader img")].some(i=>i.complete&&i.naturalWidth===1&&i.naturalHeight===1&&i.src.startsWith("blob:"))','actual image reader decode')
  await click('.rd-back');await wait('return !!document.querySelector(".toc-list button")','image reader back')
  await openBook('合成音频书')
  assert.equal(await js('return [...document.querySelectorAll(".toc-list button")].find(e=>e.textContent.includes("会员禁用"))?.disabled'),true)
  await click('.toc-list button','第1章')
  await wait('return !!document.querySelector(".dock .info")&&document.querySelector(".dock .info").textContent.includes("合成音频书")','audio queue selected')
  // Observe the actual audio instance. During URL resolution the spinner is
  // deliberately actionable/cancellable, so do not click a stale Pause/Play label.
  const playerObserver=await wd(session+'/execute/async','POST',{args:[],script:`
    const done=arguments[arguments.length-1];import('/src/music/player.ts').then(p=>{window.__fixturePlayer=p;done(true)},e=>done({error:String(e)}))
  `})
  assert.equal(playerObserver,true)
  await wait('const p=window.__fixturePlayer;return !p.resolving.value&&p.audio.value.readyState>=2&&p.audio.value.currentSrc.includes("ui.wav")','audio media resolved')
  if(await js('return window.__fixturePlayer.audio.value.paused')){
    await wait('return !!document.querySelector(".dock button[aria-label=播放]")&&!document.querySelector(".dock button[aria-label=播放] .animate-spin")','play ready')
    await click('.dock button[aria-label=播放]')
  }
  await wait('const a=window.__fixturePlayer.audio.value;return !a.paused&&a.currentTime>0.1&&!!document.querySelector(".dock button[aria-label=暂停]")&&parseFloat(document.querySelector(".dock > i")?.style.width||"0")>0','actual dock audio playing/progress')
  await click('.dock .info')
  await wait('return [...document.querySelectorAll("dialog[open] .pane button.text-primary")].some(e=>e.textContent.includes("原创歌词中段"))','timed playback highlight')
  await click('dialog[open] button[aria-label=收起]')
  await click('.dock button[aria-label=暂停]')
  await wait('return window.__fixturePlayer.audio.value.paused','actual dock paused')
  await click('.dock .info')
  await wait('return [...document.querySelectorAll("dialog[open] button")].some(e=>e.textContent.includes("原创歌词开场"))','local lyrics rendered')
  await click('dialog[open] .pane button','原创歌词中段')
  await wait('const p=window.__fixturePlayer;return Math.abs(p.audio.value.currentTime-1)<0.1&&[...document.querySelectorAll("dialog[open] .pane button.text-primary")].some(e=>e.textContent.includes("原创歌词中段"))','lyric seek and highlight')
  await click('dialog[open] button[aria-label=收起]')
  assert.equal(uiHits.filter(([mode,part])=>mode==='audio'&&part==='chapter').length,1,'lyrics must not request chapter again')
  console.log('PASS Legado local timed LRC on actual Vue dock, seek/highlight, one chapter request')
  const audioFormatResults=[]
  // Each format must use the real TOC user gesture, exact HTTPS resource and
  // actual playback state. A format failing and skipping to another cannot pass.
  for(const f of audioFixtures){
    console.log('AUDIO FORMAT CHECK '+JSON.stringify({id:f.id,mime:f.mime,canPlayType:await js('return new Audio().canPlayType(arguments[0])',[f.mime])}))
    await click('.toc-list button',f.id)
    await wait('const p=window.__fixturePlayer,a=p.audio.value;return !p.resolving.value&&a.readyState>=2&&a.currentSrc===arguments[0]','resolved '+f.id,[f.url])
    assert.equal(await js('return window.__fixturePlayer.lrc.value.length'),0,'previous chapter lyrics cleared')
    const capability=await js('const a=window.__fixturePlayer.audio.value;return {canPlayType:a.canPlayType(arguments[0]),duration:a.duration,src:a.currentSrc,paused:a.paused}',[f.mime])
    assert.ok(capability.duration>3.5&&capability.duration<5,'unexpected duration '+f.id+' '+JSON.stringify(capability))
    if(capability.paused){
      await wait('return !!document.querySelector(".dock button[aria-label=播放]")&&!document.querySelector(".dock button[aria-label=播放] .animate-spin")','play ready '+f.id)
      await click('.dock button[aria-label=播放]')
    }
    const start=await js('return window.__fixturePlayer.audio.value.currentTime')
    await wait('const a=window.__fixturePlayer.audio.value;return a.currentSrc===arguments[0]&&!a.paused&&a.currentTime>arguments[1]+0.12&&!!document.querySelector(".dock button[aria-label=暂停]")&&parseFloat(document.querySelector(".dock > i")?.style.width||"0")>0','actual playing progress '+f.id,[f.url,start])
    const playing=await js('const a=window.__fixturePlayer.audio.value;return {time:a.currentTime,duration:a.duration,progress:parseFloat(document.querySelector(".dock > i")?.style.width||"0")}')
    await click('.dock button[aria-label=暂停]')
    await wait('const a=window.__fixturePlayer.audio.value;return a.currentSrc===arguments[0]&&a.paused','actual paused '+f.id,[f.url])
    const pausedTime=await js('return window.__fixturePlayer.audio.value.currentTime')
    await delay(180)
    assert.ok(await js('const a=window.__fixturePlayer.audio.value;return a.paused&&a.currentSrc===arguments[0]&&Math.abs(a.currentTime-arguments[1])<0.05',[f.url,pausedTime]),'pause did not stop progress '+f.id)
    assert.ok(uiMedia.includes(f.url),'missing fixture byte delivery '+f.id)
    audioFormatResults.push({id:f.id,path:f.path,mime:f.mime,canPlayType:capability.canPlayType,...playing,paused:true})
    console.log('AUDIO FORMAT PASS '+JSON.stringify(audioFormatResults.at(-1)))
  }
  assert.equal(audioFormatResults.length,audioFixtures.length)
  await click('.toc-list button','缓慢歌词取消测试')
  await wait('return window.__fixturePlayer.resolving.value','slow lyric chapter pending')
  for(let i=0;i<30&&!uiHits.some(([mode,part])=>mode==='audio'&&part==='slow-lrc');i++)await delay(25)
  assert.ok(uiHits.some(([mode,part])=>mode==='audio'&&part==='slow-lrc'),'slow fixture actually requested before cancellation')
  await click('.dock button[aria-label=关闭播放器]')
  await delay(1800)
  assert.equal(await js('const p=window.__fixturePlayer;return p.lrc.value.length===0&&p.lrcIdx.value===-1&&!p.active.value'),true,'closing clears lyrics and no late refill')
  assert.equal(uiHits.filter(([mode,part])=>mode==='audio'&&part==='slow-lrc').length,1,'one canceled chapter response')
  console.log('PASS local LRC canceled during actual Vue pending chapter, no late refill')
  result.value.audioFormats=audioFormatResults
  assert.ok(uiMedia.includes('https://media.example.org/ui.png')&&uiMedia.includes('https://media.example.org/ui.wav'))
  for(const mode of ['text','image','audio'])for(const part of ['search','book','toc','chapter'])assert.ok(uiHits.some(h=>h[0]===mode&&h[1]===part),mode+' '+part)
  result.value.checks.push('Actual Vue discovery/search/detail/TOC/text/back','Actual Vue image reader decode and VIP disabled','Actual Vue audio selection, dock play/progress/pause and VIP disabled')
  result.value.uiMedia=uiMedia
  assert.deepEqual(received,['/search','/book','/toc','/chapter'])
  assert.deepEqual(fail,[])
  console.log(JSON.stringify(result.value))
  // Explicitly opt-in, only attempt 1. Normal CI never opens this proxy or
  // requests external media, including workflow reruns.
  if(process.env.LEGADO_WIKIMEDIA_ONCE==='1'&&process.env.GITHUB_RUN_ATTEMPT==='1'){
    await wd(session,'DELETE');session=undefined;cdpSocket.close();cdpSocket=undefined
    await wikipediaOnce()
  }

  async function wikipediaOnce(){
    const imageUrl='https://upload.wikimedia.org/wikipedia/commons/c/ce/Example_image.png'
    const audioUrl='https://upload.wikimedia.org/wikipedia/commons/c/c8/Example.ogg'
    const origin='http://127.0.0.1:4176'
    const seen=new Set(), connections=new Set()
    let allowed=imageUrl, tunnels=0, channel, secondSession
    // Ordinary HTTPS CONNECT tunnel; no interception, TLS override, credentials,
    // redirect following, header changes, or other destination. CDP below gates
    // the exact path before each allowed GET; all other destinations are denied.
    const proxy=createHttpServer((_req,res)=>res.writeHead(403).end())
    proxy.on('connect',(req,socket,head)=>{
      if(req.url!=='upload.wikimedia.org:443'||tunnels>=seen.size){socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');return}
      tunnels++
      const upstream=connectTcp({host:'upload.wikimedia.org',port:443})
      connections.add(socket);connections.add(upstream)
      const cleanup=()=>{socket.destroy();upstream.destroy();connections.delete(socket);connections.delete(upstream)}
      socket.on('error',cleanup);upstream.on('error',cleanup);socket.on('close',cleanup);upstream.on('close',cleanup)
      upstream.setTimeout(15000,cleanup)
      upstream.once('connect',()=>{socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);socket.pipe(upstream).pipe(socket)})
    })
    await new Promise(ok=>proxy.listen(0,'127.0.0.1',ok))
    try {
      const opts={args:['--headless=new','--disable-dev-shm-usage','--disable-background-networking','--disable-sync','--disable-quic','--no-first-run','--no-default-browser-check','--proxy-server=http://127.0.0.1:'+proxy.address().port,'--proxy-bypass-list=127.0.0.1','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']}
      const browser=await wd('/session','POST',{capabilities:{alwaysMatch:{browserName:'chrome','goog:chromeOptions':opts}}})
      secondSession='/session/'+browser.sessionId
      const debuggerAddress=browser.capabilities['goog:chromeOptions'].debuggerAddress
      assert.match(debuggerAddress,/^localhost:\d+$|^127\.0\.0\.1:\d+$/)
      const pages=await fetch('http://'+debuggerAddress+'/json/list').then(r=>r.json())
      channel=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl)
      await new Promise((ok,bad)=>{channel.addEventListener('open',ok,{once:true});channel.addEventListener('error',bad,{once:true})})
      let seq=0;const pending=new Map()
      const cmd=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});channel.send(JSON.stringify({id,method,params}))})
      channel.addEventListener('message',async event=>{
        const msg=JSON.parse(event.data)
        if(msg.id){const p=pending.get(msg.id);pending.delete(msg.id);if(p)(msg.error?p.reject(msg.error):p.resolve(msg.result));return}
        if(msg.method!=='Fetch.requestPaused')return
        const {request,requestId}=msg.params
        const deny=()=>cmd('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'}).catch(()=>{})
        try{
          const target=new URL(request.url)
          if(target.origin===origin||target.protocol==='blob:'||target.protocol==='data:'){await cmd('Fetch.continueRequest',{requestId});return}
          if(request.method!=='GET'||request.url!==allowed||seen.has(request.url)||Object.keys(request.headers).some(k=>/^(cookie|authorization|referer)$/i.test(k))){await deny();return}
          seen.add(request.url)
          await cmd('Fetch.continueRequest',{requestId})
        }catch{await deny()}
      })
      await cmd('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]})
      await wd(secondSession+'/timeouts','POST',{script:25000,pageLoad:15000})
      await wd(secondSession+'/url','POST',{url:origin+'/__browser_acceptance'})
      const image=await wd(secondSession+'/execute/async','POST',{args:[imageUrl],script:`
        const url=arguments[0],done=arguments[arguments.length-1];
        (async()=>{
          const {fetchPublicBookImage}=await import('/src/lib/publicBookImage.ts');
          const blob=await fetchPublicBookImage(url,AbortSignal.timeout(12000));
          const img=new Image();const src=URL.createObjectURL(blob);
          try{img.src=src;document.body.append(img);await img.decode();if(img.naturalWidth!==600||img.naturalHeight!==400)throw Error('unexpected image dimensions');return {bytes:blob.size,type:blob.type,width:img.naturalWidth,height:img.naturalHeight}}
          finally{URL.revokeObjectURL(src)}
        })().then(value=>done({value}),error=>done({error:String(error)}))
      `})
      assert.ok(image.value&&!image.error,JSON.stringify(image))
      assert.equal(seen.size,1)
      console.log('Wikimedia public domain PNG browser CORS and decode',JSON.stringify(image.value))
      allowed=audioUrl
      const audio=await wd(secondSession+'/execute/async','POST',{args:[audioUrl],script:`
        const url=arguments[0],done=arguments[arguments.length-1];
        (async()=>{
          const {publicAudioUrl}=await import('/src/lib/legadoAddress.ts');
          if(publicAudioUrl(url)!==url)throw Error('audio URL rejected');
          const res=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',mode:'cors',redirect:'error',signal:AbortSignal.timeout(12000)});
          if(!res.ok||res.redirected)throw Error('audio HTTP '+res.status);
          const blob=await res.blob();if(blob.size>200000||blob.type.split(';')[0]!=='audio/ogg')throw Error('unexpected audio size/type');
          const header=new Uint8Array(await blob.slice(0,4).arrayBuffer());if(String.fromCharCode(...header)!=='OggS')throw Error('not Ogg');
          const audio=new Audio(URL.createObjectURL(blob));audio.id='commons-audio';audio.muted=true;document.body.append(audio);
          const btn=document.createElement('button');btn.id='commons-play';btn.textContent='Play JesseW example (CC BY-SA 3.0)';document.body.append(btn);
          btn.onclick=()=>audio.play().then(()=>btn.dataset.play='ok',error=>btn.dataset.play=String(error));
          return {status:res.status,bytes:blob.size,type:blob.type}
        })().then(value=>done({value}),error=>done({error:String(error)}))
      `})
      assert.ok(audio.value&&!audio.error,JSON.stringify(audio))
      assert.equal(seen.size,2)
      const button=await wd(secondSession+'/element','POST',{using:'css selector',value:'#commons-play'})
      await wd(secondSession+'/element/'+button['element-6066-11e4-a52e-4f735466cecf']+'/click','POST',{})
      const state=await wd(secondSession+'/execute/async','POST',{args:[],script:`
        const done=arguments[arguments.length-1],audio=document.getElementById('commons-audio'),btn=document.getElementById('commons-play'),end=Date.now()+5000;
        (function check(){if(btn.dataset.play&&btn.dataset.play!=='ok')return done({error:btn.dataset.play});if(audio.currentTime>0.1&&audio.duration>0){const out={time:audio.currentTime,duration:audio.duration};audio.pause();URL.revokeObjectURL(audio.src);return done(out)}if(Date.now()>end)return done({error:'audio playback timeout'});setTimeout(check,50)})()
      `})
      assert.ok(state.time>0.1,JSON.stringify(state))
      console.log('Wikimedia CC BY-SA 3.0 Ogg browser CORS, decode and user click',JSON.stringify({...audio.value,...state}))
      console.log('Wikimedia anonymous one-time acceptance PASS',JSON.stringify({image:image.value,audio:{...audio.value,...state},requests:seen.size}))
    }catch(error){
      // Stop immediately and do not retry either resource (nor follow redirects).
      console.log('Wikimedia anonymous one-time acceptance STOPPED',JSON.stringify({error:String(error),requests:seen.size}))
    }finally{
      allowed=''
      if(secondSession)await wd(secondSession,'DELETE').catch(()=>{})
      channel?.close();for(const socket of connections)socket.destroy()
      await new Promise(ok=>proxy.close(ok))
    }
  }
} finally {
  if(session)await wd(session,'DELETE').catch(()=>{})
  cdpSocket?.close()
  driver?.kill()
  await vite.close()
}
