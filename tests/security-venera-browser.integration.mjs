// Opt-in actual Chromium regression, only local static Worker files and synthetic HTTP handlers.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
const chrome=process.env.MOEBLOG_CHROMIUM||'/usr/bin/chromium'
const root=new URL('../public/',import.meta.url)
const csp=readFileSync(new URL('_headers',root),'utf8')
const headerFor=path=>csp.split('\n').find((line,i,all)=>line.trim().startsWith('Content-Security-Policy:')&&all[i-1]===path)?.trim().substring('Content-Security-Policy:'.length).trim()
test('真实 Chromium：Venera module Worker、CSP、独立计算线程、渐进状态和匿名 Cookie 隔离',{skip:!existsSync(chrome)||spawnSync(chrome,['--version'],{stdio:'ignore'}).status!==0},async t=>{
  const seen=[]
  const fixture=`<!doctype html><meta charset="utf-8"><body>pending<script>
  document.cookie='moe_fixture_session=local-only;path=/';
  const worker=new Worker('/workers/venera-worker.js?v=fixture',{type:'module'});
  let progress=0;
  const done=v=>{document.body.textContent=JSON.stringify(v);worker.terminate()};
  worker.onerror=e=>done({error:e.message});
  worker.onmessage=e=>{
    const m=e.data;
    if(m.progress){progress++;return}
    if(m.id===1){if(!m.ok||m.failed.length)done({error:m.failed});else worker.postMessage({cmd:'call',id:2,sourceKey:'fixture-runtime',method:'loadComicDetails',args:['item']})}
    if(m.id===2)done({ok:m.ok,result:m.result,progress,error:m.error})
  };
  worker.postMessage({cmd:'load',id:1,progress:true,sources:[{key:'fixture-stored',script:\`class Fixture extends ComicSource {
    key='fixture-runtime';name='Fixture';
    async init(){const r=await Network.get('https://fixture.example.org/chapter',{});this.chapter=r.body;this.value=await compute('(a,b)=>a+b',2,3)}
    comic={loadInfo:()=>new ComicDetails({title:this.chapter+' '+this.value,subTitle:typeof self.postMessage+' '+typeof self.fetch,chapters:[]})}
  }\`}]});
  </script>`
  const server=createServer((req,res)=>{
    const u=new URL(req.url,'http://127.0.0.1')
    if(u.pathname==='/'){res.setHeader('Content-Type','text/html');return res.end(fixture)}
    if(['/workers/venera-worker.js','/workers/venera-compute.js','/vendor/linkedom-worker.js','/vendor/venera-digest-4.2.0.js'].includes(u.pathname)){
      res.setHeader('Content-Type','text/javascript')
      const policy=headerFor(u.pathname)
      if(policy)res.setHeader('Content-Security-Policy',policy)
      return res.end(readFileSync(new URL(u.pathname.substring(1),root)))
    }
    if(u.pathname==='/api/comic/sign'||u.pathname==='/proxy/fetch'){
      seen.push({path:u.pathname,cookie:req.headers.cookie||''})
      if(u.pathname==='/api/comic/sign'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({key:'fixture-key',ttl:600}))}
      res.setHeader('Content-Type','text/plain');return res.end('fixture chapter')
    }
    res.statusCode=404;res.end()
  })
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>server.close())
  const profile=mkdtempSync(join(tmpdir(),'moeblog-browser-fixture-'))
  t.after(()=>rmSync(profile,{recursive:true,force:true}))
  const args=['--headless=new','--disable-dev-shm-usage','--disable-background-networking','--disable-sync','--disable-component-update','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1','--no-first-run','--no-default-browser-check','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank']
  const child=spawn(chrome,args,{stdio:['ignore','ignore','pipe']})
  t.after(()=>child.kill())
  const endpoint=await new Promise((resolve,reject)=>{
    let logs='';const timer=setTimeout(()=>reject(Error('Chromium startup timeout: '+logs.slice(-400))),15000)
    child.stderr.on('data',b=>{logs+=b;const m=logs.match(/DevTools listening on (ws:\/\/[^\s]+)/);if(m){clearTimeout(timer);resolve(m[1])}})
    child.on('exit',code=>{clearTimeout(timer);reject(Error('Chromium exited '+code))})
  })
  const ws=new WebSocket(endpoint)
  await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j})
  t.after(()=>ws.close())
  let seq=0;const pending=new Map()
  ws.onmessage=e=>{const d=JSON.parse(e.data);const p=pending.get(d.id);if(p){pending.delete(d.id);d.error?p.reject(Error(d.error.message)):p.resolve(d.result)}}
  const call=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}))})
  const {targetId}=await call('Target.createTarget',{url:'http://127.0.0.1:'+server.address().port+'/'})
  const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true})
  let result
  for(let i=0;i<60;i++){
    await new Promise(r=>setTimeout(r,200))
    try{
      const r=await call('Runtime.evaluate',{expression:'document.body?.textContent||""',returnByValue:true},sessionId)
      result=JSON.parse(r.result.value)
      break
    }catch{}
  }
  assert.ok(result,'worker response timed out')
  assert.equal(result.ok,true,JSON.stringify(result))
  assert.equal(result.progress,1)
  assert.equal(result.result.title,'fixture chapter 5')
  assert.equal(result.result.subTitle,'undefined undefined')
  assert.deepEqual(seen.map(x=>x.path),['/api/comic/sign','/proxy/fetch'])
  assert.equal(seen.every(x=>x.cookie===''),true)
})
