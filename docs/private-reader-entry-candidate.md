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
Original default operations use exact static POST JSON. The optional reviewed request shape below also permits fixed GET query and POST query plus JSON. Reviewed auth provider's same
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
background traffic, prefetch, automatic pagination, media or offline storage.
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
- Bound list response 256 KiB (search/TOC only), detail/chapter 64 KiB, finite JSON tree, maximum 30 search results or 100
  chapters, title 256 characters, summary 4096, chapter text 32768
  characters. Oversized/malformed results fail closed, no silent partial
  chapter. Longer works/media need separate approved adapter semantics. Each TOC page remains limited to 100 accepted chapters, 256 candidate rows and 256 KiB. Long novels require an authorized explicit pagination contract as outlined below, not silent truncation or guessed URLs. Content in response is never executed or persisted.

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

## Reviewed structured references (follow-up candidate)

The pre-existing public Legado engine supports inert
`data:;base64,<base64>,{"type":"detail"}` addresses, locally decoded as hex
for its JS bridge. The private entry does **not** invoke that script bridge,
transfer loginInfo/loginHeader, or use the public signer. The shared decoder
only parses the same inert format and never resolves a network address.
Default registrations still expect plain ASCII IDs exactly as before.

An optional `reference` declaration on search and TOC enables approved
structured references from the existing response's idPath. For example
(this is invented fixture metadata, not any real provider):

```json
{
  "search": {"reference":{"type":"detail","fields":{"id":"id","edition":"integer"}}},
  "detail": {"bookFields":{"id":"item_id","edition":"edition"}},
  "toc": {"reference":{"type":"chapter","fields":{"id":"id","sequence":"integer","preview":"boolean"}}},
  "chapter": {"bookFields":{"id":"item_id","edition":"edition"},
              "chapterFields":{"id":"chapter_id","sequence":"sequence","preview":"preview"}}
}
```

Merge these optional properties into the previously specified exact operation
declarations; all original paths, field names, success checks, JSON selectors
and static same-origin POST restriction still apply. Both plain JSON object
and correctly typed base64 carrier of a canonical UTF-8 JSON primitive object
from approved result rows may be projected. Maximum four fields, ASCII field
names up to 32, ASCII opaque ID up to 64, integers 0–65535, booleans, 512 decoded
carrier bytes; exact field set and types, no unknown properties, whitespace in
IDs, nested objects/arrays, dangerous prototype fields, URL/header/credential/
device/other sensitive names, alternate carrier options, duplicate encoded
JSON fields or raw URL. The registry must explicitly review every ordinary
field and its semantics, not just its spelling; a declared identifier must
not be a disguised token or authorization value. It never guesses or changes
upstream flags. Unsupported values fail closed.

Without a field mapping the existing fixed bookField/chapterField receives
the normalized object as one JSON value. A registry mapping may instead
flatten exactly those declared keys into fixed non-sensitive JSON field names;
collisions reject at registration, no arbitrary templates or headers.
The server preserves the result-derived reference inside the existing
random-IV encrypted grant-bound resource handle, maximum 2048 characters;
the browser receives only the opaque handle. This does not create a URL or
transfer a decrypted reference, cookie, password or rule script to the SPA.
Every input revalidates the approved schema before the existing fixed request.

Compatibility matrix:
- Plain ASCII ID and own-property JSON title/text/response extraction: existing.
- Typed data carrier/flat JSON object of reviewed ordinary primitive identifiers,
  normalized across search/detail/toc/chapter: candidate supported.
- Declarative, fixed body mapping of those result-derived parameters: candidate
  supported; legacy mapping unchanged. One explicit user operation, one request.
- Dynamic original JS, source/book/chapter arbitrary state, arbitrary rule
  network callbacks, arbitrary/mutated endpoints, cookies/header/login state
  exposure, protected media or device identities: not supported.
