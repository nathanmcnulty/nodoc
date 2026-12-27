# Azure private capture host

This is a **manual-trigger infrastructure template** with a buildable capture
image, unattended job-local browser sign-in for a dedicated lab account, private
Blob archive/restore adapter and separately reviewed coverage publisher. Nothing
in this template schedules captures. Offline tests and a container build do not
qualify unattended portal capture; only a reviewed live run does.

## Resources and boundaries

- A Container Apps managed environment hosts a single manual Job. Each execution
  has one replica, no automatic retries and a one-hour timeout. Separate manual
  starts can overlap, so the runtime also holds a renewable 60-second Blob
  lease shared by all captures in the container. A failed renewal stops the
  active subprocess tree; a conflicting start fails rather than stealing it.
- A user-assigned managed identity gets Storage Blob Data Contributor on only
  the private `capture-private` container. When `passkeyKeyName` is supplied it
  also gets Key Vault Crypto User scoped to **that one key** (sign only through
  Key Vault; the key is non-exportable), and no secret access.
  Blob contributor includes delete and overwrite, so it is not an
  append-only evidence store. No registry is provisioned or granted access;
  the supplied image must be publicly pullable.
- The storage account rejects anonymous blob access and shared-key
  authorization, requires HTTPS/TLS 1.2, and enables versioning plus 30-day
  blob and container soft delete. Private means authenticated, not
  network-isolated: the account and vault retain public network endpoints.
  Add owner-approved network restrictions/private endpoints and DNS before
  deployment if the tenant requires them; do not assume private networking.
- The RBAC-mode vault has 90-day soft delete and purge protection. Provisioning
  a secret and granting an operator write access are deliberately separate.
- Log Analytics is **off by default** (`enableLogAnalytics=false`) to avoid
  routine ingestion costs. Bounded driver diagnostics and evidence are still
  archived privately in Blob; platform console/system logs are not retained
  there. Opt in for operational troubleshooting when needed; the workspace
  then retains job logs for 30 days. Container Apps uses the workspace
  ingestion shared key for this integration; it is passed directly to the
  environment, not output. Never log secrets, portal data or raw captures.
  Workspace access and retention need the same privacy review as evidence.

There is no budget resource or spending limit. The owner must establish and
monitor an appropriate Azure budget and alert separately. Versioning, retained
evidence, logs and running jobs incur costs even without a schedule.

## Required owner approvals before deployment

1. Select the Azure subscription, tenant, dedicated resource group and region;
   approve costs, a budget/alerts, retention and network exposure.
2. Approve an immutable, publicly pullable capture image and its supply chain,
   resource limits, execution timeout, and a concurrency/kill procedure. The
   example image reference is a placeholder. Build the supplied Dockerfile,
   review the resulting image and publish it to an approved registry before
   supplying its immutable digest.
3. Decide and approve a tenant sign-in and MFA/Conditional Access model for
   authenticated portal sessions. Managed identity authenticates to Azure,
   not to the Microsoft admin portals. The supported model is a **dedicated,
   least-privileged lab account** with a passkey whose private key is a
   non-exportable Key Vault key (see *Unattended browser sign-in*). Never
   bypass MFA or weaken policy, and never use a personal or production account.
4. Approve each scoped capture recipe and its evidence handling; do not renew
   observation dates or fabricate approvals. Known-refresh approval renewal and
   retirement use the automated agent-review gate in `REFRESH_WORKFLOW.md`
   (code checks plus a recorded strong-model receipt), not owner sign-off.
5. Decide which credentials are needed, who provisions and rotates them in Key
   Vault, and who can operate the job and read private outputs. No secrets or
   real tenant identifiers belong in the repository or command history.
6. Approve the offline validation, independent review, public projection and
   publication process described below before any private capture begins.

The deployment principal needs permission to create the resources and the
scoped Blob role assignment. Job start can override an image or command: granting
start access effectively grants access to the job identity and its data.
Use a narrowly scoped operator role. The optional GitHub OIDC integration below
starts the job without giving it any GitHub credential.

## Monthly CI rotation

Offline archive comparison, aggregate website results and review-gated Luna
source proposals are described in [monthly capture results](../../reports/capture-monthly/README.md).
The [role/license matrix design](role-license-matrix.md) defines controlled lab
profiles and a private observation schema; the current single-account captures
do not establish minimum roles or license requirements.

