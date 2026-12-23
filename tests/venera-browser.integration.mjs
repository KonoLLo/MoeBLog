// Opt-in integration, using only the existing public CI runner's Chrome/ChromeDriver.
// Serve the actual production dist over loopback, and simulate all comic upstreams.
// No real outside source, credentials, browser installation or deployment.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { setTimeout as pause } from 'node:timers/promises'
import { deflateSync } from 'node:zlib'

const dist=resolve('dist')
const host='https://fixture.invalid'
const started=[]
const rejected=[]
const signed=new Map()
let specialFixture=false, activeImages=0,maxActiveImages=0,heldFirst=null,directHits=0,anonymousCheck=false,adminSaves=0
const verifiedPublicPaths=[]
const imageTimers=new Set()
const coverHits=new Map()
const primitiveHits=[]
const abiImageHits=[]
const verticalHits=new Map()
const comic=(id,title)=>({id,title,subTitle:'Synthetic content',description:'Original local fixture'})
const grouped=comic('grouped','Fixture grouped comic')
const short=comic('short','Fixture single comic')
const direct=comic('direct','Fixture direct comic')
const preview=comic('preview','Fixture public preview')
const media='https://media.example.org'
const atlas=media+'/sprite.png'
const previewThumbnails=[
  atlas+'@x=0-2&y=0-2',atlas+'@x=2-4&y=0-2',atlas+'@x=3-5&y=0-2',
  media+'/bad.svg',media+'/private.png?token=fake',atlas+'@x=0-2&x=1-3',
  ...Array.from({length:9},(_,i)=>atlas+(i%2?'@x=2-4':'@x=0-2')),
  media+'/huge.png',media+'/html.png',media+'/slow.png',atlas+'@y=0-1',
]
const rows1=[grouped,...Array.from({length:17},(_,i)=>comic('first-'+i,'Fixture item '+i))]
const rows2=[short,comic('last','Fixture last item')]
const fixtureScript=`class Fixture extends ComicSource {
  key='fixture'; name='Fixture Venera'; version='1.0.0'; minAppVersion='1.6.0'
  get=async(path)=>JSON.parse((await Network.get('${host}'+path)).body)
  explore=[
    {title:'Old single',type:'singlePageWithMultiPart',load:(...args)=>{
      if(args.length)throw Error('single page must use no args')
      return {'Local group':[${JSON.stringify(grouped)}]}
    }},
    {title:'Mixed fixture',type:'mixed',load:index=>({data:[[{id:'mixed'+index,title:'Mixed '+index}]],maxPage:2})},
    {title:'Page fixture',type:'multiPageComicList',load:page=>({comics:[{id:'p'+page,title:'Page '+page}],maxPage:2})},
    {title:'Explore targets',type:'multiPartPage',load:()=>[
      {title:'Recent target',comics:[{id:'recent',title:'Recent sample'}],viewMore:{page:'category',attributes:{category:'new',param:'all'}}},
      {title:'Legacy target',comics:[{id:'legacy',title:'Legacy sample'}],viewMore:'search:more-fixture'},
      {title:'Slow target',comics:[{id:'slow',title:'Slow sample'}],viewMore:'category:slow@all'},
      {title:'Invalid target',comics:[{id:'invalid',title:'Invalid sample'}],viewMore:{page:'search',sourceKey:'direct',attributes:{text:'forbidden'}}},
      {title:'URL target',comics:[{id:'url',title:'URL sample'}],viewMore:'search:https://bad.invalid/'}
    ]}
  ]
  category={title:'Local categories',parts:[{name:'author',type:'fixed',itemType:'search_with_namespace',categories:['Fixture']}]}
  categoryComics={load:(category,param,filters,page)=>this.get('/category?name='+encodeURIComponent(category)+'&param='+encodeURIComponent(param)+'&page='+page)}
  search={enableTagsSuggestions:true,onTagSuggestionSelected(){throw Error('must not execute suggestion callback')},
    loadNext:(keyword,options,next)=>this.get('/search?q='+encodeURIComponent(keyword)+'&cursor='+encodeURIComponent(next??''))}
  comic={
    loadInfo:id=>this.get('/detail?id='+encodeURIComponent(id)),
    loadEp:(id,ep)=>this.get('/episode?id='+encodeURIComponent(id)+'&ep='+encodeURIComponent(String(ep))),
    onImageLoad:url=>({url,headers:{Accept:'image/png'},onResponse:bytes=>bytes})
  }
}`
const directScript=`class Direct extends ComicSource {
  key='direct'; name='Fixture Direct'; version='1.0.0'
  search={load:keyword=>({comics:keyword==="primitive-fixture"?[{id:"numeric",title:"Fixture numeric chapters"},{id:"primitive",title:"Fixture mixed primitive chapters"}]:keyword==="specific-fixture"?[{id:"grouped",title:"Fixture same ID direct"}]:keyword==="vertical-fixture"?[{id:"vertical",title:"Fixture vertical single"}]:keyword==="cover-fixture"?[{id:"cover",title:"Fixture cover spreads"}]:keyword==="empty-fixture"?[{id:"empty-images",title:"Fixture no images"}]:keyword==="long-fixture"?[{id:"long",title:"Fixture long chapter"}]:[${JSON.stringify(direct)},${JSON.stringify(preview)}],maxPage:1})}
  comic={
    loadInfo:id=>id==='numeric'?{id,title:'Fixture numeric chapters',chapters:{'0001':0,'0002':2.5,'90071992547409931':-3}}:id==='primitive'?{id,title:'Fixture mixed primitive chapters',chapters:{'flag-a':'Start','flag-b':false,'flag-c':true,'flag-d':4}}:id==='grouped'?{id,title:'Fixture same ID direct',chapters:{'specific1':'Specific chapter one','specific2':'Specific chapter two'}}:id==='vertical'?{id,title:'Fixture vertical single',chapters:{'vertical-ep':'Vertical chapter'}}:id==='cover'?{id,title:'Fixture cover spreads',chapters:{'even':'Even cover chapter','odd':'Odd cover chapter'}}:id==='empty-images'?{id,title:'Fixture no images',chapters:{'empty-ep':'Empty chapter'}}:id==='long'?{id,title:'Fixture long chapter',chapters:{'long-ep':'Long chapter'}}:id==='preview'?{id,title:'Fixture public preview',thumbnails:${JSON.stringify(previewThumbnails)}}:{id:'direct',title:'Fixture direct comic',chapters:{'direct-ep':'Direct chapter'}},
    // Static preview must never call this dynamic API (fixture server rejects it).
    loadThumbnails:()=>Network.get('${host}/forbidden-preview'),
    loadEp:(id,ep)=>{
      if(id==='numeric'||id==='primitive'){
        const ids=id==='numeric'?['0001','0002','90071992547409931']:['flag-a','flag-b','flag-c','flag-d']
        if(typeof ep!=='string'||!ids.includes(ep))throw Error('Primitive chapter ID modified')
        return {images:['/__fixture/direct.png?primitive='+encodeURIComponent(ep)]}
      }
      if(id==='grouped'&&['specific1','specific2'].includes(ep))return {images:[0,1,2,3,4].map(i=>'/__fixture/direct.png?specific='+ep+'-'+i)}
      if(id==='vertical'){
        if(ep!=='vertical-ep')throw Error('Wrong vertical chapter')
        return {images:Array.from({length:5},(_,i)=>'/__fixture/direct.png?vertical='+i)}
      }
      if(id==='cover'){
        if(ep!=='even'&&ep!=='odd')throw Error('Wrong cover chapter')
        const length=ep==='even'?274:5
        return {images:Array.from({length},(_,i)=>'/__fixture/direct.png?cover='+ep+'-'+i)}
      }
      if(id==='empty-images'){
        if(ep!=='empty-ep')throw Error('Wrong empty chapter')
        return {images:[]}
      }
      if(id==='long'){
        if(ep!=='long-ep')throw Error('Wrong long chapter')
        return{images:Array.from({length:274},(_,i)=>'/__fixture/direct.png?long='+i)}
      }
      if(id==='preview'){
        if(ep!==null)throw Error('Preview chapter must be null')
        return{images:['${media}/body1.png','${media}/body2.png']}
      }
      if(ep!=='direct-ep')throw Error('Wrong direct chapter')
      return{images:['/__fixture/direct.png']}
    }
  }
}`
const uncertainScript=`class Uncertain extends ComicSource {
  key='uncertain'; name='Fixture Uncertain'; version='1.0.0'
  search={load:()=>({comics:[{id:'uncertain',title:'Fixture unavailable pipeline'}],maxPage:1})}
  comic={
    checks:0,
    get onImageLoad(){
      if(++this.checks<=3)throw Error('synthetic private diagnostic')
      return undefined
    },
    loadInfo:id=>({id,title:'Fixture unavailable pipeline',thumbnails:['${atlas}@x=0-2&y=0-2']}),
    loadEp:()=>({images:['${media}/body1.png']})
  }
}`
const sources=[
  {id:1,name:'Fixture Venera',source_key:'fixture',script:fixtureScript,is_special:0,has_token:0,has_cookie:0},
  {id:2,name:'Fixture Direct',source_key:'direct',script:directScript,is_special:0,has_token:0,has_cookie:0},
  {id:3,name:'Fixture Uncertain',source_key:'uncertain',script:uncertainScript,is_special:0,has_token:0,has_cookie:0},
]
// This source replaces the existing synthetic fixture after all earlier tests.
// No new production source or upstream is contacted.
const presetScript = `class PresetFixture extends ComicSource {
  key='fixture';name='Fixture Venera';version='1.0.1';
  category={title:'Preset catalog',parts:[{name:'Preset',type:'fixed',categories:[
    {label:'Preset valid',target:{page:'category',attributes:{category:'preset',param:'all',options:['new']}}},
    {label:'Preset invalid',target:{page:'category',attributes:{category:'preset',param:'all',options:['unknown']}}},
    {label:'Preset slow',target:{page:'category',attributes:{category:'preset',param:'all',options:['slow']}}},
    {label:'Preset ordinary',target:{page:'category',attributes:{category:'preset',param:'all'}}}
  ]}]};
  categoryComics={
    optionList:[
      {label:'Sort',options:['old-Oldest','new-Newest','slow-Slow']},
      {label:'Hidden',options:['never-Never'],notShowWhen:['preset']},
      {label:'Language',options:['all-All languages','zh-Chinese']}
    ],
    async load(category,param,options,page){
      const query=new URLSearchParams({name:category,param,page:String(page),filters:JSON.stringify(options)});
      return JSON.parse((await Network.get('HOST/category?'+query.toString())).body);
    }
  };
}`.replace('HOST',host)

const neutralScript=presetScript.replace(/}$/, `  search={
    optionList:[{label:'Sort',options:['*new-Newest','old-Oldest']},
      {label:'Language',type:'multi-select',options:['*en-English','zh-Chinese']},
      {label:'Language',type:'dropdown',options:['ja-Japanese','ko-Korean']}],
    async loadNext(keyword,options,cursor){
      const query=new URLSearchParams({keyword,filters:JSON.stringify(options),cursor:cursor??''});
      return JSON.parse((await Network.get('${host}/neutral-search?'+query.toString())).body);
    }
  };
}`)

// Original Venera's actual runtime property spellings, not just older docs.
const htmlAbiScript=`class HtmlAbiFixture extends ComicSource {
  key='fixture';name='Fixture Venera';version='1.0.1';
  search={load:async(keyword,options,page)=>{
    if(keyword!=='html-abi-fixture'||page!==1)throw Error('unexpected search')
    const response=await fetch('${host}/html-abi-search')
    if(!response.ok||response.status!==200||response.statusText!=='')throw Error('fetch ABI')
    const d=new HtmlDocument(await response.text())
    const t=d.getElementById('title')
    const prev=t.previousElementSibling, next=t.nextElementSibling
    if(prev.text!=='before'||prev.previousElementSibling!==null||next.nextElementSibling!==null||
        t.previousSibling.text!==prev.text||t.nextSibling.text!==next.text||t.innerHtml!==t.innerHTML)throw Error('HTML alias')
    return {comics:[{id:next.attributes['data-id'],title:t.innerHTML}],maxPage:1}
  }};
  comic={
    loadInfo(id){
      if(id!=='html-abi')throw Error('unexpected ID')
      const d=new HtmlDocument('<section><h1 id="title">ABI fixture detail</h1> text <!-- gap --> <a data-id="ep-a">Chapter A</a> <!-- gap --> <a data-id="ep-b">Chapter B</a></section>')
      const title=d.getElementById('title')
      const a=title.nextElementSibling,b=a.nextElementSibling
      if(b.previousElementSibling.text!==a.innerHTML||b.nextElementSibling!==null||
         title.innerHTML!==title.innerHtml||title.nextSibling.attributes['data-id']!==a.attributes['data-id'])throw Error('detail ABI')
      return {id,title:title.innerHTML,chapters:{[a.attributes['data-id']]:a.innerHTML,[b.attributes['data-id']]:b.innerHTML}}
    },
    loadEp(id,ep){
      if(id!=='html-abi'||!['ep-a','ep-b'].includes(ep))throw Error('unexpected chapter')
      const d=new HtmlDocument('<section><p id="start">Start</p> text <!-- gap --> <img src="/__fixture/direct.png?abi='+ep+'"/> <p>End</p></section>')
      const image=d.getElementById('start').nextElementSibling
      if(image.previousElementSibling.innerHTML!=='Start'||image.nextElementSibling.innerHTML!=='End'||
         image.previousSibling.innerHtml!=='Start')throw Error('image ABI')
      return {images:[image.attributes.src]}
    }
  }
}`

const groupedDirectoryScript=`class GroupedDirectoryFixture extends ComicSource {
  key='fixture';name='Fixture Venera';version='1.0.1';
  search={load:keyword=>({comics:keyword==='group-volume-fixture'?[{id:'group-volumes',title:'Fixture volume directory'}]:[{id:'mixed-volumes',title:'Fixture mixed volumes'}],maxPage:1})};
  comic={
    async loadInfo(id){return JSON.parse((await Network.get('${host}/group-directory?comic='+encodeURIComponent(id))).body)},
    async loadEp(id,ep){return JSON.parse((await Network.get('${host}/group-episode?comic='+encodeURIComponent(id)+'&ep='+encodeURIComponent(ep))).body)}
  }
}`

