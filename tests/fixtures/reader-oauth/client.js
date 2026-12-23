// Test-only actual browser controls: render authorized provider response as
// text, never HTML or user-supplied URLs; no token is visible in the browser.
const by=id=>document.getElementById(id),prefix='/api/reader-private/oauth/authorized-reader'
async function request(path,body){
  const r=await fetch(path,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  if(!r.ok)throw Error('请求未授权')
  return r.json()
}
by('admin').addEventListener('submit',async e=>{
  e.preventDefault()
  try{await request('/api/auth/login',{password:by('password').value});by('password').value='';by('reader-status').textContent='管理员已登录'}catch{by('reader-status').textContent='登录失败'}
})
by('reader-open').onclick=async()=>{try{await request('/api/reader-private/open',{});by('reader-status').textContent='私人会话已开启'}catch{by('reader-status').textContent='私人会话不可用'}}
for(const [id,path,body,display] of [
  ['oauth-status','/status',undefined,x=>x.status],
  ['oauth-confirm','/confirm',{},()=> '已激活'],
  ['oauth-read','/chapter/chapter-1',undefined,x=>{by('chapter').textContent=x.title+'\n'+x.content;return '正文可读'}],
  ['oauth-exit','/exit',{},x=>{by('chapter').textContent='';return x.closed&&x.providerRevoked?'本地与提供方已撤销':'本地已退出'}]
]){
  by(id).onclick=async()=>{try{by('oauth-output').textContent=display(await request(prefix+path,body))}catch{by('chapter').textContent='';by('oauth-output').textContent='请求未授权'}}
}
