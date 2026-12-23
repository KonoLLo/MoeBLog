# One-shot isolated browser lab — not a login provider

**Never use the production Worker or its D1. Never use actual account or source
credentials in the managed browser.** This directory is intentionally separate
from the production Wrangler configuration, build, migrations and entry point.
It is a one-time synthetic human confirmation, not an upstream account
authentication or proof that a reading source permits web/cloud access.

## Root operator deployment gates

1. Verify the Cloudflare account remains Workers Free and Browser Run Free,
   with at least 120 seconds of the shared 600 seconds/day UTC available, no
   other active sessions, and no account upgrade. Reserve 120 seconds and
   supervise one attempt. Do not start if account usage cannot be verified.
2. Verify isolated Worker name **moeblog-login-lab**, isolated D1 name
   **moeblog-login-lab-db**, and exact HTTPS URL
   **https://login-lab.hidekk.cn**. This is the separately approved and verified experiment-only custom domain; leave production DNS and other routes untouched.
   If unavailable, stop. Pin the newly verified isolated D1 UUID in a private
   copy of the experiment Wrangler config in the *same directory* (relative
   entrypoint resolution), never in the main configuration or repository.
   Apply only `schema.sql` once to this **empty isolated DB**, after checking
   its identity; it creates a minimal existing-auth/reader schema and one lab
   table. Never run the production migration set or copy existing data.
3. Set independent randomly generated high entropy ADMIN_PASSWORD and
   SESSION_SECRET (at least 32 characters) via Worker secrets, not logs or
   chat; no existing production secrets. Make sure invocation logging and
   Browser Run recording are disabled. Set LAB_ENABLED=yes only for the
   supervised test. Deploy only the isolated entrypoint, for example
   `npx wrangler deploy --config experiments/browser-login-lab/<private-config>.toml --name moeblog-login-lab`.
   Default committed configuration is disabled. Use locked Wrangler; if
   typed methods are unavailable in deployed runtime, stop (no downgrade
   to a token/raw CDP/unguarded approach).
4. Open the verified lab URL in a normal browser, use the distinct lab admin
   password, explicitly open independent reader session, then **start only
   once**. In Cloudflare Dashboard, use the account-owner's Live Sessions
   view. Select the session's fixed synthetic confirmation page and click
   only its single button. Do not enter credentials, navigate elsewhere,
   open other tabs, capture a recording, or share DevTools/Live View URLs.
5. In the ordinary lab browser check result `approved:true` on the originating
   reader, then close immediately. Stop within 90 seconds regardless of
   success. Confirm actual browser termination in Dashboard/history (the
   app reports closed only on the documented explicit closure evidence below).
   If close is uncertain, end it in Dashboard and verify no active session.
   Disable LAB_ENABLED promptly; remove temporary secret/resources once
   root verifies no active browser and confirms cleanup. Never retry this
   database or restore an expired/uncertain lease.

## Isolation and limits

- Existing administrator session and independent Strict HTTPS reader cookie
  both required on origin-matched state changing lab APIs. No credentials
  copied into managed Chrome. D1 atomically reserves a single global slot,
  120 seconds, once per dedicated DB; it is never refunded/reclaimed,
  including after expiry/unknown acquisition. This is stricter than one
  daily reservation. No public CDP, browser/session ID, Live View URL,
  scraping, cookies, tokens or remote content. No production graph import.
- Managed browser only receives the self-controlled no-credential consent
  page. An unguessable nonce capability in its URL is hashed in D1 and tied
  to the same live reader session and deadline. One click produces only a
  boolean; whoever holds the capability could click it, so this is **not**
  independent proof of human identity or a real provider grant. No form
  values captured. No sensitive fields on this page.
- Browser Run native binding uses recording:false, targets:false,
  keepAlive:60000, and exact hostname guardrail. The server only creates
  one target at the fixed HTTPS origin and fixed route; no server-controlled
  redirects or third-party resources on this page. Dashboard owner retains
  control of navigation and targets, and hostname guardrails do not
  enforce scheme/port/path or disable manual new targets. Therefore this
  experiment must not host real account login or sensitive information.
- Idle timeout is not a hard absolute lifetime: a supervised browser may
  continue while active. The D1 deadline denies late authorization and the
  application cannot autonomously guarantee browser closure after a
  disconnected invocation. The operator must close by 90 seconds and
  inspect Dashboard; account free cap is the provider-side hard budget.
  Do not use this as unattended service. No retry on 429 or unknown status.
- Existing locked types expose older BrowserRun methods; a narrow
  structural interface describes the currently documented native typed
  methods, checked at runtime. Local Workerd/D1 tests inject a synthetic
  binding to check actual API/state behavior, **not** actual Chrome Run.
  Real managed Chromium/guardrail support remains a supervised test gate.
- Official docs: https://developers.cloudflare.com/browser-run/reference/browser-binding-api/
  https://developers.cloudflare.com/browser-run/features/guardrails/
  https://developers.cloudflare.com/browser-run/features/live-view/
  https://developers.cloudflare.com/browser-run/features/session-recording/
  https://developers.cloudflare.com/browser-run/limits/
  https://developers.cloudflare.com/browser-run/pricing/

For a Dashboard editor that cannot recognize the normal Wrangler default-export
alias, generate the standalone explicit literal handler using the locked
esbuild version: `node experiments/browser-login-lab/build-dashboard.mjs
/path/to/new-worker.js`. The generated file has no external imports or source
map; it wraps exactly the bundled default fetch handler. The Workerd/D1 test
exercises this variant itself. This is compatibility for the isolated editor,
not a relaxation of any authorization or deployment boundary.

### Closure response reconciliation (offline candidate follow-up)

In the supervised actual run, the confirmed consent worked and the first
application close returned uncertain, while Dashboard Live View stopped and
no active session remained. The operator checked only the non-sensitive D1
columns: phase=closing, approved=1, reserved_seconds=120. Dashboard Runs showed
one Worker-method record starting 02:45:31 UTC, with end time and duration
not yet populated at the time of inspection. LAB_ENABLED was restored to no
and the two temporary lab secrets were deleted. Raw binding responses were
intentionally not retained, so the exact reason for the earlier false result
cannot be proven. The following change is validated offline, not deployed
or tested against another live browser.

The documented native binding and official API schemas distinguish
`closeSession` status `closing` from `closed`, and `getSession` details may
include an end time even when the browser has already terminated. The app now
accepts only explicit closed status, null (nonexistent session), or matching
sessionId with a valid positive endTime (and consistent startTime if present).
A connection end time alone, different ID, malformed timestamp or exception
is not confirmation. The initial owner close is claimed atomically and calls
closeSession once. If still uncertain, the same original reader may explicitly
POST close once more to query the existing browser's details only. This is
bounded by existing phase transitions; further attempts never call Browser
Run. If still uncertain, Dashboard verification/manual cleanup is mandatory.
The lab slot stays permanently consumed in every outcome. No real second
browser/session is needed to test this offline change.

Official schemas: https://developers.cloudflare.com/api/browser-run/devtools/browser/methods/delete/
and https://developers.cloudflare.com/api/browser-run/devtools/session/methods/get/
