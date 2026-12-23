# Inert isolated Worker deployment candidate

**Not an active workflow. Not a deployment authorization.** The example is
outside `.github/workflows`. Nothing is wired into main, production CI,
Wrangler, D1 migrations, provider configuration or source login. This proposal
only uploads/promotes the exact previously approved **disabled** artifact,
never enables the lab or requests any real source. No Cloudflare request has
been made by this development. Every test uses fake HTTP.

## Preconditions for any separately reviewed activation

1. The owner manually confirms the existing isolated Worker
   `moeblog-login-lab`, its immutable ID (not the name), only custom domain
   `login-lab.hidekk.cn`, and only existing D1 `DB` bound to
   `872fff90-c1fc-4f0c-953d-a21d25773e41` (the lab database). No production
   resource, other account, new Worker, route, database, secret, provider,
   cache or binding. Confirm workers.dev and previews are disabled,
   observability/logpush/tail disabled, no other Worker/queue dependency.
2. Confirm the prior active deployment is a single 100% version and actual
   account ID, immutable Worker ID, version UUID and deployment UUID are
   exact. Confirm actual compatibility date/flags, version options and whether
   existing LOGIN_BROWSER and two harmless origin bindings are still present.
   Read these from the owner's existing administrative view; do not guess or
   discover across the account. If any cannot be confirmed, stop. Four
   switches must already be explicit plain-text `no`: LAB_ENABLED,
   ACCOUNT_LAB_ENABLED, BOOK_PRIVATE_ENABLED, BOOK_PRIVATE_READER_ENABLED.
   All old temporary secrets and provider configurations must already have
   been removed. No secret binding of any name is accepted.
3. Scope a new **account-owned** token to Specified Workers, only
   `moeblog-login-lab`, Editor, short expiry. Do not use a production/global,
   account-wide Workers, D1, DNS or zone token. The Worker Editor role can
   update Worker code **and bindings**, including attached D1 without direct
   D1 API permission. It is not an independent immutable DB permission guard;
   strict workflow review and target pinning matter. Revoke after the
   authorized experiment. Never put token in chat, local files or repository.
4. In GitHub environment `moeblog-login-lab`, store the token as environment
   secret `CLOUDFLARE_LAB_API_TOKEN`; Selected branches must be only exact
   trusted `main`, no tag/wildcard/fork; require owner review before execution
   and disable admin bypass where supported. Do not configure this as a
   repository-wide secret. If required branch protection/review cannot be
   enforced, **do not activate**. Add one private environment variable
   `CLOUDFLARE_LAB_MANIFEST` with owner-confirmed metadata (example below;
   placeholder strings are deliberately invalid). No provider or account
   credential belongs in this manifest. Do not include actual identity data
   in repository or issue.

```json
{
  "accountId": "<owner-confirmed account ID>",
  "workerId": "<owner-confirmed immutable Worker ID>",
  "previousVersionId": "<owner-confirmed active version UUID>",
  "previousDeploymentId": "<owner-confirmed active deployment UUID>",
  "compatibilityDate": "<owner-confirmed YYYY-MM-DD>",
  "compatibilityFlags": [],
  "browserBinding": false,
  "originBindings": [],
  "versionOptions": {
    "usage_model": null,
    "placement": null,
    "limits": null
  }
}
```

These are shape examples, not suggested live settings. Arrays/booleans must
match the observed existing version. Optional version options use null for
absent; only documented innocuous values are supported. Unknown response
shapes/settings fail closed. The new API may return other runtime defaults:
do not relax a check merely to make this candidate deploy. Review and test
the exact documented representation first. If the restricted token cannot
read the needed settings or only provides insufficiently detailed data,
manual owner Dashboard verification/deployment is necessary; never request
broader access as a fallback. Do not use Wrangler here: absent resource IDs
or automatic config/route reconciliation can create or edit resources.

5. Only after the owner separately approves activation, review
   `isolated-deploy.yml.example` and move a reviewed immutable copy into the
   default branch workflow directory; GitHub manual dispatch requires the
   workflow there. A change to main may trigger the existing production
   pipeline, so this draft does not do it. Restrict to the exact repo,
   manual dispatch, main, zero inputs, pinned GitHub checkout, short timeout
   and explicit single-job concurrency. No pull_request/push/schedule/tag
   workflows, reusable code, third-party dependencies, arbitrary branch/
   path/URL/command or user-supplied artifact. Only the final step sees the
   scoped token. Manifest and token never appear in logs. Owner must not
   edit the lab in Dashboard concurrently: Cloudflare deployment does not
   document compare-and-swap semantics for promotion; concurrent changes
   cannot be eliminated by a preflight check alone.

## Deployment sequence (not executed)

