"""Local-only UI acceptance fixture. No network forwarding, external data or
real credentials; serves the build plus fixed synthetic reader responses.
Usage: python reader-usability-fixture.py --port 0 (www/ beside this script).
"""
import argparse,json,mimetypes
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlsplit,parse_qs

ROOT=Path(__file__).resolve().parent/'www'
ORIGIN='https://fixture.invalid'
KEY='isolated-ui-fixture'
COMMON={'bookSourceUrl':ORIGIN,'bookSourceType':0,'enabledExplore':True}
STATIC={**COMMON,'bookSourceName':'隔离静态书源','exploreUrl':'推荐::/category?page={{page}}\n新书::/category?page={{page}}','searchUrl':'/search?q={{key}}&page={{page}}',
 'ruleExplore':{'bookList':'div.listbg','name':'span.title a@text','author':'span.mainGreen a@text','bookUrl':'span.title a@href'},
 'ruleSearch':{'bookList':'div.searchTopic','name':'a.searchtitle@text','author':'@text##.*作者：','bookUrl':'a.searchtitle@href'},
 'ruleBookInfo':{'name':'article.panel h3@text##《|》','author':'.kv a@text','kind':'.kv p:contains(分类)@text##.*：','intro':'.intro-panel .desc@text','tocUrl':'a:contains(在线阅读)@href'},
 'ruleToc':{'chapterList':'ul.chapter-list li a','chapterName':'@text','chapterUrl':'@href'},'ruleContent':{'content':'#view_content_txt@html'}}
HYBRID={**COMMON,'bookSourceName':'隔离混合书源','exploreUrl':'推荐::/hybrid/category?page={{page}}','searchUrl':'/hybrid/search?q={{key}}&page={{page}}',
 'ruleExplore':{'bookList':'class.results@a','name':'@text','bookUrl':'@href'},'ruleSearch':{'bookList':'class.results@a','name':'@text','bookUrl':'@href'},
 'ruleBookInfo':{'name':'h1@text','intro':'.intro@text','tocUrl':'class.more@a@href'},'ruleToc':{'chapterList':'class.list@a','chapterName':'@text','chapterUrl':'@href'},'ruleContent':{'content':'class.body@div.1@textNodes'}}