const mapHookScript=`class MapHookFixture extends ComicSource {
  key='fixture';name='Fixture Venera';version='1.0.1';
  attempts=new Map();
  explore=[{title:'Original Map discovery',type:'singlePageWithMultiPart',load:async()=>{
    const rows=JSON.parse((await Network.get('${host}/map-catalog')).body)
    return new Map(rows.map(([name,comics])=>[name,comics.map(c=>new Comic(c))]))
  }}];
  search={load:keyword=>({comics:[{id:'map-related',title:'Map related '+keyword}],maxPage:1})};
  comic={
    loadInfo:id=>({id,title:id==='map-hook'?'Map hook comic':'Map other comic',
      tags:new Map([['author',['Fixture Author','Fixture Author']],['genre',['Adventure']],['__proto__',['literal tag']]]),
      chapters:{one:'Map chapter one',two:'Map chapter two'}}),
    loadEp:(id,ep)=>({images:ep==='one'?['${host}/map-hook-image/one.png']:['${host}/map-hook-image/normal.png','${host}/map-hook-image/ahead.png']}),
    onImageLoad:url=>{
      const count=(this.attempts.get(url)||0)+1;this.attempts.set(url,count)
      if(count===1&&(url.endsWith('/one.png')||url.endsWith('/ahead.png')))throw Error('private-hook-fixture-detail')
      return {}
    }
  }
}`
const config={site_name:'Venera local fixture',site_slogan:'Synthetic content only',default_hue:'345',
  comic_default:'1',live2d_enabled:'false',custom_code_enabled:'false',analytics_enabled:'false',
  music_fixed:'false',comments_enabled:'false',hitokoto_api:'/__fixture/hitokoto',hitokoto_fallback_text:'Local fixture'}
const crc32=buf=>{
  let crc=0xffffffff
  for(const byte of buf){crc^=byte;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}
  return (crc^0xffffffff)>>>0
}
function chunk(type,data){
  const head=Buffer.alloc(8);head.writeUInt32BE(data.length);head.write(type,4)
  const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4),data])))
  return Buffer.concat([head,data,crc])
}
function png(w,h,seed){
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(w);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=2
  const pixels=Buffer.alloc(h*(1+w*3))
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const p=y*(1+w*3)+1+x*3
    if(seed==='sprite'){pixels[p]=x<2?255:0;pixels[p+1]=0;pixels[p+2]=x<2?0:255}
    else{pixels[p]=seed;pixels[p+1]=50+x;pixels[p+2]=90+y}
  }
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))])
}
const png1=png(2,3,140),png2=png(3,2,220),directPng=png(4,2,70),sprite=png(4,2,'sprite'),verticalLongPng=png(4,80,95)
const oversized=Buffer.from(sprite);oversized.writeUInt32BE(100000,16)
const mime={'.html':'text/html;charset=utf-8','.js':'text/javascript;charset=utf-8','.css':'text/css;charset=utf-8',
  '.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.woff2':'font/woff2','.json':'application/json','.wasm':'application/wasm'}
const mainCsp="default-src 'self' data: blob:; connect-src 'self' https://media.example.org; img-src 'self' data: blob: https://media.example.org; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'"
const staticHeaders=await readFile(resolve(dist,'_headers'),'utf8')
const policyFor=path=>staticHeaders.split('\n').find((line,i,all)=>line.trim().startsWith('Content-Security-Policy:')&&all[i-1]===path)?.trim().substring('Content-Security-Policy:'.length).trim()
const workerCsp=policyFor('/workers/venera-worker.js')
const computeCsp=policyFor('/workers/venera-compute.js')
assert.ok(workerCsp&&computeCsp,'production static Worker CSP missing')
function send(res,body,type='application/json;charset=utf-8',status=200){
  if(res.destroyed||res.writableEnded)return
  res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
  res.end(type.startsWith('application/json')&&!Buffer.isBuffer(body)?JSON.stringify(body):body)
}
async function jsonBody(req){
  let body=''
  for await(const chunk of req){body+=chunk;if(body.length>10000)throw Error('oversized fixture request')}
  return JSON.parse(body)
}
function deferImage(ms,fn){
  const timer=setTimeout(()=>{imageTimers.delete(timer);fn()},ms);imageTimers.add(timer)
}
function serveProxy(req,res,u){
  assert.equal(req.method,'GET')
  const target=new URL(u.searchParams.get('u'))
  assert.equal(target.origin,host)
  assert.equal(target.username,'');assert.equal(target.password,'')
  assert.ok(signed.has(u.searchParams.get('k')),'expected synthetic sign')
  const sourceKey=signed.get(u.searchParams.get('k')).sourceKey
  started.push({sourceKey,path:target.pathname,params:Object.fromEntries(target.searchParams)})
  if(target.pathname==='/search'){
    const q=target.searchParams.get('q'),cursor=target.searchParams.get('cursor')
    if(q==='cycle'){
      const next=cursor===''?'a':cursor==='a'?'b':'a'
      return send(res,{comics:[comic('cycle-'+(cursor||'start'),'Cycle '+cursor)],next})
    }
    if(q==='malformed-cursor'){
      assert.equal(cursor,'','malformed next must never be passed back')
      return send(res,{comics:[comic('malformed-current','Malformed current')],next:{opaque:'not-string'}})
    }
    if(q==='opaque-cursor'){
      assert.ok(['','  %/页😊  '].includes(cursor),'opaque cursor must be preserved exactly')
      return send(res,{comics:[comic('opaque-current','Opaque current')],next:cursor?null:'  %/页😊  '})
    }
    if(q==='more-fixture')return send(res,{comics:[comic('more-search','Legacy full search')],next:null})
    if(q==='aggregate')return send(res,{comics:[comic('aggregate','Fixture aggregate comic')],next:null})
    if(q==='author:Fixture')return send(res,{comics:[grouped],next:null})
    assert.equal(q,'fixture');assert.ok(cursor===''||cursor==='second')
    return send(res,cursor===''?{comics:rows1,next:'second'}:{comics:rows2,next:null})
  }

  if(target.pathname==='/group-directory'){
    assert.equal(sourceKey,'fixture')
    const id=target.searchParams.get('comic')
    if(id==='group-volumes'){
      const a=Object.fromEntries(Array.from({length:20},(_,i)=>[i===19?'shared':'a'+(i+1),i===19?'A shared':'A '+(i+1)]))
      const b=Object.fromEntries(Array.from({length:22},(_,i)=>[i===0?'shared':'b'+(i+1),i===0?'B shared':'B '+(i+1)]))
      return send(res,{id,title:'Fixture volume directory',chapters:{'Volume A':a,'Volume B':b}})
    }
    assert.equal(id,'mixed-volumes')
    return send(res,{id,title:'Fixture mixed volumes',chapters:{prologue:'Prologue','Volume C':{'c-1':'C one','c-2':'C two'},coda:'Coda'}})
  }
  if(target.pathname==='/group-episode'){
    assert.equal(sourceKey,'fixture')
    const id=target.searchParams.get('comic'),ep=target.searchParams.get('ep')
    assert.ok(id==='group-volumes'&&(/^[ab]\d+$/.test(ep)||ep==='shared')||id==='mixed-volumes'&&['prologue','c-1','c-2','coda'].includes(ep))
    return send(res,{images:['/__fixture/direct.png?group='+encodeURIComponent(ep)]})
  }
  if(target.pathname==='/map-catalog'){
    assert.equal(sourceKey,'fixture')
    return send(res,[['Map First',[comic('map-other','Map other comic')]],['Map Second',[comic('map-hook','Map hook comic')]]])
  }
  if(/^\/map-hook-image\/(one|normal|ahead)\.png$/.test(target.pathname)){
    assert.equal(sourceKey,'fixture')
    return send(res,target.pathname.endsWith('/ahead.png')?png2:png1,'image/png')
  }
  if(target.pathname==='/html-abi-search'){
    assert.equal(sourceKey,'fixture')
    return send(res,'<section><p>before</p> text <!-- gap --> <h1 id="title">ABI fixture result</h1> text <a data-id="html-abi">after</a></section>','text/html')
  }
  if(target.pathname==='/neutral-search'){
    assert.equal(sourceKey,'fixture')
    assert.ok(['neutral-fixture','neutral-again','neutral-aggregate'].includes(target.searchParams.get('keyword')))
    const filters=JSON.parse(target.searchParams.get('filters')), cursor=target.searchParams.get('cursor')
    assert.ok(['','second'].includes(cursor))
    const label='Neutral '+filters.join('|')+' '+(cursor||'first')
    const comics=cursor?[comic('neutral-last',label+' last')]:Array.from({length:18},(_,i)=>comic('neutral-'+i,label+' '+i))
    return send(res,{comics,next:cursor?null:'second'})
  }
  if(target.pathname==='/category'){
    assert.equal(sourceKey,'fixture')
    const name=target.searchParams.get('name'), page=Number(target.searchParams.get('page'))
    assert.equal(target.searchParams.get('param'),'all')
    if(name==='preset'){
      const filters=JSON.parse(target.searchParams.get('filters'))
      assert.equal(filters.length,2,'conditional compact filter group')
      assert.ok(['old','new','slow'].includes(filters[0]))
      assert.ok(['all','zh'].includes(filters[1]))
      assert.ok([1,2].includes(page))
      const label='Preset '+filters.join('|')+' '+page
      const reply=()=>send(res,{comics:page===1?Array.from({length:18},(_,i)=>comic(label+'-'+i,label+' '+i)):[comic(label+'-last',label+' last')],maxPage:2})
      if(filters[0]==='slow'){deferImage(1400,()=>{if(!res.destroyed)reply()});return}
      return reply()
    }
    assert.ok(['new','slow'].includes(name))
    assert.ok([1,2].includes(page))
    if(name==='slow'){
      deferImage(1600,()=>{if(!res.destroyed)send(res,{comics:[comic('slow-full','Stale slow full result')],maxPage:1})})
      return
    }
    return send(res,{comics:page===1?Array.from({length:18},(_,i)=>comic('full-'+i,'Full category '+i)):[comic('full-last','Full category last')],maxPage:2})
  }
  if(target.pathname==='/detail'){
    const id=target.searchParams.get('id')
    if(id==='grouped')return send(res,{...grouped,chapters:{'Volume A':{ep1:'Chapter one',ep2:'Chapter two'}}})
    if(id==='short')return send(res,short) // Missing chapters is a single work.
    if(id==='empty')return send(res,{id,title:'Empty fixture',chapters:{}})
    throw Error('Unexpected detail fixture')
  }
  if(target.pathname==='/episode'){
    const id=target.searchParams.get('id'),ep=target.searchParams.get('ep')
    assert.ok(id==='short'&&ep==='null'||id==='grouped'&&['ep1','ep2'].includes(ep),'unexpected chapter identifier')
    return send(res,{images:[host+'/image/'+id+'/'+ep+'/1.png',host+'/image/'+id+'/'+ep+'/2.png']})
  }
  if(/^\/image\/(?:short\/null|grouped\/ep[12])\/[12]\.png$/.test(target.pathname)){
    assert.equal(req.headers['x-proxy-accept'],'image/png','image hook request header')
    activeImages++;maxActiveImages=Math.max(maxActiveImages,activeImages)
    let finished=false
    const done=()=>{if(!finished){finished=true;activeImages--}}
    res.once('close',done);res.once('finish',done)
    const reply=()=>send(res,target.pathname.endsWith('/1.png')?png1:png2,'image/png')
    if(target.pathname==='/image/grouped/ep1/1.png'){
      // The UI must allow image #2 to start while #1 is held. Timeout releases
      // a serialized implementation so the test fails cleanly, not by hanging.
      let released=false
      heldFirst=()=>{if(!released){released=true;reply()}}
      deferImage(3000,heldFirst)
    }else if(target.pathname==='/image/grouped/ep1/2.png'){
      deferImage(100,()=>{reply();heldFirst?.()})
    }else deferImage(80,reply)
    return
  }
  throw Error('Unexpected proxy path: '+target.pathname)
}

const server=createServer(async(req,res)=>{
  try{
    const u=new URL(req.url,'http://127.0.0.1')
    res.setHeader('Content-Security-Policy',u.pathname==='/workers/venera-worker.js'?workerCsp:u.pathname==='/workers/venera-compute.js'?computeCsp:mainCsp)
    if(u.pathname==='/__fixture/harness')return send(res,'<!doctype html><meta charset="utf-8"><title>Venera fixture</title>','text/html')
    if(u.pathname==='/__fixture/hitokoto')return send(res,{hitokoto:'Local fixture'})
    if(u.pathname==='/__fixture/direct.png'){
      directHits++
      const abi=u.searchParams.get('abi')
      if(abi!==null)abiImageHits.push(abi)
      const primitive=u.searchParams.get('primitive')
      if(primitive!==null)primitiveHits.push(primitive)
      const cover=u.searchParams.get('cover')
      if(cover!==null)coverHits.set(cover,(coverHits.get(cover)||0)+1)
      const vertical=u.searchParams.get('vertical')
      if(vertical!==null)verticalHits.set(vertical,(verticalHits.get(vertical)||0)+1)
      return send(res,vertical==='2'?verticalLongPng:directPng,'image/png')
    }
    if(u.pathname==='/api/site-config')return send(res,config)
    if(u.pathname==='/api/comic/sources')return send(res,{sources})
    if(u.pathname==='/api/comic/source-levels')return send(res,{sources:sources.map(({id,is_special})=>({id,is_special:id===1&&specialFixture?1:is_special}))})
    if(anonymousCheck&&['/api/comic/sign','/proxy/fetch'].includes(u.pathname)){
      assert.equal(req.headers.cookie,undefined,'public host transport must omit site cookie')
      assert.equal(req.headers.authorization,undefined,'public host transport must omit site authorization')
      verifiedPublicPaths.push(u.pathname)
    }
    if(u.pathname==='/api/comic/admin/sources/1/login-result'){
      assert.equal(req.method,'POST');assert.equal(req.headers.cookie,'moe_fixture_session=local-only')
      const b=await jsonBody(req);assert.deepEqual(b,{token:'fixture-login-token'});adminSaves++
      return send(res,{savedToken:true,savedCookie:false})
    }
    if(u.pathname==='/api/comic/sign'){
      assert.equal(req.method,'POST')
      const b=await jsonBody(req)
      assert.equal(new URL(b.base).origin,host)
      assert.ok(['raw','fixture'].includes(b.sourceKey))
      assert.equal(typeof b.referer,'string')
      const key='fixture-key-'+signed.size;signed.set(key,b)
      return send(res,{key,ttl:600})
    }
    if(u.pathname==='/proxy/fetch')return serveProxy(req,res,u)
    if(u.pathname.startsWith('/api/comic/')||u.pathname.startsWith('/proxy/'))throw Error('Unexpected comic API: '+u.pathname)
    // Unrelated app shell metadata remains local, with no external forwarding.
    if(u.pathname==='/api/auth/me')return send(res,{admin:false})
    if(u.pathname.startsWith('/api/'))return send(res,{items:[],list:[],sources:[],categories:[],plugins:[],tracks:[],posts:[],links:[],total:0,hasNext:false})
    let file=resolve(dist,'.'+decodeURIComponent(u.pathname))
    assert.ok(file===dist||file.startsWith(dist+sep))
    try{if(!(await stat(file)).isFile())file=resolve(dist,'index.html')}catch{
      if(extname(file))return send(res,'not found','text/plain',404)
      file=resolve(dist,'index.html')
    }
    if(file===resolve(dist,'index.html'))res.setHeader('Content-Security-Policy',mainCsp)
    const body=await readFile(file)
    return send(res,body,mime[extname(file)]||'application/octet-stream')
  }catch(e){
    rejected.push(String(e.message||e));send(res,'fixture denied','text/plain',403)
  }
})
let driver,session,previewSocket
const mediaRequests=[]
let canceledPreviewRequests=0
const slowNetworkIds=new Set()
let abortedPreviewRequests=0
const driverPort=9515
const endpoint='http://127.0.0.1:'+driverPort
async function wd(path,body,method=body===undefined?'GET':'POST'){
  const res=await fetch(endpoint+path,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(90000)})
  const {value}=await res.json()
  if(!res.ok||value?.error)throw Error(value?.message||'WebDriver '+res.status)
  return value
}
const sess=(path,body,method)=>wd('/session/'+session+path,body,method)
const js=(script,args=[])=>sess('/execute/sync',{script,args})
const cdp=(cmd,params)=>sess('/goog/cdp/execute',{cmd,params})
async function wait(script,label,timeout=20000){
  const end=Date.now()+timeout
  do{if(await js(script))return;await pause(150)}while(Date.now()<end)
  const summary=await js('return document.body.innerText.slice(0,500)')
  throw Error('Timed out: '+label+'; page='+summary)
}
const exists=selector=>'return !!document.querySelector('+JSON.stringify(selector)+')'
const textIs=(selector,content)=>'return Array.from(document.querySelectorAll('+JSON.stringify(selector)+')).some(e=>e.textContent.includes('+JSON.stringify(content)+'))'
async function pickElement(selector,match=''){
  const element=await js('return Array.from(document.querySelectorAll(arguments[0])).find(e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height&&(!arguments[1]||e.textContent.includes(arguments[1]))&&!e.disabled)||null',[selector,match])
  assert.ok(element,'visible target '+selector+' '+match)
  return element['element-6066-11e4-a52e-4f735466cecf']
}
async function click(selector,match){
  // Real users scroll controls out from under the sticky navigation before
  // interacting. Scroll only if necessary; keep the actual WebDriver click.
  const id=await pickElement(selector,match)
  await js(`const e=arguments[0],r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    if(hit!==e&&!e.contains(hit))e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});`,[{'element-6066-11e4-a52e-4f735466cecf':id}])
  await pause(120)
  await sess('/element/'+await pickElement(selector,match)+'/click',{})
}
async function fill(selector,text){const id=await pickElement(selector);await sess('/element/'+id+'/clear',{});await sess('/element/'+id+'/value',{text})}
async function selectSource(label){
  await click('.discovery .sel-btn')
  await wait(textIs('.sel-item',label),'source select '+label)
  await click('.sel-item',label)
  await wait(textIs('.discovery .sel-btn',label),'selected source '+label)
}
async function search(text){
  await fill('.discovery .searchbar input',text)
  await click('.discovery .searchbar button[type=submit]')
  await wait(exists('main .mcard'),'search results')
}
async function detail(title){
  await click('main .mcard',title)
  await wait(textIs('.c-info h1',title),'detail '+title)
}
async function decodeImages(expected,mode='blob'){
  await wait('return !!document.querySelector(".c-reader")&&document.querySelectorAll(".c-pages img").length==='+String(expected.length)+'&&Array.from(document.querySelectorAll(".c-pages img")).every(i=>i.complete&&i.naturalWidth&&i.classList.contains("opacity-100"))','actual Vue reader image decode')
  const got=await js('return Array.from(document.querySelectorAll(".c-pages img")).map(i=>({w:i.naturalWidth,h:i.naturalHeight,mode:i.currentSrc.startsWith("blob:")?"blob":"direct"}))')
  assert.deepEqual(got,expected.map(([w,h])=>({w,h,mode})))
}
async function backToResults(title){
  await click('.rd-back')
  await wait(textIs('.c-info h1',title),'reader returns detail')
  await click('.detail-actions .back')
  await wait(textIs('main .mcard',title),'detail returns preserved results')
}

