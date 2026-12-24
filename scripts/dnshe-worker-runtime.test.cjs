const { test } = require('node:test')
const assert = require('node:assert/strict')
const { Miniflare, convertV4MiniflareOptions } = require('miniflare')
const { buildSync } = require('esbuild')
const path = require('node:path')

// Real local Workers runtime, never outside network. All DNSHE responses are
// manufactured by this callback; use the site's deployed compatibility date.
test('DNSHE check works on the older Worker runtime and stops on a redirect', async () => {
  const script = buildSync({
    stdin: {
      contents: `import {inspectDomains,safeDnsheError} from './src/modules/dnshe/renew';
      export default {async fetch() {
        try {
          const result=await inspectDomains({key:'fixture-key',secret:'fixture-secret'},['test.example.invalid'],new Date('2026-12-24T00:00:00Z'));
          return Response.json(result.results);
        } catch(error) {return Response.json({error:safeDnsheError(error)},{status:502});}
      }}`,
      resolveDir:path.join(__dirname,'..'),loader:'ts',
    },bundle:true,platform:'browser',format:'esm',write:false,
  }).outputFiles[0].text
  let redirect=false, requests=0
  const runtime=new Miniflare(convertV4MiniflareOptions({
    modules:true, compatibilityDate:'2026-12-01', script,
    outboundService:async request=>{
      requests++
      assert.equal(new URL(request.url).hostname,'api005.dnshe.com')
      assert.equal(request.headers.get('X-API-Key'),'fixture-key')
      assert.equal(request.method,'GET')
      if(redirect)return new Response(null,{status:302,headers:{location:'https://elsewhere.invalid/'}})
      return Response.json({success:true,subdomains:[{id:1,full_domain:'test.example.invalid',status:'active',expires_at:'2027-04-01',never_expires:0}],pagination:{has_more:false}})
    },
  }))
  try{
    let res=await runtime.dispatchFetch('http://localhost/')
    assert.equal(res.status,200);assert.equal((await res.json())[0].state,'eligible')
    redirect=true
    res=await runtime.dispatchFetch('http://localhost/')
    assert.equal(res.status,502);assert.match((await res.json()).error,/重定向.*302/)
    assert.equal(requests,2)
  } finally {await runtime.dispose()}
})