- Continuous dynamic/automatic pagination: not supported; the limited explicit page-number contract below is opt-in. Existing per-page search <=30, TOC <=100, search/TOC response <=256 KiB, detail/chapter <=64 KiB, text <=32768 chars. A numeric reference is only a declared identifier; it does not authorize page scanning or implicit continuation.
- Actual supplier support requires permission and reviewed normal protocol and
  field mapping; this candidate alone proves no particular provider works.

Actual private entry fixture uses typed carrier for book plus direct structured
chapter JSON; approved fixed payloads demonstrate flattened and nested mapping.
Legacy ASCII regression, wrong type/value, unsafe name/URL/nesting/duplicate,
length, grant isolation, cross-source, revoke and expiry remain fail-closed.

## Reviewed search choices and explicit finite paging

An independent tightly related follow-up extends the actual private reading
entry, without changing ordinary/default source behavior, the public signer,
the database schema or the upstream authorization boundary. Provider owner
must review the normal legitimate pagination and search-filter contract; if
it isn't supported do not register it or guess the method.

Example optional declarations (invented synthetic provider only):

    "search": {
      "options": [{"field":"category","label":"分类","choices":[
        {"value":"all","label":"全部"},{"value":"fiction","label":"小说"}
      ]}],
      "pagination":{"field":"page","start":1,"maxPages":20,"hasMorePath":["more"]}
    },
    "toc": {
      "pagination":{"field":"page","start":0,"maxPages":20,"hasMorePath":["more"]}
    }

Merge these optional attributes into the corresponding reviewed fixed POST
JSON search or TOC operation. Static enum controls: up to 3 named options,
8 reviewed choices per option, opaque ASCII ID (≤64), small integer
0..65535 or boolean. Only explicit browser indexes select those declared
values; no arbitrary URL, header, credential, unknown key or dynamic script.
Labels are plain text ≤64 chars, HTML escaped. Collisions with query field,
book identifier mapping or page field reject registration.

Page-number contracts opt in to a fixed request field, start 0/1, at most 20
pages per independent chain, exact boolean continuation marker in the
already returned bounded JSON. One explicit navigation, one approved request
and no background requests, recursion, automatic prefetch or retry. A true
marker with an empty page, missing marker or wrong marker type fails closed.
A false marker ends the chain. If true on the configured cap, show that
unread content remains with no further continuation, never silently truncate.
Initial page is computed on the server and later pages are minted only from
the prior authorized result. Search continuation seals the actual keyword,
approved choice indexes and page; directory continuation seals the book
reference and page. The handle binds independently checked reader/source/
profile/grant/version/expiry, no raw page number or cursor accepted from
client, no arbitrary navigation. Scoped chapter handles preserve the actual
TOC page for an explicit return action. A user may deliberately revisit a
valid page within the same current grant; no hidden requests.

Per-page bounds remain 30 accepted search results and 100 accepted TOC entries, with at most 256 candidate list rows and 256 KiB response for each (64 KiB detail/chapter response and 32768-character chapter). No automatic full-TOC scan or arbitrary
cursor-based pagination; a separately authorized protocol needs separately
reviewed semantics if it differs. This enables only supported page-number
contracts; still not a promise of reading arbitrary long novels or true
dynamic source scripts. No provider endpoint registration or production
activation performed. Tests use the actual entry and existing synthetic
origin: fixed choice/paging payload, two visible search and TOC pages,
reading second-page chapter and explicit return; cap/invalid marker,
cross-source/reader/expiry and raw page or unknown option refusal.

## Opt-in shared static JSONPath projection

The existing public Legado JSONPath parser/evaluator is shared by both
entries. Public mode preserves its original semantics, budgets,
recursion/filter support and fallback; no server credentials or new
network operations are introduced. The **private** mode only evaluates
a narrow, explicitly reviewed subset on the one already-authorized
bounded JSON response. For example, add these optional properties to
the existing declarations:

    "search": {"listSelector":"@Json:$.payload.rows[*]"}
    "toc": {"listSelector":"$.payload.rows[1:3]"}
    "chapter": {"textSelector":"$.payload.paragraphs[*].text"}

