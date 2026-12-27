# Agent Discovery Playbook

Response retention uses a shared 16 MiB per-body default and a 256 MiB aggregate
budget. A recipe may declare `responseBodyLimits: {perBodyBytes, totalBytes}`;
positive integer bounds are 256 MiB per body and 1 GiB aggregate, with the total
at least the per-body limit. Choose and adjust these within available local
resources and the user's delegated sizing authority; routine sizing does not
require another permission request. Bind explicit limits in the reviewed recipe
and execution digest, and retain the effective policy in private capture output.
Live known-refresh execution requires both explicit fields; historical approvals
without them remain readable evidence but grant no execution under new defaults.
Use that same explicit policy for offline loading/inspection (the inspect CLI
accepts `--limits-recipe`). Descriptors never grant permission to raise a limit.
Inspection also honors a tighter recorded run policy. CDP buffer shares are
allocated across sessions, and pending payloads and retained sidecars each have
their own aggregate budget; these bounds are not a measurement of Chrome RSS.
Keep bodies, sizes, fingerprints and tenant evidence private, preserve exact
observed caller provenance, and obtain independent evidence review before source
promotion. Larger retention does not authorize new requests or tenant switching.

Agents should execute the bounded workflow in
[AGENT_DISCOVERY_RUNBOOK.md](./AGENT_DISCOVERY_RUNBOOK.md) first. This playbook
is the deeper reference for blockers, design decisions, and research.

This is a living guide for researching undocumented portal APIs in a way that is repeatable, safe, and useful to future agents. Prefer checked-in recipes, structured artifacts, and machine-generated decisions so lower-capability workers can execute bounded runs with little interactive reasoning.

The goal is to turn real portal behavior into high-quality specs and generated artifacts while preserving tenant safety and recording what did and did not work. Each engagement must search for previously unseen operations, revalidate known operations that now error or may have disappeared, and fill as much missing operation metadata as the evidence supports.

### Startup readiness and process results

Managed-owner startup establishes CDP endpoint readiness. Establish a loaded,
authenticated native Home page separately. A reviewed startup controller may
wait at most 30 seconds and repeat unchanged strict preflight only for the typed
`target-count` error with numeric `targetCount: 0`, rechecking the same exact
manifest-owned browser before every try. Preserve the attempts. Authentication
failure, identity change or multiple matching targets stops the attempt; this
wait adds no navigation and does not relax the stability interval.

Collect the actual Node child's exit, signal and spawn error with file-backed
stdout/stderr. On Windows, `Start-Process -Wait` can wait for browser descendants,
so its wrapper timing alone does not establish the Node child's completion.
Preserve an unavailable exit as `null` with a reason; append a dated correction
when the actual result arrives, retaining the original unknown record. Keep
process completion separate from capture completeness and evidence acceptance.

If a pinned Import link is absent while a different native Overview link is
visible, record a preparation/entry-metadata failure, not an API or schema
failure. Preserve the failed preparation and inspect current native hrefs with
a reviewed read-only check. Bind the exact observed literal entry in a fresh
recipe, approval and registry entry, with current reviewed runtime/hash proof;
do not guess a URL, manufacture a query, or weaken the visibility guard. Keep
exact hrefs private. Authenticated caller readiness does not prove selected
tenant identity, and passive operation effects remain unverified.

## Capture provenance

The deep CDP capture records use additive schema version `2` metadata. Each
network, script, stream, and probe observation retains the deterministic
session/target/frame attribution that produced it, including parent session or
frame relationships for attached iframe, worker, and service-worker targets.
Checkpoint labels are resolved from target and frame context rather than one
mutable global page label, so responses delivered after an action transition
remain associated with their source page. Stable `evidenceId` and `probeId`
hashes use action index, checkpoint, normalized URL, target/session/frame, and
attempt inputs; repeated runs with the same inputs produce the same IDs. These
fields are intended for local artifact review and deduplication, not for the
tenant-safe handoff, which continues to omit raw provenance and tenant values.
Consumers that only understand the prior array artifacts can ignore the new
fields.

## Reusable evidence and promotion workflow

