# Manual read-only isolated lab inspection

This workflow only checks already-existing lab metadata. It does not upload
or deploy code, enable the lab, read modules, mutate flags or settings,
query D1, list account-wide resources or contact a book source.

Prerequisites: owner-created account-owned token, Specified Workers scoped
to only `moeblog-login-lab`, Editor; in GitHub environment
`moeblog-login-lab` store `CLOUDFLARE_LAB_API_TOKEN` as environment secret,
owner-confirmed account ID as environment variable
`CLOUDFLARE_LAB_ACCOUNT_ID` (Cloudflare account overview). Environment
must permit only trusted exact main, not a wildcard/tag/PR; require
reviewer approval where available. No credential or metadata value is
committed. Do not run on another environment or branch.

After separately approved merge to main, Actions > **Isolated lab metadata
preflight (read-only)** > Run workflow > main; there are zero inputs.
No push, PR, schedule or reusable trigger. Standard project CI remains
unchanged. The separate workflow's first tests run without token or network;
the scoped token is available only to final read-only step.

Successful inspection makes exactly five target-only GETs: fixed named
Worker, its current deployment, exact current version's metadata (no
modules) by immutable ID, then same Worker and active deployment again.
Official Get Worker accepts name or ID. Strict checks include exactly
the existing lab custom domain, inactive workers.dev/previews and
observability, no unexpected references, only the fixed isolated D1,
four flags disabled, no secret/unexpected binding, a single 100%
active version and understood compatibility settings. Any unknown
shape or API refusal fails closed. Do not broaden token permissions.

**Public logs never include account ID, Worker ID, deployment/version
UUIDs, URLs, binding values, raw API responses, token or provider data.**
The report has fixed check booleans and SHA256 of the internally validated,
canonical metadata manifest. The digest is not a deployment command or
authorization. Future separately reviewed deployment code may regenerate
and check the digest internally against the owner-approved fingerprint
instead of publishing raw IDs. Any drift requires fresh review; there is
no API transaction/CAS guarantee. This workflow cannot promote anything.
If owner needs exact UUIDs for a separate manual manifest, inspect Dashboard:
lab > Deployments > Active deployment for current version, Settings >
Domains & Routes, Bindings, Variables and Secrets, Runtime/Compatibility,
Observability. If UI does not expose an immutable UUID, prefer a separately
approved private output mechanism; do not print it in public Actions logs.

Offline tests: `node --test tests/lab-metadata-preflight.test.mjs`.
Fake HTTP only, tests check five GETs with no modules, sanitized hash-only
report, wrong lab identity/domain/DB, active/flag/credential/setting
mismatch, response errors/size and metadata drift. No actual Cloudflare
preflight has been run by development.

Official documentation:
- [Scoped Workers roles](https://developers.cloudflare.com/workers/authorization/workers/)
- [Get Worker by name or ID](https://developers.cloudflare.com/api/workers/methods/get/)
- [List deployments (one named Worker)](https://developers.cloudflare.com/api/workers/deployments/methods/list/)
- [Get version metadata](https://developers.cloudflare.com/api/workers/versions/methods/get/)
- [GitHub manual workflow dispatch](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)

### Disabled observability response shape

One actual authorized read-only preflight stopped at the earlier combined
`worker-logging` category. It did not mutate any settings. The exact failing
subfield is unknown because the raw API response was not captured.

The official Get Worker 200 example includes `logs.destinations: []` and
`traces.destinations: []` even when disabled, together with latent
`persist: true` and `invocation_logs: true` preferences. The earlier generic
recursive array rejection would falsely reject that documented example.
Verify only the documented explicit shape: an empty destination array is
valid only under logs or traces; nonempty destinations, enabled logs,
traces, issues or observability, malformed/unknown fields all reject.
Omitted optional observability/child `enabled` fields are accepted only
because their documented default is false, and `issues: null` is documented.
Top-level `logpush: false`, `tail_consumers: []`, and observability object
remain mandatory; if missing, the owner must confirm in Dashboard before
any separate review. Diagnostics are fixed categories (missing, enabled,
malformed, nonempty destination), never raw settings or identities.
No automatic retries. Offline tests cover the entire documented disabled
example and active/malformed/missing/unknown negative cases.
