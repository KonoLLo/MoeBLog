/** Site-owned original test publication. This is a real local entitlement to
 * our own demo content, never an external member account or service adapter. */
import type {AccountBinding,ReaderAccountAdapter,ProviderGrant} from '../../lib/readerAccount'
export const OWNED_PROVIDER='moe-owned-demo'
// Internal publication number, not a book_sources ID and never user-selectable.
export const OWNED_PUBLICATION=1
export const OWNED_TITLE='纸船与灯（本站原创授权示例）'
export const OWNED_CHAPTER='第1章 小纸船'
export const OWNED_CONTENT='下雨时，窗台上停着一只纸船。雨停之后，小灯亮起，纸船等待下一次航行。'
const allowed=(b:AccountBinding)=>b.providerId===OWNED_PROVIDER&&b.sourceId===OWNED_PUBLICATION
export function ownedDemoAdapter(now:()=>number):ReaderAccountAdapter{
  // The local authoritative persisted state controls grant existence. The
  // adapter grants only the fixed site-owned chapter to its verified owner.
  const verify=(grant:ProviderGrant)=>allowed(grant.binding)&&grant.scope==='reader.content'&&grant.providerSubject===grant.binding.identity.readerId&&
    grant.expiresAt>now()&&grant.expiresAt<=grant.binding.identity.sessionExpiresAt?grant:null
  return {providerId:OWNED_PROVIDER,
    async authorize(request){
      if(!allowed(request.binding)||request.scope!=='reader.content'||now()>=request.confirmBy)return null
      return {binding:request.binding,scope:'reader.content',providerSubject:request.binding.identity.readerId,grantRef:crypto.randomUUID(),expiresAt:Math.min(now()+300,request.grantBy)}
    },async verify(grant){return verify(grant)},
    // Local durable state removal is the revocation; no outside grant exists.
    async revoke(){},
  }
}
