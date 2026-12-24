// Generate a standalone, offline browser test page from real project code.
// No source configuration, production credentials, URLs or uploaded scripts.
const {join}=require('node:path')
const {readFileSync,writeFileSync}=require('node:fs')
const out=process.argv[2]
if(!out)throw Error('Usage: node scripts/sigma-browser-fixture.cjs <new local html path>')
const bundle=require('esbuild').buildSync({stdin:{contents:"export {xpath} from './web/src/lib/legadoRules'; export {resolveSigmaXPathMetadata,resolveSigmaXPathElementLayout} from './web/src/lib/sigmaXPathText'; export {textOnlyLayout,chapterTitleText,selectLocal,selectionKey} from './web/src/lib/legadoSelection';",resolveDir:join(__dirname,'..'),loader:'ts'},bundle:true,platform:'browser',format:'iife',globalName:'SigmaFixture',write:false,logLevel:'silent'}).outputFiles[0].text
const worker=JSON.stringify(readFileSync(join(__dirname,'../public/workers/book-source-sandbox.html'),'utf8')).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029')
const program=`(async()=>{
const F=SigmaFixture,report=document.getElementById('report'),status=document.getElementById('status');let passed=0,failed=0;
function check(name,actual,expected){const ok=JSON.stringify(actual)===JSON.stringify(expected);if(ok)passed++;else failed++;report.textContent+=(ok?'PASS ':'FAIL ')+name+(ok?'':' expected '+JSON.stringify(expected)+' got '+JSON.stringify(actual))+'\\n';return ok}
const page=new DOMParser().parseFromString('<html><body><div class="row"><a href="/one">甲<span>上</span></a><a href="/two">乙</a></div><div class="row"><a href="/three">丙</a></div><div id="content"><p>第一段</p><p>第二段<strong>加粗</strong></p><a href="/synthetic">标签</a></div></body></html>','text/html');
const pick=rule=>F.xpath(page,rule).map(v=>typeof v==='string'?v:v.textContent.trim()).join('\\n');
check('native text',pick('//a/text()'),'甲\\n乙\\n丙\\n标签');
check('native attribute',pick('//a[@href="/two"]/@href'),'/two');
check('native first per parent',pick('//div[@class="row"]/a[1]/text()'),'甲\\n丙');
check('native last',pick('//div[@class="row"]/a[last()]/text()'),'乙\\n丙');
check('native sibling',pick('//a[@href="/one"]/following-sibling::a/text()'),'乙');
check('native count',pick('@xpath:count(//div[@class="row"]/a)'),'3');
check('native global first',pick('@xpath:(//a)[1]/text()'),'甲');
check('native string',pick('@xpath:string(//a[1])'),'甲上');
check('compatible union order and duplicate',F.resolveSigmaXPathMetadata(page,'@xpath://a[@href="/two"]/text() | //a[@href="/one"]/text() | //a[@href="/one"]/text()'),'乙\\n甲\\n甲');
check('compatible mixed group',F.resolveSigmaXPathMetadata(page,'@xpath://a[@href="/two"]/text()&&//a[@href="/one"]/text()||//missing/text()&&//a[@href="/three"]/text()'),'乙\\n甲\\n丙');
const layout=F.resolveSigmaXPathElementLayout(page,'@xpath://div[@id="content"]',F.textOnlyLayout);check('text layout',layout,'<div><p>第一段</p><p>第二段<strong>加粗</strong></p>标签</div>');
check('numeric title',F.chapterTitleText('p:matches(第[0-9]+章)@text','<p>序言</p><p>第12章 标题</p>'),'第12章 标题');
const frame=document.createElement('iframe');frame.hidden=true;frame.setAttribute('sandbox','allow-scripts');
const flag='moe-book-source-sandbox';let serial=0;const pending=new Map();let readyResolve;
const ready=new Promise(resolve=>readyResolve=resolve);window.addEventListener('message',event=>{if(event.source!==frame.contentWindow)return;const message=event.data;if(!message||message.flag!==flag)return;if(message.kind==='ready')readyResolve(true);if(message.kind==='result'){const resolve=pending.get(message.id);if(resolve){pending.delete(message.id);resolve(message)}}});
frame.srcdoc=${worker};document.body.append(frame);
const delay=ms=>new Promise(resolve=>setTimeout(()=>resolve(false),ms));
const run=(code,extra={})=>new Promise(resolve=>{const id=++serial;pending.set(id,resolve);frame.contentWindow.postMessage({flag,kind:'eval',id,code,result:'',baseUrl:'https://fixture.invalid/',net:{},selectionCache:{},...extra},'*');setTimeout(()=>{if(pending.has(id)){pending.delete(id);resolve({ok:false,error:'timeout'})}},3000)});
const val=async(name,code,expected,extra)=>{const res=await run(code,extra);check(name,res.ok&&!(res.missing||[]).length&&!(res.selectionMissing||[]).length?res.value:null,expected)};
if(await Promise.race([ready,delay(6000)])){
 await val('sandbox expression','result.trim().toUpperCase()','ABC',{result:'  abc  '});
 await val('sandbox numeral','java.toNumChapter(result)','第102章',{result:'第一百零二章'});
 await val('sandbox traditional text','java.t2s(result)','繁体中文阅读',{result:'繁體中文閱讀'});
 await val('sandbox dynamic element text','result.text()','甲乙丙 丁 戊',{elements:[{tag:'p',children:['甲',{tag:'span',children:['乙']},'丙']},{tag:'p',children:['丁',{tag:'br'},'戊']}]});
 const input=JSON.stringify({items:[{name:'甲'},{name:'乙'}]});const expr='java.getStringList("$.items[*].name").get(1)';const request=await run(expr,{result:input});
 const req=request.selectionMissing?.[0];if(request.ok&&req&&req.input===input&&req.rule==='$.items[*].name'&&req.kind==='texts'&&req.isUrl===false&&!(request.missing||[]).length){const selectionCache={[F.selectionKey(req)]:F.selectLocal(req)};await val('sandbox local selector',expr,'乙',{result:input,selectionCache})}else check('sandbox local selector',null,'乙');
}else check('sandbox ready',false,true);
frame.remove();status.textContent=passed+' passed / '+failed+' failed';document.title='Sigma tests '+status.textContent;document.body.dataset.result=failed?'failed':'passed';
})().catch(e=>{document.getElementById('status').textContent='Fixture error';document.getElementById('report').textContent+=String(e);document.body.dataset.result='failed'})`
const csp="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; frame-src 'self' blob: data:; connect-src 'none'; style-src 'unsafe-inline'"
const html='<!doctype html><html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+csp+'"><title>Sigma browser fixture</title><style>body{font:16px system-ui;max-width:800px;margin:2rem auto;padding:1rem}pre{white-space:pre-wrap}</style><h1>Isolated Sigma browser fixture</h1><p id="status">Running fixed local tests…</p><pre id="report"></pre><script>'+bundle.replace(/<\/script/gi,'<\\/script')+'</script><script>'+program.replace(/<\/script/gi,'<\\/script')+'</script></html>'
writeFileSync(out,html,{flag:'wx'});console.log('Created',out,Buffer.byteLength(html),'bytes')
