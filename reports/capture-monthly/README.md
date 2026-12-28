# Monthly private-capture aggregates

These reports are distinct from `reports/monthly` (offline authored-source
triage, including the November Luna pilot). `YYYY-MM.json` is an allowlisted
aggregate projection from restored private archives, not raw capture evidence
or a renewed coverage assessment. `npm run generate:monthly-results` validates
every report before generating the website's `/monthly` page.

## Offline comparison

For older captures, follow the [archive migration steps](../implementation-tracker.md#archive-migration).
[Finding A](../architecture-review.md#finding-a) explains how the original tools could
misattribute runs or select the wrong evidence.

Run on the private operator host. Replace the example paths below with
private input and output locations outside any repository.

```powershell
node tools\monthly-capture-results.mjs --current C:\private\current --month 2027-01 --previous C:\private\previous --previous-month 2026-12 --output C:\private\monthly-review
```

Each root contains `<portfolio-entry-id>\capture\` with `discovery-run.json`,
`api-records.json`, `action-results.json`, and optionally `graph-telemetry.json`.
The checked-in monthly portfolio supplies the public spec IDs. In **each** root,
every present `discovery-run.json` must have a matching `brief.specId` and a valid
UTC `startedAt` timestamp (for example, `2026-12-31T23:59:59.999Z`) in that
root's requested month. Missing, malformed or conflicting metadata stops the
comparison before either report is written. Leave legacy archives without these
fields out of the comparison roots. Never infer identity from a folder name.

An absent current run leaves the portal `not-assessed`. An incomplete current
run remains `partial`. Only complete captures in consecutive months are compared.
If either run is absent or incomplete, all delta counts remain null.

The command reserves output files exclusively and never rewrites an existing
report. Retain `drift.private.json` privately. Review **only** `public-results.json`
for publication as `reports/capture-monthly/YYYY-MM.json`, then regenerate site
data and open a PR. No automatic archive upload or publication is wired into the
capture job. The normal PR review is the public aggregate publication gate.
December 2026 (`2026-12.json`) is the first published report. It provides a
baseline for all 19 restored archives. No November private archive was available,
so every delta is null and recipe repair flags reflect only failed steps.
The November authored-source triage report is not a private-capture
comparison baseline. January 2027 is the first month eligible for drift deltas.

Restoring a portfolio archive requires the staged portfolio digest that the
entry actually ran under (the rotation can span redeploys). Try each staged
`plans/` digest. Restore verifies the binding, so mismatches fail safely.

## Interpretation and limitations

- Observed counts unique operation families, including error observations.
  Public spec method/server/path templates take precedence. Unmatched routes
  use the existing crawler's normalization. Query variants are not separate
  operations. Unrecognized identifier formats and spec-template revisions can
  affect matching. Compare against the same source revision when possible.
- Validated counts successful HTTP observations with complete response shape
  evidence (or 204), excluding explicit response error signatures. It is not
  complete contract validation or proof of semantic correctness.
- Changed compares sets of status/media/request/response shape fingerprints
  from successful complete-shape observations, not body values. Error-only or
  unavailable shapes are unknown, not shape changes. These signals can also
  reflect sampling, features, licensing, or empty arrays, not API breakage.
- Not reobserved is a coverage-loss signal, **never proof of removal**. Failed
  actions, missing selectors, changed shapes, or lost operations flag a recipe
  for investigation. New failures require a matching previously successful
  action (index, type, scope and value). A newly added failing step is included
  in failed steps, not called a regression.
- Undocumented Graph uses the existing telemetry's
  `measurements.undocumentedCandidateCount`. Missing telemetry stays null.
  It does not duplicate Graph detection, and candidates are not confirmed
  undocumented APIs. Portal totals are not globally deduplicated.
- Raw bodies, routes, fingerprints, selectors, action text, account/tenant
  identifiers, schemas, archive locations and private receipts are forbidden
  in public results. The validator rejects unknown fields recursively through
  the fixed report/portal shape and permits only catalogued spec IDs, enums,
  booleans, months and nonnegative counts.

## Archive-backed Luna source proposals

`tools/monthly-archive-proposals.mjs` reuses the bounded monthly Luna selector
and the existing refresh YAML proposal engine. It does not ask a model to
invent contracts. Run the offline `refresh:portfolio` analysis on the same
unchanged current capture directories used for comparison. Keep verified
analysis files outside the archives. Each complete current portal in
`drift.private.json` carries the full refresh `inputDigest` of all retained
files, including sidecars. This binding stays private.

For older drift with added or changed operations and no binding, repeat the
offline comparison above from the original archives in a fresh output directory
and regenerate the refresh analyses with the current tools. Never fill in a
digest by hand. Baseline-only drift with no additions or changes remains usable.

Only a complete analysis matching the portal and full digest can supply a
candidate. Other runs in the same month are ignored. A missing match yields
no candidate for that portal. Duplicate portal rows, conflicting analyses for
one capture, or multiple enrichments for one operation and reason stop review.
Reconcile the evidence privately before retrying. Keep the originals intact.

Prepare a private configuration using the following format.

```json
{
  "month": "2027-01",
  "sourceRevision": "<full checked-out commit SHA>",
  "driftPath": "C:\\private\\monthly-review\\drift.private.json",
  "analysisPaths": ["C:\\private\\refresh-cache\\<analysis>.json"],
  "outputDirectory": "C:\\private\\monthly-proposals"
}
```

Run `node tools\monthly-archive-proposals.mjs --input C:\private\proposal-input.json`.
This defaults to **no model call**. Only after cost/private accounting approval,
explicitly add `--reviewer copilot` to call `gpt-6-luna` through the existing
isolated, tool-denied runner with a 32 KB prompt limit, three-selection cap,
30-credit attempt ceiling, timeout and private usage receipt. Credits are not
USD. A ceiling is not a promised price. Back up usage receipts using the existing
private accounting storage workflow before proceeding.

Luna sees only public spec references, authored gaps and candidate IDs for
new/changed observed operations. Response schemas, values and new private paths
never enter the prompt. The model selects eligible response-schema or synthetic
example additions. The deterministic engine creates actual YAML source drafts,
not model-authored claims of required fields, roles or endpoint deletion.
Only one public-source candidate per spec is considered by the reused selector.
Zero candidates or selections are valid, including in a baseline-only month.
For December 2026 the drift evidence has no `added`/`changed` operations
(no baseline), so the archive-derived packet is empty by construction and no
Luna call or proposal PR applies. January 2027 is the first eligible month.

Drafts and manifests stay private until independent evidence/privacy review.
Use the existing `review:source` prepare/accept/apply gates and
`refresh:eligibility`, run normal spec/site checks on the applied diff, then
commit that reviewed diff on a dedicated branch and open a **draft PR** with
`gh pr create --draft`. Use the dated format in `reports/pilots` for a public
receipt covering public references, configuration, limitations, actual outcome and
known/unknown accounting. Never attach manifests, usage receipts or archive
files to a public PR.

New private routes require manual ownership and privacy review
before the existing `new-operation` draft path. Changed existing schemas require
contract reconciliation instead of automatic overwrite. This command does not
publish PRs or bypass those gates. Unattended monthly model execution/publication
is not enabled by this implementation.
