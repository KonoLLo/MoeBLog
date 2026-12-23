# Private book-account candidate (normal JSON login; not content access)

This is a real application candidate, not a site-owned provider demo, not the
OAuth redirect candidate, and not a use of source JavaScript. A previous,
separately authorized isolated normal protocol experiment succeeded in its
account check; no particular source or configuration is included here.
No remote content path is provided by this change.

## Explicit opt-in and reviewed source registry

Default: `BOOK_PRIVATE_ENABLED` absent or not `yes`. Ordinary source lists,
special-source aggregation, existing source configuration, public signature
and proxy remain unchanged. No extra query in their paths, no new packages
or bindings. Admin can check an account's support in a book source's existing
configuration dialog; it never runs source-supplied loginUrl/jsLib, never takes
a password via SPA inputs, and never writes credential fields in book_sources.

Before enabling, the site owner must separately approve the migration,
provider's documented or expressly authorized self-hosted normal JSON
protocol, and exact public HTTPS origin. The deployment-only secret
`BOOK_PRIVATE_PROVIDERS` is a JSON array (maximum four reviewed profiles)
of this **invented fixture** shape:
```json
[
  {
    "sourceId": 1,
    "sourceUrl": "fixture-only-source-key",
    "protocol": {
      "origin": "https://fixture-provider.example.com",
      "loginPath": "/login",
      "statusPath": "/account",
      "usernameField": "name",
      "passwordField": "password",
      "emptyFields": ["emptyA", "emptyB"],
      "tokenCookie": "fixture_session",
      "emptyCookie": "fixture_empty",
      "sendEmptyCookiesOnLogin": true,
      "loginSuccess": {"path":["code"],"equals":0},
      "tokenPath": ["data","token"],
      "accountSuccess": {"path":["code"],"equals":0},
      "accountIdentityPath": ["data","id"]
    }
  }
]
```
The private registration binds existing immutable numeric source ID and its
exact source_url (an identifier, not a request URL); a provider URL is never
taken from that source or from browser parameters. Review HTTPS public DNS
first. Only the previously verified narrowly defined normal protocol is
supported: exact same-origin HTTPS login and status POST JSON, no URL query
or redirect, strict bounded field/path names and response tree, no arbitrary
headers, no device synthesis, no password refresh, no cookie copying. Empty
fields/cookie are only explicitly approved original blank fallback. Login
success is exact primitive JSON comparison; token one bounded safe cookie
value, status exactly an empty JSON object with that token cookie and optional
single fixed empty cookie; optional status code equality and required bounded
nonempty string/finite number presence, never record the identity. Other
protocols must fail or be separately reviewed. Never put actual profiles or
secrets into Git, logs, or public source configuration.

A source must be enabled and special and match the exact registration.
Any existing configured legacy headers, cookie, token, account, password
or refresh token blocks the new path: even custom headers may include
Authorization or Cookie. The feature merely reports the conflict; no
automatic clearing or alteration of old source config. Existing legacy
behavior is unchanged; this does not remediate every old public-signer
risk. New private session ciphertext is in a separate table that old public
signer, script runtime and public source routes never query.

Set independent canonical 32-byte random base64url (43 chars, unpadded)
`BOOK_PRIVATE_SESSION_KEY` through Worker secrets. Never reuse admin,
stream, OAuth or source token keys. Missing/malformed registry or key
fails closed. No raw secret or private config in frontend responses.
The fingerprint contains reviewed profile and key fingerprint, so changes
invalidate previous grants. Source owner must approve real use separately.

## App and lifecycle

The new admin-modal control checks whether a reviewed private protocol is
configured and eligible. Existing administrator authentication plus #28
independent owner-reader session is required; single-owner semantics cannot
distinguish persons sharing the administrator password. Explicit enable/open
uses the existing personal reader settings/session; the original owned demo
and ordinary public reading are unaffected. Account credentials only enter
a clean top-level server-served HTML form opened with noopener/noreferrer,
not the resident SPA (where previously executed custom JS could remain).
Document uses strict CSP with no scripts/resources, no embedding, no opener,
short no-store page and actual user navigation fetch metadata. Initial
form policy same-origin (necessary to preserve real Origin on form POST;
no cross-site referrer); all other API/result responses no-referrer. Result
uses same-site fixed POST/redirect/GET only; no raw credentials in location
or response, no automatic re-submit on refresh. This reduces exposure to
normal SPA scripts, **not** an absolute boundary against malicious same-origin
code/hosting, rogue service workers, extensions or a compromised browser.
Do not use with untrusted same-origin customization. Browser autofill is
requested off, not guaranteed physical memory wiping or password manager
behavior.

One explicit login claim per reader/source at once (60s bounded claim and
manual cooldown on failure), fixed normal login then fixed account check;
only after both succeed is the token encrypted at rest, using AES-GCM with
random IV, AAD binding owner/reader/source/profile/attempt/expiry. The grant
lives at most 15 minutes and never beyond reader-session expiry. It does not
extend on explicit status verification. A status GET is local only;
the UI describes the **last** verified status, not continuous remote access.
An explicit verify button claims one CAS state, decrypts only inside the
fixed check operation and verifies account again; failure invalidates/clears
the token. No automatic network, refresh, retry or content requests.
All provider requests reject redirects and non-200/non-JSON/oversized or
malformed responses and time out at 10s each. Do not simulate device identity
or solve protection challenges here.

