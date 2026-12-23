# Private reader entry: minimal reviewed text operations

This independent follow-up is based on the validated private account candidate
(PR #54). It is **not** an implementation of arbitrary original Legado
source rules or a promise that any real third-party book may be read.
No real source configuration, account, URLs, tokens, chapters or source
scripts are present. All acceptance content is original synthetic data.

## Required release gates (not carried out)

- Separately confirm the provider permits the intended self-hosted **normal
  reading operations**, not only normal login/account verification, including
  source/account scope, search/detail/TOC/chapter concrete approved protocol,
  lawful authorized content. Do not guess endpoints, mimic devices, execute
  unknown JS, bypass protected media, or transfer a membership to a visitor.
- A separately approved **trusted private origin** must not serve the
  ordinary SPA, public site assets, analytics or customized scripts. The
  candidate entry `src/private-reader.ts` is deliberately **not** mounted in
  `src/index.ts`, has no ASSETS, includes only private UI/account/content
  routes, and rejects all other routes, even same-host public proxy or SPA.
  Do not just map the public Worker's static assets to another hostname:
  static assets can bypass the Worker. Use an explicitly approved restricted
  separate entry/route that cannot serve the public app on its origin.
  The template `experiments/private-reader/wrangler.toml` has no real domain,
  routes, database ID, new binding or deployment. No additional paid resource
  is needed by the code; actual route/resource decision requires approval and
  plan verification.
- Only bind the existing reviewed D1 after separate authorization of #54's
  explicit 0016 migration. No new table, migration, resource, KV or dependency
  in this follow-up. The private entry rejects unavailable schema.
- Set exact canonical HTTPS `BOOK_PRIVATE_PUBLIC_ORIGIN` and distinct
  `BOOK_PRIVATE_READER_ORIGIN` (host-only TLS, public DNS); no fallback or
  automatic routing. Both `BOOK_PRIVATE_ENABLED=yes` and
  `BOOK_PRIVATE_READER_ENABLED=yes` are needed; default absent/off. Other
  origins, HTTP, query parameters, cross-origin or non-navigation POST are
  rejected. No CORS; cross-origin resource embedding denied, CSP no scripts
  or network, frame-deny/no opener, private no-store. Same-origin referrer
  policy preserves real Origin on same-site forms, no external links or
  resources. This does not defend a compromised private hostname/browser.
- Use a distinct independent canonical random 32-byte base64url
  `BOOK_PRIVATE_READER_ADMIN_SESSION_KEY` for server-side 30-minute private
  admin assertion, different from the public session key and vault key.
  Existing administrator password verification and admin epoch remain
  authoritative. Private host uses two different host-only Secure HttpOnly
  SameSite Strict `__Host-` cookies. User explicitly logs in again on the
  private origin; a public administrator signature is not accepted. No
  transfer of existing source cookies, public admin cookie or private grant.
  The reader cookie is independently issued by the existing single-owner
  reader system; sharing administrator access does not establish multiple
  real people. Private grant hash additionally binds configured private
  origin and exact content policy. Reader/session/source revocation checks
  remain authoritative. Exit revokes private reader rows (cascade) and
  clears host-only reader/admin cookies; no claim of remote provider logout.

## Narrow configuration and actual UI

Keep #54's private reviewed `BOOK_PRIVATE_PROVIDERS` plus distinct encrypted
vault key. Add deployment-only `BOOK_PRIVATE_CONTENT_PROVIDERS` (maximum four
profiles; sourceId must match reviewed auth profile). This is an
**invented synthetic fixture** shape:
```json
[{
  "sourceId": 1,
  "search": {"path":"/search","success":{"path":["code"],"equals":0},
             "queryField":"query","listPath":["items"],"idPath":["id"],"titlePath":["title"]},
  "detail": {"path":"/detail","success":{"path":["code"],"equals":0},
             "bookField":"book","titlePath":["title"],"summaryPath":["summary"]},
  "toc": {"path":"/toc","success":{"path":["code"],"equals":0},
          "bookField":"book","listPath":["items"],"idPath":["id"],"titlePath":["title"]},
  "chapter": {"path":"/chapter","success":{"path":["code"],"equals":0},
              "bookField":"book","chapterField":"chapter","titlePath":["title"],"textPath":["text"]}
}]
```
Exact static POST JSON operations only. Reviewed auth provider's same
canonical HTTPS origin, four distinct fixed paths also distinct from login
and status; strict ASCII fields/path segments and bounded own-property
JSON path selectors, no arbitrary URL, user headers, redirect or dynamic
JavaScript. Only existing enabled special source with no old proxy
credential conflict, binding and verified private grant. No public aggregation,
source metadata/rules, signer/proxy, visitor opt-in or ordinary source change.
Unsupported protocols stop; this is not a complete Legado engine.

The private entry serves a real minimal HTML reading UI itself (not the
ordinary Vue SPA), with host-only admin authentication, existing independent
reader enable/open, dedicated script-free login form and explicit verified
source selection, search, book details, chapter directory, plain chapter text,
return to directory, explicit status recheck and local logout. Every provider
operation is an explicit user form interaction; no automatic search,
background traffic, prefetch, pagination, media or offline storage.
Server-rendered title/summary/text escaped, no executable markup or resources.
Content result pages are private no-store; no KV/cache grant, no saved
reading content/credentials. User's own browser history or extensions are
outside application storage guarantees.

- Search accepts only bounded ordinary query text (100 chars, 300 UTF-8
  bytes); opaque provider book/chapter IDs are 1–128 safe ASCII characters.
  Actual ID values are not accepted from clients. A random-IV AES-GCM
  resource handle is minted only from validated authorized previous result
  rows, with independent AAD including owner/reader/source/profile/grant ID,
  version and expiry. It contains no cookie, URL or account identity.
  User submits only previously minted handles; wrong type, tamper,
  cross-reader/source/profile or revoked/new/expired grant rejects before
  upstream. A status recheck changes version; old handles expire and user
  must search again. Provider authorization remains authoritative for IDs.
- Each operation performs one fixed same-origin POST with sealed session
  cookie unsealed only within private server code; explicit account and
  current private reader/source/profile/expiry checks before and after
  request and again before rendering. Same-host or cross-host 3xx are not
  followed. 403/429/non-200, malformed response or network failures stop
  immediately and invalidate that grant; no retries, no device or token
  fallback. Logout or source change during a request prevents rendering
  late content even if upstream returned it.
- Bound response 64 KiB, finite JSON tree, maximum 30 search results or 100
  chapters, title 256 characters, summary 4096, chapter text 32768
  characters. Oversized/malformed results fail closed, no silent partial
  chapter. Longer works/pagination/media need separate approved adapter
  semantics. In particular, this does not establish long-novel support: a TOC
  above 100 chapters or a response over 64 KiB requires an authorized,
  separately validated pagination contract, not silent truncation or guessed URLs. Content in response is never executed or persisted.

## Quota and rollback

Shares existing D1 free allocation; no polling, prefetch, cache, external
paid service, new schema or public path changes. Each explicit content
navigation has one approved network request and bounded indexed D1 checks;
normal reads perform no new D1 writes, invalidation only on failed/revoked
grant. A small existing per-isolate burst limiter prevents routine clicks
from bursting; it is not a distributed security boundary. Provider rejection
and source/session authorization remain authoritative. Existing profile and
reader caps still apply, and user manually opens private sessions. Free plan
limits and actual HTTP CPU/row metrics need measured verification before
enable; no claim of production traffic or successful real provider reading.
See https://developers.cloudflare.com/workers/platform/limits/ and
https://developers.cloudflare.com/d1/platform/pricing/ .

Rollback: disable BOOK_PRIVATE_READER_ENABLED, revoke local reader sessions
and remove private content registry/independent private admin key after
authorization, use #54's private grant rollback guidance if required.
No existing source data, public cache, account configuration or migrations
reverted. Never enable public proxy with private grant.

## Acceptance scope

Disposable Workerd/D1 uses actual private-only entry with synthetic provider
responses and controlled local TLS transport; actual production entry tested
default-off, strict exact host, no public SPA/ASSETS/proxy. Real Chrome
reads original synthetic prose through genuine login/search/detail/toc/body
user actions, independent browser lacking grant cannot read, cross-origin
fetch not readable. Tests cover host-only private admin signing, sealed
handles across reader/source and revoked/new/expired sessions, tampered or
direct IDs, explicit revoke/source change during in-flight response, denied/
rate-limited/redirected content request with no retry, plain escaped text and
no real network. No installation of actual provider or domain, no real
source contract/credential/content verification.

The ordinary administration personal-reading setting is global, not an
example switch: disabling it revokes every independent reader session and
both owned-demo and private-book grants by FK cascade, including private
origin sessions on the same D1. Folding the ordinary example or its panel
only changes local Vue visibility, without a settings mutation or revoke.
Global disable explicitly warns and requires a separate confirmation; it
does not remotely log out from a provider or affect ordinary public reading.
