/**
 * Candidate pure server-side authorization lifecycle. Not imported by the
 * deployed Worker. It neither authenticates a person nor calls an adapter,
 * discovers providers, stores credentials, performs I/O or issues cookies.
 * The caller must supply identity from an independently trusted identity
 * service, select an explicitly reviewed adapter, and atomically commit each
 * transition. Never construct this identity from request fields or admin flags.
 */
export type TrustedReaderIdentity = Readonly<{
  readerId: string
  sessionId: string
  sessionExpiresAt: number
}>
export type AccountBinding = Readonly<{
  identity: TrustedReaderIdentity
  providerId: string
  sourceId: number
}>
export type ReadScope = 'reader.content'

/** Opaque internal *reference* to an adapter-managed grant, never a credential. */
export type GrantReference = string
export type AuthorizationRequest = Readonly<{
  binding: AccountBinding
  scope: ReadScope
  requestId: string
  confirmBy: number
  grantBy: number
}>
export type ProviderGrant = Readonly<{
  binding: AccountBinding
  scope: ReadScope
  providerSubject: string
  grantRef: GrantReference
  expiresAt: number
}>
// Reviewed server-side adapter implementations are separate from this module.
// No URL, header, account password/token, cookie or arbitrary method is accepted
// by this contract. A real adapter handles its officially authorized protocol
// privately and supplies opaque grant references to this state machine.
export interface ReaderAccountAdapter {
  readonly providerId: string
  authorize(request: AuthorizationRequest): Promise<ProviderGrant | null>
  verify(grant: ProviderGrant): Promise<ProviderGrant | null>
  revoke(grant: ProviderGrant): Promise<void>
}
type Pending = Readonly<{ kind:'pending'; request:AuthorizationRequest }>
type Confirming = Readonly<{ kind:'confirming'; request:AuthorizationRequest }>
type Granted = Readonly<{ kind:'granted'; grant:ProviderGrant }>
type Verified = Readonly<{ kind:'verified'; grant:ProviderGrant; verifiedAt:number }>
type Ended = Readonly<{ kind:'ended' }>
export type ReaderAccountState = Pending | Confirming | Granted | Verified | Ended

const scoped=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value)
const epoch=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0
const scope:ReadScope='reader.content'
const ended:Ended=Object.freeze({kind:'ended'})
function validBinding(b:AccountBinding,now:number):boolean{
  return !!b&&!!b.identity&&scoped(b.providerId)&&Number.isSafeInteger(b.sourceId)&&b.sourceId>0&&
    scoped(b.identity.readerId)&&scoped(b.identity.sessionId)&&epoch(now)&&epoch(b.identity.sessionExpiresAt)&&b.identity.sessionExpiresAt>now
}
function sameBinding(a:AccountBinding,b:AccountBinding):boolean{
  return !!a&&!!b&&!!a.identity&&!!b.identity&&a.providerId===b.providerId&&a.sourceId===b.sourceId&&
    a.identity.readerId===b.identity.readerId&&a.identity.sessionId===b.identity.sessionId&&a.identity.sessionExpiresAt===b.identity.sessionExpiresAt
}
function copyBinding(b:AccountBinding):AccountBinding{
  return Object.freeze({providerId:b.providerId,sourceId:b.sourceId,identity:Object.freeze({
    readerId:b.identity.readerId,sessionId:b.identity.sessionId,sessionExpiresAt:b.identity.sessionExpiresAt
  })})
}
function copyGrant(g:ProviderGrant):ProviderGrant{
  return Object.freeze({binding:copyBinding(g.binding),scope,providerSubject:g.providerSubject,grantRef:g.grantRef,expiresAt:g.expiresAt})
}
function validGrant(g:ProviderGrant,b:AccountBinding,now:number):boolean{
  return !!g&&validBinding(b,now)&&sameBinding(g.binding,b)&&g.scope===scope&&scoped(g.providerSubject)&&scoped(g.grantRef)&&
    epoch(g.expiresAt)&&g.expiresAt>now&&g.expiresAt<=b.identity.sessionExpiresAt
}

/** Deadlines are explicit policy inputs (integer epoch seconds). */
export function beginReaderAuthorization(binding:AccountBinding,requestId:string,confirmBy:number,grantBy:number,now:number):Pending|null{
  if(!validBinding(binding,now)||!scoped(requestId)||!epoch(confirmBy)||!epoch(grantBy)||
    confirmBy<=now||confirmBy>grantBy||grantBy>binding.identity.sessionExpiresAt)return null
  return Object.freeze({kind:'pending',request:Object.freeze({binding:copyBinding(binding),scope,requestId,confirmBy,grantBy})})
}
/** Caller must commit this state before starting an adapter call (one-time confirmation). */
export function confirmReaderAuthorization(state:ReaderAccountState,binding:AccountBinding,requestId:string,now:number):Confirming|null{
  if(state.kind!=='pending'||!validBinding(binding,now)||!sameBinding(state.request.binding,binding)||
    requestId!==state.request.requestId||now>=state.request.confirmBy)return null
  return Object.freeze({kind:'confirming',request:state.request})
}
export function acceptReaderGrant(state:ReaderAccountState,binding:AccountBinding,grant:ProviderGrant|null,now:number):Granted|null{
  if(state.kind!=='confirming'||!grant||!validGrant(grant,binding,now)||!sameBinding(state.request.binding,binding)||
    now>=state.request.confirmBy||grant.expiresAt>state.request.grantBy)return null
  return Object.freeze({kind:'granted',grant:copyGrant(grant)})
}
export function currentReaderGrant(state:ReaderAccountState,binding:AccountBinding,now:number):ProviderGrant|null{
  if((state.kind!=='granted'&&state.kind!=='verified')||!validGrant(state.grant,binding,now))return null
  return state.grant
}
/** Verifier must re-confirm the exact grant reference, subject, binding, scope and expiry. */
export function verifyReaderGrant(state:ReaderAccountState,binding:AccountBinding,result:ProviderGrant|null,now:number):Verified|null{
  const grant=currentReaderGrant(state,binding,now)
  if(!grant||!result||!validGrant(result,binding,now)||result.grantRef!==grant.grantRef||
    result.providerSubject!==grant.providerSubject||result.expiresAt!==grant.expiresAt)return null
  return Object.freeze({kind:'verified',grant,verifiedAt:now})
}
/** No implicit authorization from a configured or merely granted reference. */
export function canReadAuthorized(state:ReaderAccountState,binding:AccountBinding,now:number,maxVerificationAge:number):boolean{
  return state.kind==='verified'&&!!currentReaderGrant(state,binding,now)&&epoch(maxVerificationAge)&&
    now>=state.verifiedAt&&now-state.verifiedAt<=maxVerificationAge
}
/** Revoke is deliberately separate I/O. Local authorization ends immediately. */
export function endReaderAuthorization(state:ReaderAccountState):Readonly<{state:Ended;revoke:ProviderGrant|null}>{
  return Object.freeze({state:ended,revoke:state.kind==='granted'||state.kind==='verified'?state.grant:null})
}
