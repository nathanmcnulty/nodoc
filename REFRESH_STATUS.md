# Portfolio refresh results

## Approval renewal audit (2026-12-04)

This offline audit does not change the historical capture snapshot below.
All 55 recipes declaring `knownOperationRefresh` reference expired approvals.
No approval dates, source evidence, hashes or review decisions were rewritten;
no browser capture or Azure change was performed.

The sanctioned gates are documented in the runbook's known-operation refresh
contract and source-review workflow. Review the current exact recipe, resolved
bindings and retained evidence; obtain actual independent acceptance and the
separate coordinator gate before materializing a new approval. Rebind the
expiry, refresh/execution/variable digests, source artifact hash and recipe's
approval digest together. Static hash validation is not review or live authority.
Reuse complete retained evidence where eligible, preserving its original date.

All filenames below are relative to `tools/capture-recipes/`; each recipe's
`knownOperationRefresh.approvalArtifact` identifies its exact approval.

**36 legacy execution bindings:** these approvals lack `executionDigest`, so
even a future expiry would not make them runnable. Their approval sources are
pending independent review; several additionally identify themselves as
proposals/validation fixtures. Renewal requires current full-execution binding,
evidence review and the separate coordinator/source-review gates, not just
replacement dates. They all expired on 2026-10-31.

```text
defender-mto-gap-remediation-20261030.json
defender-mto-known-refresh-20261029.json
defender-xdr-gap-remediation-20261030-neutral-retry.json
defender-xdr-gap-remediation-20261030.json
defender-xdr-known-refresh-20261029.json
entra-b2c-gap-remediation-20261030.json
entra-b2c-known-refresh-20261029.json
entra-idgov-gap-remediation-20261030.json
entra-idgov-known-refresh-20261029.json
entra-iga-known-refresh-20261029.json
entra-pim-known-refresh-20261029.json
exchange-beta-known-refresh-20261029.json
ibiza-iam-known-refresh-20261029.json
intune-autopatch-known-refresh-20261029.json
intune-portal-known-refresh-20261029.json
m365-admin-gap-remediation-20261030.json
m365-admin-teams-concierge-body-20261030.json
m365-apps-config-known-refresh-20261029.json
m365-apps-inventory-known-refresh-20261029.json
m365-apps-inventory-office-settings-devices-20261030.json
m365-apps-services-inventory-agreementdata-20261030.json
m365-apps-services-known-refresh-20261029.json
power-platform-gap-remediation-20261030.json
power-platform-known-refresh-20261029.json
purview-gap-remediation-20261030-neutral-retry.json
purview-gap-remediation-20261030.json
purview-home-body-enrichment-20261030.json
purview-known-refresh-20261029.json
purview-label-body-enrichment-20261030.json
purview-portal-gap-remediation-20261030.json
purview-portal-known-refresh-20261029.json
security-copilot-known-refresh-20261029.json
sharepoint-script-sources-known-refresh.json
teams-gap-remediation-20261030.json
teams-known-refresh-20261029.json
viva-engage-tenant-config-known-refresh.json
```

**15 bound proposals/fixtures:** `executionDigest` exists but
`liveAuthorized: false` explicitly denies live execution. Their source records
require actual independent review and canonical/root registration or separate
live authority. All expired between 2026-10-31 and 2026-11-06. Do not convert a
fixture or proposal to authority by updating expiry alone.

```text
entra-iga-idgov-guestbilling-error-body-20261031.json
entra-iga-idgov-guestbilling-error-body-remaining-five-20261031.json
graph-research-intune-advancedhub-flightstatus-20261031.json
graph-research-intune-advancedhub-flightstatus-remaining-five-20261031.json
purview-dlp-sit-remaining-three-20261105.json
purview-home-announcements-remaining-three-20261105.json
purview-home-irm-body-scope-repair-20261031.json
purview-home-response-diagnostic-20261031.json
security-copilot-purview-loki-overview-20261105.json
security-copilot-purview-loki-overview-import-20261105.json
security-copilot-purview-loki-overview-import-home-entry-20261105.json
security-copilot-purview-loki-remaining-three-20261105.json
security-copilot-purview-loki-shared-client-20261031.json
security-copilot-purview-loki-shared-client-remaining-five-20261031.json
security-copilot-viva-yammer-clients-20261030.json
```

**Four remaining bound approvals:**