All existing exact operation paths, response success checks, idPath,
title field path, pagination markers and original list/text paths remain
required; optional selectors replace only local list/text projection
when declared. No fallback to another path or remote request on failure.
Selectors may use the static $ or @Json: root, own safe property
names, bounded positive/negative array indices, wildcard on arrays,
limited union or slice. Maximum 256 characters, 12 tokens, 16 union
members, numeric bounds ±100, shared traversal budget of 4096 for the
already bounded response. No JSONPath recursive traversal/filter,
dynamic expression, arbitrary regex, HTML/JS, URL, sensitive property,
prototype access, object wildcard or string character/array length
pseudo-field in private mode. Missing required field or explicit
out-of-range index, wrong node type, invalid shape or budget exhaustion
fails closed; an actual empty wildcard/slice array may be empty.

Selected list must still be an array of valid authorized result rows,
with fixed ID/title projection and existing limits. Chapter text is a
single nonempty valid string or up to 100 ordered strings joined with
newlines; total existing limit 32768 characters, escaped by private HTML.
Never interprets response text as executable markup, links or media. This
does not support original source JavaScript, arbitrary CSS/XPath or
protected content, and does not verify any actual source. Actual test
fixture uses nested JSON search and directory selection plus paragraph
projection, keeps decoy legacy paths unused, reads body from the same
response and proves exactly the existing one request per operation.

## Final reviewed normal transport shape and explicit branch requirements

A provider whose approved normal text operations use different HTTP shapes
may explicitly declare a request object on search, detail, TOC or chapter.
Default without it remains the original fixed POST JSON. The new finite
contract supports only the reviewed same canonical HTTPS origin and distinct
fixed operation path, GET with encoded query (no body), POST with fixed query
plus JSON body, or POST JSON body alone. No URL/template from client, source
script or remote response; no arbitrary method, header, cookie, device,
environment, sync/progress/write action or redirect. The sealed account
cookie is applied internally by the existing private grant only, never
transferred into the declaration, query/body, client or public source proxy.

Illustrative fictional operation additions (not any actual source):

    "search": {
      "request": {
        "method":"GET",
        "queryFields":["query","category","page"],
        "queryLiterals":{"mode":"text"}
      },
      "rowRequirements":[
        {"path":["kind"],"kind":"equals","value":"text"},
        {"path":["externalUrl"],"kind":"empty"}
      ]
    }
    "detail": {
      "request": {
        "method":"POST",
        "queryFields":["edition"],
        "queryLiterals":{"mode":"text"},
        "bodyLiterals":{"format":"text","note":""}
      },
      "requirements":[
        {"path":["kind"],"kind":"equals","value":"text"},
        {"path":["externalUrl"],"kind":"empty"}
      ]
    }

Merge with the already reviewed operation's existing request field mapping,
reference schemas, pagination and response projection. Every named query
field must be a primitive that the existing approved mapping produces;
GET requires all derived fields in the query, never a nested reference.
POST leaves unmoved fields in JSON. Query encoding uses URLSearchParams on the
fixed endpoint, not interpolation. Optional fixed non-secret literal
fields are bounded ASCII identifiers/text (≤64, including an explicitly
reviewed original empty string), small integers (±65535) or boolean; JSON body can also contain an explicitly approved null literal (query cannot); a reviewed static query or JSON-body literal may also be a canonical JSON string up to 512 characters containing a flat object or array of ≤8 ordinary primitive/empty values, with non-sensitive field names. Such a JSON string is sent as a string (query uses URLSearchParams percent encoding), not accepted from the browser or a provider result, executed or interpreted as an extra request; no nested values, duplicate fields, arbitrary text or URL.
field names are bounded and reject sensitive/identity/network/write
controls. No collisions or overriding derived fields, at most 16 total
fields, at most 12 derived query fields, encoded query ≤2048 and body
≤4096 bytes under the new explicit transport. Do not disguise credentials
or device values as ordinary literals. Keyword may be an ordinary user
search string, not a URL to navigate.