SOURCES=[{'id':i,'name':r['bookSourceName'],'source_url':ORIGIN,'rule_json':json.dumps(r,ensure_ascii=False),'is_special':0} for i,r in enumerate([STATIC,HYBRID],1)]
CSP="default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; media-src 'none'; font-src 'self' data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'"
NAME='隔离验收故事';AUTHOR='合成作者'
RESPONSES={
 '/category':f'<div class="listbg"><span class="title"><a href="/book/1">{NAME}</a></span><span class="mainGreen"><a>{AUTHOR}</a></span></div>',
 '/search':f'<div class="searchTopic"><a class="searchtitle" href="/book/1">{NAME}</a><span>作者：{AUTHOR}</span></div>',
 '/book/1':f'<article class="panel"><h3>《{NAME}》</h3></article><div class="kv"><a>{AUTHOR}</a><p>分类：合成类别</p></div><div class="intro-panel"><div class="desc">本地验收专用原创合成简介。</div></div><a href="/toc/1">在线阅读</a>',
 '/toc/1':'<ul class="chapter-list"><li><a href="/chapter/1">第一章 本地验收</a></li><li><a href="/chapter/2">第二章 本地验收</a></li></ul>',
 '/chapter/1':'<div id="view_content_txt"><p>验收正文第一段，完全原创的本地合成内容。</p><p>验收正文第二段，仅用于测试阅读页面。</p></div>',
 '/chapter/2':'<div id="view_content_txt"><p>第二章验收正文，确认正常切换章节。</p><p>本地合成测试结束。</p></div>',
 '/hybrid/category':'<div class="results"><a href="/hybrid/book">混合规则验收故事</a></div>',
 '/hybrid/search':'<div class="results"><a href="/hybrid/book">混合规则验收故事</a></div>',
 '/hybrid/book':'<h1>混合规则验收故事</h1><p class="intro">合成介绍。</p><div class="more"><a href="/hybrid/toc">打开目录</a></div>',
 '/hybrid/toc':'<div class="list"><a href="/hybrid/chapter/1">第一章 混合规则</a><a href="/hybrid/chapter/2">第二章 混合规则</a></div>',
 '/hybrid/chapter/1':'<div class="body"><div>忽略块</div><div>混合规则第一段<span>不应进入直接文本</span>混合规则第二段</div></div>',
 '/hybrid/chapter/2':'<div class="body"><div>忽略块</div><div>混合规则下一章正文</div></div>',
}
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*args): pass
 def send(self,body,status=200,mime='text/html; charset=utf-8'):
  if isinstance(body,str):body=body.encode('utf-8')
  self.send_response(status);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(body)));self.send_header('Cache-Control','no-store');self.send_header('Content-Security-Policy',CSP);self.send_header('X-Content-Type-Options','nosniff');self.end_headers();self.wfile.write(body)
 def json(self,data,status=200):self.send(json.dumps(data,ensure_ascii=False),status,'application/json; charset=utf-8')
 def do_POST(self):
  p=urlsplit(self.path).path
  if p!='/api/read/sign':return self.json({'error':'local fixture endpoint disabled'},403)
  try:
   n=int(self.headers.get('Content-Length','0'))
   if not 0<n<4096:return self.json({'error':'invalid synthetic request'},400)
   data=json.loads(self.rfile.read(n));u=urlsplit(data.get('base',''))
   if u.scheme!='https' or u.netloc!='fixture.invalid' or u.path not in RESPONSES:raise ValueError()
  except Exception:return self.json({'error':'not an authorized fixture target'},403)
  return self.json({'key':KEY,'ttl':3600})
 def do_GET(self):
  p=urlsplit(self.path);route=p.path
  if route=='/api/site-config':return self.json({'site_name':'本地阅读验收','book_default':'1','live2d_enabled':'false','music_api':'','music_autoplay':'false','default_dark':'false','hitokoto_api':'','cover_urls':'[]'})
  if route=='/api/read/sources':return self.json({'sources':SOURCES})
  if route=='/api/read/source-levels':return self.json({'sources':[{'id':1,'is_special':0},{'id':2,'is_special':0}]})
  if route=='/api/cover-list':return self.json({'urls':[]})
  if route.startswith('/api/media-progress') or route.startswith('/api/auth'):return self.json({'error':'guest fixture'},401)
  if route=='/proxy/fetch':
   q=parse_qs(p.query);u=urlsplit(q.get('u',[''])[0]);
   if q.get('k',[''])[0]!=KEY or u.scheme!='https' or u.netloc!='fixture.invalid' or u.path not in RESPONSES:return self.json({'error':'not an authorized fixture target'},403)
   print('FIXTURE_STAGE',u.path,flush=True)
   if u.path.endswith('/category') or u.path.endswith('/search'):
    if parse_qs(u.query).get('page',['1'])[0]!='1':return self.send('<p>合成空页</p>')
   return self.send(RESPONSES[u.path])
  if route in ('/','/read','/read/'):asset=ROOT/'index.html'
  elif route=='/favicon.svg':asset=ROOT/'favicon.svg'
  elif route.startswith('/assets/') and len(route.split('/'))==3:asset=ROOT/'assets'/route.split('/')[-1]
  else:return self.json({'error':'endpoint disabled in isolated fixture'},404)
  try:
   asset=asset.resolve()
   if not asset.is_relative_to(ROOT.resolve()) or not asset.is_file():return self.json({'error':'fixture asset missing'},404)
   mime=mimetypes.guess_type(asset.name)[0] or 'application/octet-stream'
   if asset.suffix=='.js':mime='text/javascript'
   return self.send(asset.read_bytes(),mime=mime)
  except OSError:return self.json({'error':'fixture asset unavailable'},404)
if __name__=='__main__':
 parser=argparse.ArgumentParser();parser.add_argument('--port',type=int,default=0);args=parser.parse_args()
 if not (ROOT/'index.html').is_file():raise SystemExit('www/index.html is required')
 with ThreadingHTTPServer(('127.0.0.1',args.port),Handler) as server:
  print(f'FIXTURE_URL http://127.0.0.1:{server.server_port}/read/',flush=True)
  server.serve_forever()