try{
  console.log(execFileSync('google-chrome',['--version'],{encoding:'utf8'}).trim(),execFileSync('chromedriver',['--version'],{encoding:'utf8'}).trim())
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
  const root='http://127.0.0.1:'+server.address().port
  driver=spawn('chromedriver',['--port='+driverPort,'--allowed-ips=127.0.0.1'],{stdio:'inherit'})
  let ready=false
  for(let i=0;i<80;i++){if(await fetch(endpoint+'/status').then(r=>r.ok).catch(()=>false)){ready=true;break}await pause(100)}
  assert.ok(ready,'preinstalled ChromeDriver not ready')
  const created=await wd('/session',{capabilities:{alwaysMatch:{browserName:'chrome','goog:chromeOptions':{args:[
    '--headless=new','--disable-dev-shm-usage','--disable-background-networking','--disable-sync','--no-first-run','--no-default-browser-check',
    '--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--window-size=1440,900'
  ]}}}})
  session=created.sessionId
  console.log('Chrome',created.capabilities.browserVersion)
  // Only the exact invented public image URLs are fulfilled by Chrome CDP;
  // no request can leave the loopback runner (dead proxy + DNS denial).
  const debuggerAddress=created.capabilities['goog:chromeOptions'].debuggerAddress
  assert.match(debuggerAddress,/^localhost:\d+$|^127\.0\.0\.1:\d+$/)
  const targets=await fetch('http://'+debuggerAddress+'/json/list').then(r=>r.json())
  const target=targets.find(p=>p.type==='page');assert.ok(target)
  previewSocket=new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((ok,bad)=>{previewSocket.addEventListener('open',ok,{once:true});previewSocket.addEventListener('error',bad,{once:true})})
  let previewSeq=0;const previewPending=new Map()
  const previewCdp=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++previewSeq;previewPending.set(id,{resolve,reject});previewSocket.send(JSON.stringify({id,method,params}))
  })
  previewSocket.addEventListener('message',async event=>{
    const msg=JSON.parse(event.data)
    if(msg.id){const p=previewPending.get(msg.id);previewPending.delete(msg.id);if(p)(msg.error?p.reject(Error(msg.error.message)):p.resolve(msg.result));return}
    if(msg.method==='Network.loadingFailed'){
      if(slowNetworkIds.has(msg.params.requestId)&&(msg.params.canceled||msg.params.errorText==='net::ERR_ABORTED'))abortedPreviewRequests++
      return
    }
    if(msg.method!=='Fetch.requestPaused')return
    const {request,requestId,networkId}=msg.params
    const path=new URL(request.url).pathname
    try{
      assert.ok(['/sprite.png','/huge.png','/html.png','/slow.png','/body1.png','/body2.png'].includes(path),'unexpected public image URL')
      assert.equal(request.url,media+path);assert.equal(request.method,'GET')
      assert.ok(!Object.keys(request.headers).some(k=>/^(cookie|authorization|referer)$/i.test(k)))
      mediaRequests.push(path)
      if(path==='/slow.png'){if(networkId)slowNetworkIds.add(networkId);await pause(2000)}
      const bytes=path==='/huge.png'?oversized:path==='/html.png'?Buffer.from('<html>not an image</html>'):path==='/body1.png'?png1:path==='/body2.png'?png2:sprite
      try{
        await previewCdp('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[
          {name:'Content-Type',value:path==='/html.png'?'text/html':'image/png'},
          {name:'Content-Length',value:String(bytes.length)},
          {name:'Access-Control-Allow-Origin',value:'*'},{name:'Cache-Control',value:'no-store'}
        ],body:bytes.toString('base64')})
      }catch(error){
        if(path==='/slow.png'){canceledPreviewRequests++;return}
        throw error
      }
    }catch(error){
      rejected.push('preview interceptor: '+String(error));await previewCdp('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'}).catch(()=>{})
    }
  })
  await previewCdp('Network.enable')
  await previewCdp('Fetch.enable',{patterns:[{urlPattern:media+'/*',requestStage:'Request'}]})
  await sess('/timeouts',{script:60000,pageLoad:30000})
  await sess('/url',{url:root+'/__fixture/harness'})
  // Actual module Worker, not vm/source slicing; network requests handled only by local fixtures.
  anonymousCheck=true
  const raw=await sess('/execute/async',{args:[fixtureScript],script:`
    const done=arguments[arguments.length-1],script=arguments[0];
    (async()=>{
      document.cookie='moe_fixture_session=local-only;path=/';
      const w=new Worker('/workers/venera-worker.js',{type:'module'});
      const ck=(value,label)=>{if(!value)throw Error(label)};
      let id=0;
      const send=(message)=>new Promise((resolve,reject)=>{
        const thisId=++id;
        const timer=setTimeout(()=>finish(new Error('Worker timeout '+message.cmd+' '+message.method)),10000);
        function finish(error,value){clearTimeout(timer);w.removeEventListener('message',onMessage);w.removeEventListener('error',onError);error?reject(error):resolve(value)}
        function onError(e){finish(new Error(e.message||'Worker error'))}
        function onMessage({data}){if(data.id!==thisId||data.progress)return;data.ok?finish(null,data):finish(new Error(data.error))}
        w.addEventListener('message',onMessage);w.addEventListener('error',onError);w.postMessage({...message,id:thisId})
      });
      const call=async(method,...args)=>(await send({cmd:'call',sourceKey:'fixture',method,args})).result;
      try{
        const guestScript=String.raw\`class Guest extends ComicSource {
          key='guest';name='Guest inspection';
          comic={loadInfo:async()=>({
            title: await compute('(a,b)=>a+b',2,3),
            subTitle: ['postMessage','fetch','XMLHttpRequest','WebSocket','EventSource','importScripts','Worker','SharedWorker','caches','indexedDB','BroadcastChannel','WebTransport','RTCPeerConnection'].map(n=>{
              let visible=false;for(let owner=self;owner;owner=Object.getPrototypeOf(owner))if(typeof owner[n]!=='undefined')visible=true;
              return visible
            }).join(','),
            description: Convert.hexEncode(Convert.sha256(Convert.encodeUtf8('abc'))),
            extra: await compute('()=>[typeof self.postMessage,typeof self.fetch,typeof self.WebTransport,typeof self.BroadcastChannel].join(",")')
          })}
        }\`;
        const load=await send({cmd:'load',sources:[{key:'raw',script},{key:'duplicate',script},{key:'guest',script:guestScript}]});
        ck(load.loaded.length===2&&load.failed.length===1,'source lifecycle/duplicate');
        const guest=(await send({cmd:'call',sourceKey:'guest',method:'loadComicDetails',args:['fixture']})).result;
        ck(String(guest.title)==='5'&&guest.subTitle==='false,'.repeat(12)+'false','global and inherited capabilities unavailable');
        ck(guest.description==='ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad','same-origin digest under production CSP');
        ck(guest.extra==='undefined,undefined,undefined,undefined','compute Worker sealed under production CSP');
        const loginScript="class AdminFixture extends ComicSource {key='admin-fixture';account={login(){return {token:'fixture-login-token'}}}}";
        const login={cmd:'login',sourceKey:'admin-fixture',script:loginScript,account:'fixture',password:'fixture'};
        let denied=false;
        try{await send({...login,saveUrl:'https://invalid.example.org/api/comic/admin/sources/1/login-result'})}catch{denied=true}
        ck(denied,'admin save rejects another origin before request');
        const saved=await send({...login,saveUrl:'/api/comic/admin/sources/1/login-result'});
        ck(saved.savedToken&&!JSON.stringify(saved).includes('fixture-login-token'),'admin-specific save result');
        const one=await call('__loadExplore',0,1),end=await call('__loadExplore',0,2);
        ck(one.maxPage===1&&one.parts[0].comics[0].id==='grouped'&&end.parts.length===0&&end.maxPage===1,'single explore');
        ck((await call('__loadExplore',1,2)).parts[0].comics[0].id==='mixed1','mixed zero-based');
        ck((await call('__loadExplore',2,1)).comics[0].id==='p1','paged one-based');
        const targets=await call('__loadExplore',3,1);
        ck(targets.parts[0].viewMore.attributes.param==='all'&&targets.parts[1].viewMore==='search:more-fixture','explore target preserved');
        for(let page=1;page<=3;page++){const result=await call('search','cycle',[],page);ck(result.comics.length===1&&result.maxPage===(page===3?3:null),'cursor page '+page)}
        ck((await call('search','cycle',[],4)).comics.length===0,'cursor terminal');
        const malformed=await call('search','malformed-cursor',[],1);
        ck(malformed.comics[0].id==='malformed-current'&&malformed.maxPage===1,'malformed cursor preserves current');
        ck((await call('search','malformed-cursor',[],2)).comics.length===0,'malformed cursor stops');
        const opaque=await call('search','opaque-cursor',[],1);
        ck(opaque.comics[0].id==='opaque-current'&&opaque.maxPage===null,'opaque cursor first');
        ck((await call('search','opaque-cursor',[],2)).maxPage===2,'opaque cursor terminal');
        ck((await call('__categoryParts')).parts[0].items[0].category==='author:Fixture','legacy category target');
        ck((await call('loadComicDetails','grouped')).title==='Fixture grouped comic','detail');
        const eps=(await call('loadEpisodes','grouped')).episodes;
        ck(eps.length===2&&eps[0].group==='Volume A'&&eps[1].id==='ep2','grouped chapters');
        const single=(await call('loadEpisodes','short')).episodes[0];
        ck(single.single&&single.title==='正文'&&(await call('loadEpisodes','empty')).episodes.length===0,'missing/empty chapters');
        ck((await call('loadImages','short',single.single?null:single.id)).images.length===2,'single chapter loadEp');
        return ['production Worker/compute CSP and digest','global and inherited host capabilities sealed','actual anonymous public cookie isolation','admin-only save endpoint','actual module worker','source lifecycle','single-page/mixed/numbered explore','cursor cycle/end','category','detail/grouped/missing/empty chapters'];
      }finally{w.terminate();document.cookie='moe_fixture_session=;Max-Age=0;path=/'}
    })().then(value=>done({value}),error=>done({error:String(error.stack||error)}));
  `})
  assert.ok(!raw.error,raw.error)
  anonymousCheck=false
  assert.ok(verifiedPublicPaths.includes('/api/comic/sign')&&verifiedPublicPaths.includes('/proxy/fetch'))
  assert.equal(adminSaves,1)
  console.log('PASS',JSON.stringify(raw.value))
  // Disable unrelated animation, set a stable narrow reader width, and keep controls visible.
  await cdp('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.origin===${JSON.stringify(root)}){
    localStorage.setItem('moehub_prefs',JSON.stringify({wallpaper:'solid',petals:false,decor:false,carousel:false,wave:false,glass:false,dark:false}));
    localStorage.setItem('moehub_comic_prefs',JSON.stringify({pages:0,rtl:false,zoom:100,width:180,gap:6,autoHide:false}));
  }`})
  await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
  await cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
  await sess('/url',{url:root+'/comic/'})
  await wait(textIs('.discovery .sel-btn','Fixture Venera'),'Vue default source')
  // An opted-in ordinary source receives only local, user-selectable text hints.
  const searchCount=started.filter(x=>x.path==='/search').length
  const field='.discovery .searchbar input'
  await fill(field,'fan')
  await wait(textIs('.searchbar__hints [role="option"]','fantasy'),'explicit source local text suggestion')
  const fieldId=await pickElement(field)
  await sess('/element/'+fieldId+'/value',{text:'\uE015'})
  await wait('return !!document.querySelector(".searchbar__hints [aria-selected=true]")','keyboard selects hint')
  await sess('/element/'+fieldId+'/value',{text:'\uE007'})
  await wait('return document.querySelector(".searchbar input").value==="fantasy "','Enter inserts text only')
  assert.ok(await js(exists('.discovery')))
  assert.equal(started.filter(x=>x.path==='/search').length,searchCount)
  await fill(field,'fan')
  await wait(exists('.searchbar__hints'),'hints reopen with input')
  await sess('/element/'+fieldId+'/value',{text:'\uE00C'})
  await wait('return !document.querySelector(".searchbar__hints")','Escape dismisses')
  assert.equal(await js('return document.querySelector(".searchbar input").value'),'fan')
  assert.equal(await js('return document.activeElement===document.querySelector(".searchbar input")'),true)
  // Escape dismisses the current input's candidates; type a genuinely different
  // token (not WebDriver clear+retype the same value) to reopen suggestions.
  await sess('/element/'+fieldId+'/value',{text:'t'})
  await wait('return document.querySelector(".searchbar input").value==="fant"','changed token after Escape')
  await wait(exists('.searchbar__hints'),'hints reopen after query changes')
  await js('const e=document.querySelector(".searchbar input");e.setSelectionRange(1,1);e.dispatchEvent(new Event("select",{bubbles:true}))')
  await wait('return !document.querySelector(".searchbar__hints")','mid-text caret hides end-token hints')
  await js('const e=document.querySelector(".searchbar input");e.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));e.value="运";e.setSelectionRange(1,1);e.dispatchEvent(new InputEvent("input",{bubbles:true,isComposing:true,data:"运"}))')
  await pause(100)
  assert.equal(await js(exists('.searchbar__hints')),false,'suggestions hidden during IME')
  await js('document.querySelector(".searchbar input").dispatchEvent(new CompositionEvent("compositionend",{bubbles:true,data:"运"}))')
  await wait(textIs('.searchbar__hints [role="option"]','sports'),'Chinese IME result has local hint')
  await click('.searchbar__hints [role="option"]','sports')
  await wait('return document.querySelector(".searchbar input").value==="sports "','click inserts text only')
  assert.equal(await js('return document.activeElement===document.querySelector(".searchbar input")'),true)
  assert.equal(started.filter(x=>x.path==='/search').length,searchCount)
  await fill(field,'')
  console.log('PASS local opted-in neutral hints, keyboard/pointer selection, composition, caret, focus, no automatic search or script callback')
  // The actual browser's category catalog retains targets without automatic requests.
  await wait(textIs('.discovery button','分类'),'category entry')
  await click('.discovery button','分类')
  await wait(textIs('.explore-more','Recent target'),'modern target action')
  await wait(textIs('.explore-more','Legacy target'),'legacy initial action')
  await wait(textIs('.explore-more','Slow target'),'slow initial action')
  assert.equal(started.filter(x=>x.path==='/category'||x.params.q==='more-fixture').length,0)
  assert.equal(await js(textIs('.explore-more','Invalid target')),false)
  assert.equal(await js(textIs('.explore-more','URL target')),false)
  await click('.explore-more','Recent target')
  await wait(textIs('main .mcard','Full category 0'),'modern full category')
  assert.ok(started.some(x=>x.sourceKey==='fixture'&&x.path==='/category'&&x.params.name==='new'&&x.params.param==='all'&&x.params.page==='1'))
  await click('main .pager button[aria-label="下一页"]')
  await wait(textIs('main .mcard','Full category last'),'modern target page 2')
  assert.ok(started.some(x=>x.path==='/category'&&x.params.name==='new'&&x.params.page==='2'))
  await click('.category-group button','Recent target')
  await wait(textIs('main .mcard','Recent sample'),'return to original section')
  // Polished browse layout intentionally hides later compact chips. Open
  // the actual filter drawer rather than clicking hidden DOM controls.
  await click('.category-toggle','筛选')
  await wait(textIs('.category-open .explore-more','Legacy target'),'legacy action in expanded category drawer')
  await click('.category-open .explore-more','Legacy target')
  await wait(textIs('main .mcard','Legacy full search'),'legacy same-source search')
  assert.ok(started.some(x=>x.sourceKey==='fixture'&&x.params.q==='more-fixture'))
  await click('.category-toggle','筛选')
  await wait(textIs('.category-open .explore-more','Slow target'),'slow action in expanded category drawer')
  await click('.category-open .explore-more','Slow target')
  for(let i=0;i<50&&!started.some(x=>x.path==='/category'&&x.params.name==='slow');i++)await pause(50)
  assert.ok(started.some(x=>x.path==='/category'&&x.params.name==='slow'),'slow target started')
  await click('.browse-bar button','返回首页')
  await wait(exists('.discovery .sel-btn'),'leave slow exploration')
  await selectSource('全部书源')
  await pause(1700)
  assert.equal(await js(textIs('main .mcard','Stale slow full result')),false)
  assert.equal(await js(exists('.explore-more')),false)
  await fill(field,'fan')
  assert.equal(await js(exists('.searchbar__hints')),false,'aggregate has no suggestions')
  await selectSource('Fixture Direct')
  await fill(field,'fan')
  assert.equal(await js(exists('.searchbar__hints')),false,'non opted-in source has no suggestions')
  await fill(field,'')
  await selectSource('Fixture Venera')
  await wait(textIs('.discovery button','分类'),'reenter ordinary source')
  await click('.discovery button','分类')
  await wait(textIs('.explore-more','Recent target'),'ordinary action before level refresh')
  specialFixture=true
  const beforeBlocked=started.filter(x=>x.path==='/category').length
  await click('.explore-more','Recent target')
  await wait('return !document.querySelector(".explore-more")','new special level hides action')
  assert.equal(started.filter(x=>x.path==='/category').length,beforeBlocked)
  specialFixture=false
  await click('.browse-bar button','返回首页')
  await wait(exists('.discovery .sel-btn'),'exploration returns home')
  await fill(field,'fan')
  assert.equal(await js(exists('.searchbar__hints')),false,'known special source has no suggestions')
  await fill(field,'')
  console.log('PASS aggregate, non opted-in and known special source do not show tag hints')
  console.log('PASS explicit Venera viewMore modern/legacy, page 2, original section, special recheck and source switch cancellation')
  await search('fixture')
  await wait(textIs('main .mcard','Fixture grouped comic'),'first search result')
  await wait(exists('main .pager button[aria-label="下一页"]'),'search next enabled')
  await detail('Fixture grouped comic')
  await wait(textIs('.c-ep','Volume A · Chapter one'),'grouped chapter in actual directory')
  await click('.c-ep','Chapter one')
  await decodeImages([[2,3],[3,2]])
  assert.ok(maxActiveImages>=2,'reader serialized the two independent image transfers')
  console.log('PASS Vue grouped chapter, PNG decode and parallel image transfer',maxActiveImages)
  await click('.rd-action','下一话')
  await wait(textIs('.rd-top-title','Chapter two'),'next chapter')
  await decodeImages([[2,3],[3,2]])
  await backToResults('Fixture grouped comic')
  await click('main .pager button[aria-label="下一页"]')
  await wait(textIs('main .mcard','Fixture single comic'),'last search page')
  await wait('return !document.querySelector(\'main .pager button[aria-label="下一页"]\')','terminal search page')
  await detail('Fixture single comic')
  await wait(textIs('.c-ep','正文'),'single no-chapters UI')
  await click('.c-ep','正文')
  await decodeImages([[2,3],[3,2]])
  await backToResults('Fixture single comic')
  await wait(textIs('main .pager','第 2 页'),'preserved page after reader/detail return')
  console.log('PASS Vue cursor next/terminal, missing-chapter read and return to page 2')
  await click('.browse-bar button','返回首页')
  await wait(exists('.discovery .sel-btn'),'search returns home')
  await selectSource('全部书源')
  await search('aggregate')
  await wait(textIs('main .mcard','Fixture aggregate comic'),'aggregate worker result')
  await wait(textIs('main .mcard','Fixture direct comic'),'aggregate direct result')
  await detail('Fixture direct comic')
  await wait(textIs('.c-ep','Direct chapter'),'direct chapter')
  await click('.c-ep','Direct chapter')
  await decodeImages([[4,2]],'direct')
  assert.ok(directHits>0,'local public direct PNG not served')
  await click('.rd-top-btn','')
  await wait(exists('.c-set'),'reader layout settings')
  await click('.c-set .c-seg button','单页')
  await click('.c-set button[aria-label="关闭设置"]')
  await backToResults('Fixture direct comic')
  console.log('PASS aggregate search and actual anonymous local direct PNG decode')
  await detail('Fixture public preview')
  await wait(exists('.comic-public-preview'),'static preview panel')
  assert.equal(mediaRequests.length,0,'closed preview must not fetch anything')
  await click('.comic-public-preview button','展开预览')
  await wait('return document.querySelectorAll(".preview-tile .preview-image").length===12&&document.querySelectorAll(".preview-tile img").length===11&&Array.from(document.querySelectorAll(".preview-tile img")).every(i=>i.complete&&i.naturalWidth)','preview first page decoded and one crop rejected')
  assert.equal(mediaRequests.filter(x=>x==='/sprite.png').length,1,'same sprite requested more than once')
  const checkPixels=await js(`return [0,1].map(i=>{
    const img=document.querySelector('[data-preview-index="'+i+'"] img'),c=document.createElement('canvas')
    c.width=img.naturalWidth;c.height=img.naturalHeight
    const ctx=c.getContext('2d');ctx.drawImage(img,0,0)
    return [img.naturalWidth,img.naturalHeight,...ctx.getImageData(0,0,1,1).data]
  })`)
  assert.deepEqual(checkPixels,[[2,2,255,0,0,255],[2,2,0,0,255,255]],'actual crop pixel colors')
  assert.ok(await js(`return document.querySelector('.preview-tile[data-preview-index="2"]').textContent.includes("预览不可用")`))
  await click('.comic-public-preview button','下一批预览')
  await wait('return document.querySelectorAll(".preview-tile").length===4&&document.querySelectorAll(".preview-tile").length>0&&Array.from(document.querySelectorAll(".preview-tile")).filter(e=>e.textContent.includes("预览不可用")).length>=2','oversize and HTML rejected')
  for(let i=0;i<50&&!mediaRequests.includes('/slow.png');i++)await pause(40)
  assert.ok(mediaRequests.includes('/slow.png'),'cancel fixture did not start')
  assert.equal(mediaRequests.filter(x=>x==='/sprite.png').length,1,'same public sprite should reuse compressed cache across preview pages')
  await click('.comic-public-preview button','收起预览')
  await pause(2200)
  assert.equal(await js('return document.querySelectorAll(".preview-tile").length'),0,'closed preview owns no tiles')
  await click('.comic-public-preview button','展开预览')
  await wait(`return document.querySelector('.preview-tile[data-preview-index="1"] img')?.complete`,'preview reopens')
  await click('.preview-tile[data-preview-index="1"] button','阅读')
  await wait(textIs('.rd-page','2'),'explicit preview jump to original page 2')
  await decodeImages([[3,2]],'direct')
  await backToResults('Fixture public preview')
  await detail('Fixture public preview')
  await wait(exists('.comic-public-preview'),'preview after reader return')
  await click('.comic-public-preview button','展开预览')
  await wait('return document.querySelectorAll(".preview-tile img").length===11','preview loaded after return')
  const beforeSlow=mediaRequests.filter(x=>x==='/slow.png').length
  await click('.comic-public-preview button','下一批预览')
  for(let i=0;i<50&&mediaRequests.filter(x=>x==='/slow.png').length===beforeSlow;i++)await pause(40)
  assert.ok(mediaRequests.filter(x=>x==='/slow.png').length>beforeSlow,'switch cancel fixture did not start')
  await click('.detail-actions .back')
  await wait(exists('main .mcard'),'preview leaves detail')
  await click('.browse-bar button','返回首页')
  await wait(exists('.discovery .sel-btn'),'preview returns home')
  await selectSource('Fixture Venera')
  await pause(2200)
  assert.equal(await js('return document.querySelectorAll(".preview-tile img").length'),0,'stale preview after switching source')
  assert.ok(!mediaRequests.includes('/bad.svg')&&!mediaRequests.includes('/private.png'),'invalid URLs were requested')
  assert.ok(abortedPreviewRequests>0||canceledPreviewRequests>0,'Chrome did not observe cancellation of delayed preview fetch')
  console.log('PASS static public preview pixel crop, atlas dedup, paging, bounds/size/MIME, click page2, close and source switch cancellation',JSON.stringify({mediaRequests,canceledPreviewRequests,abortedPreviewRequests}))
  await selectSource('Fixture Uncertain')
  await search('fixture')
  await detail('Fixture unavailable pipeline')
  await click('.comic-public-preview button','展开预览')
  await wait('return document.querySelector(".preview-tile img")?.complete','uncertain source static preview loaded')
  const beforeUncertainBody = mediaRequests.filter(p=>p==='/body1.png').length
  await click('.preview-tile button','阅读')
  await wait(textIs('.c-info h1','Fixture unavailable pipeline'),'unknown preview returns to detail')
  assert.equal(await js(exists('.c-reader')),false)
  assert.equal(mediaRequests.filter(p=>p==='/body1.png').length,beforeUncertainBody,'unexpected direct page from unknown preview')
  await click('.c-ep','正文')
  await wait(textIs('.c-state','无法确认漫画图片处理方式，请重试。'),'unknown pipeline explicit reader error')
  assert.equal(await js(exists('.c-pages img')),false)
  assert.equal(await js(exists('.c-immersive-page')),false,'no badge on unknown pipeline error')
  assert.equal(await js('return document.body.textContent.includes("synthetic private diagnostic")'),false)
  assert.equal(mediaRequests.filter(p=>p==='/body1.png').length,beforeUncertainBody,'unknown pipeline must not load raw image')
  await click('.c-state-btn','重试')
  await decodeImages([[2,3]],'direct')
  assert.equal(mediaRequests.filter(p=>p==='/body1.png').length,beforeUncertainBody+1,'explicit retry after confirmed no-hook')
  await backToResults('Fixture unavailable pipeline')
  console.log('PASS uncertain pipeline fails closed, static preview does not jump, explicit retry recovers after known result')
  await click('.browse-bar button','返回首页')
  await selectSource('Fixture Direct')
  await search('long-fixture')
  await detail('Fixture long chapter')
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true})
  await cdp('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5})
  await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'},{name:'prefers-reduced-motion',value:'reduce'}]})
  const beforeLong=directHits
  await click('.c-ep','Long chapter')
  await click('.rd-top-btn','')
  await wait(exists('.c-set'),'mobile reader layout settings')
  await click('.c-set .c-seg button','条漫')
  await click('.c-set button[aria-label="关闭设置"]')
  await wait(`return document.querySelectorAll('.c-pages > [data-image-index]').length===274&&document.querySelector('.c-pages [data-image-index="0"] img')?.naturalWidth>0`,'long chapter placeholders and decoded first page')
  assert.equal(await js('return getComputedStyle(document.querySelector(".c-reader")).backgroundColor'),'rgb(14, 15, 18)')
  assert.ok(await js('return document.querySelector(".rd-top").getBoundingClientRect().bottom>0&&document.querySelector(".rd-bottom").getBoundingClientRect().top<innerHeight'))
  assert.ok(directHits-beforeLong<40,'long strip must not eagerly download chapter')
  await js(`document.querySelector('.c-pages [data-image-index="137"]').scrollIntoView({block:'center'})`)
  await wait(`return document.querySelector('.c-pages [data-image-index="137"] img')?.naturalWidth>0`,'long chapter visible middle image')
  assert.ok(directHits-beforeLong<65,'long strip scroll must remain lazy')
  assert.ok(await js('return document.querySelector(".rd-top").getBoundingClientRect().bottom>0&&document.querySelector(".rd-page").textContent.includes("/274")'))
  await wait(`const label=document.querySelector('.rd-page b')?.textContent,n=Number(label)-1;
    return n>100&&n<170&&!!document.querySelector('.c-pages [data-image-index="'+n+'"] img.opacity-100')?.naturalWidth`,'current middle page is decoded')
  const middlePage=await js(`return document.querySelector('.rd-page').textContent.match(/[0-9]+(?:–[0-9]+)?[/]274/)[0]`)
  assert.ok(Number(middlePage.split('/')[0])>100&&Number(middlePage.split('/')[0])<170,'middle page number')
  const centerTap=async(fraction=.5)=>{
    const {x,y}=await js('return {x:Math.floor(innerWidth*arguments[0]),y:Math.floor(innerHeight/2)}',[fraction])
    // A closing settings drawer can still cover the content during its real
    // leave transition. Wait until the requested touch point actually hits
    // reader content; never dispatch a forced click through the overlay.
    await wait(`return !!document.elementFromPoint(${x},${y})?.closest(".c-content")`,'reader touch point reachable after UI transition')
    await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]})
    await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  }
  const assertHiddenBadge=async(expected,fraction=.5)=>{
    await centerTap(fraction)
    await wait(exists('.c-reader.is-chrome-hidden'),'reader controls hidden by actual touch')
    await wait(exists('.c-immersive-page'),'decoded immersive badge is visible')
    const got=await js(`const el=document.querySelector('.c-immersive-page'),r=el.getBoundingClientRect(),c=getComputedStyle(el);
      return {label:el.textContent.match(/[0-9]+(?:–[0-9]+)?[/]274/)[0],pointer:c.pointerEvents,inside:r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,opacity:c.opacity}`)
    assert.deepEqual(got,{label:expected,pointer:'none',inside:true,opacity:'1'})
    assert.equal(await js('return document.querySelector(".rd-top").inert&&document.querySelector(".rd-bottom").inert'),true)
  }
  const restoreChrome=async(fraction=.5)=>{
    await centerTap(fraction)
    await wait('return !document.querySelector(".c-reader.is-chrome-hidden")&&!document.querySelector(".c-immersive-page")','touch restores controls with no duplicate badge')
  }
  await wait('return Array.from(document.querySelectorAll(".c-pages img")).every(i=>i.complete&&i.naturalWidth>0)','settled current strip images')
  await pause(350)
  const beforeBadgeHits=directHits,beforeBadgeScroll=await js('return scrollY')
  await assertHiddenBadge(middlePage)
  await restoreChrome()
  assert.ok(Math.abs((await js('return scrollY'))-beforeBadgeScroll)<=1,'badge must not change scroll')
  assert.equal(directHits,beforeBadgeHits,'badge touch must not request new images')
  const savedBeforeToggle=await js('return localStorage.getItem("moehub_comic_prefs")')
  await click('.rd-top-btn','')
  await wait(exists('.c-set'),'immersive badge setting')
  const badgeSwitch='.c-set [aria-label="沉浸时显示页码"]'
  assert.equal(await js('return document.querySelector(arguments[0]).getAttribute("aria-checked")',[badgeSwitch]),'true')
  await click(badgeSwitch,'开启')
  await click('.c-set button[aria-label="关闭设置"]')
  await centerTap()
  await wait(exists('.c-reader.is-chrome-hidden'),'immersive controls hidden with badge disabled')
  assert.equal(await js(exists('.c-immersive-page')),false)
  await restoreChrome()
  await click('.rd-top-btn','')
  await click(badgeSwitch,'关闭')
  await click('.c-set button[aria-label="关闭设置"]')
  assert.equal(await js('return localStorage.getItem("moehub_comic_prefs")'),savedBeforeToggle,'badge preference is session-only')
  await click('.rd-top-btn','')
  await wait(exists('.c-set'),'long chapter settings on mobile')
  await click('.c-set .c-seg button','单页')
  await click('.c-set button[aria-label="关闭设置"]')
  await wait('return document.querySelectorAll(".c-pages > [data-image-index]").length<=2&&Array.from(document.querySelectorAll(".c-pages img")).some(i=>i.naturalWidth>0)','switch long chapter to single page')
  assert.ok(await js('return document.querySelector(".rd-top").getBoundingClientRect().bottom>0&&document.querySelector(".rd-bottom").getBoundingClientRect().top<innerHeight'))
  const singlePage=await js(`return document.querySelector('.rd-page').textContent.match(/[0-9]+[/]274/)[0]`)
  await assertHiddenBadge(singlePage)
  await restoreChrome()
  await click('.rd-top-btn','')
  await click('.c-set .c-seg button','双页')
  await click('.c-set button[aria-label="关闭设置"]')
  await wait('return Array.from(document.querySelectorAll(".c-pages > [data-image-index]")).filter(e=>e.style.display!=="none"&&e.querySelector("img.opacity-100")?.naturalWidth>0).length===2','double-page spread actually decoded')
  const doublePage=await js(`return document.querySelector('.rd-page').textContent.match(/[0-9]+–[0-9]+[/]274/)[0]`)
  await assertHiddenBadge(doublePage)
  await restoreChrome()
  const tapSwitch='.c-set [aria-label="轻点两侧翻页"]'
  const currentSpread=()=>js(`return document.querySelector('.rd-page').textContent.match(/[0-9]+–[0-9]+[/]274/)[0]`)
  const decodedSpread=()=>wait('return Array.from(document.querySelectorAll(".c-pages > [data-image-index]")).filter(e=>e.style.display!=="none"&&e.querySelector("img.opacity-100")?.naturalWidth>0).length===2','current spread decoded')
  await click('.rd-top-btn','')
  assert.equal(await js('return document.querySelector(arguments[0]).getAttribute("aria-checked")',[tapSwitch]),'true')
  await click('.c-set button[aria-label="关闭设置"]')
  const firstSpreadNumber=Number(doublePage.split('–')[0])
  await centerTap(.82)
  await wait(`return Number(document.querySelector('.rd-page b').textContent.split('–')[0])===${firstSpreadNumber+2}`,'enabled right-side tap turns one spread')
  await decodedSpread()
  await click('.rd-top-btn','')
  const beforeTapPrefs=await js('return localStorage.getItem("moehub_comic_prefs")')
  await click(tapSwitch,'开启')
  await click('.c-set button[aria-label="关闭设置"]')
  const disabledSpread=await currentSpread()
  await pause(350)
  const beforeDisabledHits=directHits
  await assertHiddenBadge(disabledSpread,.82)
  await restoreChrome(.18)
  assert.equal(await currentSpread(),disabledSpread,'disabled side taps must preserve current spread')
  assert.equal(directHits,beforeDisabledHits,'disabled side taps must not fetch additional images')
  const {x0,x1,y}=await js('return {x0:Math.floor(innerWidth*.8),x1:Math.floor(innerWidth*.2),y:Math.floor(innerHeight*.5)}')
  await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x0,y,id:1}]})
  await cdp('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x1,y,id:1}]})
  await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  await wait(`return Number(document.querySelector('.rd-page b').textContent.split('–')[0])===${firstSpreadNumber+4}`,'disabled side tap still allows actual left swipe')
  await decodedSpread()
  await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowLeft',code:'ArrowLeft',windowsVirtualKeyCode:37})
  await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowLeft',code:'ArrowLeft',windowsVirtualKeyCode:37})
  await wait(`return Number(document.querySelector('.rd-page b').textContent.split('–')[0])===${firstSpreadNumber+2}`,'disabled side tap still allows keyboard turn')
  await decodedSpread()
  await click('.rd-top-btn','')
  await click(tapSwitch,'关闭')
  await click('.c-set button[aria-label="关闭设置"]')
  assert.equal(await js('return localStorage.getItem("moehub_comic_prefs")'),beforeTapPrefs,'tap preference is session only')
  console.log('PASS paged side tap opt-out, actual side touch only toggles chrome, swipe/keyboard still turn pages, no extra request or persistence')
  // Actual RTL physical order and directional gestures, not just a helper test.
  await pause(350)
  const beforeRtlHits=directHits,rtlStart=Number((await currentSpread()).split('–')[0])
  await click('.rd-top-btn','')
  await click('.c-set .c-chip','从左到右')
  await click('.c-set button[aria-label="关闭设置"]')
  await wait('return getComputedStyle(document.querySelector(".c-pages")).flexDirection==="row-reverse"','RTL layout physically reversed')
  await decodedSpread()
  const visibleOrder=await js(`return Array.from(document.querySelectorAll('.c-pages > [data-image-index]'))
    .filter(e=>e.style.display!=='none').map(e=>({index:Number(e.getAttribute('data-image-index')),x:e.getBoundingClientRect().left}))`)
  assert.equal(visibleOrder.length,2)
  assert.equal(visibleOrder[0].index,rtlStart-1)
  assert.equal(visibleOrder[1].index,rtlStart)
  assert.ok(visibleOrder[0].x>visibleOrder[1].x,'first logical page lies on right of second page')
  assert.equal(directHits,beforeRtlHits,'RTL direction change itself does not refetch')
  const waitSpreadStart=n=>wait(`return Number(document.querySelector('.rd-page b').textContent.split('–')[0])===${n}`,'RTL double-page logical position')
  const realSwipeRight=async()=>{
    await wait(`return !!document.elementFromPoint(${x1},${y})?.closest(".c-content")`,'RTL swipe begins on reader')
    await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x1,y,id:1}]})
    await cdp('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x0,y,id:1}]})
    await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  }
  const realArrowRight=async()=>{
    await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39})
    await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39})
  }
  await centerTap(.18)
  await waitSpreadStart(rtlStart+2)
  await decodedSpread()
  await centerTap(.82)
  await waitSpreadStart(rtlStart)
  await decodedSpread()
  await realSwipeRight()
  await waitSpreadStart(rtlStart+2)
  await decodedSpread()
  await realArrowRight()
  await waitSpreadStart(rtlStart)
  await decodedSpread()
  await pause(450) // Respect the existing post-swipe accidental-click guard.
  await assertHiddenBadge(await currentSpread())
  await restoreChrome()
  await click('.rd-top-btn','')
  await click('.c-set .c-seg button','单页')
  await click('.c-set button[aria-label="关闭设置"]')
  const waitSingle=n=>wait(`return Number(document.querySelector('.rd-page b')?.textContent)===${n}&&Array.from(document.querySelectorAll('.c-pages > [data-image-index]')).filter(e=>e.style.display!=='none'&&e.querySelector('img.opacity-100')?.naturalWidth>0).length===1`,'RTL single-page logical position and decoded image')
  await waitSingle(rtlStart)
  await centerTap(.18)
  await waitSingle(rtlStart+1)
  await centerTap(.82)
  await waitSingle(rtlStart)
  await realSwipeRight()
  await waitSingle(rtlStart+1)
  await realArrowRight()
  await waitSingle(rtlStart)
  await pause(450) // Respect the existing post-swipe accidental-click guard.
  await assertHiddenBadge(rtlStart+'/274')
  await restoreChrome()
  await click('.rd-back')
  await wait(textIs('.c-info h1','Fixture long chapter'),'RTL returns to chapter detail')
  await click('.c-info button','继续阅读')
  await waitSingle(rtlStart)
  assert.equal(await js('return getComputedStyle(document.querySelector(".c-pages")).flexDirection'),'row-reverse')
  await backToResults('Fixture long chapter')
  console.log('PASS RTL double/single physical order, actual left/right touch, right swipe, keyboard, page badge, exact resume position')

  // Independent local no-store image fixture; verify actual mounted decoded
  // nodes survive a cover regroup, not just browser cache behavior.
  await click('.browse-bar button','返回首页')
  await search('cover-fixture')
  await detail('Fixture cover spreads')
  await click('.c-ep','Even cover chapter')
  await click('.rd-top-btn','')
  await click('.c-set .c-seg button','双页')
  await click('.c-set .c-chip','从右到左')
  const coverSwitch='.c-set [aria-label="双页首页单图"]'
  assert.equal(await js('return document.querySelector(arguments[0]).getAttribute("aria-checked")',[coverSwitch]),'false')
  await click('.c-set button[aria-label="关闭设置"]')
  const coverLabel=()=>js(`return document.querySelector('.rd-page').textContent.trim()`)
  const waitCoverLabel=label=>wait(`return document.querySelector('.rd-page')?.textContent.trim()===${JSON.stringify(label)}`,'cover spread '+label)
  const waitDecodedIndices=indices=>wait(`return ${JSON.stringify(indices)}.every(i=>document.querySelector('.c-pages [data-image-index="'+i+'"] img.opacity-100')?.naturalWidth>0)`,'cover decoded '+indices.join(','))
  const visibleIndices=()=>js(`return Array.from(document.querySelectorAll('.c-pages > [data-image-index]')).filter(e=>e.style.display!=='none').map(e=>Number(e.getAttribute('data-image-index')))`)
  const toggleCover=async(enabled)=>{
    await click('.rd-top-btn','')
    await click(coverSwitch,enabled?'关闭':'开启')
    await click('.c-set button[aria-label="关闭设置"]')
  }
  const snapshotCover=async()=>{
    const indices=await js(`window.fixtureCoverNodes=new Map(Array.from(document.querySelectorAll('.c-pages > [data-image-index]')).filter(e=>e.querySelector('img.opacity-100')?.naturalWidth>0).map(e=>[Number(e.getAttribute('data-image-index')),e.querySelector('img')]));
       return [...window.fixtureCoverNodes.keys()]`)
    return {indices, counts:new Map(coverHits)}
  }
  const assertSameNodes=async(old,chapter='even')=>{
    assert.ok(await js(`return [...window.fixtureCoverNodes.entries()].every(([i,node])=>document.querySelector('.c-pages [data-image-index="'+i+'"] img')===node)`),'already decoded no-store image elements retained')
    for(const i of old.indices)assert.equal(coverHits.get(chapter+'-'+i),old.counts.get(chapter+'-'+i),'regroup did not refetch decoded '+i)
    assert.ok(await js('return document.querySelectorAll(".c-pages > [data-image-index]").length<=5'),'cover transition keeps at most five nodes')
  }
  const visibleCount=async(expected)=>assert.deepEqual(await visibleIndices(),expected)
  const seekCover=async(indexOneBased)=>{
    await click('.rd-top-btn','')
    await wait(exists('.c-set input[aria-label="跳转到图片"]'),'cover seek control')
    await js(`const slider=document.querySelector('.c-set input[aria-label="跳转到图片"]');slider.value=String(arguments[0]);slider.dispatchEvent(new Event('input',{bubbles:true}));slider.dispatchEvent(new Event('change',{bubbles:true}));`,[indexOneBased])
    await click('.c-set button[aria-label="关闭设置"]')
  }
  const beforeCoverPrefs=await js('return localStorage.getItem("moehub_comic_prefs")')
  await waitCoverLabel('1–2/274');await waitDecodedIndices([0,1,2,3])
  const coverFirst=await snapshotCover()
  assert.deepEqual(coverFirst.indices,[0,1,2,3])
  await toggleCover(true)
  await waitCoverLabel('1/274');await visibleCount([0]);await assertSameNodes(coverFirst)
  await assertHiddenBadge('1/274');await restoreChrome()
  await toggleCover(false)
  await waitCoverLabel('1–2/274');await visibleCount([0,1]);await assertSameNodes(coverFirst)
  await toggleCover(true)
  await waitCoverLabel('1/274');await assertSameNodes(coverFirst)
  await centerTap(.82)
  await waitCoverLabel('2–3/274');await waitDecodedIndices([1,2,3,4]);await visibleCount([1,2])
  assert.equal(await js('return document.querySelectorAll(".c-pages > [data-image-index]").length'),4,'active turn releases transition-only nodes')
  // At a nonzero anchor only the new necessary neighbour can load. Repeated
  // toggles must neither drift the logical image nor recreate old nodes.
  await seekCover(138)
  await waitCoverLabel('138–139/274');await waitDecodedIndices([137,138,139,140])
  const midCover=await snapshotCover()
  assert.deepEqual(midCover.indices,[137,138,139,140])
  const newNeighbourBefore=coverHits.get('even-136')||0
  await toggleCover(false)
  await waitCoverLabel('137–138/274');await waitDecodedIndices([136,137,138,139,140])
  await assertSameNodes(midCover)
  assert.equal(coverHits.get('even-136'),newNeighbourBefore+1,'new necessary neighbour loads precisely once')
  const midUnion=await snapshotCover()
  await toggleCover(true)
  await waitCoverLabel('138–139/274');await assertSameNodes(midUnion)
  await toggleCover(false)
  await waitCoverLabel('137–138/274');await assertSameNodes(midUnion)
  await toggleCover(true)
  await waitCoverLabel('138–139/274');await assertSameNodes(midUnion)
  assert.equal(await js('return localStorage.getItem("moehub_comic_prefs")'),beforeCoverPrefs,'cover setting remains session-only')
  await click('.rd-back')
  await wait(textIs('.c-info h1','Fixture cover spreads'),'cover returns to chapter detail')
  await click('.c-info button','继续阅读')
  await waitCoverLabel('138–139/274');await waitDecodedIndices([137,138])
  await seekCover(274)
  await waitCoverLabel('274/274');await waitDecodedIndices([273]);await visibleCount([273])
  await click('.rd-top-btn','')
  await click('.c-set .c-chip','从左到右')
  await click('.c-set button[aria-label="关闭设置"]')
  await centerTap(.18) // RTL next across the chapter boundary.
  await waitCoverLabel('1/5');await waitDecodedIndices([0]);await visibleCount([0])
  await centerTap(.82) // RTL previous from first page -> even chapter last page.
  await waitCoverLabel('274/274');await waitDecodedIndices([273]);await visibleCount([273])
  await centerTap(.18)
  await waitCoverLabel('1/5');await waitDecodedIndices([0])
  await seekCover(5)
  await waitCoverLabel('4–5/5');await waitDecodedIndices([3,4]);await visibleCount([3,4])
  await toggleCover(false)
  await seekCover(5)
  await waitCoverLabel('5/5');await waitDecodedIndices([4]);await visibleCount([4])
  await backToResults('Fixture cover spreads')
  // Restore the long fixture's existing result context was replaced by this
  // cover search; the subsequent empty chapter can use the same source.
  console.log('PASS cover solo default off, no-store decoded DOM retained, at most five nodes, repeated toggle anchor, seek/resume, LTR/RTL cross-chapter, odd/even last spread')
  await click('.browse-bar button','返回首页')
  await search('vertical-fixture')
  await detail('Fixture vertical single')
  await click('.c-ep','Vertical chapter')
  await click('.rd-top-btn','')
  await click('.c-set .c-seg button','单页')
  const verticalSwitch='.c-set [aria-label="单页竖向翻页"]'
  assert.equal(await js('return document.querySelector(arguments[0]).getAttribute("aria-checked")',[verticalSwitch]),'false')
  const savedVerticalPrefs=await js('return localStorage.getItem("moehub_comic_prefs")')
  await click('.c-set button[aria-label="关闭设置"]')
  const waitVerticalPage=n=>wait(`return document.querySelector('.rd-page b')?.textContent===String(${n})&&document.querySelector('.c-pages [data-image-index="'+(${n}-1)+'"] img.opacity-100')?.naturalWidth>0`,'vertical fixture page '+n+' decoded')
  await waitVerticalPage(1)
  assert.equal(await js(exists('.vertical-page-fit')),false,'default horizontal')
  await waitDecodedIndices([0,1])
  await pause(300)
  const beforeVerticalToggle=new Map(verticalHits)
  await click('.rd-top-btn','')
  await click(verticalSwitch,'关闭')
  await click('.c-set button[aria-label="关闭设置"]')
  await wait(exists('.vertical-page-fit'),'current decoded short image fits real visual viewport')
  assert.equal(await js('return getComputedStyle(document.querySelector(".c-paged")).touchAction.includes("pan-x")'),true)
  assert.deepEqual([...verticalHits],[...beforeVerticalToggle],'axis setting itself must not fetch')
  assert.equal(await js('return localStorage.getItem("moehub_comic_prefs")'),savedVerticalPrefs,'vertical mode stays session only')
  const verticalTap=async(fraction)=>{
    const {x,y}=await js('return {x:Math.floor(innerWidth*.5),y:Math.floor(innerHeight*arguments[0])}',[fraction])
    await wait(`return !!document.elementFromPoint(${x},${y})?.closest(".c-content")`,'vertical tap target actually reachable')
    await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]})
    await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  }
  const verticalUpSwipe=async()=>{
    const {x,y0,y1}=await js('return {x:Math.floor(innerWidth/2),y0:Math.floor(innerHeight*.76),y1:Math.floor(innerHeight*.26)}')
    await wait(`return !!document.elementFromPoint(${x},${y0})?.closest(".c-content")`,'up swipe target actually reachable')
    await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:y0,id:1}]})
    for(let i=1;i<=4;i++){
      await cdp('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:Math.round(y0+(y1-y0)*i/4),id:1}]})
      await pause(35)
    }
    await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  }
  const verticalKey=async(key,code)=>{
    await cdp('Input.dispatchKeyEvent',{type:'keyDown',key,code:key,windowsVirtualKeyCode:code})
    await cdp('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode:code})
  }
  await verticalTap(.8)
  await waitVerticalPage(2);await wait(exists('.vertical-page-fit'),'next short image remains fit')
  await verticalTap(.2)
  await waitVerticalPage(1);await wait(exists('.vertical-page-fit'),'previous short image fit')
  await verticalUpSwipe()
  await waitVerticalPage(2);await wait(exists('.vertical-page-fit'),'actual vertical swipe turns fit page')
  await verticalKey('ArrowUp',38)
  await waitVerticalPage(1);await wait(exists('.vertical-page-fit'),'ArrowUp previous')
  await verticalKey('ArrowDown',40)
  await waitVerticalPage(2);await wait(exists('.vertical-page-fit'),'ArrowDown next')
  // The next page is much taller than the viewport. Do not force-fit it or
  // take over its native vertical scroll, even with vertical option selected.
  await verticalKey('ArrowDown',40)
  await waitVerticalPage(3)
  await wait('return !document.querySelector(".vertical-page-fit")&&document.scrollingElement.scrollHeight>innerHeight+50','tall image loses fit and keeps scroll')
  assert.ok(await js('return getComputedStyle(document.querySelector(".c-paged")).touchAction.includes("pan-y")'))
  assert.ok(await js('return document.querySelector(".c-pages img").getBoundingClientRect().height>innerHeight'),'long image retains its real scrollable height')
  await pause(450)
  const initialLongScroll=await js('return scrollY')
  await verticalUpSwipe()
  await wait(`return scrollY>${initialLongScroll+50}`,'actual long image swipe scrolls natively')
  assert.equal(await coverLabel(),'3/5','long native scroll does not turn page')
  await verticalKey('ArrowDown',40)
  assert.equal(await coverLabel(),'3/5','ArrowDown not intercepted on long image')
  // RTL horizontal fallback remains available for the long image.
  await realSwipeRight()
  await waitVerticalPage(4)
  await wait(exists('.vertical-page-fit'),'short image fit restored after horizontal fallback')
  await pause(450)
  await click('.rd-top-btn','')
  await js(`const slider=document.querySelector('#comic-zoom');slider.value='150';slider.dispatchEvent(new Event('input',{bubbles:true}));slider.dispatchEvent(new Event('change',{bubbles:true}))`)
  await click('.c-set button[aria-label="关闭设置"]')
  await wait('return !document.querySelector(".vertical-page-fit")&&!!document.querySelector(".c-paged.zoomed")','zoom suspends vertical touch policy')
  assert.equal(await js('return getComputedStyle(document.querySelector(".c-paged")).touchAction.includes("pan-x")'),false)
  await verticalKey('ArrowDown',40)
  assert.equal(await coverLabel(),'4/5','zoomed ArrowDown is native')
  await click('.rd-top-btn','')
  await js(`const slider=document.querySelector('#comic-zoom');slider.value='100';slider.dispatchEvent(new Event('input',{bubbles:true}));slider.dispatchEvent(new Event('change',{bubbles:true}))`)
  await click('.c-set button[aria-label="关闭设置"]')
  await js('window.scrollTo(0,0)')
  await wait(exists('.vertical-page-fit'),'fit restored after zoom reset')
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:160,deviceScaleFactor:2,mobile:true})
  await wait('return !document.querySelector(".vertical-page-fit")','shorter visual viewport revokes fit')
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true})
  await js('window.scrollTo(0,0)')
  await wait(exists('.vertical-page-fit'),'fit restored after viewport resize')
  await cdp('Emulation.setPageScaleFactor',{pageScaleFactor:1.2})
  await wait('return window.visualViewport.scale>1&&!document.querySelector(".vertical-page-fit")','visual viewport pinch scale suspends vertical paging')
  await cdp('Emulation.setPageScaleFactor',{pageScaleFactor:1})
  await js('window.scrollTo(0,0)')
  await wait(exists('.vertical-page-fit'),'fit restored after pinch reset')
  // Single-page option does not change existing RTL double-page behavior.
  await click('.rd-top-btn','')
  await click('.c-set .c-seg button','双页')
  await wait('return !document.querySelector(".vertical-page-fit")&&!document.querySelector(".c-set [aria-label=单页竖向翻页]")','double-page stays horizontal')
  await click('.c-set button[aria-label="关闭设置"]')
  assert.equal(await js('return getComputedStyle(document.querySelector(".c-pages")).flexDirection'),'row-reverse')
  await click('.rd-top-btn','')
  await click('.c-set .c-seg button','单页')
  await click(verticalSwitch,'开启')
  await click('.c-set button[aria-label="关闭设置"]')
  assert.equal(await js(exists('.vertical-page-fit')),false,'explicit off retains default horizontal')
  await backToResults('Fixture vertical single')
  console.log('PASS optional vertical single-page real fit, up/down taps/swipe/keys, long native scrolling, zoom/viewport/pinch fallback, RTL double-page unchanged, no re-fetch on setting')
  await cdp('Emulation.setTouchEmulationEnabled',{enabled:false})
  await cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
  console.log('PASS 274-page synthetic dark mobile viewport, visible controls, lazy scroll, return')
  console.log('PASS immersive page badge in strip/single/double modes, actual touch restore, session switch, no network/scroll side effect')
  await click('.browse-bar button','返回首页')
  await search('empty-fixture')
  await detail('Fixture no images')
  await click('.c-ep','Empty chapter')
  await wait(textIs('.c-state','书源未返回有效图片，请重试或切换章节。'),'empty image list reader error')
  assert.equal(await js(exists('.c-immersive-page')),false)
  assert.equal(await js(exists('.c-pages img')),false)
  await backToResults('Fixture no images')
  console.log('PASS no immersive badge for empty chapter or pipeline error')
  // Actual registered ordinary source with native scalar chapter labels.
  await click('.browse-bar button','返回首页')
  await search('primitive-fixture')
  await detail('Fixture numeric chapters')
  await click('.c-chapters button','正序')
  assert.deepEqual(await js('return Array.from(document.querySelectorAll(".c-ep")).map(x=>x.title)'),['0','2.5','-3'])
  await click('.c-ep','2.5')
  await decodeImages([[4,2]],'direct')
  assert.ok(primitiveHits.includes('0002'),'exact original leading-zero ID reached loadEp')
  await click('.rd-bottom button','下一话')
  await wait(textIs('.rd-top','-3'),'cross chapter numeric title')
  await decodeImages([[4,2]],'direct')
  assert.ok(primitiveHits.includes('90071992547409931'),'long numeric-looking string ID unchanged')
  await click('.rd-back')
  await wait(textIs('.c-info h1','Fixture numeric chapters'),'return numeric directory')
  await click('.c-info button','继续阅读')
  await wait(textIs('.rd-top','-3'),'resume exact numeric chapter')
  await decodeImages([[4,2]],'direct')
  await backToResults('Fixture numeric chapters')
  await detail('Fixture mixed primitive chapters')
  assert.deepEqual(await js('return Array.from(document.querySelectorAll(".c-ep")).map(x=>x.title)'),['Start','false','true','4'])
  await click('.c-ep','false')
  await decodeImages([[4,2]],'direct')
  assert.ok(primitiveHits.includes('flag-b'),'false title remains selectable')
  await click('.rd-bottom button','下一话')
  await wait(textIs('.rd-top','true'),'true chapter next')
  await decodeImages([[4,2]],'direct')
  assert.ok(primitiveHits.includes('flag-c'))
  await backToResults('Fixture mixed primitive chapters')
  console.log('PASS actual ordinary Venera scalar chapter labels 0/decimal/negative/false/true, preserved string IDs, click second/cross chapter/resume, decoded images')

  // Work-specific settings are opt-in and scoped even when two sources share an ID.
  // Reload sets existing fixture global prefs, not the new independent local patch.
  await sess('/url',{url:root+'/comic/'})
  await wait(textIs('.discovery .sel-btn','Fixture Venera'),'work-specific reload ready')
  await selectSource('Fixture Direct')
  await search('specific-fixture')
  await detail('Fixture same ID direct')
  await click('.c-ep','Specific chapter one')
  await waitDecodedIndices([0,1])
  const profileStorage='moe.comic.reader.overrides.v1'
  const globalBefore=await js('return localStorage.getItem("moehub_comic_prefs")')
  await click('.rd-top-btn','')
  await wait(textIs('.c-set .c-chip','启用'),'default global, explicitly opt in')
  assert.equal(await js('return localStorage.getItem(arguments[0])',[profileStorage]),null)
  await pause(300)
  const hitsBeforeEnable=directHits, signedBeforeEnable=started.length
  await click('.c-set .c-chip','启用')
  assert.deepEqual(JSON.parse(await js('return localStorage.getItem(arguments[0])',[profileStorage])).map(r=>r.patch),[{}])
  assert.equal(directHits,hitsBeforeEnable);assert.equal(started.length,signedBeforeEnable)
  await click('.c-set .c-seg button','双页')
  await click('.c-set .c-chip','从左到右')
  await click('.c-set [aria-label="轻点两侧翻页"]','开启')
  const savedWork=JSON.parse(await js('return localStorage.getItem(arguments[0])',[profileStorage]))
  assert.equal(savedWork.length,1);assert.match(savedWork[0].key,/^[a-f0-9]{64}$/)
  assert.deepEqual(savedWork[0].patch,{pages:2,rtl:true,tapToTurnPages:false})
  assert.equal(await js('return localStorage.getItem("moehub_comic_prefs")'),globalBefore)
  await click('.c-set button[aria-label="关闭设置"]')
  await waitDecodedIndices([0,1])
  await click('.rd-bottom button','下一话')
  await wait(textIs('.rd-top','Specific chapter two'),'new chapter with scoped preference')
  assert.equal(await js('return getComputedStyle(document.querySelector(".c-pages")).flexDirection'),'row-reverse')
  await backToResults('Fixture same ID direct')
  await click('.browse-bar button','返回首页')
  await selectSource('Fixture Venera')
  await search('fixture')
  await detail('Fixture grouped comic')
  await click('.c-ep','Chapter one')
  await wait(exists('.c-pages img'),'same comic ID from other source')
  await click('.rd-top-btn','')
  await wait(textIs('.c-set .c-chip','启用'),'same ID other source uses global')
  assert.equal(await js('return document.querySelector(".c-seg button.on").textContent'),'条漫')
  await click('.c-set button[aria-label="关闭设置"]')
  await backToResults('Fixture grouped comic')
  // Fresh reload retains profile while nonoverridden global fields follow the
  // original existing stored defaults. Clearing does not reconstruct images.
  await sess('/url',{url:root+'/comic/'})
  await wait(textIs('.discovery .sel-btn','Fixture Venera'),'second reload ready')
  await selectSource('Fixture Direct')
  await search('specific-fixture')
  await detail('Fixture same ID direct')
  await click('.c-ep','Specific chapter one')
  await waitDecodedIndices([0,1])
  await click('.rd-top-btn','')
  await wait(textIs('.c-set .c-chip','清除并回到全局'),'restored work-specific profile')
  assert.equal(await js('return document.querySelector(".c-seg button.on").textContent'),'双页')
  assert.equal(await js('return document.querySelector("[aria-label=轻点两侧翻页]").getAttribute("aria-checked")'),'false')
  assert.equal(await js('return document.querySelector("#comic-zoom").value'),'100')
  await pause(300)
  const clearBefore=directHits
  await click('.c-set .c-chip','清除并回到全局')
  assert.equal(await js('return document.querySelector(".c-seg button.on").textContent'),'双页','clear keeps current layout')
  assert.equal(directHits,clearBefore,'clear must not reconstruct resident images')
  assert.deepEqual(JSON.parse(await js('return localStorage.getItem(arguments[0])',[profileStorage])),[])
  await click('.c-set button[aria-label="关闭设置"]')
  await click('.rd-back')
  await click('.c-ep','Specific chapter one')
  await wait(exists('.c-pages img'),'re-entry after clear')
  await click('.rd-top-btn','')
  await wait(textIs('.c-set .c-chip','启用'),'work now follows global')
  assert.equal(await js('return document.querySelector(".c-seg button.on").textContent'),'条漫')
  await click('.c-set button[aria-label="关闭设置"]')
  await backToResults('Fixture same ID direct')
  // Mark the local direct fixture as credential-configured (no actual secrets).
  // Observe the exact storage key; normal progress/other storage may still work.
  sources[1].has_cookie=1
  await sess('/url',{url:root+'/comic/'})
  await wait(textIs('.discovery .sel-btn','Fixture Venera'),'credential metadata reload ready')
  await selectSource('Fixture Direct')
  await search('specific-fixture')
  await detail('Fixture same ID direct')
  await js(`window.profileTouches=0;for(const method of ['getItem','setItem']){const original=Storage.prototype[method];Storage.prototype[method]=function(key,...args){if(key==='moe.comic.reader.overrides.v1')window.profileTouches++;return original.call(this,key,...args)}}`)
  await click('.c-ep','Specific chapter one')
  await wait(exists('.c-pages img'),'credential fixture remains readable by existing path')
  await click('.rd-top-btn','')
  assert.equal(await js('return document.querySelector(".c-set-body").textContent.includes("本作品独立设置")'),false)
  assert.equal(await js('return window.profileTouches'),0,'credential-scoped source must not touch profile storage')
  await click('.c-set button[aria-label="关闭设置"]')
  await backToResults('Fixture same ID direct')
  sources[1].has_cookie=0
  console.log('PASS work-specific opt-in digest, same ID different source, explicit patch, cross chapter, reload/clear, no extra requests, credential source no storage')
  // Compare ordinary home without/with static preset metadata. Existing
  // category job always uses declared defaults before an explicit chip click.
  const presetRequests=()=>started.filter(x=>x.path==='/category'&&x.params.name==='preset')
  const presetFilters=row=>JSON.parse(row.params.filters)
  const usePresetFixture=async script=>{
    sources[0].script=script
    const before=presetRequests().length
    await sess('/url',{url:root+'/comic/'})
    await wait(textIs('.discovery .sel-btn','Fixture Venera'),'preset fixture source ready')
    await wait(textIs('.discovery .caption','Preset old|all 1'),'default home result')
    await pause(500)
    return presetRequests().slice(before)
  }
  const baselineHome=await usePresetFixture(presetScript.replace(",options:['new']","").replace(",options:['unknown']","").replace(",options:['slow']",""))
  const presetHome=await usePresetFixture(presetScript)
  assert.equal(presetHome.length,baselineHome.length,'static preset does not add homepage requests')
  assert.ok(presetHome.length>0)
  assert.ok(presetHome.every(r=>JSON.stringify(presetFilters(r))==='["old","all"]'),'homepage retains old defaults')
  await click('.discovery button','分类')
  await wait(textIs('main .mcard','Preset old|all 1 0'),'auto-open first category remains default')
  await click('.category-group button','Preset valid')
  await wait(textIs('main .mcard','Preset new|all 1 0'),'explicit static preset applied')
  assert.ok(presetRequests().some(r=>r.params.page==='1'&&JSON.stringify(presetFilters(r))==='["new","all"]'))
  assert.ok(await js(textIs('main .sel-btn','Newest')),'real selected filter reflects preset')
  await click('main .pager button[aria-label="下一页"]')
  await wait(textIs('main .mcard','Preset new|all 2 last'),'preset page 2 preserves values')
  assert.ok(presetRequests().some(r=>r.params.page==='2'&&JSON.stringify(presetFilters(r))==='["new","all"]'))
  // Page navigation can still be scrolling while its results update. Wait
  // for the actual language control and teleported option, then re-locate.
  await js('const e=Array.from(document.querySelectorAll("main .sel-btn")).find(e=>e.textContent.includes("All languages"));e?.scrollIntoView({block:"center",behavior:"instant"})')
  await wait('const e=Array.from(document.querySelectorAll("main .sel-btn")).find(e=>e.textContent.includes("All languages"));if(!e)return false;const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))','language filter actual click target')
  await click('main .sel-btn','All languages')
  await wait('return Array.from(document.querySelectorAll(".sel-item")).some(e=>e.textContent.includes("Chinese")&&e.getBoundingClientRect().width&&e.getBoundingClientRect().height)','language menu visible')
  await click('.sel-item','Chinese')
  await wait(textIs('main .mcard','Preset new|zh 1 0'),'manual declared option starts new pool')
  assert.ok(presetRequests().some(r=>JSON.stringify(presetFilters(r))==='["new","zh"]'))
  await click('.category-group button','Preset invalid')
  await wait(textIs('main .mcard','Preset old|all 1 0'),'invalid preset uses defaults')
  assert.equal(await js('return document.body.textContent.includes("预置筛选未被当前书源选项确认")'),true,'invalid preset notice')
  assert.ok(presetRequests().every(r=>!presetFilters(r).includes('unknown')))
  await click('.category-group button','Preset slow')
  for(let i=0;i<50&&!presetRequests().some(r=>presetFilters(r)[0]==='slow');i++)await pause(50)
  assert.ok(presetRequests().some(r=>presetFilters(r)[0]==='slow'),'explicit slow preset started')
  await click('.browse-bar button','返回首页')
  await selectSource('Fixture Direct')
  await pause(1500)
  assert.equal(await js(textIs('main .mcard','Preset slow')),false,'canceled preset cannot publish after source switch')
  const noPresetFor=async(scoped)=>{
    if(scoped==='credential')sources[0].has_cookie=1
    if(scoped==='special')sources[0].is_special=1
    await usePresetFixture(presetScript)
    if(scoped==='aggregate')await selectSource('全部书源')
    await wait(textIs('.discovery button','分类'),'scope category entry')
    await click('.discovery button','分类')
    await wait(textIs('main .mcard','Preset old|all 1 0'),'default scope category')
    const before=presetRequests().length
    await click('.category-group button','Preset valid')
    await wait(textIs('main .mcard','Preset old|all 1 0'),'scope retains normal default')
    await pause(250)
    assert.ok(presetRequests().slice(before).every(r=>JSON.stringify(presetFilters(r))==='["old","all"]'),scoped)
    sources[0].has_cookie=0;sources[0].is_special=0
  }
  await noPresetFor('credential')
  await noPresetFor('special')
  await noPresetFor('aggregate')
  console.log('PASS static ordinary category preset explicit click, declared compact filters/partial default, page 2/manual change, invalid/default, home request count unchanged, cancellation, credential/special/aggregate unchanged')


  // Neutral per-query options are an explicit single-source action only.
  const neutralRequests=()=>started.filter(x=>x.path==='/neutral-search')
  const neutralValues=row=>JSON.parse(row.params.filters)
  const adminVector=['old','["en"]',null], appliedVector=['new','["en","zh"]','ja']
  sources[0].preferences={search:adminVector}
  const neutralOpen=async(script=neutralScript)=>{
    await usePresetFixture(script)
    await search('neutral-fixture')
    await wait(textIs('main .mcard','Neutral old|["en"]| first 0'),'admin defaults unchanged')
  }
  await neutralOpen()
  await wait(textIs('main button','搜索选项'),'neutral static choices visible')
  let neutralBefore=neutralRequests().length
  await click('main button','搜索选项')
  await wait(exists('.comic-search-options'),'local options panel')
  assert.equal(await js('return Array.from(document.querySelectorAll(".comic-search-options button[aria-pressed=true]")).map(e=>e.textContent.trim())').then(x=>JSON.stringify(x)),JSON.stringify(['Oldest','English','不指定']))
  await click('.comic-search-options button','Newest')
  await click('.comic-search-options button','Chinese')
  await click('.comic-search-options button','Japanese')
  await click('.comic-search-options button','取消')
  assert.equal(neutralRequests().length,neutralBefore,'opening editing cancel does not search')
  await click('main button','搜索选项')
  await wait(exists('.comic-search-options'),'options reopen')
  assert.equal(await js('return Array.from(document.querySelectorAll(".comic-search-options button[aria-pressed=true]")).map(e=>e.textContent.trim())').then(x=>JSON.stringify(x)),JSON.stringify(['Oldest','English','不指定']))
  await click('.comic-search-options button','Newest')
  await click('.comic-search-options button','Chinese')
  await click('.comic-search-options button','Japanese')
  await click('.comic-search-options button','应用并搜索')
  await wait(textIs('main .mcard','Neutral new|["en","zh"]|ja first 0'),'applied single source query')
  assert.equal(neutralRequests().length,neutralBefore+1,'one explicit query')
  assert.deepEqual(neutralValues(neutralRequests().at(-1)),appliedVector)
  await click('main .pager button[aria-label="下一页"]')
  await wait(textIs('main .mcard','Neutral new|["en","zh"]|ja second last'),'applied cursor page 2')
  assert.equal(neutralRequests().at(-1).params.cursor,'second')
  assert.deepEqual(neutralValues(neutralRequests().at(-1)),appliedVector)
  // Existing callSource cache uses method + full argument vector + revision.
  // Returning to the same keyword should reuse the original default result.
  await click('.browse-bar button','返回首页')
  const beforeCached=neutralRequests().length
  await search('neutral-fixture')
  await wait(textIs('main .mcard','Neutral old|["en"]| first 0'),'back/new query resets options')
  assert.equal(neutralRequests().length,beforeCached,'same default query reuses existing two-minute cache')
  // A different keyword proves the actual newly transmitted vector, rather
  // than accidentally inspecting an earlier applied cursor request.
  await click('.browse-bar button','返回首页')
  await search('neutral-again')
  await wait(textIs('main .mcard','Neutral old|["en"]| first 0'),'new keyword uses default vector')
  assert.equal(neutralRequests().at(-1).params.keyword,'neutral-again')
  assert.deepEqual(neutralValues(neutralRequests().at(-1)),adminVector)
  await click('.browse-bar button','返回首页')
  await selectSource('全部书源')
  await search('neutral-aggregate')
  await wait(textIs('main .mcard','Neutral old|["en"]| first 0'),'aggregate uses existing defaults')
  assert.equal(neutralRequests().at(-1).params.keyword,'neutral-aggregate')
  assert.deepEqual(neutralValues(neutralRequests().at(-1)),adminVector)
  assert.equal(await js(textIs('main button','搜索选项')),false)
  for(const variant of ['credential','special','unknown','admin-invalid']){
    sources[0].has_cookie=variant==='credential'?1:0
    sources[0].is_special=variant==='special'?1:0
    sources[0].preferences={search:variant==='admin-invalid'?['unsupported','["en"]',null]:adminVector}
    const neutralSortOptions="['*new-Newest','old-Oldest']"
    assert.ok(neutralScript.includes(neutralSortOptions),'actual search optionList needle')
    const script=variant==='unknown'?neutralScript.replace(neutralSortOptions,"['*new-Newest','old-Oldest','vip-Access']"):neutralScript
    if(variant==='unknown')assert.ok(script.includes("label:'Sort',options:['*new-Newest','old-Oldest','vip-Access']"),'unknown search choice, not category')
    await usePresetFixture(script)
    const beforeVariant=neutralRequests().length
    if(variant==='special'){
      await fill('.discovery .searchbar input','neutral-fixture')
      await click('.discovery .searchbar button[type=submit]')
      await wait(textIs('.browse-bar [role=status]','共'),'special selection uses existing ordinary search')
      assert.equal(neutralRequests().length,beforeVariant,'special source never searched')
    }else{
      await search('neutral-fixture')
      await wait(textIs('main .mcard',variant==='admin-invalid'?'Neutral unsupported|["en"]| first 0':'Neutral old|["en"]| first 0'),'unchanged ordinary/default query')
      assert.equal(neutralRequests().length,beforeVariant+1,'ordinary fixture uses actual query')
      assert.deepEqual(neutralValues(neutralRequests().at(-1)),sources[0].preferences.search,variant)
    }
    assert.equal(await js(textIs('main button','搜索选项')),false,variant)
  }
  console.log('PASS neutral static single-source search options, admin defaults, cancel/no calls, explicit apply once, exact cursor vector, new query reset, aggregate/credential/special/unknown/invalid hidden')

  // Test the real injected module Worker with HTML parsing actually used to
  // return search result, detail, original chapter IDs, and decoded image.
  sources[0].script=htmlAbiScript
  sources[0].has_cookie=0;sources[0].has_token=0;sources[0].is_special=0
  delete sources[0].preferences
  await sess('/url',{url:root+'/comic/'})
  await wait(textIs('.discovery .sel-btn','Fixture Venera'),'HTML ABI fixture ready')
  const beforeAbi=started.filter(x=>x.path==='/html-abi-search').length
  await search('html-abi-fixture')
  await click('main .mcard','ABI fixture result')
  await wait(textIs('.c-info h1','ABI fixture detail'),'original DOM ABI detail')
  await click('.c-chapters button','正序')
  assert.deepEqual(await js('return Array.from(document.querySelectorAll(".c-ep")).map(x=>x.title)'),['Chapter A','Chapter B'])
  await click('.c-ep','Chapter B')
  await wait(textIs('.rd-top','Chapter B'),'chapter B from original sibling API')
  await wait('return Array.from(document.querySelectorAll(".c-reader img")).some(img=>img.complete&&img.naturalWidth===4&&img.naturalHeight===2&&img.currentSrc.includes("abi=ep-b"))','actual decoded ABI PNG')
  assert.ok(abiImageHits.includes('ep-b'),'preserved original chapter ID reached image request')
  assert.equal(started.filter(x=>x.path==='/html-abi-search').length,beforeAbi+1,'ordinary existing fetch path exactly once')
  console.log('PASS original HTML innerHTML/element sibling aliases and empty boundaries, old aliases, fetch empty statusText, real search/detail/chapter and decoded PNG')

  // Real group directory navigation projects the existing actual source
  // chapters; no fetch occurs just to change visible group or page.
  sources[0].script=groupedDirectoryScript
  await sess('/url',{url:root+'/comic/'})
  await wait(textIs('.discovery .sel-btn','Fixture Venera'),'grouped directory fixture ready')
  await search('group-volume-fixture')
  await detail('Fixture volume directory')
  await wait(textIs('.c-directory-groups .sel-btn','Volume A'),'first volume selected')
  await click('.c-chapters button','正序')
  const chapterTitles=selector=>js('return Array.from(document.querySelectorAll(arguments[0])).map(e=>e.title)',[selector])
  assert.deepEqual(await chapterTitles('.c-ep'),Array.from({length:18},(_,i)=>'A '+(i+1)))
  const directoryCalls=()=>started.filter(x=>x.path==='/group-directory'||x.path==='/group-episode')
  const beforeGroup=directoryCalls().length
  assert.equal(started.filter(x=>x.path==='/group-directory'&&x.params.comic==='group-volumes').length,1,'existing detail/episodes share one provider call')
  await click('.c-chapters .pager button[aria-label="下一页"]')
  await wait(textIs('.c-ep','A shared'),'volume A second page')
  assert.deepEqual(await chapterTitles('.c-ep'),['A 19','A shared'])
  await click('.c-chapters button','倒序')
  assert.deepEqual((await chapterTitles('.c-ep')).slice(0,2),['A shared','A 19'],'reverse within selected volume only')
  const pickVolume=async(scope,label)=>{
    const button=scope+' .sel-btn'
    await js('document.querySelector(arguments[0])?.scrollIntoView({block:"center",behavior:"instant"})',[button])
    await wait(`const e=document.querySelector(${JSON.stringify(button)});if(!e)return false;const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))`,'volume selector actual click target')
    await click(button)
    await wait(`const e=document.querySelector(${JSON.stringify(button)});const l=document.getElementById(e?.getAttribute("aria-controls"));return e?.getAttribute("aria-expanded")==="true"&&Array.from(l?.querySelectorAll(".sel-item")??[]).some(x=>x.textContent.includes(${JSON.stringify(label)})&&x.getBoundingClientRect().width&&x.getBoundingClientRect().height)`,'volume option visible '+label)
    await click('.sel-item',label)
    await wait(textIs(button,label),'selected volume '+label)
  }
  await pickVolume('.c-directory-groups','Volume B')
  assert.deepEqual((await chapterTitles('.c-ep')).slice(0,2),['B 22','B 21'],'same reverse order applied only in B')
  await click('.c-chapters button','正序')
  assert.deepEqual((await chapterTitles('.c-ep')).slice(0,2),['B shared','B 2'])
  await pickVolume('.c-directory-groups','Volume A')
  await click('.c-chapters .pager button[aria-label="下一页"]')
  await wait(textIs('.c-ep','A shared'),'volume A terminal page again')
  assert.equal(directoryCalls().length,beforeGroup,'group/page/order selection does not invoke plugin or fetch')
  assert.equal(await js('return document.querySelectorAll(".c-ep").length'),2)
  const groupImage=async(ep)=>wait('return Array.from(document.querySelectorAll(".c-reader img")).some(img=>img.complete&&img.naturalWidth===4&&img.naturalHeight===2&&img.currentSrc.includes('+JSON.stringify('group='+ep)+'))','decoded group image '+ep)
  const currentProgress=()=>js('return JSON.parse(localStorage.getItem("moehub_comic_progress")||"{}")[JSON.stringify(["fixture","group-volumes"])]?.epKey??null')
  await click('.c-ep','A shared')
  await wait(textIs('.rd-top','A shared'),'actual last chapter of first volume')
  await groupImage('shared')
  assert.deepEqual(JSON.parse(await currentProgress()),['fixture','group-volumes','shared','Volume A'])
  await click('.rd-bottom button','下一话')
  await wait(textIs('.rd-top','B shared'),'next chapter crosses group although IDs equal')
  await groupImage('shared')
  assert.deepEqual(JSON.parse(await currentProgress()),['fixture','group-volumes','shared','Volume B'])
  await click('.rd-bottom button','目录')
  await wait(textIs('.c-toc-groups .sel-btn','Volume B'),'reader directory defaults to actual current volume')
  assert.equal(await js('return document.querySelector(".c-toc-item[aria-current=true]").title'),'B shared')
  assert.equal(await js('return document.querySelectorAll(".c-toc-item").length'),18)
  // Allow the existing near-end next chapter prefetch to finish before count.
  await pause(500)
  const beforeToc=directoryCalls().length
  await pickVolume('.c-toc-groups','Volume A')
  await click('.c-toc-pager .pager button[aria-label="下一页"]')
  assert.deepEqual(await chapterTitles('.c-toc-item'),['A 19','A shared'])
  assert.equal(await js('return document.querySelector(".c-toc-item[aria-current=true]")===null'),true,'same source ID in another group is not marked current')
  assert.equal(directoryCalls().length,beforeToc,'reader group and page changes are local only')
  await click('.c-toc-item','A shared')
  await wait(textIs('.rd-top','A shared'),'TOC chooses correct group with duplicate ID')
  await groupImage('shared')
  await click('.rd-bottom button','目录')
  await wait(textIs('.c-toc-groups .sel-btn','Volume A'),'TOC reopens actual chosen volume')
  assert.deepEqual(await chapterTitles('.c-toc-item'),['A 19','A shared'],'TOC current chapter page restored')
  assert.equal(await js('return document.querySelector(".c-toc-item[aria-current=true]").title'),'A shared')
  await pickVolume('.c-toc-groups','Volume B')
  await click('.c-toc-pager .pager button[aria-label="下一页"]')
  await wait(textIs('.c-toc-item','B 22'),'second volume last page')
  assert.deepEqual(await chapterTitles('.c-toc-item'),['B 19','B 20','B 21','B 22'])
  await click('.c-toc-item','B 22')
  await wait(textIs('.rd-top','B 22'),'exact chosen chapter second volume')
  await groupImage('b22')
  await click('.rd-back')
  await wait(textIs('.c-directory-groups .sel-btn','Volume B'),'detail returns current volume')
  assert.deepEqual(await chapterTitles('.c-ep'),['B 19','B 20','B 21','B 22'])
  assert.equal(await js('return document.querySelector(".c-ep.on").title'),'B 22')
  // Fresh load restores exact group/page using existing persisted chapter key.
  await sess('/url',{url:root+'/comic/'})
  await wait(textIs('.discovery .sel-btn','Fixture Venera'),'grouped fixture reload')
  await search('group-volume-fixture')
  await detail('Fixture volume directory')
  await wait(textIs('.c-directory-groups .sel-btn','Volume B'),'previous chapter group restored')
  assert.equal(await js('return document.querySelector(".c-ep.on").title'),'B 22')
  await click('.c-info button','继续阅读')
  await wait(textIs('.rd-top','B 22'),'resume same chapter and group')
  await groupImage('b22')
  await backToResults('Fixture volume directory')
  await click('.browse-bar button','返回首页')
  await search('mixed-volume-fixture')
  await detail('Fixture mixed volumes')
  await wait(textIs('.c-directory-groups .sel-btn','未分卷'),'mixed group ungrouped chapters remain reachable')
  assert.deepEqual(await chapterTitles('.c-ep'),['Prologue','Coda'])
  await pickVolume('.c-directory-groups','Volume C')
  assert.deepEqual(await chapterTitles('.c-ep'),['C one','C two'])
  await click('.c-ep','C two')
  await wait(textIs('.rd-top','C two'),'mixed grouped chapter')
  await groupImage('c-2')
  await click('.rd-bottom button','下一话')
  await wait(textIs('.rd-top','Coda'),'mixed canonical order crosses into following ungrouped chapter')
  await groupImage('coda')
  console.log('PASS grouped volume local selection/page/reverse, canonical cross-volume order, duplicate ID separate group history, reader TOC current group/page and bounded rows, exact resume, mixed ungrouped chapters and decoded images')

  // Original single-page Map discovery and detail Map tags, with actual
  // primary image hook failure never falling through to original bytes.
  sources[0].script=mapHookScript
  await sess('/url',{url:root+'/comic/'})
  await wait(textIs('.discovery .sel-btn','Fixture Venera'),'native Map source ready')
  await wait(textIs('.discovery button','分类'),'native Map catalog available')
  await click('.discovery button','分类')
  await wait(textIs('.category-group button','Map First'),'native Map first group')
  await wait(textIs('.category-group button','Map Second'),'native Map second group')
  assert.equal(started.filter(x=>x.path==='/map-catalog').length,1,'single page provider called once')
  await click('.category-group button','Map Second')
  await wait(textIs('main .mcard','Map hook comic'),'second Map section content')
  assert.equal(await js(textIs('main .mcard','Map other comic')),false)
  assert.equal(started.filter(x=>x.path==='/map-catalog').length,1,'Map section uses existing single-page cache')
  await detail('Map hook comic')
  assert.deepEqual(await js('return Array.from(document.querySelectorAll(".c-info-tags")).map(g=>[g.querySelector("span").textContent.trim(),Array.from(g.querySelectorAll("button")).map(b=>b.textContent.trim())])'),
    [['作者',['Fixture Author']],['题材',['Adventure']],['__proto__',['literal tag']]])
  await click('.c-info-tags button','Adventure')
  await wait(textIs('main .mcard','Map related Adventure'),'Map tag uses existing explicit same-source search')
  const hookRequests=()=>started.filter(x=>x.path.startsWith('/map-hook-image/'))
  const beforeHook=hookRequests().length, beforeSign=signed.size
  await click('.c-ep','Map chapter one')
  await wait(textIs('.c-pages button','图片加载配置失败'),'definite config failure shown without private error')
  assert.equal(await js('return document.body.textContent.includes("private-hook-fixture-detail")'),false)
  await pause(2200)
  assert.equal(hookRequests().length,beforeHook,'failed hook does not request original bytes or retry automatically')
  assert.equal(signed.size,beforeSign,'failed hook does not request signature')
  assert.equal(await js(textIs('.c-pages button','图片加载配置失败')),true)
  await click('.c-pages button','点击重试')
  await decodeImages([[2,3]])
  assert.deepEqual(hookRequests().slice(beforeHook).map(x=>x.path),['/map-hook-image/one.png'],'only explicit retry requests valid image')
  await click('.rd-top-btn','')
  await click('.c-set .c-seg button','单页')
  await click('.c-set button[aria-label="关闭设置"]')
  await click('.rd-bottom button','下一话')
  await wait(textIs('.rd-top-title','Map chapter two'),'chapter with prefetched config failure')
  await wait(`return !!document.querySelector('.c-pages [data-image-index="0"] img.opacity-100')?.naturalWidth`,'first page decoded')
  await wait(textIs('.c-pages [data-image-index="1"] button','图片加载配置失败'),'ahead image has known terminal config failure')
  await realArrowRight()
  await wait('return document.querySelector(".rd-page b")?.textContent==="2"','promote broken ahead image')
  await pause(2200)
  assert.equal(hookRequests().filter(x=>x.path==='/map-hook-image/ahead.png').length,0,'becoming visible must not retry failed hook')
  assert.equal(await js(textIs('.c-pages [data-image-index="1"] button','图片加载配置失败')),true)
  await click('.c-pages [data-image-index="1"] button','点击重试')
  await wait(`return document.querySelector('.c-pages [data-image-index="1"] img.opacity-100')?.naturalWidth===3`,'explicit promoted-page retry decoded')
  assert.equal(hookRequests().filter(x=>x.path==='/map-hook-image/ahead.png').length,1)
  console.log('PASS native Map single-page discovery groups and cache, Map detail tags actual explicit same-source search, failed primary image config no sign/raw bytes/auto retry including ahead promotion, explicit retry decodes PNG')

  const rawSearchRequests=started.filter(x=>x.sourceKey==='raw'&&x.path==='/search')
  assert.deepEqual(rawSearchRequests.filter(x=>x.params.q==='cycle').map(x=>x.params.cursor),['','a','b'])
  assert.deepEqual(rawSearchRequests.filter(x=>x.params.q==='malformed-cursor').map(x=>x.params.cursor),[''])
  assert.deepEqual(rawSearchRequests.filter(x=>x.params.q==='opaque-cursor').map(x=>x.params.cursor),['','  %/页😊  '])
  assert.equal(rawSearchRequests.length,6)
  console.log('PASS native nullable opaque cursor, valid current results and no malformed/cyclic next requests')
  assert.ok(started.some(x=>x.sourceKey==='fixture'&&x.path==='/episode'&&x.params.ep==='null'))
  assert.ok(started.some(x=>x.sourceKey==='fixture'&&x.path==='/episode'&&x.params.ep==='ep2'))
  assert.deepEqual(rejected,[],'unexpected fixture requests')
  console.log('PASS only local synthetic traffic; no external/production sources')
}finally{
  if(session)await sess('',undefined,'DELETE').catch(()=>{})
  previewSocket?.close()
  driver?.kill()
  for(const timer of imageTimers)clearTimeout(timer)
  server.closeAllConnections()
  await new Promise(ok=>server.close(ok))
}
