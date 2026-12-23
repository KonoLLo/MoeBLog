// Independent standard fixture authorization/resource server. All network is
// loopback; a registered synthetic provider grants only its own fixture text.
import {createServer} from 'node:http'
import {once} from 'node:events'
import {randomBytes,createHash} from 'node:crypto'
import assert from 'node:assert/strict'
export async function providerFixture(){
  let readerOrigin=''
  const codes=new Map(),pending=new Map(),grants=new Map(),calls=[],tokenValues=[]
  const registered='https://reader.example.org/api/reader-private/oauth/callback/authorized-reader'
  const client='registered-client',scope='chapters.read profile.read'
  const random=()=>randomBytes(32).toString('base64url')
  const server=createServer(async(req,res)=>{
    try{
      const u=new URL(req.url,'http://localhost')
      calls.push([req.method,u.pathname])
      const send=(status,value)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(value))}
      const read=async()=>{let body='';for await(const b of req){body+=b;if(body.length>4096)throw Error('fixture body limit')}return new URLSearchParams(body)}
      // No reader/admin cookies are transmitted to the independent provider.
      assert.ok(!req.headers.cookie||!/(moehub_session|fixture_oauth_)/.test(req.headers.cookie))
      if(u.pathname==='/authorize'&&req.method==='GET'){
        const q=u.searchParams
        if(q.get('client_id')!==client||q.get('redirect_uri')!==registered||q.get('response_type')!=='code'||q.get('code_challenge_method')!=='S256'||q.get('scope')!==scope||
           !/^[A-Za-z0-9_-]{43}$/.test(q.get('state')??'')||!/^[A-Za-z0-9_-]{43}$/.test(q.get('code_challenge')??''))return send(400,{error:'invalid_request'})
        const id=random();pending.set(id,{state:q.get('state'),challenge:q.get('code_challenge')})
        res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store','x-fixture-approval-id':id})
        res.end('<!doctype html><meta charset="utf-8"><title>Independent provider consent</title><p>Provider test account: fixture-reader</p><form method="post" action="/approve"><input type="hidden" name="id" value="'+id+'"><button id="approve">Authorize chapters.read</button></form>')
        return
      }
      if(u.pathname==='/approve'&&req.method==='POST'){
        const value=await read(),id=value.get('id'),p=pending.get(id)
        if(!p)return send(400,{error:'invalid_request'})
        pending.delete(id);const code=random();codes.set(code,p.challenge)
        const target=new URL(readerOrigin+'/api/reader-private/oauth/callback/authorized-reader')
        target.searchParams.set('state',p.state);target.searchParams.set('code',code);target.searchParams.set('iss','https://provider.example.org/')
        res.writeHead(303,{Location:target.href,'cache-control':'no-store'});res.end();return
      }
      if(u.pathname==='/token'&&req.method==='POST'){
        const form=await read(),code=form.get('code')
        const challenge=createHash('sha256').update(form.get('code_verifier')??'').digest('base64url')
        if(form.get('client_id')!==client||form.get('redirect_uri')!==registered||form.get('grant_type')!=='authorization_code'||codes.get(code)!==challenge)return send(400,{error:'invalid_grant'})
        codes.delete(code);const token=random();grants.set(token,'fixture-reader');tokenValues.push(token)
        return send(200,{access_token:token,token_type:'Bearer',expires_in:120,scope})
      }
      if(u.pathname==='/revoke'&&req.method==='POST'){
        const form=await read();grants.delete(form.get('token'));return send(200,{})
      }
      const token=req.headers.authorization?.replace(/^Bearer /,'')
      if(!grants.has(token))return send(401,{error:'unauthorized'})
      if(u.pathname==='/me'&&req.method==='GET')return send(200,{sub:grants.get(token)})
      if(u.pathname==='/chapter'&&req.method==='GET'&&u.searchParams.get('chapter_id')==='chapter-1')return send(200,{chapter_id:'chapter-1',title:'独立提供方授权章节',content:'独立服务的授权正文 <img src="https://unrequested.invalid/image.png"> 仅文字'})
      return send(404,{})
    }catch{res.writeHead(500);res.end()}
  })
  server.listen(0,'127.0.0.1');await once(server,'listening')
  return {origin:'http://localhost:'+server.address().port,serverOrigin:'http://127.0.0.1:'+server.address().port,
    calls,tokenValues,reader(origin){readerOrigin=origin},
    close:async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}}
}
