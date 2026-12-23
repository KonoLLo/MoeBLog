import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {createHash,randomBytes} from 'node:crypto'
import {build} from 'esbuild'
const built=await build({entryPoints:['src/lib/readerOAuth.ts'],write:false,bundle:true,platform:'node',format:'esm'})
const {reviewedReaderRegistry, REVIEWED_READER_PROVIDERS, makeOAuthAttempt, parseOAuthCallback, s256, ReaderOAuthClient}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].contents).toString('base64'))

const reviewedSpec={
  id:'authorized-reader', sourceId:73, clientId:'registered-client',issuer:'https://provider.example.org/',
  authorizeEndpoint:'https://provider.example.org/authorize',tokenEndpoint:'https://provider.example.org/token',
  identityEndpoint:'https://provider.example.org/me',contentEndpoint:'https://provider.example.org/chapter',
  revokeEndpoint:'https://provider.example.org/revoke',
  redirectUri:'https://reader.example.org/api/reader-private/oauth/callback/authorized-reader',
  scopes:['chapters.read','profile.read']
}
const provider=()=>reviewedReaderRegistry([reviewedSpec]).get(reviewedSpec.id)
const digest=s=>createHash('sha256').update(s).digest('base64url')

test('production registry empty; only explicit immutable fixed HTTPS registration, separate callback and bounded scopes',async()=>{
  assert.equal(await s256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  assert.deepEqual(REVIEWED_READER_PROVIDERS,[])
  assert.deepEqual(reviewedReaderRegistry().list(),[])
  assert.throws(()=>new ReaderOAuthClient(reviewedSpec),/not registered/)
  for(const override of [{tokenEndpoint:'http://provider.example.org/token'},{identityEndpoint:'https://127.0.0.1/me'},
    {contentEndpoint:'https://provider.example.org/chapter?url=https://elsewhere.example.org'},{authorizeEndpoint:'https://user:secret@provider.example.org/authorize'},
    {revokeEndpoint:'https://provider.example.org/revoke#arbitrary'},{contentEndpoint:'https://reader.example.org/read'},{redirectUri:'https://reader.example.org/unreviewed'}, {scopes:['a b']}]){
    assert.throws(()=>reviewedReaderRegistry([{...reviewedSpec,...override}]),/invalid/)
  }
  assert.throws(()=>reviewedReaderRegistry([reviewedSpec,{...reviewedSpec,id:'same-source'}]))
  const r=provider();assert.ok(Object.isFrozen(r)&&Object.isFrozen(r.scopes))
})

test('OAuth code+PKCE with independent actual HTTP authorization/resource service; fixed endpoints, no raw secrets in URLs, scope and expiry and remote revoke',async()=>{
  const p=provider(),codes=new Map(),grants=new Map(),calls=[]
  const server=createServer(async(req,res)=>{
    const u=new URL(req.url,'http://127.0.0.1')
    calls.push([req.method,u.pathname])
    const send=(status,x)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(x))}
    const read=async()=>{let body='';for await(const bytes of req)body+=bytes;return new URLSearchParams(body)}
    if(u.pathname==='/authorize'&&req.method==='GET'){
      assert.equal(u.searchParams.get('client_id'),p.clientId)
      assert.equal(u.searchParams.get('redirect_uri'),p.redirectUri)
      assert.equal(u.searchParams.get('response_type'),'code')
      assert.equal(u.searchParams.get('code_challenge_method'),'S256')
      assert.equal(u.searchParams.get('scope'),p.scopes.join(' '))
      assert.ok(u.searchParams.get('state'))
      const code=randomBytes(24).toString('base64url')
      codes.set(code,u.searchParams.get('code_challenge'))
      const next=new URL(p.redirectUri);next.searchParams.set('code',code);next.searchParams.set('state',u.searchParams.get('state'));next.searchParams.set('iss',p.issuer)
      res.writeHead(302,{Location:next.href});res.end();return
    }
    if(u.pathname==='/token'&&req.method==='POST'){
      const form=await read(),code=form.get('code')
      if(!code||!codes.has(code)||codes.get(code)!==digest(form.get('code_verifier')??'')||
         form.get('client_id')!==p.clientId||form.get('redirect_uri')!==p.redirectUri||form.get('grant_type')!=='authorization_code')return send(400,{error:'invalid_grant'})
      codes.delete(code)
      const token=randomBytes(24).toString('base64url')
      grants.set(token,'fixture-subject')
      return send(200,{access_token:token,token_type:'Bearer',expires_in:120,scope:p.scopes.join(' '),refresh_token:'unused-fixture-refresh'})
    }
    if(u.pathname==='/revoke'&&req.method==='POST'){
      const form=await read();grants.delete(form.get('token'));return send(200,{})
    }
    const token=req.headers.authorization?.replace(/^Bearer /,'')
    if(!grants.has(token))return send(401,{error:'unauthorized'})
    if(req.headers.cookie)return send(400,{error:'unexpected cookie'})
    if(u.pathname==='/me'&&req.method==='GET')return send(200,{sub:grants.get(token)})
    if(u.pathname==='/chapter'&&req.method==='GET'&&u.searchParams.get('chapter_id')==='chapter-1')return send(200,{chapter_id:'chapter-1',title:'Independent authorized sample',content:'Original independent fixture text'})
    return send(404,{})
  })
  server.listen(0,'127.0.0.1');await once(server,'listening')
  const local='http://127.0.0.1:'+server.address().port
  try{
    // Only the independent local test transport maps these exact fixture
    // endpoints to loopback. Production uses registered HTTPS fetch directly.
    const transport=(raw,init)=>{
      const u=new URL(raw)
      assert.equal(u.origin,'https://provider.example.org')
      assert.ok(['/token','/me','/chapter','/revoke'].includes(u.pathname))
      assert.equal(init.redirect,'manual');assert.equal(new Headers(init.headers).get('Cache-Control'),'no-store');assert.equal(init.cf.cacheTtl,0)
      return fetch(local+u.pathname+u.search,init)
    }
    const a=await makeOAuthAttempt(p)
    const u=new URL(a.authorizationUrl)
    assert.notEqual(a.state,a.verifier);assert.notEqual(a.browser,a.state)
    assert.equal(u.searchParams.get('code_challenge'),await s256(a.verifier))
    assert.ok(!a.authorizationUrl.includes(a.verifier)&&!a.authorizationUrl.includes(a.browser))
    const authorization=await fetch(local+u.pathname+u.search,{redirect:'manual'})
    const callback=new URL(authorization.headers.get('location'))
    const parsed=parseOAuthCallback(callback,p);assert.equal(parsed.state,a.state)
    for(const mutate of [
      u=>u.searchParams.append('state',a.state),u=>u.searchParams.set('iss','https://wrong.example.org/'),
      u=>u.searchParams.set('url','https://wrong.example.org/'),u=>u.pathname='/unapproved'
    ]){const altered=new URL(callback);mutate(altered);assert.equal(parseOAuthCallback(altered,p),null)}
    const client=new ReaderOAuthClient(p,transport)
    await assert.rejects(client.exchange(parsed.code,'A'.repeat(43),100),/unavailable/)
    const grant=await client.exchange(parsed.code,a.verifier,100)
    assert.equal(grant.subject,'fixture-subject');assert.equal(grant.expiresAt,220);assert.equal(Object.hasOwn(grant,'refreshToken'),false)
    await assert.rejects(client.exchange(parsed.code,a.verifier,100),/unavailable/)
    const chapter=await client.chapter(grant,'chapter-1',101)
    assert.deepEqual(chapter,{title:'Independent authorized sample',content:'Original independent fixture text'})
    const before=calls.length
    await assert.rejects(client.chapter(grant,'https://wrong.example.org',101),/unavailable/)
    await assert.rejects(client.chapter(grant,'chapter-1',220),/unavailable/)
    assert.equal(calls.length,before)
    assert.equal(await client.revoke(grant),true)
    await assert.rejects(client.chapter(grant,'chapter-1',101),/unavailable/)
    assert.deepEqual(calls.map(c=>c[1]),['/authorize','/token','/token','/me','/token','/chapter','/revoke','/chapter'])
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
})

test('OAuth response bounds, strict scope and fail-closed redirects',async()=>{
  const p=provider(),a=await makeOAuthAttempt(p)
  const response=(value,init={})=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'},...init})
  const token={access_token:'fixture-token',token_type:'Bearer',expires_in:120,scope:p.scopes.join(' ')}
  for(const malformed of [{...token,scope:'chapters.read'}, {...token,scope:'chapters.read profile.read extra'}, {...token,expires_in:0},
    {...token,token_type:'Basic'},{...token,access_token:'x\r\nAuthorization: bad'},{...token,extra:'a'.repeat(33000)}]){
    const c=new ReaderOAuthClient(p,async()=>response(malformed))
    await assert.rejects(c.exchange('fixture-code',a.verifier,100),/OAuth/)
  }
  const c=new ReaderOAuthClient(p,async()=>new Response(null,{status:302,headers:{Location:'https://wrong.example.org/'}}))
  await assert.rejects(c.exchange('fixture-code',a.verifier,100),/unavailable/)
})
