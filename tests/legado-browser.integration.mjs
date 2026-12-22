// Opt-in, existing GitHub-hosted Ubuntu runner only; no browser downloads.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createServer } from 'vite'
import { setTimeout as delay } from 'node:timers/promises'

// Original deterministic fixtures, no external content or credentials.
const text = ('A public-domain synthetic passage for browser acceptance. ').repeat(15)
const documents = {
  '/search': '<div class="book"><a href="/book">Fixture reader</a><span>Test author</span></div>',
  '/book': '<main><h1>Fixture reader</h1><a class="toc" href="/toc">Contents</a></main>',
  '/toc': '<ul><li><a href="/chapter">Chapter one</a></li></ul>',
  '/chapter': '<article><p>'+text+'</p></article>',
}
const wav = Buffer.alloc(44+16000*2)
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8)
wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22)
wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34)
wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
for(let i=0;i<16000;i++)wav.writeInt16LE(Math.round(1000*Math.sin(2*Math.PI*440*i/16000)),44+i*2)
const received=[]
const fail=[]
const fixture = {
  name:'isolated-reader-fixtures',
  configureServer(server) {
    server.middlewares.use((req,res,next)=>{
      const u=new URL(req.url,'http://127.0.0.1')
      const send=(body,type,status=200)=>{res.writeHead(status,{'content-type':type,'cache-control':'no-store'});res.end(body)}
      if(u.pathname==='/__browser_acceptance')return send('<!doctype html><meta charset="utf-8"><title>Reader acceptance</title><body></body>','text/html')
      if(u.pathname==='/api/read/sign'&&req.method==='POST'){
        let body='';req.on('data',x=>body+=x);req.on('end',()=>{
          try{
            const b=JSON.parse(body);assert.equal(new URL(b.base).origin,'https://catalog.example.org')
            assert.equal(b.sourceKey,'https://catalog.example.org');send('{"key":"fixture","ttl":600}','application/json')
          }catch{fail.push('invalid sign request');send('denied','text/plain',403)}
        });return
      }
      if(u.pathname==='/proxy/fetch'){
        try{
          const url=new URL(u.searchParams.get('u'));assert.equal(url.origin,'https://catalog.example.org')
          assert.equal(u.searchParams.get('k'),'fixture');assert.equal(req.method,'GET')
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
let driver,session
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
  assert.deepEqual(received,['/search','/book','/toc','/chapter'])
  assert.deepEqual(fail,[])
  console.log(JSON.stringify(result.value))
} finally {
  if(session)await wd(session,'DELETE').catch(()=>{})
  driver?.kill()
  await vite.close()
}