Optional reviewed ordinary-branch requirements apply to the already
returned response before selecting any metadata or text. At most four unique exact own-property marker paths per group, each either exact approved primitive equality or absent/null/empty-string. At most one empty-marker predicate per group; URL/URI/href/link-like markers are allowed only for this empty-marker test, never compared to or forwarded as a URL. Malformed intermediate JSON does
not count as absent. If an operation-level predicate fails, stop and
invalidate current local grant; do not follow a returned URL, use WebView,
fall back to a different branch or automatically retry. A search or
directory list may additionally declare row requirements: rows failing
the ordinary-text predicate are not projected, not shown, and receive
no resource handle; the UI reports the count not opened. Normal rows
retain order, pagination remains explicit, and these checks never
authorize otherwise unsupported content. The registration must cover all
known normal-versus-external/HTML/media branches; it is not a generic
detector for unknown supplier rules.

If a result supplies ordinary scalar numeric IDs, explicitly set search/toc idKind to string-or-integer (default remains ASCII string ID). Nonnegative JS safe integers retain JSON number type; ordinary ASCII IDs retain string type. This is exclusive of a structured reference; the latter can instead declare id-or-integer for an individual reviewed field. Reject fractional/negative/out-of-range IDs and do not coerce strings to numbers. If there is no explicit provider continuation marker, do not register pagination: a reviewed fixed page 0 or 1 literal can request just the initial screen, no next-page handle or guessed continuation.\n\nThe existing actual private entry fixture covers GET search with encoded
query and finite selection, POST detail and TOC with fixed query plus
JSON, POST plain JSON chapter with approved literals, conditional rejection
of mixed HTML/media rows and whole external detail branch. Same
already-reviewed private grant, isolated browser, response projection,
bounded paging and revocation checks. No extra request, non-normal
synchronization/write operation, external HTML or provider-specific script,
no new resource/binding/migration. Free limit and actual Worker CPU still
require review on eventual approved real deployment.

**Real integration gate:** these declarations are the supported normal
text adapter contract, not a full dynamic Legado JS migration. An actual
provider's authorized exact routes, field/value mapping, ordinary branch
markers, response format and finite paging must match; register only in the
confidential private deployment, never publish private source parameters or
scripts and never enable ordinary public proxy for member credentials.
Do not guess or force a device/WebView/authorization branch. Actual user
must explicitly choose a lawful permitted ordinary text work for the
separate approved isolated verification; no membership body or identity
recorded or distributed. Media and other non-normal branches are not
implemented by this change.

## Final schema compatibility: reviewed sibling projection and titleless content

Some normal APIs return ordinary identifiers as separate same-row JSON
properties rather than already encoded typed carrier objects. A structured
reference declaration may explicitly describe referenceProjection, a mapping
from every exact declared reference field to a bounded own-property path in
the same result row; for example (invented names, not a supplier protocol):

    "search": {
      "reference":{"type":"detail","fields":{"id":"id-or-integer"}},
      "referenceProjection":{"id":["bookId"]}
    }
    "toc": {
      "reference":{"type":"chapter","fields":{"id":"id-or-integer"}},
      "referenceProjection":{"id":["chapterId"]}
    }
    "chapter": {
      "titleFromToc":true,
      "bookField":"book",
      "bookFields":{},
      "chapterField":"chapter",
      "chapterFields":{"id":"chapter_id"},
      "textPath":["content"]
    }

Merge into the corresponding exact approved private operation. The existing
idPath is omitted only when referenceProjection is explicitly declared.
Normal row requirements run **before** projection. Only declared bounded
ordinary fields are copied, with strict type validation; no extra fields,
raw results, source scripts or URL/credentials retained or forwarded.
Existing ID and typed carrier paths are unchanged.