| Recipe | Expired (UTC) | Renewal blocker |
| --- | --- | --- |
| `m365-admin-known-refresh-20261029.json` | 2026-12-03T08:00:00Z | The prior owner-authorized live refresh has expired. Obtain new review and owner/coordinator authority for the current recipe and evidence; the November authorization is not perpetual. |
| `m365-admin-shell-loop-20261106.json` | 2026-11-07T06:00:00Z | Source status is pending actual independent review. Its `freshObjective` explicitly needs new bounded passive capture to establish current-session authentication and current-date shape/error drift, unavailable from retained October evidence. New review/live authority must precede that capture. |
| `purview-proxy-loop-20261106.json` | 2026-11-07T06:00:00Z | Source status is pending actual independent review. Its `freshObjective` explicitly needs new bounded Home navigation/reload evidence of current proxy response shape and authentication drift, unavailable from retained early-November evidence. New review/live authority must precede that capture. |
| `sharepoint-csp-loop-20261106.json` | 2026-11-07T06:00:00Z | `materialized: false`; retained planning projection is not issued authority. Resolve privately observed tenant bindings and complete materialization, independent review and coordinator gates. |

The two explicit `freshObjective` cases above cannot be satisfied by this
no-live-capture task. For the other 53, missing review/materialization is already
a blocker; whether additional capture is necessary must be decided from exact
retained evidence and the proposed objective, not inferred from expiry alone.

Snapshot: 2026-11-06T23:33:07.357Z, starting from main after #226 (`db6c17f`). All 22 specifications and 2,027 operations were inventoried, with 122 distinct recipes and 128 spec assignments. This is an operation-level assessment; every whole-spec freshness claim remains unknown.

The inputs contain 23 retained complete captures and five fresh captures across M365 Admin, Purview's Graph proxy and SharePoint's tenant-host surface. All five used existing cached browser sessions. There was no agent-initiated portal write, API replay, new consent, permission change or tenant switch. Cached access does not certify the selected tenant, minimum roles, standalone API authentication or upstream cache freshness. All owned capture browsers are stopped; profiles and raw evidence remain private.

Of 31 attempt inputs, 28 complete captures were analyzed. Three historical gaps remain explicit: two missing initial capture directories and the first Purview Portal attempt without a summary. Later captures remain independently usable. Microsoft Graph Research has no dedicated capture in this campaign; adjacent observations do not replace that gap.

The final repeat reused 28 analyses and computed 0; inventory and refresh-report bytes were identical across the two final passes. Reuse revalidated exact input and analyzer bindings. Retained observation dates were preserved. Earlier recomputation after code changes was intentional cache invalidation, not a new collection.

## Known-operation inventory

Observed means an exact, attributed observation from a complete capture within the configured 30-day window. 245 operations meet that definition; 1782 were not observed, 12 have a latest observed error, and 184 have a verified complete body. Schema/example gaps are authored-model diagnostics, not confirmed runtime defects. The 325 checked-in capture annotations remain historical unless resolved against private evidence. An absent route or HTTP 404 never establishes removal.

| Specification | Operations | Observed | Not observed | Latest error | Schema gaps | Example gaps | Public evidence files |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Defender XDR | 585 | 7 | 578 | 2 | 451 | 585 | 3 |
| Defender XDR (MTO) | 19 | 3 | 16 | 0 | 19 | 14 | 1 |
| Entra B2C | 7 | 2 | 5 | 1 | 4 | 5 | 0 |
| Entra IAM | 286 | 1 | 285 | 0 | 286 | 265 | 0 |
| Entra IDGov | 17 | 0 | 17 | 0 | 15 | 7 | 0 |
| Entra IGA | 13 | 3 | 10 | 1 | 12 | 6 | 0 |
| Entra PIM | 16 | 2 | 14 | 0 | 14 | 7 | 0 |
| Exchange | 62 | 16 | 46 | 0 | 62 | 57 | 0 |
| Intune Autopatch | 53 | 3 | 50 | 0 | 53 | 52 | 0 |
| Intune Portal | 5 | 4 | 1 | 0 | 5 | 3 | 0 |
| M365 Admin | 320 | 48 | 272 | 3 | 269 | 320 | 2 |
| M365 Apps Config | 24 | 6 | 18 | 0 | 11 | 18 | 0 |
| M365 Apps Inventory | 27 | 7 | 20 | 0 | 19 | 25 | 0 |
| M365 Apps Services | 9 | 8 | 1 | 0 | 1 | 7 | 0 |
| Microsoft Graph Research | 2 | 1 | 1 | 0 | 2 | 0 | 2 |
| Power Platform | 248 | 11 | 237 | 0 | 244 | 21 | 0 |
| Purview | 136 | 71 | 65 | 4 | 107 | 136 | 2 |
| Purview Portal | 8 | 6 | 2 | 0 | 8 | 6 | 0 |
| Security Copilot | 42 | 19 | 23 | 1 | 34 | 39 | 1 |
| SharePoint | 43 | 7 | 36 | 0 | 43 | 41 | 0 |
| Teams | 100 | 15 | 85 | 0 | 100 | 92 | 0 |
| Viva Engage | 5 | 5 | 0 | 0 | 5 | 1 | 0 |

