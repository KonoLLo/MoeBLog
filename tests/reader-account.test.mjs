import test from 'node:test'
import assert from 'node:assert/strict'
import { beginReaderAuthorization,confirmReaderAuthorization,acceptReaderGrant,currentReaderGrant,verifyReaderGrant,canReadAuthorized,endReaderAuthorization } from '../src/lib/readerAccount.ts'

const binding={providerId:'reviewed-provider',sourceId:42,identity:{readerId:'reader-a',sessionId:'session-a',sessionExpiresAt:200}}
const differentSource={...binding,sourceId:43}
const differentProvider={...binding,providerId:'other-provider'}
const differentReader={...binding,identity:{...binding.identity,readerId:'reader-b'}}
const differentSession={...binding,identity:{...binding.identity,sessionId:'session-b'}}
const grant={binding,scope:'reader.content',providerSubject:'provider-subject-a',grantRef:'internal-reference-a',expiresAt:150}
const pending=()=>beginReaderAuthorization(binding,'request-a',120,160,100)
const confirming=()=>confirmReaderAuthorization(pending(),binding,'request-a',101)
test('pure reader lifecycle: explicit confirmation, verified read, age/expiry, local end and revoke reference',()=>{
  const p=pending();assert.equal(p.kind,'pending')
  assert.equal(canReadAuthorized(p,binding,101,0),false)
  const c=confirmReaderAuthorization(p,binding,'request-a',101)
  assert.equal(c.kind,'confirming')
  assert.equal(confirmReaderAuthorization(c,binding,'request-a',101),null)
  const granted=acceptReaderGrant(c,binding,grant,102)
  assert.equal(granted.kind,'granted')
  assert.equal(canReadAuthorized(granted,binding,102,0),false)
  assert.deepEqual(currentReaderGrant(granted,binding,103),grant)
  const verified=verifyReaderGrant(granted,binding,grant,103)
  assert.equal(canReadAuthorized(verified,binding,103,0),true)
  assert.equal(canReadAuthorized(verified,binding,104,0),false)
  assert.equal(canReadAuthorized(verified,binding,104,1),true)
  assert.equal(canReadAuthorized(verified,binding,102,60),false)
  assert.equal(canReadAuthorized(verified,binding,150,60),false)
  const exit=endReaderAuthorization(verified)
  assert.equal(exit.state.kind,'ended');assert.equal(exit.revoke.grantRef,grant.grantRef)
  assert.equal(currentReaderGrant(exit.state,binding,104),null)
  assert.equal(canReadAuthorized(exit.state,binding,104,60),false)
  assert.equal(endReaderAuthorization(exit.state).revoke,null)
})
test('all mutations require exact provider, source, independently trusted reader and session; expiry and wrong scope rejected',()=>{
  for(const other of [differentSource,differentProvider,differentReader,differentSession,{...binding,identity:{...binding.identity,sessionExpiresAt:201}}]){
    assert.equal(confirmReaderAuthorization(pending(),other,'request-a',101),null)
    assert.equal(acceptReaderGrant(confirming(),binding,{...grant,binding:other},102),null)
    const g=acceptReaderGrant(confirming(),binding,grant,102)
    assert.equal(currentReaderGrant(g,other,103),null)
    assert.equal(verifyReaderGrant(g,binding,{...grant,binding:other},103),null)
    assert.equal(canReadAuthorized(verifyReaderGrant(g,binding,grant,103),other,103,0),false)
  }
  for(const bad of [{...grant,scope:'unrelated'},{...grant,expiresAt:161},{...grant,expiresAt:201},{...grant,expiresAt:102},{...grant,grantRef:'https://invalid.example/token'},{...grant,providerSubject:''}]){
    assert.equal(acceptReaderGrant(confirming(),binding,bad,102),null)
  }
  assert.equal(confirmReaderAuthorization(pending(),binding,'wrong',101),null)
  assert.equal(confirmReaderAuthorization(pending(),binding,'request-a',120),null)
  assert.equal(acceptReaderGrant(confirming(),binding,grant,120),null)
  assert.equal(acceptReaderGrant(confirming(),binding,null,102),null)
  const g=acceptReaderGrant(confirming(),binding,grant,102)
  for(const mismatch of [null,{...grant,providerSubject:'other'},{...grant,grantRef:'other-reference'},{...grant,expiresAt:149}]){
    assert.equal(verifyReaderGrant(g,binding,mismatch,104),null)
  }
  assert.equal(beginReaderAuthorization(binding,'request-a',120,201,100),null)
  assert.equal(beginReaderAuthorization(binding,'request-a',100,160,100),null)
  assert.equal(beginReaderAuthorization(binding,'request-a',120,160,NaN),null)
  assert.equal(beginReaderAuthorization({...binding,sourceId:0},'request-a',120,160,100),null)
})
test('pure state copies exact metadata and excludes extra values',()=>{
  const mutable={...binding,identity:{...binding.identity},irrelevant:'discard'}
  const p=beginReaderAuthorization(mutable,'request-a',120,160,100)
  mutable.identity.readerId='altered';mutable.sourceId=999
  assert.deepEqual(p.request.binding,binding)
  assert.equal(Object.isFrozen(p.request.binding.identity),true)
  const c=confirmReaderAuthorization(p,binding,'request-a',101)
  const mutableGrant={...grant,extraneous:'discard'}
  const a=acceptReaderGrant(c,binding,mutableGrant,102)
  mutableGrant.expiresAt=999
  assert.deepEqual(a.grant,grant)
  assert.equal(Object.isFrozen(a.grant),true)
})