`.github/workflows/private-capture.yml` is separate from monthly public review
and publication. It has no AI, no artifact upload and no GitHub write
permission. It runs only from `main`, only while the repository variable
`NODOC_PRIVATE_CAPTURE_ENABLED` is `true`, at 09:17 UTC on days 1-3 of each
month and on manual dispatch.

The job template is pinned (`CAPTURE_PLAN_DIGEST`) to a staged **portfolio plan**
(`schemaVersion: 2`) instead of a single plan. Each Azure execution derives an
ordinary single-capture plan for the current UTC month with run ID
`<portfolioId>-<YYYY-MM>-<entryId>`, runs the first entry that has no
`runs/<runId>/started.json` claim, and exits without capturing when every entry
is claimed. Each spec therefore gets exactly one attempt per month, and
claim/archive/restore semantics are unchanged. Restore or recover one entry with
`--plan-digest <portfolio> --restore --entry <id> --period YYYY-MM`.

`tools/run-capture-rotation.mjs` starts executions one at a time until the month
is fully claimed or less than 66 minutes of its 330-minute budget remains.
It re-mints a GitHub OIDC token before every entry because federated Azure CLI
sessions expire after about an hour. A terminal failed execution (blocked
capture) moves on to the next entry. An uncertain start response or an
execution that did not claim its entry stops the run.

The step summary lists each entry's status and reason and counts pending
(unclaimed) entries, including zero. For scheduled runs, pending work is
**deferred** until the last scheduled time, 09:17 UTC on day 3 of the rotation's
starting month. At or after that time, a scheduled run that finishes with
pending entries reports **incomplete** and exits nonzero, even if delayed.
Manual runs report pending work without failing for that reason. Blocked and
interrupted entries are already claimed and always fail the run for private
review. A rerun in the same month attempts only unclaimed entries.

The entries live in `infra/azure-capture/monthly-portfolio.json`. Recipes must
be job-local (no `${...}` template variables, since the job passes none) and
carry no expiring operation approval. The image refresh workflow below rebuilds
and restages after image publication, because the plan pins the image's source
revision. For an owner-operated manual deployment:

```powershell
node tools/build-capture-portfolio.mjs --revision <image source revision> --tenant <tenant id> --out <private dir>\portfolio.json
node tools/private-capture-job.mjs --stage --plan <private dir>\portfolio.json
```

Then deploy with the new image and `capturePlanDigest`. The rotation reads the
digest directly from the approved Azure job template, then checks that same pin
before every start. It no longer reads the GitHub environment variable
`CAPTURE_PLAN_DIGEST`; an existing value can be removed by the owner.
Per-entry timeouts are `clamp(actions x 25 s + 300 s, 600 s, 2700 s)`.
The job runs the driver with `--novelty-advisory`: a recurring refresh
revalidates known surfaces, so a recipe's new-operation minimums are recorded as
`advisoryChecks` in `graph-telemetry-assessment.json` instead of blocking the
entry. Contract, operation-count and checkpoint objectives still block.

### Monthly exploration and undocumented Graph research

The fixed recipe remains the known-surface refresh baseline. Monthly portfolio
executions additionally read the most recent prior archive for the same entry
(up to 12 months back, without listing Blob storage) and append **at most four
navigation-only actions** from its private frontier. No recipe file is rewritten.
The existing recipe `maxActions`, tenant/browser gates, observe-only operation
ceiling and per-entry wall-clock timeout still apply; a full action ceiling can
leave no room for exploration. There are no extra executions or automatic retries.

Seeds come from unvisited same-origin links, navigation descriptors with an
actual href, and explicit hash routes in bundle string literals. Bundle routes
are preserved in `bundle-candidates.json.navigationRoutes` separately from API
paths, with a new analyzer cache version. All candidates must remain inside the
recipe's page-target scope. Controls without an href,
API-looking paths, bundle API endpoints, route templates, query-bearing URLs,
cross-origin links and active-looking routes are **not executed**. Exploration
does not click controls or issue API probes. In particular, a bundle-only API
family is a research lead, not permission to request it.

`exploration-frontier.json` at the archive root records the tenant/portal binding,
seed run, cumulative visited and attempted URLs, remaining candidates, and
per-action attempted/observed/newly-visited outcomes. A matching checkpoint URL
is required to count a state as newly visited; a redirect or attempted navigation
alone is not success. Attempted failures are retained for review, not retried
every month. Unattempted candidates remain eligible. The checkpoint is retained
even when browser preparation or capture fails, so a failed month does not erase
earlier history. These are private artifacts, not publication-ready coverage.