A chapter with no title in the body response may explicitly use
titleFromToc:true instead of titlePath. Only its prior authorized TOC title
(max 256 characters, control-character checks) is included in the
authenticated encrypted chapter handle tied to the same grant, reader,
book, source, profile, version and expiry; no client title field accepted.
The titleless body still requires its validated text projection.
Only chapter.bookFields may explicitly be an empty mapping or strict subset
of the complete reviewed structured book reference if the provider's normal
chapter request does not need all book fields. The full authorized book
reference remains bound in the handle and checked before requesting;
detail/TOC field mapping remains complete. When both book and chapter
references carry ordinary source/category IDs, optional
toc.referenceMatchesBook (e.g. {"source":"source","category":"category"})
checks matching declared field types and exact values on every TOC result
and again before reading. Mismatch rejects rather than guessing a route.

Prefer one fixed ordinary source/category per reviewed private profile if
the normal contract provides that scope. A static short Unicode
letter/digit/underscore/hyphen label (≤32) can be declared as an ordinary
literal or exact marker; ASCII constants retain their earlier syntax.
Only an expressly declared structured reference field of tag-id type may also carry a provider result's short ordinary Unicode source label with the same letter/digit/underscore/hyphen 1..32 constraint. It is projected on the server from an authorized result and can be bound to the matching prior book scope via referenceMatchesBook; scalar/default ASCII references remain unchanged. This is not permission for arbitrary labels, scripts or URLs. For a confirmed original category/tab
default only, optional-equals on a final tab/category marker may accept
absent/null/empty, otherwise it must equal the explicitly configured value.
Source markers and error/URL/other environment or type markers cannot use
optional-equals. Known extra URL fields are neither used nor forwarded;
configure an empty URL predicate only for a reviewed non-normal branch.

If an explicitly approved normal content response does not have a success
code, success:{"kind":"schema-only"} may replace exact equality only in
that content operation. It still requires HTTP 200, bounded valid JSON,
an explicitly reviewed error marker requirement (e.g. msg, message, error
must be absent/null/empty) plus the operation's other ordinary branch
requirements and a nonempty valid expected list/title/text structure.
Missing, empty, malformed or explicit erroneous content fails closed,
never falls back or retries or guesses a status. URL markers remain
empty-only and limited to one per requirement group; the explicit error
marker is separate. Existing exact success predicates and login/status
verification are completely unchanged.

Actual disposable fixture verifies ordinary sibling numeric IDs with fixed
source/category labels, original category-default absence, illegal other
source/category filtering, separate scoped reference mismatch denial,
titleless chapter with prior title, no book field sent on its chapter
request, empty/error response denial, another reader/source replay and
local revoke. No actual protocol, credentials, source script, chapter
or deployment in repository. Remains a narrow approved normal text
candidate, not support for arbitrary dynamic source JS, local WebView or
protected media.

## Owner-only finite diagnostic page

One separately owner-authorized isolated real verification of the ordinary
account workflow confirmed normal third-party login and account-state
verification, then one ordinary text search was not confirmed and its local
grant became invalid. No detail, TOC or chapter was accessed. The cause was
not observable: no raw response, account, URL, query, identifier or
content was retained. No retry, experiment closed and temporary configuration
and grants removed. This does not establish a specific failure cause or
successful real external reading.

This independent diagnostic candidate preserves every original content
authorization and response-validation rule. The actual private read
operation returns a request-local finite failure enumeration instead of
dropping all causes. A failed authorized request still invalidates the
current grant exactly as before; malformed local form/handle still causes
no upstream call and does not revoke an otherwise valid grant. No retry,
new table, persisted status, diagnostic endpoint, logging or extra upstream
request is added. A verified source grant must have existed at the start of the operation; a request without one sees only the generic failure. Before displaying the diagnostic, reverify both the
existing independent owner and same reader session. If that cannot be
confirmed (including exit/expiry/disable), show only the previous generic
failure page. Anonymous/public requests and login/account error handling
remain generic.