## Fresh capture results

Authored discovery leads favor normalized-family diffs for Defender XDR, Entra
IAM, Exchange, M365 Admin, Power Platform, Purview, Security Copilot and Teams;
an MTO-view diff for Defender MTO; and cross-portal contract-delta corroboration
for Graph Research. The other portal specs retain layered-crawl leads, except
Viva Engage's external-network write follow-up, which remains outside this
read-only campaign. These are review leads, not authority to repeat satisfied
frontiers or collect without a missing-state objective.

At least one recipe in every spec has an expired/invalid approval; this aggregate
flag does not invalidate a separate current binding. Reviewed prerequisites
also remain blocked in Defender XDR/MTO, Entra IGA, Graph Research, Purview and
Security Copilot. Defender MTO additionally retains an unexecuted capture
prerequisite despite usable later remediation evidence. The machine inventory
keeps each recipe's exact binding and reopen requirement separately.

| Surface | Fresh captures | Exact operations per capture | Result and limitation |
| --- | ---: | --- | --- |
| M365 Admin shell | 3 | 4 each | Healthy primary preference GET. Two direct-driver observations retain incomplete controller identity. A separate managed run passed file-backed plan, packet, worker, claim, ledger and full-action validation. |
| Purview Graph proxy | 1 | 23 | Healthy primary service-announcement GET through the portal proxy; no standalone Graph-authentication claim. Legacy controller identity remains held. |
| SharePoint CSP | 1 | 12 | Healthy primary configuration GET; no settings write or enforcement test. Legacy controller identity remains held. |

The first two M365 captures used distinct capture inputs and preserved operation-health, inferred types and synthetic projections. Raw scalar equality and backend freshness were not established. Later managed success does not retrofit the four earlier identity gaps. Ambiguous shared-owner M365 records and unattributed SharePoint records are excluded from recipe-specific claims.

One capture feeds discovery, known-operation verification and private enrichment. Across all complete inputs, 487 enrichment observations consolidate into 384 review groups; 7 new-GET draft observations remain candidates. The fresh captures add no accepted new endpoint or source change: contract-unverified enrichment stays held. Three retained M365 drafts were withheld for broad/composed schemas and sensitive field names; other candidates still need review.

Two retained M365 GET examples were independently reviewed and applied through existing source-review receipts, with synthetic Boolean values, original observation time and evidence references; Postman was regenerated. No schema, endpoint, role or availability change was invented. These legacy proposals remain ineligible for automatic promotion under current analysis/controller requirements. Positive file-backed fixtures exercise the narrow eligible path; they do not certify the real legacy proposals.

## Recovery, privacy and remaining gates

SharePoint approval reconciliation: the retained launch gate binds the exact
approval and recipe used, but proposal-stage `materialized: false` metadata was
copied unchanged into the referenced approval. Those immutable bytes remain
historical evidence. Current execution and inventory treat that approval as
explicitly unmaterialized and non-runnable; no new authority or retrospective
identity was inferred. Metadata now distinguishes 17 structurally bound, 37
legacy non-runnable and one explicitly unmaterialized approval. Structural
binding alone still does not authorize a live run.

Actual collection exposed and recovered from nonempty output storage and endpoint/dispatch mismatches before capture. Failed artifacts and original observations were preserved. Controlled tests cover expired/authentication barriers, incomplete bodies, interruptions, atomic cache publication, semantic errors, changed contracts and safe replay. No live logout, forced authentication expiry or deliberate mid-capture termination was performed. Those live recovery cases remain qualification work.

The final privacy scan covers each available declared capture root individually, including orphan/failed physical bodies within those roots: 28 roots passed, 3 were unavailable, and 0 failed. It checked 1,066 physical bodies against 668 public source/build text files, with no exact response-fingerprint or explicit response-length matches. The two missing initial roots and Entra IDGov's root without retained bodies are excluded from the pass claim; the wider historical source-mirror tree is also unqualified. A physical-body privacy pass does not make an incomplete capture admissible. Independent review separately checks property names and scalar sanitization. New public summaries omit runtime identifiers while retaining immutable evidence references.