Old archives can seed exploration from `capture/page-states.json` and
`capture/bundle-candidates.json` only if their claimed plan digest can be
reconstructed with the current tenant, entry, recipe digest, target and timeout
(allowing the archived source revision). Otherwise `seedStatus` explicitly
records a cold start; the current capture establishes next month's frontier.
New checkpoints must match the current tenant, spec and recipe entry URL.
An interrupted prior claim or corrupt archive blocks discovery rather than
silently discarding its history. Redeploying a recipe with a different entry URL
requires explicit review of the old frontier before changing the portfolio ID.

**Every private capture**, regardless of Graph objectives in its recipe, requires
`NODOC_GRAPH_CONTRACT_DIR` to point to a complete, verified contract cache. Missing
or corrupt contracts fail before a new claim/browser is started; they never
produce an empty undocumented-candidate queue that looks authoritative. The
image already supplies this cache. `capture/graph-telemetry.json` and
`capture/graph-research-queue.json` are generated against that snapshot and
archived, including for partial captures when API records exist. No records
means no conclusion; an empty record array is distinguished by its zero counts.
The ordinary discovery driver also rejects a missing contract during analysis;
its explicit `--no-graph-contract` offline opt-out is not used by the private job.

For the monthly report, restore all entries privately using the existing restore
command, then create a private manifest listing one capture directory per spec:

```json
{
  "period": "2026-12",
  "captures": [
    { "specId": "m365-admin", "artifacts": "C:\\private\\december\\m365-admin\\capture" },
    { "specId": "teams", "artifacts": "C:\\private\\december\\teams\\capture" }
  ]
}
```

The example is abbreviated: the CLI requires all 19 specs in the checked-in
monthly portfolio. Paths must be absolute and outside the repository. Then run:

```powershell
node tools/monthly-graph-research.mjs --manifest C:\private\december\captures.json --contract-dir C:\private\graph-contract --output C:\private\december\graph-research.json
```

This offline command reclassifies the restored API records against **one verified
snapshot**, so it also works for older archives with missing/null-contract
telemetry. It deduplicates undocumented candidates by Graph version, method and
normalized path, retaining per-portal observations and status/evidence details.
For every directory, `discovery-run.json` must declare the manifest's `specId`
in `brief.specId` and a valid UTC `startedAt` timestamp ending in `Z` within the
manifest's `period`. Legacy runs missing either field cannot be used. Missing or
conflicting metadata, duplicate specs, absent records and invalid contracts
stop the command before it writes the report. The report lists each portal's
run status, Graph operation and candidate counts, including portals with no
observed Graph calls.
The output is private, requires independent review, and does not change specs,
public reports or coverage dates. "Undocumented candidate" means absent from the
pinned OpenAPI snapshot, not proof of absence from every Microsoft documentation
page. No live capture, Azure deployment or GitHub-variable change is performed
by this analysis command.

The `private-capture` GitHub environment needs main-only deployment
restrictions and variables `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`,
`AZURE_SUBSCRIPTION_ID`, `CAPTURE_JOB_ID` (the full ARM job resource ID),
`CAPTURE_BLOB_SERVICE_URL` and `CAPTURE_BLOB_CONTAINER`.
A required reviewer would block scheduled runs, so unattended operation relies
on the branch restriction, restricted workflow changes and the kill-switch
variable. Create a federated OIDC trust bound to that repository/environment.
Supplying its service principal object ID as `starterPrincipalId` grants it
Container Apps Jobs Operator at that job's scope only, plus Storage Blob Data
Reader on the private container with an ABAC condition limiting blob reads to
`plans/*`, `runs/*/started.json` and `runs/*/completed.json` (no listing, no
archives). Rotation alone needs no write, vault, registry or GitHub permission. Starting a
job is nevertheless sensitive: Azure's start API supports overrides, so its
principal is effectively trusted to use the job identity.

