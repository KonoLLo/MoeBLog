# Isolated one-shot normal account verification candidate

**Not production, not a reusable provider login service, not a book reader.
No real source configuration or credentials included.** Explicit individual
source-owner permission and verification of the normal protocol are necessary
before a root operator enables a test. Do not use for another user, another
source, device rebinding or impersonation, challenges, protection bypass,
membership sharing, content retrieval, or proxying. The root operator must
stop if the reviewed normal login or status check is rejected.

## Exact private deployment configuration

Reuse only the previously disabled isolated **moeblog-login-lab** Worker at
**https://login-lab.hidekk.cn** with its existing dedicated D1
**moeblog-login-lab-db**. Verify actual ID and existing baseline schema before
applying only `schema.sql` to that DB. This creates a different singleton
table, never touches the prior browser experiment or site/reader records.
No Browser Run code, binding usage, new resource, dependency, or production
entry point. Do not apply any production migrations. Keep LAB_ENABLED=no and
ACCOUNT_LAB_ENABLED=no until the supervised run. Use distinct random,
high-entropy ADMIN_PASSWORD and SESSION_SECRET (32+ characters), never the
production values. Turn invocation logging/observability off; no recordings
or debugging with body/header logging. No source secrets or field names in Git.

Private Worker secret `LAB_PROVIDER` is strict JSON. This is an **invented
fixture** showing shape, not a real source configuration:
```json
{
  "origin": "https://fixture-provider.example.com",
  "loginPath": "/login",
  "statusPath": "/account",
  "usernameField": "name",
  "passwordField": "pass",
  "emptyFields": ["emptyOne", "emptyTwo"],
  "tokenCookie": "fixture_session",
  "emptyCookie": "fixture_empty",
  "sendEmptyCookiesOnLogin": true,
  "loginSuccess": {"path":["code"], "equals":0},
  "tokenPath": ["data","session"],
  "accountSuccess": {"path":["code"], "equals":0},
  "accountIdentityPath": ["data","id"]
}
```
- Only the reviewed, owner-approved canonical HTTPS public origin and two
  exact static same-origin paths; operator verifies public DNS and official
  intended usage beforehand. No IP, local name, custom port, path/query
  in origin, URL templates, dynamic routing, redirects or arbitrary headers.
  Paths contain only ASCII alphanumerics, slash, dot, underscore, hyphen;
  dot segments, query, fragment and percent escapes are rejected. Private
  config comes only from the deployment secret, never a client/source rule.
- Named fields and cookie names use safe ASCII letters/digits/underscore
  (1–64, no prototype keys); two distinct credential names, zero to two
  distinct fixed empty body fields. Empty fields are only the original
  documented normal blank fallback, never synthesized identity/fingerprint.
  Both requests are POST application/json. Login sends username/password
  plus those blank fields. Status sends exactly `{}`.
- One cookie name for the returned in-memory session value. Optional
  `emptyCookie` is exactly one further cookie name always with empty value.
  `sendEmptyCookiesOnLogin` explicitly enables the normal initial empty
  cookie(s). Status sends only returned token cookie and optional empty
  cookie; never forward client Cookie, arbitrary Set-Cookie or other headers.
  Token accepted only if 1–2048 ASCII chars matching
  `[A-Za-z0-9_.~+/=-]+`; other formats stop. No browser impersonation or
  dynamic user agent. If actual normal protocol does not fit, stop rather
  than expand access.
- Check paths are arrays of 1–5 safe own-property names, no expressions.
  Exact primitive matching for login success; explicit token string path.
  Optional exact accountSuccess plus accountIdentityPath requiring a nonempty
  bounded string or finite number. Only boolean proof is returned; never
  output actual identity. Account verification is not a reading grant.
- Responses must be HTTP 200 JSON, bounded 32 KiB, finite JSON tree, no
  prototype keys, max depth 8, max 512 values, no malformed UTF-8. Login
  and status each have 10s request/body timeout. Manual redirect mode
  rejects all 3xx without following (including same-host). Rejected credentials,
  rate limit, unsupported response or network errors fail closed, no retries.
- Source username/password only enter the authenticated owner form, not
  config, URL, DB, KV, logs or responses; browser autofill is requested off,
  but browsers/password managers may manage their own local data. Session token
  only exists in Worker memory for one plain status request; no browser/session
  copying, logging, persistent store, export, or guaranteed physical memory
  wiping. The code never reads paid or public book contents. No implicit
  remote logout promised; this test drops its local session immediately.

## Supervised run only after exact CI and root review

1. Validate approved protocol fields (including token/cookie format and
   documented empty fallback) and exact HTTPS public origin in private.
   Do not import script or include source-specific strings in repository.
   Generate single Dashboard candidate via
   `node experiments/account-login-lab/build-dashboard.mjs /path/new.js`.
   The direct literal fetch handler has no external imports/source map;
   the synthetic Workerd test runs that exact generated form.
2. Confirm isolated DB/Worker/custom domain and disabled state, schema exists,
   browser-lab singleton unchanged. Apply only additive schema once. Set
   private secrets and ACCOUNT_LAB_ENABLED=yes only for the supervised run;
   leave LAB_ENABLED=no. Under normal HTTPS log in with independent admin
   secret, explicitly open independent personal reader, view protected form,
   confirm the named destination. Only the user manually enters their own
   actual account/password and submits once. No automated credential entry.
3. Check only `phase` and `verified` returned to that reader. The first
   accepted submission atomically reserves the singleton before any network;
   no reset/refund even if failure, timeout, disconnect, unknown state or
   success. Before and after status check, revalidate live owner/reader/epoch
   and short deadline. No later use of the remote session. Disable immediately
   after the single attempt and remove temporary secrets/config; do not retry.
   If the account validity result fails or uncertain, report without guessing.
4. No new browsing session, external content request, production deployment,
   or test of another source is authorized by this experiment.

## Synthetic acceptance

Actual local Workerd + disposable D1 runs the generated Dashboard artifact
with all outgoing network intercepted by a wholly original fixture. Checks
include independent admin/reader gates, CSRF/origin/HTTPS, config validation,
atomic one attempt across concurrent and different-reader submissions,
normal status boolean, cookie isolation, rejected same/other-origin redirects,
HTTP denied/rate limit, invalid response/token/body/identity, finite numeric
ID, malformed JSON/size, network failure, no raw sensitive fields in response
or D1, and no mutation to the separate browser singleton. These results
verify the narrow normal protocol implementation, **not** actual source
login or an ability to read any original source.