- Retrieve only the fixed public artifact at commit
  `5357b8db8fa6cc4535fa2b5f6f3e0b3312039538`, 98,142 bytes,
  SHA256 `1d827d172b6e11dc9fe0f9b77b53fd9034ae69f572270d11ea987fcd8d4a0e6a`.
  No Cloudflare credential on that fetch, no redirects or arbitrary inputs,
  verify byte count and digest before any Cloudflare mutation.
- GET the immutable Worker, current deployment by the fixed Worker name,
  and exact active version with modules. Require owner-confirmed Worker ID,
  name, domain, inactive previews/logging, no unexpected references, strict
  known binding allowlist and four explicit disabled flags, exact compat
  settings and reviewed prior version/deployment IDs. Match even when a
  documented duplicate `env` map is returned; secret names alone reject.
  Compare metadata and prior version again immediately before upload.
- POST only the new immutable version endpoint with `deploy=false`, one
  fixed JavaScript module containing the verified reviewed artifact, explicit
  fixed lab D1 ID, known disabled plain-text flags, only the approved existing
  Browser binding and harmless fixed origins if present, exact compatibility
  settings. No inherit-latest, no extra capabilities or secret values.
- GET exact new inactive version (including module bytes); confirm decoded
  hash and binding match. Recheck old active deployment, old version and
  Worker metadata immediately before promotion. Any mismatch aborts without
  promoting the inactive version.
- POST one normal 100% deployment to the lab, `force:false`. No retry;
  network uncertainty stops for manual owner inspection. GET active
  deployment and stable Worker settings to check the exact returned IDs,
  existing route and disabled settings. Anonymous fixed host GET must
  return exactly the known closed 404; no account or D1 access.
- Logs only fixed stage/error category and new version/deployment IDs. No
  raw response, URL parameter, provider, token, binding value or exception
  is printed; no credentials on command arguments, no cache/artifact upload.
  Only the two version/deployment POSTs, never route/settings/DNS/D1,
  create/delete resource, arbitrary SQL or automatic rollback.

Failure before promotion leaves old serving version unchanged (an inactive
uploaded version may remain). Failure/uncertainty after promotion means
manual Dashboard inspection; never force, repeat, or roll back automatically
to a potentially credential-bearing history version. No change to production.

## Offline tests

Download the exact public pinned artifact from the URL defined by the
script in a separate non-secret step; hash-check it. Then:

```sh
MOE_LAB_REVIEWED_ARTIFACT=/path/to/reviewed.js node --test experiments/private-reader/isolated-deploy.test.mjs
```

The tests inject fake HTTP and a synthetic token, never use any real service.
They cover exact successful inactive upload/promote sequence, missing manifest,
tampered artifact, wrong Worker/DB/domain, preview/logging/disabled flags,
unexpected secret/settings, metadata/version/deployment drift, malformed
or unsafe API responses, no post on preflight failure, no promotion if
readback failed, explicit no force and no arbitrary endpoint. This verifies
the client behavior against documented synthetic shapes, **not** the
actual token permissions or real API response shape.

## Actual source test and cleanup: separate authorization

This candidate cannot activate a source, supply credentials, initialize
schema, or revoke current real user sessions. The pinned artifact has no
new lab TTL/cleanup routes. For a future separately reviewed lab-only
wrapper, use explicit absolute expiration enforced on every operation
and before rendering (e.g. <=15 minutes), existing owner/admin plus
independent reader and same-origin POST. Fixed admin-only status (booleans,
expiry, fixed counts) and cleanup (revoke isolated grant/session and
disable owner via fixed statements) must not accept table names, SQL,
identifiers or raw request/credential data. Expiry denies operations but
does not itself guarantee ciphertext deletion. Until such a wrapper is
reviewed, the owner must manually revoke, disable all flags, remove
temporary secrets and verify zero active reader/grant/token boxes and owner
setting without changing historical lab results. No new paid resources,
direct D1 token or real source configuration in repository.

## Official references

- [Scoped Workers roles and permissions](https://developers.cloudflare.com/workers/authorization/workers/)
- [Account-owned API tokens](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/)
- [Get Worker](https://developers.cloudflare.com/api/workers/methods/get/)
- [Active Worker deployments](https://developers.cloudflare.com/api/workers/deployments/methods/list/)
- [Create Worker Version](https://developers.cloudflare.com/api/workers/versions/methods/create/)
- [Get Worker Version](https://developers.cloudflare.com/api/workers/versions/methods/get/)
- [Create Worker Deployment](https://developers.cloudflare.com/api/workers/deployments/methods/create/)
- [Version vs deployment lifecycle](https://developers.cloudflare.com/workers/versions-and-deployments/)
- [GitHub manual workflow dispatch](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)
- [GitHub environment protections](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