The runbook section [Evidence preparation and source-review commands](./AGENT_DISCOVERY_RUNBOOK.md#evidence-preparation-and-source-review-commands) is the executable contract for variable/action preflight, private response facts, review acceptance and source application. Use its shared commands rather than rebuilding receipt formats in each campaign.

- Generate exact source-review bindings from files; require independent review of the exact manifest (offline Luna, or a recorded agent review that must also pass `tools/source-review-code-gates.mjs`), then separate Sol or agent-coordinator acceptance. Validate the same destination/before/proposal triples at acceptance and application. Stop dependent commands on failure and preserve true chronology and uncertain partial writes.
- Preserve canonical host/server-base/path ownership separately from wire routes and capture-scope flags. Retain structured private navigation descriptors and actual SPA href provenance; do not guess routes from labels or broaden click permissions.
- Classify verified JSON tokens, not PowerShell-converted dates or truncated previews. Treat nullability, integer values, empty collections, projected responses and full responses distinctly. Keep request variants and GraphQL/RPC operation identity separate.
- Keep response-body fingerprints and lengths private. Scan source and derivatives against every retained private body, including failed-run orphans; review scalar values independently. Query identity hashes remain valid GraphQL selectors.
- Record per-field usage evidence: observed presence, tested requiredness/optionality, published metadata, observed audience/claims, verified tenant grants, observed role and tested role contrast. Unknown evidence stays unknown; static metadata is partial.
- Keep physical/action-budget/transport/normalized/owned-operation counts separate. Missing required action attribution cannot be repaired by pointing at unrelated raw traffic. New evidence-backed routes or reload plans may reopen a gap; exhausted plans and tenant activation do not.
## Outcomes to aim for

- Previously unseen operations from live traffic, safe probes, and bundle analysis,
  across every HTTP method plus GraphQL, RPC, streaming, and job-style transports
- Health evidence for known operations, including healthy, erroring, not-observed,
  gated/unavailable, and carefully supported `removed-candidate` dispositions
- Better parameters, request bodies, response statuses, media types, schemas,
  auth/routing context, descriptions, examples, and evidence provenance
- Clearly labeled bundle-discovered surfaces that were not fully exercised
- Checked-in specs, regenerated Postman collections, and metadata updates
- A clean diff with scratch artifacts kept outside the repository

## Publishing standards for specs and site quality

When promoting discoveries into the repository, aim for more than just path coverage:

- Keep root spec metadata complete: `info.contact`, `info.license`, `servers[].description`, and `externalDocs`.
- Organize navigation with meaningful `x-tagGroups`; avoid one-section-per-tag layouts and avoid raw backend hosts as group names.
- Add `x-displayName` when tag identifiers are technical or awkward in Scalar navigation.
- Preserve evidence provenance in descriptions. If something is bundle-only or only safe-probed, say so explicitly instead of overstating confidence.
- Leave placeholders visible only when evidence is genuinely missing; otherwise replace `pending` text with observed request, response, auth, or routing details.
- Regenerate derived artifacts after spec changes so the website, quality data, and Postman collections stay aligned.
- Treat converter or generator outages as an evidence-health limitation: raw
  OpenAPI/Postman gaps remain candidates until the conversion path is available.

## Core principles

1. **Traffic first.** Start with real browser traffic before relying on bundle mining.
2. **Use one browser owner.** The operator uses the checked-in owner lifecycle
   to start one independent Edge root with loopback TCP CDP on an explicit fixed
   port and a dedicated persistent signed-in profile; discovery runs the
   read-only authenticated preflight before capture. Chrome is fallback only,
   and no Playwright/browser-canvas controller may share the browser, profile,
   target, or port.
3. **Cover every operation safely.** Begin with passive traffic and safe reads,
   retain every observed method, then use abort-before-send capture for approved
   active operations. Use a reversible scalar change only when abort evidence is
   insufficient and the exact pre-state, rollback, and final restored state can
   be proven.
4. **Keep evidence.** Record whether an endpoint is confirmed by live traffic, safe probe, or bundle discovery.
5. **Separate confidence levels.** Do not present bundle-only discoveries as if they were fully confirmed.
6. **Scratch stays out of repo.** Scripts, network logs, bundle downloads, screenshots, and raw notes belong in workspace artifacts, not in the repository.
7. **Keep reasoning out of the hot path.** Encode navigation, safety, normalization, and handoff logic in checked-in tooling; agents should execute and report rather than reconstruct the workflow from raw evidence.

## Coverage expansion model

### Novelty is the allocation and acceptance boundary

Recipe completion and known-route parity are necessary health signals, not the
only goal of a costly discovery run. Before live allocation, the selected recipe
must declare a machine-validated `noveltyFrontier` that ties exact safe actions
to unvisited states, unmodeled host/route families, known-operation health
checks, or checked-in request/response schema and metadata gaps. Normalize
method, canonical path, host, query-key
sets, request/response-shape fingerprints, and interaction state before judging
novelty. Tenant IDs, timestamps, cursors, and ordering changes do not count.
The driver derives checked-in operation/schema baselines and merges each
recipe's explicit `baselineSignals` overlay. Only action-attributed undocumented
candidates, weak-schema fills, or normalized metadata keys absent from both
sources count as new. A revalidated known operation also counts as useful yield
when it fills a declared metadata gap or produces a new health/regression signal.
Reviewers must append accepted runtime keys to the overlay before another
allocation.

The post-run `novelty-assessment.json` reports planned and attempted targets,
new candidate signals, targeted shape/metadata fingerprints, and one of
`productive`, `frontier-incomplete`, `no-target-signal`, or `no-novelty`.
`no-target-signal` means no expected route materialized even though the artifact
set completed; keep the frontier open and repair the deterministic action. Use
an explicit same-origin `reload=<checkpoint>` for a passive bootstrap already
at its canonical URL, and require its load event. Zero new signals after at
least one expected target route materializes is `no-novelty`; it is a
known-route replay and must not be described as discovery success or completeness
unless the plan separately records its health or metadata result. A
healthy no-change result supports saturation only after every frontier item is
exhausted or structurally blocked. Prefer a small targeted detail/interaction
matrix over replaying a broad recipe whose prior pass already produced no
unresolved candidates.

### Known-operation refresh is a separate bounded contract

Freshness, discovery novelty, schema evidence, and usage evidence are four
independent axes. A stale operation may be refreshed without claiming novelty
when `knownOperationRefresh` binds the canonical bundled method/host/routes,
resolved entry URL, exact passive action indexes and state, resolved-variable
digest, policy and evidence inputs, approval expiry, and an immutable exact-Luna
review artifact before browser allocation. Run this path with
`--require-known-refresh`; it never authorizes an API probe or a UI mutation.
Observed POST and other methods may be refresh targets when the portal emits
them passively. A changed tenant/host variable invalidates the approval.
For GraphQL, bind the exact operation name and query kind plus either the
captured persisted-query SHA-256 or literal-query SHA-256. The reviewed
operation-definition digest covers those selectors; a same-name request with a
different query hash does not satisfy the contract, and mutations remain
ineligible.

The terminal known-operation assessment requires action-attributed scoped
traffic and complete required-action accounting. A 401, 403, or 500 may improve
error documentation but does not prove healthy usability. Passive traffic is
`observed` usage; reserve `execution-tested` for a published request/auth
workflow that was itself executed and evidenced. A complete response body is
available for schema evidence only through a sanitized, evidence-ID-bound,
hash-validated sidecar. Truncated previews, oversize or decode-failed bodies,
and incomplete sidecar writes cannot establish complete schema evidence; a
sidecar write failure makes the capture incomplete.
Write a complete sidecar only after the request host and path match the current
spec capture scope. Adjacent traffic may retain bounded metadata or a preview,
but never a complete hydrated body.

Representative states are evidence-backed and optional. Empty, populated,
detail, error, and pagination entries bind an exact action, page, target,
evidence ID, and prerequisite. An observed empty collection can support a useful
empty example, but never a populated item schema. The generated operation
context ledger enumerates every bundled OpenAPI operation, including operations
with no context, and reports category completeness and evidence strength for
workflow, auth headers, audience, prerequisites, request examples, errors, and
pagination. Unknown remains visible; never infer least privilege.
An authored example is `partial` documentation. Checked-in evidence IDs and
digest annotations also remain `partial` until a trusted resolver verifies the
artifact, accepted review, and exact field category. Reserve `execution-tested`
for evidenced execution of the published request and authentication workflow.

Do **not** rely on any single technique to discover the full surface area.

The most effective pattern is a layered pipeline:

1. **Portal traffic crawl**
   - Ground truth for real requests, response shapes, auth requirements, and page context.
2. **DOM and HTML route extraction**
   - Good for nav anchors, hidden menu items, tab links, action links, and page-local routes.
3. **JavaScript bundle mining**
   - Good for hidden endpoints, alternate hosts, route templates, parameter names, enums, and write-capable flows.
4. **Seeded deep-link traversal**
   - Use identifiers captured from traffic to open entity/detail pages directly: device IDs, user IDs, SHA256s, URLs, IPs, case IDs, incident IDs, and similar.
5. **Safe probe queue**
   - Exercise high-confidence read candidates with the authenticated browser context to distinguish live endpoints from dead or parameter-dependent ones.
6. **Active-operation planning and capture**
   - Inventory state-changing flows now; execute them only when checked-in abort
     or reversible-operation evidence support satisfies the assignment ceiling.

### Why not just spider everything blindly?

Blind spidering is useful for **candidate discovery**, but it is not enough on its own:

- many bundle strings are not actually routable without page-specific parameters
- some links point to adjacent products or external hosts
- many useful routes are parameterized and need real IDs from prior traffic
- some POST routes are read-like, but some are true writes
- auth, routing, and tenant context often matter more than the raw path

Treat spidering as a **candidate generator plus prioritization aid**, not as the only validation step.

### Information-gain and saturation contract

The discovery runner exposes an optional deterministic saturation signal on the
run and tenant-safe candidate handoff surfaces. It is disabled unless the
orchestrator passes `--saturation`, preserving existing recipe traversal. A
window is productive when it records a successful transition or new request or
candidate family. A stop recommendation requires at least the configured
minimum number of windows followed by the configured consecutive zero/low-gain
windows, while all safety and completeness gates remain satisfied.

The signal distinguishes `recipe-exhausted`, `healthy-saturation`,
`low-yield-incomplete`, `interaction-failure`, `unknown-health`,
`summary-missing`, `health-mismatch`, `interrupted-capture`, and insufficient
evidence. High-value pending actions, unresolved required failures, unknown
eligibility, scope ambiguity, and inconsistent canonical accounting block a
healthy stop. Partial offline analysis reports unavailable rather than
reconstructing live completeness. Use the recorded window gains and remaining
eligible work for scheduling and reviewer triage; do not infer token or CPU
savings from candidate cardinality alone.

Record cost/yield at each checkpoint and per frontier target: counted actions,
elapsed milliseconds, eligible/absent/ambiguous controls, new request and
candidate families, qualifying novelty signals, bundle analyzed bytes, and
memory/persistent cache hits. Yield rates are cardinality metrics; cost is
non-financial unless an explicit versioned pricing input is supplied.

Run adjacent ownership reconciliation before another capture on the affected
host family. Single-spec matches are suggestions only; an explicit spec and
host-family disposition is required to lift the gate. Keep unrelated portals
schedulable. Static suppression likewise requires evidence: never suppress a
confirmed live API transport from suffix alone, and do not introduce broad
`.ReactView` filtering without a representative reviewed corpus.

### Recommended spidering rules

- same-origin first
- GET first
- dedupe by normalized path
- keep a request budget and bounded concurrency

The authorization action ceiling is one fail-closed limit for all counted
browser actions. Include recipe actions, mandatory seed/bootstrap/navigation,
and expanded replay actions in the categorized plan before browser preflight or
ledger preparation; reject over-budget plans with structured remediation.
- preserve page attribution
- prefer parameters harvested from observed traffic or bundle defaults over empty probes
- queue entity pages separately from nav pages
- never promote write-capable candidates without concrete evidence

### Classify the portal before choosing the next pass

Before scheduling another browser run, put the target surface into one of these buckets:

1. **Diff-first**
  - Use this when the portal already has a broad nav pass or deep interaction baseline.
  - Compare the current spec against `api-records.json`, `page-states.json`, `probe-results.json`, and bundle candidates before opening the browser again.
2. **Full layered crawl**
  - Use this when the current spec is still small, the portal surface is thin, or only one shallow recipe exists.
  - Start with nav and landing coverage, then move to entity/detail replay, interaction-state deltas, bundle mining, and safe probing.
3. **Tenant-blocked or feature-gated**
  - Use this when the page loads but the backend does not wake, or the current tenant lacks objects, permissions, or feature flags.
  - Focus on recording the blocker state, harvesting same-origin links and child targets, and identifying the exact prerequisites for a later pass.
4. **Write-shape follow-up**
  - Use this when the remaining gaps are mostly save, submit, create, or export-start flows.
  - Capture request shape through interception before deciding whether a reversible live write is justified.

The goal is to avoid treating every portal as if it needs the same kind of crawl.

## Deterministic swarm model

### Layer 1 control plane

The portfolio manifest is schema-versioned but derives portal identity, recipe
paths, endpoint host families, operation counts, and coverage metadata from the
checked-in inventory. Its compiler emits a stable plan digest, global live-lifecycle
serialization, offline review parallelism, dependency-safe preconditions, route
budgets, and explicit terminal/next-action semantics. Routing is deterministic:
routine unblocked reads use the cheap route, safety/scope/state-changing or
incomplete work uses Luna/manual, and disabled or missing-precondition work is
blocked by the orchestrator. Worker results are imported only after exact scope,
candidate/evidence cardinality, capability ceilings, digest, and legal-state
validation. Application remains opt-in and report-only is the default. The
model-backed coordinator is Sol at medium reasoning, bounded capture is Luna at
low reasoning, and every model-backed offline review is Luna at `xhigh` or
`max`; legacy `cheap` and `luna` route names describe complexity, not different
review models.

### Layer 2 promotion architecture

`tools/portal-discovery-promotion-planner.mjs` compiles validated grouped handoffs
into a schema-versioned promotion plan. Candidates are mapped to the checked-in
route inventory as exact matches, compatible extensions, conflicts, or novel
surfaces. A worker may accept a subset of a partition for provisional proposals.
The report does not verify approval. Promotion still requires complete accounting,
health checks and a separate coordinator decision. Adjacent,
suppressed, bundle-only, unsafe, ambiguous, incomplete, changed-shape, and schema
conflict cases are rejected, blocked, or routed to Luna/manual.

Traceability is preserved from change group to candidate IDs and evidence IDs.
Groups are split by destination spec and compatible validation surface, with stable
digests, expected files, deterministic validation commands, budgets, and byte or
cardinality measurements. The compiler does not edit specs, create branches, or
open/merge PRs; those actions require an explicit operator boundary.

### Layer 3 feedback loop and accounting

`tools/portal-discovery-retrospective.mjs` consumes only sanitized,
schema-versioned machine summaries and explicit operator annotations. It
preserves source IDs/digests, run and assignment scope, exact candidate and
evidence cardinality, health/saturation, derivative reuse, stage/capture
durations, retries/recovery, escalation, validation, promotion, CI/PR/review,
and merge outcomes. Unavailable is represented as `null`; zero is emitted only
when supplied as a verified zero.

Actual model usage is accepted only from trusted structured telemetry with the
model, assignment digest, provider/source, and token fields. Tokenizer estimates
record tokenizer/version, serialized prompt/context bytes, budgets, shared and
reused context, and confidence separately. Byte proxies and estimates are not
actual usage. Aggregates keep actual and estimated totals separate; cache/reuse
avoided-input, escalation, retry, invalid-result, and per-candidate/change/
merged-result measures are only reported when their inputs support them. Cost
is unavailable without an explicit versioned pricing table.

Improvement proposals cover deterministic failures, process/documentation
mismatches, recipe and analyzer gaps, model disagreement, operational
incidents, schema/ownership ambiguity, CI/workflow gaps, and benchmark
candidates. Support thresholds and critical invariant reason codes determine
`proposed` versus `observe`; one anecdote does not become an authoritative
lesson. Evidence-linked proposals route safety, scope, threshold, and model
disagreement decisions to Luna/manual review and never auto-edit files or open
PRs.

### Layer 4 integrated controller

The final layer is a deterministic, report-first coordinator in
`tools/portal-discovery-controller.mjs`. It accepts an explicit materialized
portfolio plus validated sanitized stage inputs and composes the existing
control-plane, review, promotion, retrospective, benchmark, and saturation
interfaces. It never performs live capture, browser/CDP work, ledger mutation,
spec edits, PR creation, or merge actions by default. Apply/enqueue remains an
explicit boundary through the existing safe interfaces.

The controller state machine includes `planned`, `blocked`, `awaiting-auth`,
`awaiting-capture-lease`, `capture-recommended`, `awaiting-artifacts`,
`offline-ready`, `review-ready`, `promotion-ready`, `awaiting-PR`,
`awaiting-CI`, `awaiting-review`, `merge-ready`, `merged`,
`retrospective-ready`, `saturated-complete`, and `failed`. Invalid transitions,
unknown reason codes, incompatible schemas, digest tampering, privacy leakage,
benchmark drift, incomplete health, unknown saturation, and critical frontier
items fail closed. Identical inputs produce stable execution IDs/digests and
can be resumed without duplicating work.

The sanitized benchmark corpus is synthetic and schema-versioned. Its scorecard
checks scenario IDs/digests, exact cardinalities, route and promotion outcomes,
health/saturation decisions, cache/reuse behavior, and retrospective states.
Its byte, cardinality, assignment, and explicitly configured tokenizer values
are proxies only, not real token, cost, quality, or portal-coverage claims.

The unresolved frontier models unvisited states, eligible controls, failed or
unknown transitions, bundle-only families, missing schemas, adjacent or
unassigned scope, specification evidence gaps, safety/ownership/schema
conflicts, incomplete health, and benchmark regressions. Frontier scheduling is
bounded by action, time, payload, token-estimate, retry, portal, and spec
budgets. Priority is deterministic across evidence gap, information gain,
safety, cost proxy, freshness, dependencies, and saturation. Endpoint/profile capture work remains globally serialized by the live lifecycle
gate across every spec and host; only immutable, non-conflicting offline
reconciliation/review work may be parallelized. Exactly one owner, preflight,
alignment, ledger attempt, capture, finalization, and shutdown lifecycle may be
active. The next live lifecycle waits for terminal owner shutdown, artifact/ledger
accounting, evidence review, qualified spec/Postman PR disposition, and any
critical safety/accounting/privacy/schema defect disposition. Saturated completion is allowed only
when canonical health and saturation gates pass with no unresolved critical
frontier item.

Use four bounded roles instead of asking every worker to understand the entire
research process:

1. **Coordinator**
   - Runs `compile-plan --summary`, then binds its exact assignment ID and
     digest into `--phase plan --worker-packet --json`, assigns one portal and
     checked-in recipe, and
     records a unique artifact directory. This is `gpt-6.1-sol` at medium
     reasoning and owns the final quality gate.
2. **Capture worker**
   - Consumes the plan output's digest-bound `workerPacket` and owns one CDP
     endpoint, page target, and artifact directory for the duration of the run.
     It loads the full bound policy files only on a packet-listed escalation or
     digest mismatch. This is exact `gpt-6-luna` at low reasoning.
3. **Analysis worker**
   - Runs the checked-in `analyze` phase over completed immutable capture
     artifacts and reports the generated handoff; it does not reinterpret raw
     requests when structured outputs are sufficient. Model-backed review uses
     exact Luna at `xhigh` or `max`.
4. **Promotion reviewer**
   - Reviews scope, safety, and evidence before changing a specification. This
     is the only role that turns candidates into repository changes. It uses
     exact Luna at `xhigh` or `max`, followed by the Sol quality gate.

The quality gate is a machine-validated receipt, not a prose convention. It
binds the review assignment and the digest of the Luna worker result, and it
must record exact Sol/medium acceptance before the result is accepted.

Review packets contain only compact immutable evidence hashes, diff hashes,
scope, policy, and requested model/reasoning. Their stable cache key includes
all of those bindings. Reuse is valid only while every binding is unchanged;
the original review assignment ID, digest, model, reasoning, result digest, and
capture provenance remain visible. A current Sol gate may accept that cached
result for the current assignment, but it must record reuse rather than rewrite
the old identity or claim a new worker execution. Any changed evidence, diff,
scope, policy, or model invalidates the entry. Critical safety, accounting,
privacy, or schema defects block reuse; ordinary lessons do not.

On one machine, serialize capture workers because the deterministic driver uses
one operator-owned CDP endpoint and one long-lived portal target. Parallelize
across isolated machines or over completed artifacts, never by sharing a live
page target, browser profile, CDP port, or output directory.
This reduces browser races, duplicate traffic, context consumption, and
different agents reaching different conclusions from the same evidence.

### Cost-aware orchestration policy

### Offline review scheduling

After grouped-handoff validation, build the deterministic review assignment
plan before allocating workers. Validate partition digests, byte counts,
reassembly totals, capture completeness, canonical health, and eligibility.
The plan reports serialized plan bytes, largest worker partition, assignment,
candidate, and evidence-family totals plus route counts. These are deterministic
size/cardinality proxies, not token or quality measurements. `cheap` remains a
legacy complexity label for routine unblocked partitions; it does not select a
different model. Every model-backed offline review uses Luna at `xhigh` or
`max`. Safety, scope/host/spec, adjacent ownership, state-changing, unknown,
incomplete, or digest/reassembly blockers require that review or remain manual/
blocked. Suppressed candidates never become promotion assignments.

An explicit offline opt-in may build a derivative family index from those grouped
handoffs. Family IDs are stable across sanitized runs only when all output-affecting
normalized route/request/response, GraphQL, review, safety, and scope characteristics
match; run-local candidate/evidence IDs remain mapped one-for-one. Compare only
schema-compatible indexes. Reuse is gated by the prior approved outcome, destination
ownership, safety class, complete capture/health, analyzer and schema versions, and
required provenance. Adjacent, ambiguous, changed-shape, incomplete, blocked, corrupt,
or incompatible entries receive deterministic reason codes and a review recommendation.
Persist reusable indexes with an atomic Windows-safe rename and treat malformed entries
as misses or safety blockers. Record deterministic byte and cardinality proxies before
and after compaction, including maximum worker payload and exact preserved references.
Roll out in report-only mode first, then allow a reviewer to act on reusable
recommendations; invalidation is automatic on any family-key or compatibility change.

Use the current role defaults in `tools/portal-discovery-model-policy.mjs` for
new assignments and fail closed when worker output differs from its assigned
plan. Update those defaults as models and task needs change. Retained approvals
record the actual model and reasoning used; metadata and baseline validators
check that attribution without requiring today's defaults. Source hashes,
acceptance decisions, scope, expiry, health and evidence accounting remain the
quality gates. Preserve historical approval bytes and digests when defaults
change, consistent with PR #225's evidence provenance checks.

The current assignment defaults are:

1. **Preflight and queue management: orchestrator**
   - Restores locked dependencies, validates plans and recipes, checks the fork
     remote, verifies authenticated CDP targets, and assigns immutable artifact
     directories before workers start. Use exact `gpt-6.1-sol` at medium reasoning;
     it owns acceptance and the final quality gate.
2. **Deterministic capture and artifact summary: bounded capture worker**
   - Use exact `gpt-6-luna` at low reasoning. Give it only one portal, the
     execution prompt, and its artifact assignment.
3. **Null-output recovery: orchestrator-controlled**
   - Inspect accepted artifacts first. If none exist, retry the compact Luna-low
     assignment once. A second null result returns to Sol for a fresh bounded
     assignment or blocker; Sol does not execute capture. Do not bypass complete-
     capture analysis or incomplete-capture seeded retry, and do not escalate
     merely because the portal produced few candidates.
4. **Evidence, scope, safety, selector, and promotion review**
   - Use exact Luna at `xhigh` by default or `max` when Sol records an unusually
     ambiguous or high-risk review. Sol then checks quality and exact accounting
     without replacing the Luna review artifact.

Keep live capture concurrency at one worker per CDP endpoint. Determine total
supportable concurrency from independently owned resources, not from the number
of available model slots:

```text
live capture workers = min(authenticated CDP endpoints, isolated machines,
                           unique artifact assignments)
offline workers = bounded by immutable artifact sets and review capacity
```

On the common single-machine setup with port `9222`, queue many portal
assignments but serialize their capture workers. Parallelize plan generation,
completed-artifact analysis, scope review, and independent promotion PRs only
when they cannot write the same files.

### Durable orchestration ledger

Track every directory under `specifications` through explicit durable states instead
of relying on chat context. No directory may silently disappear from the queue:

```text
queued -> attempted -> reviewed -> dispositioned
       -> preflight-ready -> capturing -> captured -> analyzed
       -> scope-review -> promotion-pr -> reviewed -> merged
```

Terminal side states are `blocked` and `failed`, each with a documented blocker
code or failure reason and a next action. Store at least the spec ID, recipe, model, artifact directory, timestamps, handoff
counts, reusable lessons, lifecycle accounting, process-improvement disposition,
recommended next action, PR URL, review result, and merge result. A retry creates a new attempt record and
new artifact directory; it does not overwrite history.

Capture leases are owned by one worker and are sized from the configured capture
failsafe plus bounded finalization margin. A worker may renew only while the
attempt is still running and the persisted lease owner matches; stale recovery
therefore reclaims genuinely abandoned owners without allowing another worker to
extend them. Terminal updates release the lease exactly once. If stale recovery
or another worker has already persisted a terminal state, later finalization is
idempotent, preserves the authoritative blocker and provenance, and must not
turn the discovery run into a secondary pipeline-failed transition error.

### Delegation, acceptance, and recovery

The first delegated action switches to the named target worktree, or uses
absolute `git -C <target-worktree>` paths. The worker records and verifies the
expected kickoff SHA against the target's actual SHA and clean/dirty status, then
reports the expected final SHA, actual final SHA, and clean/dirty status. Idle,
completed, or success status is not acceptance: require materialized non-null
assistant output, an explicit cross-session report, an immutable hashed artifact,
or a commit. Every live capture assignment uses exact `gpt-6-luna` at low
reasoning. After null output, retry exactly once with a compact report-first
request; if that retry remains null, return to the Sol orchestrator for a fresh
bounded Luna-low assignment or blocker. Sol does not become the capture worker.
Preserve every materialized failed-worker artifact and record its hash; retain
useful artifacts for recovery, and do not
launch a broad wave until a representative probe materializes output. A no-change
result cannot establish completeness.

### Token-minimizing handoffs

- Give capture workers only `PORTAL_DISCOVERY_AGENT_PROMPT.md`, the portal ID,
  and assignment-specific constraints; do not paste the playbook into their
  prompt.
- Have workers read `discovery-run.json` and `candidate-handoff.json` first.
  A missing expected `summary.json` means the capture command was interrupted;
  raw artifacts remain escalation-only. Offline analysis can preserve candidate
  accounting in that directory, but must report explicit capture completeness and
  health availability fields and recommend completing or retrying capture before
  any promotion review.
- Capture finalization is deadline-bounded. Body draining, script/bundle mining,
  and artifact flushing use `--supervision-timeout-ms`; the complete productive
  child process has a separate `--capture-supervision-timeout-ms` failsafe (15
  minutes by default). A timeout keeps already-written artifacts immutable and
  records the phase/detail in `capture-failure.json`; parent termination records
  `parent-supervision` itself. Either case remains an interrupted capture, must
  not produce canonical interaction health, and must not be retried in place.
- Pass promotion workers only assigned handoff entries and the relevant spec
  family, not the full capture corpus.
- For offline scheduling, pass `--grouped-handoff <directory>` to preserve the
  monolithic handoff while emitting a schema-versioned `manifest.json`, shared
  metadata, and deterministic partitions keyed by destination spec, host
  family, and review class. Assign one worker per manifest partition. Adjacent
  partitions are explicitly blocked for spec/host assignment and are never
  promotion groups. Reassemble candidate IDs exactly once and verify each
  partition digest and byte count before accepting worker output. Model and
  reasoning values are scheduling recommendations, not live ledger mutations;
  byte counts are a deterministic payload proxy, not tokenizer measurements.
- Review diffs and machine-generated counts before reading raw evidence.
- If a worker returns no response, recover from its immutable outputs before
  spending tokens on a second capture.

### Recovery-status semantics

`discovery-run.json` keeps the backward-compatible top-level `status` field as
the status of the current phase. Additive `capture.captureStatus` and
`capture.captureComplete` distinguish phase completion from capture completeness:
`complete`, `interrupted`, `authentication-blocked`,
`corrupted-minimum-artifacts`, and `missing-minimum-artifacts` are deterministic
capture states. `recovery.status: recovered-analysis` means analysis completed
from immutable artifacts; it does not make an interrupted capture complete.

When `interactionHealth` is `null`, `interactionHealthStatus` must state an
explicit `reason` and `source`. Missing or corrupt `summary.json` never permits
reconstructing canonical health from partial action results. Candidate queues and
sanitized handoffs remain available for triage, but their recommended next action
prioritizes capture completion/retry and never claims recipe completion or emits
promotion-shaped guidance solely from partial artifacts. A complete capture may
be analyzed offline and retain the normal evidence-based recommendation.

### PR lifecycle ownership

- Plan one focused PR per eligible destination spec. Resolve manual assignments
  separately before counting them toward expected PRs.
- The orchestrator verifies the PR targets `nathanmcnulty/nodoc` before push or
  merge. Do not push to or open PRs against the official upstream repository or
  another fork.
- Never merge directly from a discovery worker.
- After CI and review, merge only the reviewed commit set. Create a new follow-up
  assignment for recipe repair, adjacent host/spec work, or deferred candidates.
- Serialize current-base synchronization and protected merges. One merge owner at
  a time refreshes the current base, performs the protected merge, and reruns
  exact-head and relevant validation checks; concurrent merge attempts must not
  repeatedly invalidate those checks.
- Rebase or resolve conflicts in the promotion branch, rerun the relevant
  validation, and require another review when the effective diff changes.

### One-spec calibration loop

Use stale specifications as sequential process tests, not a broad capture wave.
Rank candidates by the date of their last material specification change,
frontier validity, authenticated reachability, risk, and expected information
gain. Git history is a scheduling hint only: a generated metadata refresh or
documentation-only edit does not make endpoint evidence fresh.

For each selected spec:

1. snapshot checked-in operations, incomplete metadata, known live-evidence
   dates, recipe/frontier coverage, and prior blockers;
2. run the offline frontier compiler and Luna review; complete one live
   lifecycle only when they approve a deterministic novelty target;
3. classify new operations, known-operation health/regressions, and metadata
   fills separately, then score documentation enrichment for workflow context,
   permissions, variants, pagination, examples, errors, and troubleshooting;
4. complete promotion/PR disposition and the Sol quality gate;
5. record critical safety, accounting, privacy, and schema defects that affect
   later allocations; and
6. repair and validate those critical defects before allocating the next spec.
   Ordinary lessons and optional process improvements enter the retrospective
   without blocking unrelated work.

This produces comparable yield and error data between specs without allowing a
later run to inherit an unreviewed safety or accounting defect.
It also distinguishes `capture-freshness-gap` from API novelty and records
`missing-immutable-state-provenance` when dynamic tenant rows cannot be targeted
without guessing. Neither condition alone authorizes an expensive replay.
However, a known route with a declared missing example, error, pagination, or
operation-context objective is useful yield when the capture produces sanitized
action-attributed evidence. Prefer representative success, empty, populated,
permission-denied, validation-error, feature-disabled, and not-found cases when
they can be reached safely; do not chase every tenant-specific value.

At portfolio closeout, run `npm run validate:spec-evaluations`. Every published
spec must resolve to `satisfied`, `blocked-prerequisite`, or `derived-current`.
Treat `active-frontier` and `needs-frontier` as unfinished work, not as a reason
to spend another browser session without a deterministic information target.

## Recommended workflow

### 1. Review the current repo baseline

- Inspect the existing spec family, README coverage table, `src/data/siteData.ts`, and Postman generation script.
- Identify the current file layout so new endpoints land in coherent sibling YAML files.
- Run the repo validation commands early to understand the baseline:
  - `npm run generate:site-data`
  - `npm run generate:postman`
  - `npm run typecheck`
  - `npm run build`
- When the shell wrapper is noisy or unreliable on long runs, wrap those commands with a stopwatch and redirect output to an artifacts log so you can distinguish a real hang from delayed streaming.

### 2. Attach to the authenticated browser

Preferred flow:

1. Have the operator run `npm run browser:cdp:start -- --profile-key <key>
   --portal-url <url> --browser edge --port 9222`. The owner resolves Edge
   deterministically, launches an independent root, and keeps its dedicated
   profile beneath `%LOCALAPPDATA%\nodoc-cdp`.
2. The owner returns `code: preflight-required`, `lifecycleStatus: owner-ready`,
   and `authenticationStatus: unverified`; it does not inspect or report target
   authentication. Leave exactly one intended portal page open, complete sign-in
   only if the browser UI requires it, then run authenticated preflight.
3. Require owner `status` to be healthy, then run the recipe-gated preflight
   against `http://127.0.0.1:9222`. If the exact feature target is missing but
   the checked-in recipe declares a bootstrap pathname, the controller may
   validate one authenticated bootstrap page, issue one exact-target GET to the
   checked-in first navigation URL, and rerun strict preflight with the same
   target ID. `/json/version` must identify the expected product and
   `/json/list` must remain exactly-one, same-host, and past authentication at
   every gate.

Before this lifecycle, require the portal plan to validate the selected
recipe's target metadata. `pageTarget` is the browser UI contract; top-level
host/path prefixes are network-capture filters. Do not infer one from the
other. Legacy SPA fragments are permitted only as HTTPS, same-origin,
query-free navigation under an explicit clean host/path `pageTarget`, and the
fragment is never a target or capture criterion.

Chrome 136+ ignores remote-debugging switches against its default data
directory unless a nonstandard `--user-data-dir` is supplied, as documented in
the first-party
[Chrome for Developers security announcement](https://developer.chrome.com/blog/remote-debugging-port).
Apply that Chromium restriction to Edge as well: never attach this workflow to
the default or normal user-data root.

Practical notes:

- Use the checked-in `discover:portal` driver. It owns target creation, child-target
  attach, SPA fallback, checkpoints, scoped capture, bundle mining, and candidate
  generation; do not reproduce those steps interactively.
- Do not clone a normal browser profile, call CDP `/json/new` manually, or switch
  to Playwright, browser canvas, or any second browser automation mode after
  attach trouble.
- If the websocket or target attach fails, stop the worker. The operator checks
  owner `status`; only owner `stop` may terminate the exact manifest-owned PID.
  The operator then starts the same stable profile key, verifies both CDP
  endpoints, and gives the worker a new empty artifact directory.
- Treat browser-launch PID handoff as normal but identity-sensitive: the owner
  must persist exactly one long-lived process matching binary, port, dedicated
  profile, and random owner token. If the recorded PID disappears while an
  exact candidate or listener remains, retain the manifest and stop nothing.
  The operator may use explicit owner `rebind` only for exactly one candidate
  that still matches the manifest binary, token, fixed port, dedicated profile,
  and expected CDP product. Never adopt or kill a process by name, port, or
  profile alone.
- Let the checked-in runner use auth and portal headers in memory for same-session
  safe probes. Persisted bodies are token-redacted and persisted headers contain
  metadata rather than raw authorization or cookie values. Other tenant content
  can remain in capture artifacts, so keep them local and share only the
  sanitized `candidate-handoff.json`.
- Do **not** close the user's normal browser. The runner may create and close its
  own investigation target; browser-session recovery remains operator-owned.
- If you still need a scratch `.mjs` experiment, keep it in the artifacts directory and promote only the pieces that generalize back into the checked-in runner.

After the portal's terminal evidence and review disposition are recorded, close
the dedicated lifecycle with the explicit cleanup command:

```powershell
npm run close:portal-discovery -- --artifacts $artifacts `
  --profile-key m365-admin --port 9222 --purge-profile
```

The command accepts only terminal discovery runs, stops the exact owner, checks
for remaining browser processes using the dedicated profile, and deletes only
that validated profile child. It records a sanitized receipt under
`%LOCALAPPDATA%\nodoc-cdp\cleanup-receipts`; immutable artifacts and the shared
derivative bundle cache are preserved. Omit `--purge-profile` to retain the
sign-in state for an authorized repair/retry. Git branch/worktree cleanup stays
with the promotion owner rather than the portal runner.

Deterministic recovery depends on where execution stopped:

- Completed capture, interrupted analysis: run `--phase analyze` against the
  same artifact directory. No browser is required.
- Interrupted capture with checkpoint files: preserve that directory unchanged,
  create a new empty directory, and run `all` with `--seed-artifacts` pointing
  to the prior directory.
- Authentication or CDP recovery: verify the dedicated profile, then use a new
  empty directory. Never append capture traffic to an earlier run.
- Failed required selector or action: emit the structured blocker and escalate
  recipe repair. Do not improvise clicks in the live worker.

### 3. Inventory the navigation surface

- Start from the current portal section and enumerate navigation items before trying to infer endpoints.
- Prefer stable automation attributes over dynamic container IDs.
- Record:
  - page title
  - URL
  - menu item text
  - button text, title, and `aria-label` when the nav is button-driven
  - `data-id`
  - `data-automation-id`
  - href
  - whether an optional expander such as `Show all` was required to reveal deeper items

Rule of thumb:

- Treat IDs like `nav-762` as runtime details.
- Prefer selectors like `a[data-automation-id^="scc-nav-exposure-"]` over hard-coded `div#nav-*`.
- Some admin portals expose left-nav items as buttons with no useful `href`. In those cases, inventory
  the stable button labels first and use exact text/title/ARIA matching rather than fuzzy substring
  matching; otherwise generic labels like "Teams" can accidentally match dashboard copy or unrelated
  shell text.
- Wait for the base nav controls to exist before interacting with optional expanders. If a `Show all`
  button is present, treat it as a secondary reveal step instead of the primary readiness signal.

### 4. Capture live traffic page-by-page

- Visit each navigation item deliberately.
- Capture XHR/fetch requests and responses, not just the rendered UI.
- Record for each API:
  - method
  - full URL
  - normalized path
  - query samples
  - request body samples
  - response content type
  - response body sample
  - page(s) where it was seen
  - action, target, and session attribution
  - response status or transport failure
  - semantic safety classification for every non-GET
  - nearby before/after read evidence IDs, without overstating correlation

Recommended pattern:

- Capture page states and API records separately.
- Write artifacts after each page or interaction checkpoint instead of only at the very end of a crawl phase.
- Keep the browser capture deterministic. The checked-in runner downloads script bodies through the authenticated CDP session and mines them locally without asking an agent to inspect each bundle.
- For broad portal passes, use bounded parallel tabs only if you can still attribute requests back to the originating page.
- If CDP `Page.navigate` stalls on a same-origin SPA hash route, retry that surface in a fresh single tab and fall back to setting `location.href`; do not assume the route itself is invalid just because the first navigation primitive hung.
- If a page exposes a very large set of safe same-origin detail links, split the work into phases:
  nav/list discovery first, then a direct-link or entity replay pass sourced from the recorded page-state
  artifacts. This is often faster and more reliable than serial row-click replay on the live grid.
- The checked-in runner supports this directly with `--seed-artifacts <artifact-dir>` plus `--action replay-seeded-links=<page-selector>` and optional `--seed-page` / `--seed-link-contains` filters.
- Use `--action crawl-links=all` for a bounded same-origin breadth-first pass over links discovered during the current run. The crawler skips sign-out routes, deduplicates URLs and page-state fingerprints, and respects `--seed-link-limit`.
- When the first pass already exposed stable entity IDs in request URLs or same-origin page links, prefer `--action replay-seeded-routes=<group-name>` from a checked-in recipe so detail pages can be revisited without rebuilding the click flow by hand.
- For same-origin admin portals, left-nav coverage is only the floor: open every reachable same-origin route, drill into visible list rows/items so detail blades load, click every visible read-only tab or pivot, and follow safe same-origin content links.
- Canonicalize equivalent routes before queueing them. Portals often expose the same surface through aliases or parallel route trees, and unnormalized queue keys will waste time replaying the same detail page.
- When a list/detail family fans out into many nearly identical row routes, fully exercise one representative detail page first, then treat sibling detail pages as first-paint verification unless they reveal new tabs, links, or request shapes.
- When list/detail drill-ins are button-driven rather than anchor-driven, restore the base page after each visit
  and reacquire the next control by stable label, automation ID, or other deterministic selector instead of
  holding stale DOM handles across navigations.
- For report or dashboard blades, do two passes: initial-load traffic first, then a second pass that changes one safe control at a time.
- During the interaction pass, prefer safe state changes such as filters, date range, grouping, row drill-ins, tabs, sort, paging, and export preflight so each new request can be tied back to the triggering UI state.
- Record a page-state checklist alongside each request set: selected tab, filter chips, date range, business group or release selection, tenant scope, and any report-mode toggles.
- If a report blade uses virtualization, shadow DOM, or a delayed/hidden grid, do not block on the DOM becoming rich. Traffic is the primary evidence; DOM and accessibility snapshots are still useful for control attribution and UI-state labeling.
- If you need to resume a long crawl, seed from previously visited routes plus crawl-phase page states rather than every interaction snapshot; replaying interaction-state links can explode the queue with duplicate detail routes.
- Some entity and detail blades need materially longer settle windows than nav or landing pages. If a page is still stuck on a generic loading state, extend the settle interval before concluding the route is empty or broken; many device, file, and report-detail pivots do not hydrate on the shorter nav timing budget.

#### Exhaustive portal crawl depth

- A portal crawl is **not complete** when it only visits left-nav or landing routes.
- Treat every list surface as a potential feeder into richer entity/detail APIs:
  - open visible object rows where it is safe to do so
  - if row clicks are unreliable, use IDs captured from traffic to open detail routes directly
  - queue same-origin detail blades separately from nav pages
- On each entity/detail page or blade, click every visible read-only tab or pivot before moving on.
- Prefer safe drill-ins such as display-name links, row detail blades, tabs, paging, filters, and same-origin content links over arbitrary action buttons.
- Record which surfaces could **not** be reached because of missing tenant data, permissions, or feature flags so future agents do not mistake those gaps for completed coverage.
- Keep those unreachable labels conservative: generic shell banners, dark-mode notices, or marketing copy are not strong evidence of a feature gate on their own.

Rule of thumb:

- “Exhaustive discovery” means:
  1. enumerate the nav surface
  2. traverse list pages
  3. open representative object/detail pages
  4. exercise visible tabs and safe pivots on those pages
  5. only then decide which APIs are truly part of the portal-specific surface

### 4a. Add a deliberate second-pass interaction matrix

Many portals expose their most useful reads only after the first page paint. After the initial capture, rerun the same feature family with one safe control change per checkpoint:

- tabs and pivots
- first representative row drill-in
- sort and paging changes
- filter chips, scope selectors, and date ranges
- `Show all`, `View details`, and similar read-only expanders
- export preflight or report-setup steps that stop before a real job is launched

Guidelines:

- Keep the changes isolated so each new request can be attributed to one UI state transition.
- Label every checkpoint clearly in `page-states.json` so the request inventory can be explained later.
- If a route repeats with the same method and path but a materially different query or body, preserve the alternate shape instead of treating it as duplicate noise.

### 4b. Treat iframe and child-target blades as first-class surfaces

Several Microsoft admin portals render the real feature surface inside child targets rather than the top-level shell.

- Open the surface from the root shell first, then target the blade content explicitly with iframe-scoped actions such as `click-label-iframe` or `click-contains-iframe` when the runner supports it.
- Capture page states from both the root page and the child target so shell-only readiness is not mistaken for full feature coverage.
- If a route appears visually loaded but no backend family wakes, inspect the attached child targets before concluding that the portal section is idle.
- When future follow-up depends on stable blade routes, prefer seeded replay from prior artifacts over fragile re-clicking through shell chrome.

### 4c. Turn one successful pass into reusable seeded route groups

Do not stop at ad hoc seeded links when a portal exposes stable detail families.

- Promote repeatable entity/detail patterns into checked-in `seedRouteGroups` with explicit `routeTemplates` and `idSources`.
- Seed values can come from `page-states.json`, `raw-requests.json`, `action-results.json`, or `session-snapshots.json` depending on where the IDs first appeared.
- Sample a few routes per normalized family instead of replaying every discovered object.
- Add per-family quotas so high-volume entities do not crowd out lower-frequency but richer surfaces.

This is the fastest way to turn one broad crawl into a repeatable detail-phase recipe.

### 4d. Capture blocked, empty, and dormant states intentionally

A page that looks blocked or empty can still provide useful evidence.

- Record the blocker message, page URL, visible tabs, visible controls, same-origin links, and script URLs even when no backend API family wakes.
- Preserve verified complete empty-array and null-payload bodies as exact response observations; they do not establish populated item types, route health or feature availability.
- Separate “tenant blocked”, “feature gated”, “empty data”, and “UI loaded but backend quiet” in your notes so later agents know what kind of follow-up is actually needed.
- Use blocker-state captures to identify the missing prerequisite: tenant permission, seed object, license, feature flag, or selected workspace.

### 5. Download and mine the loaded JavaScript

- The CDP runner saves script URLs and authenticated response bodies under `bundles/`, then writes `bundle-downloads.json` and parsed `bundle-candidates.json` after every checkpoint.
- Re-run mining offline with `npm run mine:javascript -- --artifacts <artifact-dir> --prefix /api/ --prefix /admin/`.
- Search bundles for:
  - concrete API paths
  - alternate hosts or proxy prefixes
  - query parameter names
  - request body field names
  - enum values
  - write method names
  - feature gates
  - page-specific request factories

What to extract:

- sibling endpoints under the same feature area
- path templates with `{id}` style placeholders
- pagination/sorting/filter parameter names
- likely write surfaces that need careful handling
- route candidates for a later safe-probe queue
- If you have sibling pages in the same feature family, diff their `script-urls.json` sets early so page-specific bundles stand out before you mine generic shell chunks.
- Prioritize unique or near-unique bundles first; these are often where request factories, enum values, hidden sibling routes, and request-body defaults live.
- The static miner uses an AST when possible and falls back to bounded string extraction for malformed or non-standard bundles. It preserves inferred HTTP methods, dynamic `{param}` route templates, absolute host provenance, confidence/provenance metadata, GraphQL operation type/name plus statically present persisted-query hashes, source locations, source-map references, and parse failures. It never executes bundle code.

### 5a. Build a candidate queue

After traffic, DOM extraction, and bundle mining, build a queue of follow-up candidates with fields like:

- candidate path or route
- candidate type: nav route, entity page, API endpoint, external host
- evidence source: traffic, DOM, bundle, probe
- required identifiers or parameters
- safe method to test
- feature family
- confidence score

This makes it much easier to prioritize what to crawl next instead of rediscovering the same leads repeatedly.

The deterministic `discover:portal` `all` and `analyze` phases perform this
normalization and specification diff automatically, then write
`candidate-handoff.json`. Use that sanitized handoff for promotion triage:
confirmed GETs can proceed to human specification review, confirmed non-GET or
ambiguous candidates need safety classification, successful probes retain
their weaker evidence label, and bundle-only candidates require targeted UI
validation. Adjacent confirmed, probed, and bundle-only evidence is retained in
separate scope-review categories with sanitized host-family context. Assign
those entries to the correct specification explicitly before any promotion
review; they never enter the target spec's active candidate queue. Generating
the handoff completes discovery execution; landing supported findings is a
separate review PR.

Treat `candidate-handoff.json` as the canonical candidate-to-spec control
artifact. Do not create a second hand-maintained mapping table from raw bundle
strings. An adjacent candidate is evidence observed during the run that belongs
to another trusted host or specification family; preserve it for explicit scope
assignment, but never promote it into the target spec by proximity alone. If a
candidate lacks a generated evidence category or next action, report a pipeline
gap instead of guessing a confidence or destination.

### 5b. Safe-probe hidden reads

When bundle mining exposes likely read routes that the UI did not call directly:

1. Capture one real request to the same backend family and preserve a sanitized header set:
   - `authorization`
   - `origin`
   - `referer`
   - `accept` / `accept-language`
   - `x-requested-with`
   - relevant `x-ms-*` portal headers
2. Reuse identifiers from live captures instead of inventing them:
   - business group IDs from summary grids
   - release or phase IDs from report summaries
   - tenant-scoped enums already seen in live request/response samples
3. Probe idempotent reads first:
   - summary child routes
   - detail grids
   - distinct-column helpers
   - alternate OData/URS reads
4. Match bundle defaults exactly. Empty strings, `includeHistoricalValue`, plan names, and sort-key maps can matter; a guessed summary sort key produced `422` on a live feature-details route until the bundle default was used.
5. Record the request shape and the outcome for each probe so later spec work can distinguish confirmed routes from stale bundle strings.

For same-origin reads, prefer `--action probe-get=<path-or-url>`. It runs `fetch` inside the authenticated page with credentials included, records a structured outcome such as `confirmed`, `auth-blocked`, or `not-found`, and writes the observation to `probe-results.json`. It never permits a write method.

### 5c. Diff route families, host families, and recipe coverage together

Before widening a crawl, compare three things side by side:

- the checked-in spec hosts and path prefixes
- the observed hosts and normalized candidate families from the latest artifacts
- the current recipe coverage: root clicks, iframe clicks, seeded links, seeded routes, and second-pass interactions

This helps answer the real question:

- Is the gap caused by missing browser coverage?
- Is the gap caused by weak seeded replay or missing IDs?
- Is the gap caused by an unmodeled host family that should become its own spec?
- Or is the gap already narrow enough to solve directly from existing artifacts?

If the answer is “one unresolved family and one thin recipe”, update the recipe before running another broad crawl.

#### Normalized reconciliation before counting

Raw observations and generated counts are not comparable until every operation is
normalized by uppercase method, path template, and canonical alias. Keep the
raw/source reconciliation categories mutually exclusive and record exact counts:

```text
raw observations = emitted + duplicate-shadowed + orphaned + intentional-filtered + alias-observations
emitted = matched + unresolved
```

The first equation reconciles raw/source observations to emitted observations;
the second partitions emitted observations. These ledgers are not additive
across one another and must not double-count. For the separate candidate-review
inventory, use mutually exclusive dispositions:

```text
candidate observations = promoted_or_matched + alias + intentionally_filtered + duplicate_shadowed + orphaned + unresolved
```

`promoted_or_matched` means the normalized canonical key is already promoted or
exactly matches a checked-in specification operation; `unresolved` matches
neither. Alias observations map to one canonical key and count only in `alias`.
Keep separate inspected-surface lists (nav/routes, entity/detail states,
interaction states, child targets, host families) and evidence-partition lists
(confirmed traffic, safe probes, bundle-only leads, suppressed candidates, and
adjacent/scope-review candidates). Missing evidence is unavailable, not zero.
Offline completeness and runtime completeness are separate;
`live-evidence-blocked` is valid. Declaration parity is not specification
completeness.

### 6. Promote discoveries carefully

Confidence ladder:

1. **Confirmed traffic**: observed in live portal traffic
2. **Safe probe**: recovered from bundles and exercised with a safe read
3. **Bundle discovery**: present in code with strong evidence, but not fully exercised

Bundle-only endpoints should say so directly in descriptions.

If a safe probe returns a contextual error like a portal-side `500` without page-specific parameters:

- record that result
- keep the endpoint labeled as bundle-discovered or partially confirmed
- do not overstate supportability

Interpret probe results carefully:

- A complete `200` body that parses to an empty JSON array is an observed empty array; it supplies no populated-item schema. An observed `204` is no-content and supplies no response-body or JSON-schema evidence.
- `400`, `422` and `404` are exact status observations, not standalone proof of route health, incorrect request shape, staleness, feature gating or removal. Preserve exact method/host/path and request context; do not author variants or retries without the applicable safety approval.
- For each target, record any declared expected status set separately from the observed HTTP status, response-body presence, the actual unchanged machine `bodyCapture.state`, and whether an error envelope was inspected. Describe proven no-content only when the observed response establishes it, such as an observed 204; distinguish absent/unavailable body observations, whose schema remains unknown. These presence descriptions do not add or rename runtime capture-state values. If no expectation is declared, mark it unknown; expectations are not observed guarantees. An oversize descriptor has no body sidecar (path/hash are null), supplies no complete-body or schema evidence, and does not relax the fixed capture ceiling. Keep verified error bodies and any retained incomplete-response bytes private; incomplete-body health/schema remains unknown. Apply the same fields to any private worksheet, without adding response values, fingerprints or lengths to public output.

For an operation already in a checked-in specification, record `healthy`,
`erroring`, `not-observed`, `removed-candidate`, or `unavailable`. Use
`removed-candidate` only after authentication and canonical portal health pass,
the exact known state/action is reached, the normalized operation is not replaced
by an alias, and repeat evidence rules out a transient or malformed request. Do
not delete or deprecate an operation automatically; the Luna review and Sol
quality gate must assess the evidence and migration impact.

### 7. Capture every operation with explicit execution state

Passive capture retains every method emitted by normal portal behavior. Treat
every `POST`, `PUT`, `PATCH`, `DELETE`, and GraphQL mutation as state-changing
until concrete evidence classifies it as read-like. Generated request examples
do not change that classification and are not live execution evidence.

Active execution uses an explicit assignment ceiling:

1. `observe-only` is the default. Navigate and capture normal traffic, but do
   not intentionally submit a state-changing control.
2. `abort-only` opens the real UI flow, captures the exact request through a
   checked-in CDP Fetch-domain action, and records that the paused browser
   request was failed instead of continued to the network.
3. `reversible-scalar` is a fallback only when abort capture is insufficient.
   It changes one known object and one low-impact bool, bounded integer, or
   similarly trivial scalar with an exact original value and rollback path.

The runner implements these modes as one exact active operation plan per run.
Create a reviewable authorization record before browser allocation:

```text
npm run approve:portal-operation -- --recipe <recipe> --operation <operation-id> [--var name=value]
npm run discover:portal -- --portal <spec-id> --phase all --artifacts <fresh-dir> --operation-ceiling <mode> --operation-approval-digest <digest>
```

The checked-in plan binds an exact automation ID, target page URL, action index,
method, request URL, and required request-body shape fingerprint. The fingerprint
must come from passive traffic or checked-in bundle evidence. The runtime ceiling and
digest must match the expanded plan. The runner rejects generic text/contains
clicks, unlisted operation hosts, multiple active plans, and missing or stale
digests before the active action.
The live runner waits for attached child targets to finish interception setup,
re-inventories controls, and binds the unique eligible control to one concrete
CDP target/session. It never retries an active click against a second same-URL
target after evaluation failure, and a paused request is exact only when its
emitting target/session equals that binding.

For `abort-only`, CDP Fetch interception is enabled at Request stage on the root
and attached child targets before the click. Ordinary reads continue; unexpected
non-GET and active-looking GET requests fail closed. The exact approved request
is successful only when one uniquely eligible control produces exactly one
paused request and `Fetch.failRequest` is acknowledged. Setup failures, duplicate
requests, unexpected active traffic, CDP errors, and timeouts remain unproven.
On an unproven invoked action the runner navigates the active document to
`about:blank` and attempts to close the exact page target while interception
remains enabled. If containment cannot be acknowledged, interception remains
enabled in containment-only mode until the CDP session terminates. Ordinary
reads may continue, but every later mutation and active-looking GET—including a
late exact mutation—is failed. The runner persists the blocker and stops later
live work.

An `aborted-before-send` receipt applies only to the exact paused network
request. It does not assert that temporary client-side UI state was unchanged;
use the separate checkpoint and transition evidence for that question.

For `reversible-scalar`, bind the action to an approval digest, exact method and
URL, exact target/control, and operation budget. Persist local evidence for:

1. pre-state read request and response;
2. mutation request and response;
3. post-state read request and response;
4. when post-state confirms the test value, rollback request and response; and
5. a final read response proving restoration, or proving the original value
   remained unchanged when rollback was not needed.

Every captured response must succeed. The pre/post reads must expose ETags, and
any apply/rollback pair must carry the matching `If-Match` token. Booleans must
remain typed, and integers must remain inside declared safe-integer bounds. A missing body,
non-2xx response, duplicate request, stale concurrency token, unexpected value,
or failed restoration is unresolved.

Apply and rollback clicks also run inside Fetch Request-stage gates. Each gate
continues one exact approved mutation and fails duplicate or unexpected active
requests before send. The receipt must reconcile the gate accounting with the
Network response evidence and prove the matched request came from the bound CDP
target/session; a setup gap, attribution mismatch, or unmatched allowed request
is unresolved.
The runner writes an unresolved intent before acknowledging the approved
`Fetch.continueRequest`, so a process failure cannot erase knowledge of a
possibly sent operation.
Artifact validation independently rechecks the per-step gates, bound target and
session, successful before/after/rollback evidence, scalar restoration,
ETag/If-Match proof, and exact approved-plan linkage. Never accept a terminal
label or `safeToContinue` counter without those underlying fields.

Use execution states `aborted-before-send`, `sent-no-confirmed-change`,
`committed-and-restored`, and `unresolved-change`. `Network.requestWillBeSent`,
a canceled dialog, an error toast, no response, or an unchanged UI never proves
an abort or successful rollback. Any sent request with failed or unknown post-
state or rollback stops all further mutation work and later live lifecycles;
preserve evidence and give the operator an exact remediation record.

Keep portal-generated writes from normal navigation in a separate passive-side-
effect inventory. They can represent real state changes even though they do not
have an approved-operation receipt. Correlate any naturally emitted pre-read,
write response, and post-read; when the post-read is absent, retain and report
the likely side effect without asserting restoration or active-operation
`unresolved-change`. Start review from `passive-operation-receipts.json`; it is
the compact operation ledger over the body-level evidence in
`raw-requests.json`. Its before/after IDs are temporal context in the same
action/session/target, not proof that they read the changed resource.

The local `mutation-events.json` contains the sanitized detailed receipt.
`summary.json`, `candidate-handoff.json`, `discovery-run.json`, grouped handoff
metadata, and the ledger carry tenant-safe IDs, digests, states, accounting,
unresolved operation IDs, and remediation. Neither terminal completion nor a
healthy saturation stop is valid while `safeToContinue` is false.
The driver validates all receipt states and counts, reconciles
`mutation-events.json` with `summary.json`, recovers mutation state after capture
process failure, and relies on an independent ledger invariant that converts an
unsafe success state to `blocked`. Grouped handoffs hash and validate their
shared active-operation metadata.
Mutation artifacts must also match the current operation ID, ceiling, and
approval digest; stale receipts from another authorized plan fail closed.

Never use this fallback for create/delete, identity or access, credentials,
exports, jobs, bulk actions, shared shell or webshell, retention/destructive
settings, or anything with uncertain scope or rollback. Treat export-start
routes as job starters and capture their shape only through proven abort support;
capture a separate follow-up status poller when it occurs passively.

Exact DELETE requests may be captured under `abort-only`, where they must be
failed before send. They are never eligible for `reversible-scalar`.

### 7a. Inspect monetization surfaces without activating them

Pricing, catalog, eligibility, and Trials pages can reveal useful entitlement,
capacity, provisioning, and API telemetry. Use a checked-in observe-only
inspection recipe that contains only navigate, reload, wait, and capture
actions. List visible activation controls in
`inspectionPolicy.prohibitedControlPatterns`; the policy is both reviewable and
machine-validated.

Do not activate a trial, create paid capacity, purchase, buy, or start a
billable resource from this workflow. A background provisioning-looking call
emitted by page hydration remains passive evidence: record its response and
before/after context, flag a successful unverified side effect, and never infer
completion or rollback from the route name or HTTP status alone.

### 8. Author specs with evidence labels

- Put endpoints in the sibling YAML file that matches the user-visible surface, not just the backend prefix.
- Reuse existing schema components where possible.
- When a shape is only partially known, say so explicitly with descriptions like:
  - `Exact schema pending.`
  - `Bundle-discovered endpoint; direct probing returned a contextual 500 without page-specific parameters.`

For each added endpoint, preserve:

- why the endpoint exists
- what page or workflow uses it
- whether it was live-captured, probed, or bundle-discovered
- If the site route slug should not follow automatic title kebab-casing (for example `m365-admin`
  instead of `m-365-admin`), set `info.x-nodoc-route` in the spec and keep README/site links aligned.

### 9. Regenerate artifacts and validate

After spec changes:

1. `npm run generate:postman`
2. `npm run typecheck`
3. `npm run build`

Canonical operation-count or placeholder-count changes also require
`npm run generate:site-data` before publication. Include only proven generated
`specQuality` or coverage deltas; Postman parity alone is not evidence of a
quality or coverage change. A focused generator stabilization change is not
complete until it has a focused regression test and two consecutive target runs
with byte- and semantic-idempotent output.

Before finishing:

- remove unrelated generated churn
- make sure checked-in Postman collections were not hand-edited
- update README/site metadata counts if the operation count changed
- if only one surface changed, use a targeted Postman regeneration pass (for example `NODOC_COLLECTIONS=purview,purview-portal npm run generate:postman`) before the final full validation sweep so unrelated collections stay stable during iteration
- if you added a brand-new portal family, make sure the diff includes both `specifications/nodoc-{portal}/specification/openapi.yml` and `postman/collections/{portal}.collection.json`; new tracked files are easier to miss than modified ones
- in the change summary or PR, call out the scope decision explicitly: which portal-specific same-origin or `/beta` host families were documented, and which shared shell, support, or telemetry traffic was intentionally excluded
- if confirmed endpoints returned empty collections or null payloads in the current tenant, say so directly so reviewers know those routes are still real portal endpoints and not dead captures

## Data model for research artifacts

For scratch JSON files, capture at least:

```json
{
  "method": "GET",
  "url": "https://security.microsoft.com/apiproxy/mtp/posture/oversight/metrics?...",
  "path": "/apiproxy/mtp/posture/oversight/metrics",
  "querySamples": ["?..."],
  "requestBodySamples": [],
  "responseBodySample": "{...}",
  "requestFingerprint": "sha256...",
  "requestShapeFingerprint": "sha256...",
  "responseShapeFingerprint": "sha256...",
  "seenOnPages": ["exposure-overview"],
  "confidence": "confirmed-traffic"
}
```

Useful companion artifacts:

- `page-states.json`
- `api-records.json`
- `script-urls.json`
- `bundle-downloads.json`
- `bundle-candidates.json`
- `probe-results.json`
- `graph-telemetry.json`
- `graph-research-queue.json`
- `graph-telemetry-assessment.json`
- `candidate-handoff.json`
- `action-results.json`
- `session-snapshots.json`
- per-feature analysis notes

When the filtered `api-records.json` output appears to miss a route family, cross-check
`page-states.json` before assuming the route is absent. The page-state request inventory
often preserves exact methods and path variants (for example, extra segments like
`/radius/api/radius/identities/...`) even when the normalized API export only captured a
subset of those requests or omitted the body shape.

## Process patterns that worked well

### Adjacent candidate triage

Group adjacent candidates by target host family and specification family.
Known static portal content under `/entracopilot/Content/`,
`/Content/Dynamic/`, `/AzureHubs/Content/`, `/iam/Content/`, and `/erm/Content/`
is analyzer noise: it remains in aggregate and suppressed evidence but is
excluded from actionable scope-review queues. This is not a blanket
`/entracopilot` suppression; nearby meaningful routes remain actionable. Split
follow-up PRs by target specification and host family.

### Effective

- Attaching a deterministic runner to the already-authenticated Edge session over CDP
- Splitting the workflow into:
  1. page crawl
  2. bundle download
  3. bundle analysis
  4. safe probing
- Using a general-purpose analysis pass over downloaded bundles to map endpoints to feature files
- Comparing captured paths against the current OpenAPI entrypoint before editing specs

### Less effective

- Hard-coding runtime navigation container IDs, because UI refreshes invalidate
  them and force agents to rediscover selectors.
- Asking an agent to coordinate page crawl, response harvesting, bundle
  downloading, and parsing as separate interactive steps, because it discards
  checkpoints and spends context restating machine-readable evidence.
- Treating bundle-only routes as ready for full spec modeling without either
  traffic or safe probe evidence, because downstream consumers cannot
  distinguish a live route from a stale string.

## Experiment log

### 2026-04-03 — Defender Exposure Management

What worked:

- CDP attach to the signed-in Edge Work profile preserved tenant auth.
- Navigation discovery worked reliably via `data-automation-id` selectors.
- Live crawl of Exposure pages produced confirmed missing endpoints and query/body samples.
- Downloading the bundle list separately from the page crawl avoided capture deadlocks.

What changed during execution:

- The runtime nav container was not the originally targeted `nav-762`; it resolved to a different `nav-*` ID in-session.
- Safe GET probes against many bundle-discovered endpoints returned contextual `500` responses, which is still useful evidence that those routes likely require page-specific parameters or state.

Current takeaways:

- Dynamic selector strategy should be the default.
- Probe failures should be recorded, not discarded.
- Splitting long-running research scripts into smaller single-purpose scripts makes debugging much easier.

### 2026-04-03 — Bundle diffing by page

Idea:

- Compare the loaded script sets between navigation items to identify feature-specific bundles before mining all JavaScript equally.

What was tried:

- Diffed `pageScriptUrls` between the four captured Exposure pages.

What helped:

- `exposure-overview` surfaced unique feature bundles like `xspm-asm/.../graph.js`, `msec-identities/.../main.js`, and `wicd-detection/.../device-page.js`.
- `exposure-secure-scores` isolated the `wicd-secure-score/.../main.js` family immediately.
- `exposure-recommendations` only introduced a small delta (`wicd-tvm/.../threat.js`), which is a useful prioritization hint.
- `exposure-initiatives` had no unique bundles relative to the other captured pages, suggesting it reuses already-loaded posture code.

Current takeaway:

- Bundle-set diffing is worth doing early because it quickly separates page-specific feature chunks from generic shell noise.

### 2026-04-03 — Full Defender left-nav bounded crawl

Idea:

- Use a bounded multi-tab crawl to traverse the entire Defender left navigation instead of working one submenu at a time.

What was tried:

- Inspected the live nav DOM from the signed-in Defender session.
- Found **87** `scc-nav-*` anchor elements already present in the DOM, even though only a small subset was visibly expanded.
- Crawled the same-origin internal nav targets with **3 parallel tabs** while keeping request attribution page-scoped.

Results:

- **86/86** same-origin internal nav items traversed successfully
- **1** item skipped intentionally: `Exchange message trace` because it links to `admin.exchange.microsoft.com`
- **248** same-origin XHR/fetch API records captured
- **692** script URLs captured
- **0** page failures
- **0** request failures

What helped:

- Hidden nav anchors already existed in the DOM, so explicit group expansion was not required for traversal.
- Bounded parallelism was fast without losing page attribution because each worker tab maintained its own request labeling.
- Same-origin scoping prevented the crawl from drifting into adjacent admin portals that happen to be linked from Defender.

Current takeaway:

- For full Defender navigation coverage, a **bounded worker pool (3 tabs was effective here)** is better than a purely sequential crawl.
- Enumerating `scc-nav-*` anchors from the DOM is more reliable than trying to model the visible expand/collapse state of the left nav.

### 2026-04-03 — Deep-link entity page phase

Idea:

- After a left-nav crawl, follow up with a separate pass over high-value entity/detail pages that are not reachable from the nav inventory alone.

What was tried:

- Safely loaded deep-link GET pages for:
  - `threatpolicy`
  - `machines/v2/{id}/overview`
  - `user?...`
  - `file/{sha256}/overview`
  - `url/overview?url=...`
  - `ip/{address}/overview`

Results:

- All 6 target pages loaded successfully in the signed-in tenant.
- They exposed materially different API surfaces from the left-nav crawl:
  - Device page: **36** same-origin API paths
  - User page: **30**
  - File page: **28**
  - URL page: **27**
  - IP page: **21**
  - Threat policies page: **12**

What helped:

- Entity/detail pages surfaced page-specific APIs that do not naturally appear in a nav-only crawl.
- The device, user, file, URL, and IP pages were especially rich and are strong candidates for a dedicated entity-page discovery pass.

Current takeaway:

- Treat **entity/detail pages as a distinct discovery phase** after nav traversal.
- A “full Defender crawl” is not complete if it only covers left-nav routes; deep links can reveal high-value entity APIs, live-response helpers, threat-intel endpoints, and page-specific POST-backed read actions.

### 2026-04-03 — Multi-layer discovery strategy

Idea:

- Combine DOM extraction, bundle mining, entity-page seeding, and safe probing instead of relying on one crawl type.

What was learned:

- Nav crawling exposed broad portal families.
- Deep-link entity pages exposed richer page-specific APIs that nav crawling missed.
- Bundle mining exposed additional candidate endpoints, but many required page-specific parameters or state.

Current takeaway:

- The best practical strategy is:
  1. crawl nav routes
  2. open seeded entity pages
  3. mine JS bundles
  4. build a candidate queue
  5. safe-probe high-confidence reads
  6. intercept writes to capture shapes

- “Scrape HTML and JS and spider outward” is worth doing, but only as one stage in this larger pipeline.

### 2026-04-03 — Entity pivot extraction

Idea:

- Treat each entity/detail page as a graph node and extract additional safe traversal edges from the page itself.

What was tried:

- On representative Defender entity pages, extracted:
  - visible `role="tab"` items
  - same-origin internal links outside the left nav
  - visible buttons, then classified them heuristically as risky or non-risky

Representative results:

- **Device page**: 7 tabs, 4 internal links
- **User page**: 9 tabs, 1 internal link
- **File page**: 7 tabs, 5 internal links
- **URL page**: 6 tabs, 4 internal links
- **IP page**: 4 tabs, 2 internal links
- **Threat policies**: 0 tabs, 3 internal links

What helped:

- Tabs are the cleanest next traversal edge because they are usually read-only context switches within the same entity surface.
- Internal same-origin links exposed pivots like device inventory, related devices, and other entity pages.

What did not generalize well:

- Raw visible-button extraction was too noisy because it includes shell controls, chrome, and action menus.
- Text-only “risky button” filtering is not enough to decide what is safe to click.

Current takeaway:

- A deeper safe crawler should prioritize:
  1. **entity tabs**
  2. **same-origin internal links in the content area**
  3. **explicit allowlisted “View …” style pivots**

- It should **not** click arbitrary buttons by default.

### 2026-04-03 — Depth-limited entity graph crawl

Idea:

- Start from a small set of confirmed deep-link entities and spider outward by tabs first, then content links, while keeping strict same-origin, depth, and page-count limits.

What was tried:

- Seeded the crawler with:
  - `threatpolicy`
  - `machines/v2/{id}/overview`
  - `user?...`
  - `file/{sha256}/overview`
  - `url/overview?url=...`
  - `ip/{address}/overview`
- Used a same-origin crawler that:
  - visited the default page state
  - clicked visible tabs
  - queued same-origin content links outside the left nav
  - excluded arbitrary button clicks
- Run parameters:
  - `maxDepth: 2`
  - `maxPages: 24`

Results:

- **24** pages visited from **6** seeds before hitting the page cap
- **267** same-origin XHR/fetch API records captured
- **134** discovered same-origin links
- **116** queued-but-unvisited links remained
- **24** request failures, dominated by `net::ERR_ABORTED` on timeline/event requests during tab or page transitions
- **215** method+path pairs were new relative to the earlier left-nav crawl
- Highest-yield visited surfaces were:
  - machine overview/timeline pages: **50+** API records each
  - user page: **49**
  - URL, incident, file, and domain pages: roughly **29-33** each
- Highest-yield newly surfaced families included:
  - `mtp/tvm`: **38**
  - `mtp/cloudPivot`: **22**
  - `mtp/mdeTimelineExperience`: **13**
  - `mtp/ndr`: **12**
  - `radius`: **9**
  - `mdi`: **8**

What helped:

- Tabs remained the safest high-signal traversal edge; they unlocked much richer API activity than simply opening the default entity page.
- Timeline, incident, and entity-detail pivots exposed families that the left-nav crawl missed or only sampled lightly.
- A hard page cap kept the first entity graph run bounded while still producing enough signal to tune the crawler.

What did not generalize well:

- The queue skewed heavily toward more machine pages; **72** queued URLs matched `/machines/{id}`, which reduces surface diversity quickly.
- Shared settings pivots like `securitysettings/defender/alert_suppression` were reachable from multiple entity types and produced repeated capture with limited new value.
- End-of-run-only artifact writes made long crawls hard to monitor while they were still in flight.

Current takeaway:

- Keep the crawler **same-origin** and **tabs-first**, but add **per-route-family quotas** so `/machines/{id}` and `/machines/v2/{id}` do not dominate future runs.
- Demote or denylist shared global settings pivots when the goal is breadth across entity surfaces rather than settings-specific research.
- Treat `net::ERR_ABORTED` timeline fetches during transitions as crawl artifacts, not as evidence that the route family is invalid.
- Add incremental checkpoint writes or progress logging to make long entity crawls observable without stopping them.

### 2026-04-03 — Intune Autopatch report blades

Idea:

- Treat sibling report blades as a paired capture + bundle-diff target so live traffic identifies the real host family first, then a second interaction pass exposes better request shapes.

What was tried:

- Captured authenticated initial loads for:
  - `https://intune.microsoft.com/#view/Microsoft_Intune_Enrollment/ReportingMenu/~/windowsQualityUpdatesReactView`
  - `https://intune.microsoft.com/#view/Microsoft_Intune_Enrollment/ReportingMenu/~/windowsFeatureUpdatesReactView`
- Compared the observed API families to separate blade-specific traffic from generic portal/bootstrap calls.

What helped:

- The quality updates blade primarily used `services.autopatch.microsoft.com` report routes under:
  - `/reporting/reports/v2/deviceAccounting/wqu/summary/businessgroups`
  - `/reporting/reports/v2/deviceAccounting/wqu/summaryMetrics`
  - `/reporting/reports/v2/deviceAccounting/wqu/trending`
- The feature updates blade primarily used:
  - `/reporting/reports/v2/windowsFeatureUpdates/summary/releases`
  - `/reporting/reports/v2/windowsFeatureUpdates/summaryMetrics`
  - `/reporting/reports/v2/windowsFeatureUpdates/trending`
  - `/unified-reporting/odata/1.0/WindowsFeatureUpdatesTrending`
- Generic Graph `deviceManagement` requests were usually not the blade-specific
  Autopatch surface, but they are useful adjacent telemetry. Expand `/$batch`,
  compare every normalized operation with the pinned official v1.0/beta
  contracts, use documented calls to enrich workflow and troubleshooting
  context, and retain contract deltas for separate Graph ownership review.
- Apply that collection lane to every portal. Recognize only direct Graph and
  the exact Defender/Purview `/apiproxy/msgraph` and M365 Admin `/fd/msgraph`
  transports; keep Azure Resource Graph, GraphQL, Security Copilot graph-shaped
  names, and token-audience strings out of Microsoft Graph classification.
- Promote only canonical member operations admitted by `validate:graph-research`;
  proxy routes remain documented under the portal that owns the transport.
- Sibling report blades are good script-diff targets because the shared shell code cancels out quickly and the unique feature chunks become clear mining candidates.
- Initial page load surfaced only baseline summary/trending families; deeper safe interactions are needed to reveal richer POST body shapes, sibling routes, and parameter defaults.
- Safe probes were necessary after bundle mining: they confirmed hidden read routes like `wqu/summary/deploymentgroups`, `windowsFeatureUpdates/completion/releases`, `windowsFeatureUpdates/summary/phases`, details grids, distinct-column helpers, and alternate `WindowsFeatureUpdates*` URS resources.
- Safe probes also filtered out stale bundle strings: `POST /reporting/reports/v2/deviceAccounting/wqu/completion/businessgroups` returned `404` with both slash variants and should not be treated as a confirmed live route without newer evidence.
- Reusing the header set from one live report request was enough to safely confirm several hidden sibling reads without reopening the full UI each time.
- Empty-array probe responses were still useful because they confirmed the real response envelopes for details and distinct-column helpers.
- `POST /reporting/reports/v2/windowsFeatureUpdates/details` returned `422` when probed with a guessed summary sort key; the bundle-default empty `sortKey` and the bundle's field map were accepted.
- Feature update bundles exposed an alternate URS/OData surface behind a feature gate, so both the POST report family and `WindowsFeatureUpdates*` OData reads need to be modeled separately when they appear.

Current takeaway:

- Attach over CDP to the dedicated persistent owner profile and keep that
  independent browser root open; use artifact-scoped scratch scripts and raw
  captures.
- For report blades, capture first paint and then a second pass with one safe interaction at a time: filters, date range changes, grouping, row drill-ins, tab switches, sorting, paging, and export-preflight actions.
- Label every captured request with the exact UI state that triggered it so later safe probes and spec descriptions can explain when each route appears.
- After traffic capture, diff the page-specific script sets between sibling blades and mine only the unique bundles for hidden sibling routes, default query/body fields, enum values, and request-factory defaults.
- Treat bundle-recovered report routes as a probe queue, not as confirmed coverage. Hidden siblings can be real and probeable, but stale strings also exist and need to be pruned with token-backed reads before they reach the spec.
- Before another browser run, diff the normalized captured families against existing specs plus `api-records.json` and `page-states.json` so follow-up crawling only targets unresolved gaps.

Idea:

- Before launching another broad crawl, diff the already-documented routes against the
  confirmed request inventory and only chase the remaining high-confidence families.

What was tried:

- Normalized current documented Defender routes against the captured request inventories by:
  - removing the `/apiproxy` prefix
  - trimming trailing slashes
  - collapsing literal IDs into parameterized route shapes
- Cross-checked both `api-records.json` and `page-states.json` instead of trusting only one artifact.
- Extracted request and response samples only for the remaining route families instead of
  re-reading the entire corpus.

What helped:

- This quickly separated real remaining families from false positives caused by literal IDs
  and already-modeled parameterized routes.
- `page-states.json` caught exact tails that the normalized API export could miss, such as
  trailing-slash variants and smaller helper routes.
- When diffing live captures against checked-in OpenAPI YAML, prefer a real parser or a
  line-based path-key extraction that tolerates quoted YAML keys. Naive regexes can miss
  routes with quoted paths or OData-style parameter syntax.
- Targeted family diffs were enough to close the remaining high-signal gaps for policy
  inventory, AI inventory, unified connectors, SIAM helpers, and ISPM report routes
  without another expensive full crawl.

Current takeaway:

- After a broad nav + entity crawl, run `discover:portal` with `all` or `analyze`
  before starting another browser run. Candidate generation performs the
  **normalized family diff** as part of that phase; it is not a separate
  post-run command.
- Only launch another crawl when the remaining gaps are still broad or ambiguous; if the
  tail is already concentrated into a few confirmed families, extract exact shapes directly
  from the existing artifacts first.
- If the remaining tail collapses into one large feature family, prefer a focused active
  pass on the implicated pages before relying on passive recorder captures alone. Passive
  gathering is useful for ambient confirmation, but it is weaker for dormant detail routes,
  deliberate row/tab drill-ins, and exact UI-state attribution.

### 2026-04-03 — Purview portal split and generation hygiene

Idea:

- Treat the Purview same-origin portal root separately from the shared proxy layer and tighten the generation loop so validation is easier to trust.

What was tried:

- Captured both `https://purview.microsoft.com/api/*` and `https://purview.microsoft.com/apiproxy/*` traffic during the same signed-in crawl.
- Split the new same-origin `/api/*` endpoints into a dedicated `Purview Portal` spec instead of folding them into the existing proxy-focused Purview spec.
- Benchmarked collection generation with stopwatch-wrapped commands and artifact logs rather than relying on interactive shell streaming alone.
- Updated the Postman generator to support targeted runs and to preserve checked-in collection metadata so unrelated collections do not churn on every regeneration.

What helped:

- Modeling `/api/*` and `/apiproxy/*` as separate surfaces matched the real portal architecture and avoided awkward path-prefix collisions.
- Stopwatch + log-file execution made it obvious that healthy generation was finishing in minutes, while shell wrappers could still look hung or replay stale output.
- Targeted collection generation was faster for iteration and kept random Postman IDs and synthetic examples from dirtying unrelated files.
- Giving sibling specs from the same portal a shared `info.x-nodoc-category` kept the Scalar navbar grouped under one parent instead of creating duplicate top-level entries.
- Model alternate operator views as sibling specs when the portal origin,
  tenant scope, routing context, or response envelope materially differs. The
  Defender MTO view owns `/mtoapi/` wrappers, while Defender XDR owns native
  routes; shared semantics are linked rather than copied. Give both specs the
  `Defender` category so the site presents one Defender header with distinct
  Defender XDR and Defender XDR (MTO) entries.
- Long-lived shell and dashboard requests can keep an authenticated portal
  above the generic network-idle threshold. Prefer preflight/mandatory
  navigation followed by explicit wait and capture checkpoints; a redundant
  required navigation can falsely fail even when the redirected feature page
  loaded and useful traffic was captured.

Current takeaway:

- Treat same-origin portal routes and proxy routes as separate spec candidates when both exist in one product.
- For build and generation benchmarking, trust logged elapsed time over interactive shell behavior.
- Prefer targeted regeneration while iterating, then run the full validation set before merging.
- When one portal is split into multiple specs, set the same `x-nodoc-category` on each sibling spec so they stay grouped under a single navbar parent.

## Ideas backlog

Add new ideas here before trying them, then move the result into the experiment log.

### 2026-08-29 — Latest-assignment portfolio status

- The prior status projection selected the first ledger assignment for each spec,
  which could leave an older blocker visible after a newer retry.
- Status now selects the newest assignment deterministically and exposes capture
  completeness, capture status, and blocker code independently.
- Treat assignment completion as lifecycle accounting only; evidence readiness
  still requires a complete immutable capture and the normal artifact gates.

- Extract request factory defaults from bundles so probes can include the same query params the UI would send.
- Evaluate a separately authorized and tested synthetic client-response mode;
  current abort support fails the backend request and does not call
  `Fetch.fulfillRequest`.
- Record a feature-to-bundle index so future runs can skip generic shell bundles and focus on feature chunks first.
- Add a repeatable checklist for page-specific state, such as selected tab, filters, and tenant scope, before probing.
- Extend the bounded same-origin link crawler with safe semantic button traversal and route-family quotas.
- Add per-route-family quotas and sampling so the entity queue does not get overwhelmed by repeated machine-page pivots.
- Add a denylist or lower priority for shared settings routes that are reachable from many entities but rarely add new API families.
- Add reusable interaction-matrix templates for report blades, list/detail portals, and settings-heavy portals so shallow recipes can be expanded consistently.
- Add a route-family diversity report that highlights when one entity type or path family is dominating the crawl and suppressing breadth.
- Add a machine-generated shard manifest that assigns non-overlapping recipe or
  route families, seed artifacts, budgets, and output directories to workers.
- Extend CDP preflight output with sanitized page-target health so operators can
  distinguish an unavailable listener, wrong profile, sign-in target, and stale
  dedicated session without inspecting raw browser state.
- Record requested recipe, selected recipe, recipe source, and required-action
  failures in the run manifest so swarm coordinators can reject recipe drift
  mechanically.

## PR-ready checklist

- Specs updated with clear evidence labels
- New endpoints placed in coherent sibling files
- New spec and collection files included when a portal was split or added, especially `specifications/nodoc-{portal}/specification/openapi.yml` and `postman/collections/{portal}.collection.json`
- Checked-in Postman collections regenerated
- README/site metadata updated when counts or highlights changed
- If a new or renamed spec should use a cleaner site slug, `info.x-nodoc-route`, homepage links, and README browse links were updated together
- Single-spec nav categories render as direct links rather than one-item dropdowns
- Tenant-specific examples, domains, and email addresses sanitized to neutral placeholders such as `contoso` before merge
- Validation commands completed
- Unrelated churn removed
- PR summary explains the scope decision clearly, including which portal-specific host/path family is documented and which shared shell, support, auth, or telemetry traffic was intentionally excluded
- PR summary calls out confirmed tenant-specific empty or null responses so reviewers do not mistake them for dead endpoints
- Known-operation regressions and `removed-candidate` findings are evidence-linked and are not silently deleted or deprecated
- Every active-operation attempt has a terminal execution state, and no unresolved real change remains hidden from operator remediation
- Follow-up opportunities recorded, especially risky writes, hidden hosts, feature-gated surfaces, and any largest remaining unmatched families intentionally deferred