Independent raw review inspected all five fresh request files and 35 physical
response bodies. Private tenant, principal and resource data is retained. No
recognized credential-value candidates were detected; heuristic scanning does
not certify credential absence. Four confirmed raw-derived values already
present at the PR base were removed from current public text: tenant,
subscription and principal identifiers, plus a tenant-specific test host.
Related user-profile examples now use synthetic values. Historical native-page
examples touched by this cleanup are visibly sanitized URL templates, not exact
private URLs. Original raw evidence and source-review receipts remain intact.
Existing Git history still contains the earlier public values; it was not
rewritten. The reviewed scope does not certify all historical scalar examples.

The existing controller, recipes, ledger and source-review process remain the orchestration path. Dry-run merge eligibility requires exact per-edit evidence, sanitized additive changes, current managed identity and passing final checks. Actual automatic merging is disabled. Next steps are review of those rules and explicit future automation scope, current approvals for missing-state objectives, live authentication-expiry/interruption qualification, and manual resolution of unsupported contracts. Reuse valid captures before collecting again.

See [the workflow](REFRESH_WORKFLOW.md) for commands, checkpoints, storage, evidence handoffs, promotion and #225 reconciliation. Private raw bodies, runtime identifiers, tenant hosts and local evidence paths are excluded from this report.

## Retained-evidence follow-up after #230

This bounded pass reuses four retained capture inputs: Apps Services, Power
Platform, Purview and the fully managed M365 run. The portfolio table above
describes the earlier campaign; this pass does not recertify that campaign or
mark any whole specification current. No new portal requests or sign-in were
performed.

Two useful manual changes passed separate raw-evidence/privacy review and
source acceptance through the existing workflow:

| Operation | Accepted change | Evidence and limits |
| --- | --- | --- |
| Power Platform `GET /providers/Microsoft.BusinessAppPlatform/t2tmigrationapprovals` | Optional response schema and synthetic empty-array example for JSON 200 | One complete observation, `request-d01154603b965104e057`, 2026-10-29. Empty items establish no populated item schema. Selected action 4 is accounted for; the historical run remains blocked because action 0 is missing. |
| Apps Services `GET /onboarding/odata/v1.0/FeatureProvisiondata` | Synthetic JSON 200 example using existing authored properties | Five distinct supporting observations, including `request-508b29b942f29519efb0`, 2026-10-29. Existing schema and requiredness are preserved. The completed legacy capture lacks current managed identity. |

Both collections were regenerated and checked against their specifications.
Generated maturity labels reflect authored schema/example coverage, not endpoint
freshness, role sufficiency or backend state. No new route, method, status,
permission or availability claim was applied.

Purview's count example was manually reviewed and published in #233 on
2026-11-16, together with four other synthetic examples and matching generated
outputs. The count example is no longer a missing-source objective. Its three
retained observations support the narrow synthetic shape, but the legacy run
still lacks managed identity and remains blocked with actions 0 and 5 missing;
selected action 8 is accounted for. Manual source acceptance does not qualify
that historical run for unattended promotion. A separate discovered machines GET remains a draft requiring ownership,
request-contract and schema review. Unmapped and ambiguous records are not new
endpoint claims.

No useful real candidate qualifies for unattended promotion under the existing
rules. The managed M365 run supplies genuine identity, but its remaining billing
response uses an unresolved composed contract; already-covered Boolean examples
were not duplicated. The historical candidates cannot inherit that run's proof.
The previously proposed Count-first lane is retired because #233 filled that
source gap. [The workflow](REFRESH_WORKFLOW.md) retains the proposed safeguards,
not a new candidate or allowlist. Do not duplicate the published example or
recapture merely to repair historical identity. A future genuinely missing-state
objective and its exact scope require separate review and authorization. This
report grants no collection or authentication authority. Automatic merging and
recurring work remain disabled.

The initial analysis computed four entries, and the unchanged repeat reused all
four with byte-identical inventory and reports. Repeated proposal generation
preserved manifest/proposal bytes without duplicate files. Applying the two
source changes invalidated all four old analysis references; the new analysis
retains the same raw input identities and original observation times. Subsequent
unchanged passes again reused all four. Offline tests exercise evidence/status
changes, atomic interruption recovery, exact approval expiry and authentication
barriers. These tests do not qualify live interruption or live token expiry.
