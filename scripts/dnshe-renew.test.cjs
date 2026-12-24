const {test,after}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'moe-dnshe-'))
const file=path.join(dir,'renew.cjs')
require('esbuild').buildSync({entryPoints:[path.join(__dirname,'../src/modules/dnshe/renew.ts')],bundle:true,platform:'node',format:'cjs',outfile:file})
const {decide,normalizeDomains,inspectDomains,renewDomains}=require(file);after(()=>fs.rmSync(dir,{recursive:true,force:true}))
const now=new Date('2026-12-24T00:00:00Z'), cred={key:'fixture-key',secret:'fixture-secret'}
const row=(v={})=>({id:1,full_domain:'test.example.invalid',status:'active',expires_at:'2027-04-01 00:00:00',never_expires:0,...v})
const response=(x)=>Response.json(x)
test('only normal nonpermanent domains inside conservative free window qualify',()=>{
 assert.equal(decide(row(),now),'eligible')
 for(const [over,state] of [[{never_expires:1},'permanent'],[{status:'expired'},'inactive'],[{status:'suspended'},'inactive'],[{expires_at:'2026-12-23 00:00:00'},'expired_or_near_expiry'],[{expires_at:'2026-12-25 00:00:00'},'expired_or_near_expiry'],[{expires_at:'2027-12-24 00:00:00'},'too_early'],[{expires_at:'2027-02-30'},'unknown'],[{never_expires:undefined},'unknown']])assert.equal(decide(row(over),now),state)
 assert.deepEqual(normalizeDomains(['Test.Example.invalid.','test.example.invalid']),['test.example.invalid'])
 assert.throws(()=>normalizeDomains(['https://test.example.invalid']))
})
test('check is read-only and ignores unselected domains',async()=>{
 let calls=[]
 const result=await inspectDomains(cred,['test.example.invalid'],now,async(url,init)=>{
  calls.push(init.method);assert.equal(new URL(url).hostname,'api005.dnshe.com');assert.equal(init.headers.get('X-API-Key'),cred.key);assert.equal(init.redirect,'manual')
  return response({success:true,subdomains:[row(),row({id:2,full_domain:'other.example.invalid'})],pagination:{has_more:false}})
 })
 assert.deepEqual(calls,['GET']);assert.equal(result.eligible.length,1);assert.equal(result.results.length,1)
})
test('renew uses matching owned ID; no retry and verifies zero charge and new expiration',async()=>{
 const calls=[]
 const result=await renewDomains(cred,['test.example.invalid'],now,async(url,init)=>{
  calls.push(init.method)
  if(init.method==='GET')return response({success:true,subdomains:[row()],pagination:{has_more:false}})
  assert.deepEqual(JSON.parse(init.body),{subdomain_id:1})
  return response({success:true,subdomain_id:1,charged_amount:0,new_expires_at:'2028-04-01 00:00:00'})
 })
 assert.deepEqual(calls,['GET','POST']);assert.equal(result[0].state,'renewed')
})
test('no writes for expired, missing, permanent or uncertain domains',async()=>{
 let posts=0
 const result=await renewDomains(cred,['test.example.invalid','other.example.invalid'],now,async(url,init)=>{
  if(init.method==='POST')posts++
  return response({success:true,subdomains:[row({expires_at:'2026-12-01'})],pagination:{has_more:false}})
 })
 assert.equal(posts,0);assert.deepEqual(result.map(r=>r.state),['expired_or_near_expiry','missing'])
})
test('unexpected charge or error stops remaining renewals without retry',async()=>{
 for(const kind of ['charge','error','ambiguous']){
 let posts=0
 const result=await renewDomains(cred,['test.example.invalid','other.example.invalid'],now,async(url,init)=>{
  if(init.method==='GET')return response({success:true,subdomains:[row(),row({id:2,full_domain:'other.example.invalid'})],pagination:{has_more:false}})
  posts++;if(kind==='error')throw Error('fixture timeout')
  return response({success:true,subdomain_id:1,charged_amount:kind==='charge'?9.9:undefined,new_expires_at:'2028-04-01'})
 })
 assert.equal(posts,1);assert.equal(result[0].state,kind==='charge'?'unexpected_charge':kind==='error'?'failed':'unconfirmed');assert.equal(result[1].state,'eligible')
 }
})
test('check reports documented error categories without reflecting upstream message or credentials',async()=>{
 const {safeDnsheError}=require(file)
 const target=['test.example.invalid']
 for(const [status,code,expected] of [[401,'auth_invalid_credentials','API Key 或 API Secret 不正确'],[403,'auth_ip_not_allowed','出口 IP'],[403,'api_access_disabled','未启用 API'],[429,'rate_limit_exceeded','频率受限']]){
  let message=''
  try{await inspectDomains(cred,target,now,async()=>Response.json({success:false,error_code:code,message:cred.secret,details:{key:cred.key}},{status}))}catch(e){message=safeDnsheError(e)}
  assert.ok(message.includes(expected));assert.ok(!message.includes(cred.secret));assert.ok(!message.includes(cred.key))
 }
 let message=''
 try{await inspectDomains(cred,target,now,async()=>new Response('<html>fixture</html>',{status:403}))}catch(e){message=safeDnsheError(e)}
 assert.match(message,/非 JSON/);assert.match(message,/403/)
 try{await inspectDomains(cred,target,now,async()=>{throw Error(cred.secret)})}catch(e){message=safeDnsheError(e)}
 assert.match(message,/无法连接/);assert.ok(!message.includes(cred.secret))
})

test('redirect is explicitly rejected and never sends credentials to a different destination',async()=>{
 const {safeDnsheError}=require(file)
 let calls=0, message=''
 try{await inspectDomains(cred,['test.example.invalid'],now,async(url,init)=>{
  calls++;assert.equal(init.redirect,'manual');assert.equal(new URL(url).hostname,'api005.dnshe.com')
  return new Response(null,{status:302,headers:{location:'https://elsewhere.invalid'}})
 })}catch(e){message=safeDnsheError(e)}
 assert.equal(calls,1);assert.match(message,/重定向.*302/)
})
test('ambiguous status requires official active filter and same owned ID',async()=>{
 const target=['test.example.invalid']
 for(const mode of ['confirmed','missing','different-id','contradictory','different-expiry']){
   const calls=[]
   const result=await inspectDomains(cred,target,now,async(url,init)=>{
     const filter=new URL(url).searchParams.get('status')
     calls.push(filter)
     let domain=row({status:1})
     if(filter==='active'){
       if(mode==='missing')return response({success:true,subdomains:[],pagination:{has_more:false}})
       if(mode==='different-id')domain={...domain,id:2}
       if(mode==='contradictory')domain={...domain,status:'suspended'}
       if(mode==='different-expiry')domain={...domain,expires_at:'2027-06-01'}
     }
     return response({success:true,subdomains:[domain],pagination:{has_more:false}})
   })
   assert.deepEqual(calls,[null,'active'])
   assert.equal(result.results[0].sourceStatus,'1')
   assert.equal(result.results[0].statusConfirmed,mode==='confirmed')
   assert.equal(result.results[0].state,mode==='confirmed'?'eligible':'unknown')
 }
 assert.equal(decide(row({status:'ACTIVE'}),now),'eligible')
 assert.equal(decide(row({status:1,expires_at:'2027-12-24'}),now),'too_early')
 assert.equal(decide(row({status:1}),now),'unknown')
})