Logout revokes locally (no claim to remote logout without documented
separate provider endpoint). Existing reader logout/disable removes rows by
FK cascade. Admin epoch and owner changes invalidate access immediately;
source deletion cascades, and the source-change trigger removes rows if an
eligible private source's enable/tier/definition/legacy config is changed.
CAS/live-source and live-reader checks before each outbound request and
before persistence prevent late responses from recreating a revoked grant.
An expired or changed credential is not used; explicit private status can
clear its sealed ciphertext. Expired reader rows are cleaned by the existing
bounded issuance cleanup. A failed or interrupted close/login is not grounds
for an automatic retry. Previous server-side remote sessions may survive
until provider expiry, but this application does not keep or reuse them.
No arbitrary token-return API, signer integration, source script access,
proxy rules or content route.

## Migration, free-tier, rollback

Migration 0016 creates only the new session table and indexes plus one
conditional revoke trigger. Runtime v5 fallback intentionally remains
unchanged: do not auto-migrate a live database on ordinary requests.
Explicitly apply migration after approval before setting enable flag; new
private endpoints validate schema and refuse conflicts. This coexists with
the v5 reader schema; the independent unmounted OAuth candidate needs a
separately coordinated future migration numbering/schema review.

No new paid resource, no KV usage or public-cache change. Private operations
have only small indexed D1 checks and bounded token ciphertext (<4096 chars)
and at most two fixed upstream calls for explicit login, one for explicit
verification. No background jobs or anonymous writes. Existing reader caps
8 concurrent reader sessions; registry max four eligible profiles bounds
active grants at 32. Expired/invalid grants are unusable. The model targets
Workers Free/D1 existing quotas. As of 2026-12-23, official limits include
100k Worker invocations/day, 10 ms HTTP CPU, 50 external subrequests per
invocation, and D1 5M rows read/day, 100k rows written/day, 5GB total storage.
See https://developers.cloudflare.com/workers/platform/limits/ and
https://developers.cloudflare.com/d1/platform/pricing/ . Typical successful
warm login is estimated ~24 D1 statements including repeated existing
admin/reader/epoch/source checks, two upstream requests and two grant row
mutations (plus any index writes); explicit recheck ~20 statements/one
upstream/two mutations; private status is local-only (~8 statements).
These are code-path estimates, not measured billed rows or production CPU.
32 simultaneously active ciphertexts at the 4096-char maximum are at most
128 KiB payload, plus indexes/metadata/expired rows. Existing bounded reader
cleanup and private lazy expiry clear stale grants; no periodic polling.
Actual production traffic, billing rows and HTTP CPU still need measurement.
Source-change trigger only acts on previously eligible special sources and
new grant rows.

Rollback: set BOOK_PRIVATE_ENABLED=no first, remove registry and independent
key secrets, close existing personal reader sessions (if explicitly approved,
cleans rows by cascade; otherwise private grants are inaccessible), and
optionally remove **only** this new table/index/trigger after separately
confirmed rollback. No migration down command runs automatically, no
existing source, credentials, article, or public cache data deleted.

## Remaining content work — intentionally not implemented

Authenticated account validity alone does not authorize every content path
or transfer of cookies. A private content design needs separately verified
supplier-approved ordinary read/search/detail/chapter/media endpoints and
scope, fixed adapter operations with validated opaque item IDs, same-origin
request allowlist/redirect deny, no generic URL/referer/header/script
execution or public signature even for special sources, and no shared cache
or user-independent token. The private grant remains bound to current owner,
reader, source, profile/expiry and revoked state before and after each
request, and all content must stay private/no-store. A credentialed
third-party Legado script is not an approved content adapter. Do not guess
endpoints, transfer raw cookies, bypass device rules, or test actual content
without permission. Before returning private text or media, assess malicious
same-origin frontend script access: a fresh form/COOP does not isolate
same-origin authenticated fetches. Ideally a separately reviewed trusted
private origin with host-only independent auth, no CORS/share, CSP/CORP and
explicit owner entry (requires further approval; no extra resource is created
here). A legitimate per-provider adapter and this content-origin review are
required before claiming full private-source reading.

## Offline acceptance

Tests run actual production Worker with disposable D1 and reviewed synthetic
provider; verify default-off, dual gate and CSRF, explicit migration/idempotence,
sealed token and no raw identity/password, same-reader verification versus
second reader, expiry, tamper, local revoke, source change and in-flight
revocation/exit race; ordinary public signed synthetic probe must never
carry new credential. Existing real Chrome HIG tests check the actual
admin Vue modal link has no credential input; actual Chrome top-level
HTTPS fixture verifies clean server page, no opener, same-origin form
navigation, no credential reflection, two fixed fixture calls. No real
supplier calls, production migration, secret, deployment or content.