The page reports only fixed captions: local request/invalid handle,
authorization not confirmed, coarse upstream HTTP 403 / 429 / other
non-200, connection or timeout, MIME type, JSON parse failure, response
size/traversal budget, response shape, success/error/ordinary marker,
empty schema-only list versus all rows filtered, returned fields or
reference/scope mismatch, invalid pagination. Captions never include raw
status detail, exception text, returned field names or values, count of
private source rows, URL, query, account, cookies, token or response.
Legacy explicitly successful truly empty list still returns its existing
successful response with a plain empty-list notice; schema-only mode
strictly rejects empty or wholly filtered results as before; no relaxation
of branch filtering. The additional session gate is a local indexed D1
check on failure only. No diagnostic is stored after navigation.

Actual isolated synthetic Workerd fixtures exercise each response class,
including 403/429, invalid MIME/JSON, declared/stream size, structural or
marker mismatch, empty versus all-filtered, identifier/field mismatch,
request and scope mismatch, real bounded fetch timeout, successful empty
legacy list and ordinary readable text. Explicit tests ensure grant
invalidation and exact one request, no response/credential reflection,
no diagnosis to unauthenticated callers or a revoked reader. Real Chrome
opens the actual fixed failure page after a successful synthetic read,
observes the approved fixed class on the formerly authorized operation and invalid account status, with an
independent browser denied access. No actual source was contacted by this
diagnostic development.

## Bounded private search/TOC response compatibility

A separate authorized isolated diagnostic run confirmed normal account
verification, then one ordinary text search failed with the earlier combined
size/parse-budget diagnosis. No details, TOC, chapter, content, raw response or
identity were retained, and no retry was attempted. The precise limit hit is
unknown: the previous class included bytes, tree depth/nodes, string/array/key
bounds, list counts and selector traversal. This candidate is not proof that
the actual response fits the new bounds.

Only reviewed private search and TOC responses now have a 256 KiB UTF-8 byte
cap (both declared and actual stream bytes). They are parsed once; the
complete tree is checked with at most 8192 nodes, depth 8, arrays <=256, at most
64 keys per object and 64 characters per key. Dangerous prototype keys and
invalid types are rejected even in unused fields. Aggregate byte bounds
replace the per-string limit in these two list operations, rather than
allowing unrelated synopsis/cover/tag strings to fail projection by themselves.
Only the previously reviewed predicates, ordinary reference projection, and
short text title are used; title/reference/field/scope/selector constraints
are unchanged. No unused field is evaluated, copied to displays or handles,
logged or persisted.

The list projection still accepts at most 256 candidate rows. Apply the
reviewed ordinary branch filter before the final 30/100 accepted-row cap,
preserving upstream order and exact filtered count; excess accepted results
are rejected, not silently truncated. Explicit success empty results and
schema-only empty/filtered error semantics remain unchanged; no guessed
pagination or automatic follow-up requests. The 4096 selector traversal
budget is unchanged. Detail/chapter response byte, node and string limits,
login/status, account verification, all existing authorization and invalidation
rules, and ordinary public sources remain unchanged. Four fixed owner+reader
gated diagnostic captions distinguish byte, structure, candidate/accepted
result-count and selector limits. No raw source data, indices, values or
response detail is displayed; no new network, cache, resource or schema.

Synthetic Workerd test sends 97 search rows (96 filtered) and 121 TOC rows
(120 filtered), with sizeable nested unused text/metadata; one approved result
and chapter proceed through the genuine private portal with exactly one call
per operation. Explicit byte, node/array, accepted-count, selector-budget,
dangerous-key, old detail/chapter-byte-bound and unauthorized cases reject
without retry. The actual isolated Chrome fixture uses the same large
responses. Node harness aggregate wall time/CPU and heap delta are measured
for local regression context only: this includes HTTPS client, fixture
upstream, D1 and subprocess orchestration, not the Cloudflare Worker isolate.
No claim of fitting the production 10 ms Free CPU limit; real isolate CPU and
memory remain unmeasured.
