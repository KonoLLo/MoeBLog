// TEST-ONLY: disposable local files + loopback document. Never mounted in
// product dist; this branch must not be merged. No external data or services.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { spawn,execFileSync } from 'node:child_process'
import { mkdtemp,writeFile,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { setTimeout as pause } from 'node:timers/promises'

const limits={files:64,each:8*1024*1024,total:48*1024*1024,pixels:4_000_000,totalPixels:32_000_000,edge:8192}
const script=`'use strict';
const limits=${JSON.stringify(limits)};
const input=document.querySelector('#files'), panel=document.querySelector('#panel'), status=document.querySelector('#status');
let generation=0, pending=null, validating=false, selected=[], page=0, url='', timer=0, imageSeq=0;
let created=0, revoked=0, busyReads=0, maxReads=0, refused=0;
let syntheticReadDelay=0, syntheticFailNextBlob=false;
const sig=(b,o,...s)=>s.every((v,i)=>b[o+i]===v);
const reject=()=>{throw Error('Invalid selected image')};
function dimensions(w,h){
  if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w>limits.edge||h>limits.edge||w*h>limits.pixels)reject();
  return {w,h};
}
function pngInfo(b){
  const view=new DataView(b.buffer,b.byteOffset,b.byteLength);
  if(b.length<45||!sig(b,0,137,80,78,71,13,10,26,10))reject();
  let p=8, dims, data=false, end=false, count=0, finishedData=false;
  const zlib=[];
  while(p+12<=b.length&&++count<=2048){
    const len=view.getUint32(p), type=String.fromCharCode(...b.subarray(p+4,p+8));
    if(len>b.length-p-12)reject();
    if(!dims){
      if(type!=='IHDR'||len!==13)reject();
      dims=dimensions(view.getUint32(p+8),view.getUint32(p+12));
      const depth=b[p+16],color=b[p+17];
      const depths={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
      if(!depths[color]?.includes(depth)||b[p+18]!==0||b[p+19]!==0||b[p+20]>1)reject();
    }else if(type==='IHDR')reject();
    if(['acTL','fcTL','fdAT'].includes(type))reject();
    if(type==='IDAT'){
      if(finishedData)reject();
      data=true;
      for(let i=0;i<len&&zlib.length<2;i++)zlib.push(b[p+8+i]);
    }else if(data)finishedData=true;
    p+=len+12;
    if(type==='IEND'){if(len!==0||p!==b.length)reject();end=true;break;}
  }
  // Basic zlib header only, not exhaustive compressed payload integrity:
  // browser raster decoders may tolerate certain malformed streams.
  if(!dims||!data||!end||zlib.length!==2||(zlib[0]&15)!==8||(zlib[0]>>4)>7||
      (zlib[1]&32)!==0||((zlib[0]<<8)|zlib[1])%31!==0)reject();
  return {...dims,type:'image/png'};
}
function jpgInfo(b){
  if(b.length<16||!sig(b,0,255,216))reject();
  let p=2,dims;
  const view=new DataView(b.buffer,b.byteOffset,b.byteLength);
  for(let i=0;i<512&&p<Math.min(b.length,512*1024);i++){
    if(b[p++]!==255)reject();
    while(b[p]===255&&p<Math.min(b.length,512*1024))p++;
    const marker=b[p++];
    if(marker===0xda){
      if(!dims||p+2>b.length||view.getUint16(p)<2||p+view.getUint16(p)>b.length||!sig(b,b.length-2,255,217))reject();
      return {...dims,type:'image/jpeg'};
    }
    if(marker===0||marker===0xd8||marker===0xd9||marker>=0xd0&&marker<=0xd7||p+2>b.length)reject();
    const len=view.getUint16(p);
    if(len<2||p+len>b.length)reject();
    if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker)){
      if(![0xc0,0xc2].includes(marker)||dims||len<8||b[p+2]!==8)reject();
      const components=b[p+7];
      if(![1,3].includes(components)||len!==8+3*components)reject();
      dims=dimensions(view.getUint16(p+5),view.getUint16(p+3));
    }
    p+=len;
  }
  reject();
}
function preflight(files){
  if(!files.length||files.length>limits.files)reject();
  let total=0;
  for(const file of files)if(!file.size||file.size>limits.each||(total+=file.size)>limits.total)reject();
}
function release(){
  ++imageSeq;clearTimeout(timer);timer=0;panel.replaceChildren();
  if(url){URL.revokeObjectURL(url);url='';revoked++;}
}
function clear(){
  ++generation;pending=null;selected=[];page=0;release();input.value='';status.textContent='未选择图片';update();
}
function update(){
  document.querySelector('#previous').disabled=page<=0;
  document.querySelector('#next').disabled=page>=selected.length-1;
}
function show(index){
  if(index<0||index>=selected.length)return;
  release();page=index;update();
  const row=selected[index], img=document.createElement('img'), seq=imageSeq;
  const fail=()=>{if(seq!==imageSeq)return;release();status.textContent='图片无法解码';};
  img.alt='当前页';img.onload=()=>{
    if(seq!==imageSeq)return;
    if(!((img.naturalWidth===row.w&&img.naturalHeight===row.h)||(img.naturalWidth===row.h&&img.naturalHeight===row.w)))return fail();
    clearTimeout(timer);timer=0;status.textContent=(page+1)+'/'+selected.length;
  };
  img.onerror=fail;
  url=URL.createObjectURL(row.file.slice(0,row.file.size,row.type));created++;
  // Test-only induced native decode failure: invalidate the actually created
  // Blob before the img loads. The owned error path must still release it.
  if(syntheticFailNextBlob){syntheticFailNextBlob=false;URL.revokeObjectURL(url);}
  img.src=url;panel.append(img);status.textContent='正在解码';timer=setTimeout(fail,10000);
}
async function drain(){
  if(validating)return;
  validating=true;
  try{
    while(pending){
      const {files,gen}=pending;pending=null;
      try{
        preflight(files);
        const ordered=files.map((file,i)=>({file,i})).sort((a,b)=>a.file.name.localeCompare(b.file.name,'en',{numeric:true,sensitivity:'base'})||a.i-b.i);
        let pixels=0;const rows=[];
        for(const {file} of ordered){
          if(gen!==generation)break;
          busyReads++;maxReads=Math.max(maxReads,busyReads);
          let bytes;
          try{if(syntheticReadDelay)await new Promise(r=>setTimeout(r,syntheticReadDelay));bytes=new Uint8Array(await file.arrayBuffer());}finally{busyReads--;}
          if(gen!==generation)break;
          const info=sig(bytes,0,137,80,78,71)?pngInfo(bytes):jpgInfo(bytes);
          if((pixels+=info.w*info.h)>limits.totalPixels)reject();
          rows.push({file,...info});
        }
        if(gen!==generation)continue;
        selected=rows;show(0);
      }catch{if(gen===generation){refused++;selected=[];release();status.textContent='图片类型、尺寸或数量超限，未打开';update();}}
    }
  }finally{validating=false;}
}
input.addEventListener('change',()=>{
  const files=Array.from(input.files||[]);
  if(!files.length)return;
  clear();
  pending={files,gen:generation};status.textContent='验证本机图片';void drain();
});
document.querySelector('#previous').onclick=()=>show(page-1);
document.querySelector('#next').onclick=()=>show(page+1);
document.querySelector('#close').onclick=clear;
window.addEventListener('pagehide',clear);
document.addEventListener('keydown',e=>{if(e.target===input)return;if(e.key==='ArrowRight')show(page+1);else if(e.key==='ArrowLeft')show(page-1);});
update();
// Test-only counters; no file names, bytes, URLs or identifiers exposed.
window.evidence=()=>({created,revoked,busyReads,maxReads,refused,selected:selected.length,origin:self.origin,opener:!!opener});
window.testDelayRead=ms=>{syntheticReadDelay=ms};
window.testFailBlob=()=>{syntheticFailNextBlob=true};
window.inspectLimits=()=>{let a=0;for(const fake of [[{size:limits.each+1}],Array.from({length:limits.files+1},()=>({size:1})),Array.from({length:7},()=>({size:limits.each}))]){try{preflight(fake)}catch{a++}}return a;};
// Test-only intentional CSP probes: all loopback requests must be blocked.
window.probe=async()=>{
  let storage=false,cookies=false,xhr=false,fetchBlocked=false;
  try{localStorage.getItem('synthetic-secret')}catch{storage=true}
  try{document.cookie}catch{cookies=true}
  try{const x=new XMLHttpRequest();x.open('GET','/forbidden-xhr');x.send()}catch{xhr=true}
  try{await fetch('/forbidden-fetch')}catch{fetchBlocked=true}
  let beacon;try{beacon=navigator.sendBeacon('/forbidden-beacon','synth')}catch{beacon=false}
  const s=document.createElement('script');s.textContent='window.untrustedRan=true';document.body.append(s);
  const external=document.createElement('script');external.src='/forbidden-script';document.body.append(external);
  const img=new Image();img.src='/forbidden-image';document.body.append(img);
  return {storage,cookies,xhr,fetchBlocked,beacon};
};`
const style=':root{color-scheme:light dark}body{font:16px system-ui;margin:24px}button,input{min-height:44px}#panel img{max-width:100%;height:auto}'
const digest=s=>createHash('sha256').update(s).digest('base64')
const csp=`sandbox allow-scripts; default-src 'none'; script-src 'sha256-${digest(script)}'; style-src 'sha256-${digest(style)}'; connect-src 'none'; img-src blob:; font-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; worker-src 'none'; media-src 'none'; frame-src 'none'`
const html=`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Local synthetic reader</title><link rel="icon" href="data:,"><style>${style}</style><input type="file" id="files" accept="image/jpeg,image/png" multiple><p id="status" role="status">未选择图片</p><button id="previous">上一页</button><button id="next">下一页</button><button id="close">退出本机阅读</button><div id="panel"></div><script>${script}</script>`
const served=[]
const server=createServer((req,res)=>{
  served.push(req.url);
  res.setHeader('Cache-Control','no-store');
  if(req.url==='/reader'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':csp,'Cross-Origin-Opener-Policy':'same-origin','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'});
    res.end(html);return;
  }
  if(req.url==='/host'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    res.end('<!doctype html><link rel="icon" href="data:,"><button id="open">Open isolated doc</button><iframe id="frame" src="/reader"></iframe><script>window.syntheticSecret="host-only";document.querySelector("#open").onclick=()=>{window.child=window.open("/reader","_blank");};</script>');return;
  }
  res.writeHead(403);res.end('fixture forbidden');
})
const crc32=buf=>{let crc=0xffffffff;for(const b of buf){crc^=b;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}return (crc^0xffffffff)>>>0}
function chunk(type,data){const h=Buffer.alloc(8),c=Buffer.alloc(4);h.writeUInt32BE(data.length);h.write(type,4);c.writeUInt32BE(crc32(Buffer.concat([h.subarray(4),data])));return Buffer.concat([h,data,c])}
function png(w,h,{invalid=false,animated=false}={}){
  const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=2;
  const data=invalid?Buffer.from('invalid-compressed-data'):deflateSync(Buffer.alloc((w*3+1)*h,0));
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),...(animated?[chunk('acTL',Buffer.from([0,0,0,2,0,0,0,0]))]:[]),chunk('IDAT',data),chunk('IEND',Buffer.alloc(0))]);
}
const jpeg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAEAAMDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDlaKKK+dP2Y//Z','base64')
const endpoint='http://127.0.0.1:9515'
let driver,session,socket,dir
async function wd(path,body,method=body===undefined?'GET':'POST'){
  const res=await fetch(endpoint+path,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
  const {value}=await res.json();if(!res.ok||value?.error)throw Error(value?.message||'WebDriver '+res.status);return value;
}
const sess=(path,body,method)=>wd('/session/'+session+path,body,method)
const js=(script,args=[])=>sess('/execute/sync',{script,args})
async function wait(fn,label){
  for(let i=0;i<100;i++){if(await fn())return;await pause(100)}
  throw Error('Timed out: '+label+' '+JSON.stringify(await js('return {status:document.querySelector("#status")?.textContent,title:document.title}')));
}
try{
  dir=await mkdtemp(join(tmpdir(),'local-comic-synthetic-'));
  const put=async(name,bytes)=>{const path=join(dir,name);await writeFile(path,bytes);return path}
  const one=await put('page1.png',png(2,3)),two=await put('page2.jpg',jpeg),ten=await put('page10.png',png(4,5))
  const malformed=await put('bad.png',png(2,3,{invalid:true})),huge=await put('huge.png',png(100000,3,{invalid:true})),animated=await put('animated.png',png(2,3,{animated:true})),svg=await put('fake.png',Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))
  const budget=await put('budget.png',png(2000,2000))
  console.log(execFileSync('google-chrome',['--version'],{encoding:'utf8'}).trim(),execFileSync('chromedriver',['--version'],{encoding:'utf8'}).trim());
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const root='http://127.0.0.1:'+server.address().port;
  driver=spawn('chromedriver',['--port=9515','--allowed-ips=127.0.0.1'],{stdio:'inherit'});
  await wait(async()=>fetch(endpoint+'/status').then(r=>r.ok).catch(()=>false),'preinstalled chromedriver');
  const created=await wd('/session',{capabilities:{alwaysMatch:{browserName:'chrome','goog:chromeOptions':{args:['--headless=new','--disable-dev-shm-usage','--disable-background-networking','--disable-sync','--no-first-run','--no-default-browser-check','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--window-size=900,700']}}}});
  session=created.sessionId;
  const addr=created.capabilities['goog:chromeOptions'].debuggerAddress;
  assert.match(addr,/^(?:localhost|127\.0\.0\.1):\d+$/);
  const targets=await fetch('http://'+addr+'/json/list').then(r=>r.json()),target=targets.find(p=>p.type==='page');assert.ok(target);
  socket=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok,bad)=>{socket.addEventListener('open',ok,{once:true});socket.addEventListener('error',bad,{once:true})});
  let seq=0;const pending=new Map(),events=[];
  socket.addEventListener('message',e=>{const msg=JSON.parse(e.data);if(msg.id){const p=pending.get(msg.id);pending.delete(msg.id);if(p)(msg.error?p.reject(Error(msg.error.message)):p.resolve(msg.result));}else events.push(msg)});
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}));});
  await cdp('Page.enable');await cdp('Network.enable');
  await sess('/url',{url:root+'/reader'});
  await wait(()=>js('return typeof evidence==="function"'),'hash-approved script ran');
  assert.deepEqual(await js('return evidence()'),{created:0,revoked:0,busyReads:0,maxReads:0,refused:0,selected:0,origin:'null',opener:false});
  assert.equal(await js('return getComputedStyle(document.body).margin'),'24px','hash-approved style');
  assert.equal(await js('return inspectLimits()'),3,'size and count caps before allocation');
  // Real user activation of native file picker (CDP intercept only supplies
  // known synthetic fixture paths; not synthetic change/assignment events).
  await cdp('Page.setInterceptFileChooserDialog',{enabled:true});
  const pick=async(files)=>{
    events.splice(0,events.length);
    const {x,y}=await js('const r=document.querySelector("#files").getBoundingClientRect();return {x:r.x+35,y:r.y+r.height/2}');
    await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
    await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});
    await wait(()=>events.some(e=>e.method==='Page.fileChooserOpened'),'user-activation file picker');
    const chosen=events.find(e=>e.method==='Page.fileChooserOpened').params;
    assert.equal(chosen.mode,'selectMultiple');assert.ok(chosen.backendNodeId);
    await cdp('DOM.setFileInputFiles',{files,backendNodeId:chosen.backendNodeId});
  };
  const page=async(label,w,h)=>wait(()=>js('const img=document.querySelector("#panel img");return document.querySelector("#status").textContent===arguments[0]&&img?.complete&&img.naturalWidth===arguments[1]&&img.naturalHeight===arguments[2]',[label,w,h]),'decode '+label);
  await pick([ten,two,one]);await page('1/3',2,3);
  const click=async(id)=>{
    const pos=await js('const r=document.querySelector(arguments[0]).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}',[id]);
    await cdp('Input.dispatchMouseEvent',{type:'mousePressed',...pos,button:'left',clickCount:1});
    await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',...pos,button:'left',clickCount:1});
  };
  await click('#next');await page('2/3',3,4);
  await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
  await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
  await page('3/3',4,5);
  assert.equal(await js('return document.querySelector("#next").disabled'),true);
  assert.equal(await js('return document.body.textContent.includes("page10.png")'),false);
  const counters=await js('return evidence()');assert.equal(counters.created-counters.revoked,1);
  await pick([one]);await page('1/1',2,3);
  assert.equal(await js('return evidence().created-evidence().revoked'),1);
  await js('testDelayRead(500)');
  await pick([ten,two,one]);await wait(()=>js('return evidence().busyReads===1'),'pending synthetic read');
  await pick([two]);await page('1/1',3,4);
  assert.equal(await js('return evidence().maxReads'),1,'no overlapping reads during replacement');
  assert.equal(await js('return evidence().created-evidence().revoked'),1);
  await js('testDelayRead(0)');
  await click('#close');
  assert.equal(await js('return evidence().created===evidence().revoked&&evidence().selected===0&&document.querySelector("#files").files.length===0'),true);
  for(const invalid of [huge,animated,svg,malformed]){
    await pick([invalid]);
    await wait(()=>js('return document.querySelector("#status").textContent.includes("未打开")'),'reject invalid type/dimensions/animation');
    assert.equal(await js('return evidence().created===evidence().revoked&&evidence().selected===0'),true);
  }
  // Nine independently named 4MP headers exceed the aggregate pixel cap.
  const over=[];
  for(let i=0;i<9;i++)over.push(await put('budget'+i+'.png',await import('node:fs/promises').then(m=>m.readFile(budget))));
  await pick(over);await wait(()=>js('return document.querySelector("#status").textContent.includes("未打开")'),'aggregate pixel cap');
  assert.equal(await js('return evidence().created===evidence().revoked'),true);
  await js('testFailBlob()');await pick([one]);await wait(()=>js('return document.querySelector("#status").textContent==="图片无法解码"'),'actual invalidated Blob decode error');
  assert.equal(await js('return evidence().created===evidence().revoked'),true);
  await pick([one]);await page('1/1',2,3);
  const blocked=await sess('/execute/async',{args:[],script:'const done=arguments[arguments.length-1];probe().then(done)'});
  assert.equal(blocked.storage,true);assert.equal(blocked.cookies,true);assert.equal(blocked.fetchBlocked,true);
  await pause(350);
  assert.equal(await js('return !!window.untrustedRan'),false);
  assert.equal(await js('return evidence().maxReads'),1);
  assert.ok(served.every(path=>path==='/reader'),JSON.stringify(served));
  // A separate hostile same-origin page cannot frame the opaque reader.
  // The lifecycle callback itself is directly exercised while the opaque
  // context is live. COOP navigation can replace that renderer and CDP drops
  // its console messages, so actual navigation/back is checked independently.
  await js('window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true}))');
  assert.equal(await js('return evidence().created===evidence().revoked&&evidence().selected===0'),true);
  await pick([one]);await page('1/1',2,3);
  await sess('/url',{url:root+'/host'});
  await wait(()=>js('return !!document.querySelector("#frame")'),'host synthetic shell');
  await pause(350);
  assert.equal(await js('try{return document.querySelector("#frame").contentWindow.document.body.textContent.includes("未选择")}catch{return false}'),false);
  // Deliberately attempt an opener even without rel=noopener: opaque origin
  // and the response COOP must prevent access from a same-origin host.
  // Use WebDriver after cross-context navigation, not the now-stale CDP
  // target socket from the original opaque document.
  const openerButton=await sess('/element',{using:'css selector',value:'#open'});
  await sess('/element/'+openerButton['element-6066-11e4-a52e-4f735466cecf']+'/click',{});
  await wait(async()=>(await sess('/window/handles')).length===2,'actual popup');
  const handles=await sess('/window/handles');
  const original=await sess('/window');
  await wait(()=>js('try{return !window.child||window.child.closed||!window.child.document}catch{return true}'),'host cannot access opened opaque reader');
  await sess('/window',{handle:handles.find(h=>h!==original)});
  await wait(()=>js('return typeof evidence==="function"'),'separately opened sandbox doc');
  assert.equal(await js('return evidence().origin==="null"&&!evidence().opener'),true);
  await sess('/window',undefined,'DELETE');
  await sess('/window',{handle:original});
  await sess('/back',{});
  await wait(()=>js('return typeof evidence==="function"'),'actual navigate back to local reader');
  assert.equal(await js('return evidence().created===evidence().revoked&&evidence().selected===0&&!document.querySelector("#panel img")'),true,'real back never restores selected files or displayed images');
  assert.ok(served.every(path=>path==='/reader'||path==='/host'),JSON.stringify(served));
  console.log('PASS opaque sandbox + exact script/style hashes; genuine intercepted multi-file chooser; local PNG/JPEG actual decode/natural sort; replacement/close/failure revoke; raster/size/pixel rejection; zero forbidden requests, no host frame/opener access, no storage/cookies');
}finally{
  if(session)await sess('',undefined,'DELETE').catch(()=>{});
  socket?.close();driver?.kill();server.closeAllConnections();await new Promise(ok=>server.close(ok));if(dir)await rm(dir,{recursive:true,force:true});
}