Each start checks the job's configured plan, immutable image reference, manual
trigger, single replica, no retries and bounded timeout before issuing **one
start without overrides**, polls for at most 65 minutes, and bounds each Azure
request to 60 seconds. The execution template must report the same plan and
image before success is accepted. CLI output and configuration are never
echoed. It does not stage plans, modify resources, read secrets or publish
coverage. A successful execution is not a fresh-coverage claim; inspect the
private completed receipts and perform independent review.
Cancellation, transport failure or timeout does **not** prove the Azure job
stopped. Inspect its executions and private claim before another dispatch.
No automatic restart or retry is attempted. CI concurrency complements rather
than replaces the runtime's Blob lease.

### Automatic image and portfolio refresh

`publish-capture-image.yml` publishes on pushes to `main` and on main-only manual
dispatch. CI tests a local build. After pushing, the publisher pulls the GHCR
image by digest and runs the same synthetic checks against that exact reference,
including a check of the embedded revision. Only successful verification produces
the `capture-image` Actions artifact (30-day retention). A pushed tag alone
does not qualify an image for refresh.

`capture-image.json` uses `schemaVersion: 1` and retains `image` and
`sourceRevision`. Refresh requires a `verification` receipt with
`result: "success"` and the same full image reference and revision. Older
artifacts without this receipt are ineligible. Publish current main again
with the updated workflow to refresh after rollout.

`refresh-private-capture.yml` runs after that publisher succeeds on `main`, or
on manual dispatch, only while `NODOC_PRIVATE_CAPTURE_ENABLED=true`. It uses
the existing `private-capture` environment and OIDC trust; retain its main-only
deployment restriction. No PAT, GitHub App credential, environment-variable
write permission or required GitHub secret is needed (see the optional
`CAPTURE_PORTFOLIO_VARIABLES` below).

The refresh checks that the publisher belongs to this repository/workflow and
its successful main commit matches the main checkout. Manual dispatch selects
a successful publish for **current main**, not an arbitrary tag or older run.
It rejects a stale commit again immediately before updating Azure. If main has
advanced or the artifact expired, publish current main again; do not override
the check. The artifact supplies a digest, never executable code or a private
plan. The plan is built in memory from committed recipe bytes at that exact
revision, using `AZURE_TENANT_ID` for the capture tenant. The storage variables
must match the job's configured private container.

Refresh rebuilds entry `variables` from the committed list. If the approved
portfolio also needs private bindings (the builder's `--variables` file), store
the same JSON object as the optional `private-capture` environment secret
`CAPTURE_PORTFOLIO_VARIABLES`, for example
`{"sharepoint-admin":{"tenant":"examplefixture"}}`. Without it, a refresh replaces
a manually staged plan that carried private bindings with one that has only the
committed defaults. Invalid JSON, unknown entry IDs or invalid bindings fail
closed before any Blob write or job update, and the values are never logged.

Staging uses an immutable `plans/<sha256>.json` write and readback verification.
Only after staging succeeds does the workflow PATCH the existing job's
`properties.template`, changing its one container's image and plan digest.
All other template fields (including secret references) are preserved; the
request omits configuration, secret values, identity, network and RBAC settings.
It does **not** redeploy `main.bicep`: reapplying the full infrastructure would
require private parameters and resource/role-assignment privileges unrelated
to an image refresh. Initial provisioning and infrastructure changes remain
owner-operated Bicep deployments. Keep the approved local parameter file outside
the checkout; do not upload it, a private plan or Azure configuration as an
Actions artifact. Future manual Bicep deployments must use the current image
and plan digest to avoid rolling them back.

When image and plan already match, there is no PATCH or Blob write (a missing
plan is repaired). Update completion is checked by bounded job reads for up to
10 minutes; failures/uncertain responses are not retried automatically. The
refresh helper logs only coarse status, never the plan, job configuration,
raw Azure errors or secret contents. Existing non-secret Azure identifiers
remain environment variables. No capture is started and no public
coverage is published. Refresh and rotation share the `private-capture`
Actions concurrency group with cancellation disabled, so a refresh cannot
change the template during a rotation. GitHub keeps only one pending run in a
concurrency group; a newer pending run may replace an older pending run.
Manual Azure starts/edits remain outside this lock and must not overlap it.

**Owner permission setup before enabling refresh:** the existing job-scoped
Container Apps Jobs Operator and receipt-reader grants do not permit updates
or staging. Add narrowly scoped custom role assignments to the same OIDC
service principal (or use a separately owner-provisioned refresh identity in a
separately protected environment if separating start and update trust):

- At **only `CAPTURE_JOB_ID`**, allow `Microsoft.App/jobs/read` and
  `Microsoft.App/jobs/write`. No resource-group Contributor, deployment,
  role-assignment, execution-start or secret-list action is required by refresh.
  `jobs/write` is inherently sensitive and cannot be field-restricted by RBAC:
  the trusted workflow could change the job to use its managed identity.
- At **only the private Blob container**, allow the control-plane action
  `Microsoft.Storage/storageAccounts/blobServices/containers/read` and data
  actions `Microsoft.Storage/storageAccounts/blobServices/containers/blobs/read`
  and `Microsoft.Storage/storageAccounts/blobServices/containers/blobs/write`.
  Apply an Azure ABAC v2 assignment condition restricting both data actions to
  blob paths `plans/*`, explicitly excluding the `Blob.List` suboperation of
  blob read. Keep the existing receipt-reader assignment for rotation; the
  additional grant must not expose archives, run writes, delete, account keys,
  SAS generation or unrestricted listing. No broad Storage Blob Data
  Contributor grant is needed. The SDK uploads small plans with Put Blob and
  verifies them with Get Blob; it does not enumerate the container.

Custom role definitions/assignments and ABAC conditions are owner-reviewed
Azure setup, not created or modified by this workflow. The repository token
needs only `contents: read` and `actions: read` (artifact retrieval); OIDC needs
`id-token: write`. No vault, registry or storage-account management permission
is added. Publishing uses its existing separate `packages: write` token.
Keep the kill switch off during permission setup if necessary, merge, then
validate via an owner-triggered publish/refresh before relying on the next
monthly rotation. This is not a live-deployment qualification.

Jobs are manual and have no idle capture replicas. The 19-entry monthly
portfolio measured from the pilot rate (about 13 s per recipe action) is roughly
2.5 execution-hours, about 18,000 vCPU-seconds at 2 vCPU, which is about a tenth
of the monthly Consumption free grant. Consumption grants are
subscription-wide, not a promise of zero cost; running replicas, Blob requests,
storage/version/soft-delete overhead, optional logs and CI minutes can still
be billed. No paid registry, private endpoint or dedicated workload profile is
added. The existing 2-vCPU/4-GiB limit is retained until a real browser pilot
justifies downsizing; lowering it without measuring could break capture.

## Validation and deployment

From the repository root, offline compilation and lint require Azure CLI and
Bicep:

```powershell
az bicep build --file infra/azure-capture/main.bicep --outfile "$env:TEMP/nodoc-azure-capture.json"
az bicep lint --file infra/azure-capture/main.bicep
az bicep build-params --file infra/azure-capture/main.bicepparam --outfile "$env:TEMP/nodoc-azure-capture-params.json"
```

`main.bicepparam` is an example containing placeholders only, not a deployable
configuration. After all approvals, the owner can supply approved non-secret
values in a local parameter file and run the following against an existing,
dedicated resource group. Keep the local parameter file out of Git; its `using`
path must point to `main.bicep`. Set the subscription explicitly. This command
creates resources and incurs charges; do not run it before approval.

```powershell
az account set --subscription "<approved-subscription>"
az deployment group create --resource-group "<approved-resource-group>" --parameters "<local-approved.bicepparam>"
```

## Capture and publication contract

The runtime uses `AZURE_CLIENT_ID` for managed identity and
the `CAPTURE_BLOB_SERVICE_URL`, `CAPTURE_BLOB_CONTAINER` and
`CAPTURE_KEY_VAULT_URI` environment variables. The optional
`CAPTURE_PASSKEY_CREDENTIAL` job secret holds only the public passkey record
and key reference used for job-local sign-in. `CAPTURE_PLAN_DIGEST` selects a
private plan whose bytes must match that SHA-256. The public job environment
contains no plan body.

### Build the image

From a clean checkout, build a local image (this does not publish or deploy it):

```powershell
$revision = git rev-parse HEAD
docker build --build-arg "SOURCE_REVISION=$revision" -f infra\azure-capture\Dockerfile -t nodoc-capture:local .
```

The `main`-only `Publish private capture image` workflow builds from that
Dockerfile with the commit as its revision, pushes to GHCR and reports the verified
`@sha256` reference to pin as `captureImage`. It runs on pushes and manual
dispatch, then hands that reference to automatic refresh. The package must be made public
once so Container Apps can pull it without registry credentials.

The image has Node, headed Chromium under Xvfb (so CDP reports a regular
Chrome product), PowerShell 7.6 and the `research-passkeys` Passkey module,
both pinned by SHA-256. It runs as an unprivileged user with read-only
application files, and writes only under `/work`.

### Unattended browser sign-in

A plan with `"targetId": "job-local"` makes the job sign in before capture:

1. The managed identity obtains a Key Vault token. A PowerShell helper signs
   the WebAuthn assertion with the registered non-exportable key and returns
   only the `login.microsoftonline.com`/`login.microsoft.com` session cookies,
   in memory, over stdout. No private key, token or cookie is logged or archived.
2. The job launches Chromium with a fresh profile in the runtime directory
   (outside evidence) and loopback-only CDP, then hands the cookies to it.
3. The browser proves its own identity: a `prompt=none` PKCE authorization is
   redeemed and the ID token's tenant, account, audience, `state` and `nonce`
   must match the plan and credential. Otherwise the run blocks.
4. The recipe entry URL is opened. Only the expected account tile and the
   stay-signed-in prompt are answered; any other interaction (MFA, consent,
   Conditional Access) blocks the run.

Any failure is a `blocked`/`authentication-required` outcome whose only
retained detail is a coarse stage name in `driver-error.private.json`. The
browser never inherits managed-identity, credential or token variables, and is
closed with its profile when the driver stops. Other target IDs keep the
attach-only behavior for an externally prepared browser.

Chromium keeps its sandbox by default. CI reports whether the sandbox works in
the default container runtime. Set `browserNoSandbox=true` only when the host
cannot provide the namespaces it needs; that job is ephemeral, unprivileged and
only visits the recipe's Microsoft portal. Never expose CDP beyond loopback,
copy a desktop browser profile, or weaken MFA/Conditional Access to make sign-in
succeed.

### Private plan and execution

Keep the following plan in an owner-controlled private file outside Git.
Every value below is an example, not approval or a usable tenant session:

```json
{
  "schemaVersion": 1,
  "runId": "approved-cycle-unique-id",
  "sourceRevision": "0000000000000000000000000000000000000000",
  "specId": "m365-admin",
  "recipe": "tools/capture-recipes/m365-admin-deep.json",
  "recipeSha256": "0000000000000000000000000000000000000000000000000000000000000000",
  "tenantId": "00000000-0000-0000-0000-000000000000",
  "targetId": "job-local",
  "timeoutSeconds": 900
}
```

Use the image's exact source revision and the SHA-256 of the approved recipe
bytes. With `job-local`, `tenantId` is the tenant the browser must prove before
capture. With an externally prepared target it is only an **operator-supplied
audit label**; independently confirm the active tenant and the recipe-specific
identity controls before approving such a plan. The runner binds
the exact tab and preserves the existing recipe, approval, auth, action-budget
and read-only-operation checks. A plan neither renews an expired approval nor
permits writes. A target ID from an old browser is not silently replaced.

#### Recipe variables

The runner accepts repeatable `--var NAME=VALUE` bindings. A `${NAME}` placeholder
declares a required variable; `recipe.variables` can declare string defaults.
`TenantId` is also reserved for selected-browser tenant verification. Unknown,
duplicate, empty, control-containing and nested-template bindings fail closed.
Ordinary substitutions are scalar identifiers (`A-Z`, `a-z`, digits, `_`, `-`,
`.`, `@`, `:`), not arbitrary URLs, query fragments, selectors or path segments.
`.` and `..` are not valid bindings. Host substitutions must be single DNS labels
under a fixed literal suffix, such as `${tenant}-admin.sharepoint.com`.
A whole-URL placeholder must resolve to the literal recipe root's HTTPS origin,
without credentials; existing native-entry shape, query and target checks still
apply. The same resolver is used by planning, direct capture and operation approval.

For example, the existing SharePoint recipe can be reused without editing it:

```powershell
npm run discover:portal -- --portal sharepoint-admin --recipe tools\capture-recipes\sharepoint-admin-deep.json --var tenant=examplefixture --phase plan
```

An input portfolio entry, and the resulting staged portfolio/capture plan, can
carry an optional `variables` object:

```json
{
  "id": "sharepoint-admin",
  "specId": "sharepoint-admin",
  "recipe": "tools/capture-recipes/sharepoint-admin-deep.json",
  "variables": { "tenant": "examplefixture" }
}
```

The builder validates the resolved target but hashes the **committed template
blob**, never a tenant-specific rewrite. Bindings travel separately inside the
private, digest-bound plan and are passed as argv pairs (not shell text).
An explicit or default `TenantId` must match the plan's `tenantId`. Bindings used
to prepare job-local browser sign-in are the same ones passed to capture.
Do not put credentials in variables or commit private tenant bindings in the
public monthly list. The builder's optional `--variables C:\private\bindings.json`
reads a private JSON object keyed by portfolio entry ID, for example
`{"sharepoint-admin":{"tenant":"examplefixture"}}`. These bindings override the
entry's defaults; unknown entry IDs are rejected. The recipe and list still come
from the pinned commit, while private bindings remain separate plan data.
Private bindings can also be added to an approved plan before staging; staging
hashes the complete plan, including bindings, and execution revalidates them
against the pinned template.

Template reuse does not make live known-refresh permission portable. Existing
`sourceExecutionDigest` binds the raw template, while `executionDigest` and
`variableBindingsDigest` bind the resolved execution. Changed bindings require
their own reviewed live approval; no approval check is bypassed.

On an approved operator workstation, explicitly select Azure CLI authentication
and the approved storage target (the default in the job is managed identity):

```powershell
$env:CAPTURE_AUTH = 'azure-cli'
$env:CAPTURE_BLOB_SERVICE_URL = 'https://<approved-account>.blob.core.windows.net'
$env:CAPTURE_BLOB_CONTAINER = 'capture-private'
npm run capture:private -- --stage --plan C:\private\approved-plan.json
```

Set the returned digest as `capturePlanDigest` in the private deployment
parameters. The runtime rechecks the source and recipe digests before capture.
It invokes the existing bounded discovery driver, then `runPortfolioRefresh`
on a completed capture. The assessment uses the actual inventory assessment
time; observation timestamps still come from the evidence, never the clock
of a later website build.

The image runs no model. Optional Luna review and usage accounting remain the
separate workflow documented in `MONTHLY_AUTOMATION.md`. No cost estimate is
substituted for actual model accounting.

### Durable receipts, recovery and limits

All objects use create-only writes and are downloaded and compared before
success is acknowledged. Identical retries are accepted; different content at
an existing key is rejected. The container must disallow anonymous access.
Production access uses HTTPS plus Entra authentication, not storage keys/SAS.
Object requests have bounded retries and timeouts. Archives allow at most
2,000 regular files, 64 MiB per file and 256 MiB total, including binary and
empty files; symlinks, traversal and ambiguous Windows names are rejected.

New archives use a `schemaVersion: 2` manifest (bounded to 2 MiB). Each file
keeps its original byte count and SHA-256 and declares
`storage: {version: 1, codec, bytes, sha256}` for the stored representation.
Gzip level 6 is used only when smaller than the original; otherwise `identity`
stores the exact original bytes. Objects live under
`objects/v2/<codec>/<stored-sha256>`; identical representations are shared.
Legacy `schemaVersion: 1` manifests and raw `objects/<sha256>` restore without
rewriting or migrating any existing evidence. Restore checks stored length and
hash, bounds decompression by the declared original length (also subject to the
64-MiB/256-MiB limits), then checks original length and hash. Unknown encoding
versions/codecs, truncation and integrity failures block restore.

The CLI reports numeric archive accounting, including on restored/reused runs:
`rawBytes` is the logical sum of original files; `storedBytes` is the logical
sum after encoding; `uniqueStoredBytes` counts each referenced object once;
`objectCount` counts distinct objects; `manifestBytes` is the exact manifest
length. These are retained payload sizes, **not incremental uploads, Azure
billing or cross-run totals**. Plans, run markers, locks, older shared objects,
Blob metadata, versions and soft-deleted data are additional storage. Within
one archive, duplicate files have distinct manifest entries but are compressed,
uploaded and read back only once per distinct payload. Each new archive verifies
its objects again, even if an earlier run already stored them.

Retain all lossless evidence needed for restoration and audit. There is no
automatic deletion/lifecycle rule: old content-addressed objects can still be
referenced by newer manifests. A future owner-approved cleanup must first mark
all objects referenced by every retained manifest/receipt, account for backups
and interrupted runs, then review any unreferenced candidates before deletion.
Deleting objects simply by creation age would silently break retained archives.
Compression is not anonymization.

The evidence directory is for discovery outputs only. The driver receives
explicit capture, bundle-cache, ledger and refresh paths and a restricted
environment, not CI tokens or managed-identity configuration. Its `HOME`,
`USERPROFILE`, `TEMP`, `TMP` and `TMPDIR` point to an isolated temporary sibling
of the evidence root, removed when the driver/analysis stops. Before archival,
the job rejects unexpected top-level content; only `capture`, `bundle-cache`,
`refresh-cache`, `refresh`, `ledger.jsonl`, bounded driver logs/errors and the
cloud receipt are accepted. The job-local browser profile and authentication
scratch files live in that **separate runtime sibling outside the evidence
root** and are deleted afterwards. The archive walks the allowed output roots
recursively, so never place authentication material there or treat it as an
authentication working directory.

Before invoking a driver, `runs/<runId>/started.json` claims the exact plan.
After the driver stops, its output, bounded private diagnostics, refresh
analysis and cloud receipt are archived by content digest. Only then is
`completed.json` written. A successful capture still requires independent
review; a complete archive can contain a **blocked** capture.

These are **phase-boundary checkpoints**, not continuous browser-state backups.
Hard loss of a runner during capture can lose its unfinished local files.
A started run with no completion becomes `interrupted-run-requires-review`;
it is never automatically recaptured. If the local directory survives an
upload failure, `--recover` uploads it without invoking the browser again:

```powershell
npm run capture:private -- --plan C:\private\approved-plan.json --directory C:\private\retained-run --recover
```

Recovery requires the retained cloud receipt and original matching source.
If the files are gone, preserve the claim, record the blocker and obtain
explicit approval for any new run ID; changing the ID is not automatic retry.
Restore a completed archive on another approved private host without starting
any browser or requiring the old source checkout:

```powershell
npm run capture:private -- --plan-digest <digest> --directory C:\private\restored-run --restore
```

Restoration revalidates the plan/manifest/file hashes, handles empty files, and
refuses to replace different local content. Originals and cloud objects are
not deleted. Storage versioning and retention are additional protections, not
substitutes for independent backups.

### Independent review and public projection

Restore the private output and inspect the capture, integrity checks, tenant
context and refresh report. Use a clean checkout of the capture source revision.
Prepare the allowlisted projection and a **pending** review outside Git:

```powershell
npm run publish:capture-coverage -- --input C:\private\restored-run\refresh\refresh-report.json --output C:\private\coverage-review
```

An independent reviewer must inspect both the private report and `snapshot.json`
and change `review.json`'s decision to `approved` only after accepting them.
This local receipt is an operator attestation, not cryptographic proof of a
reviewer's identity. Do not accept it from an untrusted capture or model, and
do not grant the capture job a GitHub publishing credential.

On the separately authorized publishing host, set `GITHUB_REPOSITORY` and
`GH_TOKEN`, then explicitly publish:

```powershell
npm run publish:capture-coverage -- --input C:\private\restored-run\refresh\refresh-report.json --review C:\private\coverage-review\review.json --publish
```

The publisher binds approval to the exact private input bytes, public projection
and source commit. It rejects incomplete/blocked reports. Only the dated public
snapshot, its aggregate Markdown report and regenerated coverage module enter
`automation/capture-coverage-YYYY-MM-DD`. Existing dated assessments and review
branches are never overwritten. Open a PR for normal CI/review; no main push,
automatic PR approval, merge or specification mutation occurs.

The public-source monthly workflow remains separate and does not download
private evidence. The container/transport/recovery tests are synthetic
qualification, including an isolated Azurite emulator; they do not establish
real Azure permissions, browser compatibility, correct tenant binding, live
recorder acceptance (M6), or two completed live monthly cycles.

## Teardown

Stop and verify all job executions, disable any separately configured trigger,
and export or retain approved private evidence and receipts first. The owner
can then delete the dedicated resource group using Azure's normal resource
group deletion process. Key Vault soft delete and purge protection retain the
vault for its configured period; storage soft delete, backups, logs, role
assignments and external credentials must also be reviewed under the retention
policy. Revoke separately granted permissions and rotate/revoke separately
provisioned credentials. Deletion is not a substitute for an evidence backup.
