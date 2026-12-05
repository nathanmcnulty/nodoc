# Portfolio refresh results

## Approval renewal audit (2026-12-04): resolved

All 55 recipes that declare `knownOperationRefresh` had expired approvals. Each
one went through the automated approval gate (`automated-agent-review-v1`,
described in `REFRESH_WORKFLOW.md`). No owner or coordinator sign-off was
involved. For each recipe:

1. `node tools/known-refresh-approval-review.mjs packet` ran code checks and
   built a review packet. The checks cover the approval digest, expiry, the
   execution, variable and refresh bindings, materialization, live authority,
   observe-only policy, the privacy scan, and the recipe's route coverage in
   the December 2026 monthly rotation.
2. An independent reviewer read the packet and the retained evidence and
   recorded a decision. The reviewer was `claude-opus-5.5` at `xhigh`, a
   different model from the packet author.
3. `record` and `apply` wrote a receipt to `tools/approval-reviews/` and bound
   it to the exact recipe, approval and binding digests it reviewed.

`npm run validate:portal-discovery` re-verifies every receipt.

**Dispositions:** retired 55, renewed 0, recaptured 0.

Retired recipes keep their original approvals, approval dates and evidence as
history. They carry `knownOperationRefresh.status: "retired"` and a
`retirement` block that points to the receipt. The runner refuses to select or
run them (`known-refresh-retired`), and they no longer appear as expired
approvals.

Why nothing was renewed:

- Only three approvals were eligible for renewal under the code checks:
  `m365-admin-known-refresh`, `m365-admin-shell-loop` and `purview-proxy-loop`.
  The other 52 were legacy bindings without `executionDigest`, proposals or
  fixtures with `liveAuthorized: false`, or unmaterialized
  (`sharepoint-csp-loop`).
- The monthly lane runs only the `*-deep`, `*-inventory` and `*-novelty`
  recipes, so no bounded run would have used a renewed approval.
- The December 2026 monthly captures already observed `m365-admin-shell-loop`
  with a 200 response, which meets its fresh-capture objective. No new live
  capture was needed to make a decision.
- `purview-proxy-loop`'s approval source was still pending review.
- `sharepoint-csp-loop` was retired rather than materialized, because it could
  only become runnable with new tenant bindings, and nothing would schedule it.

**Superseded by the December 2026 monthly rotation (36):** every route these
recipes refreshed was observed by the monthly recipes.

```text
defender-xdr-gap-remediation-20261030.json
defender-xdr-gap-remediation-20261030-neutral-retry.json
defender-xdr-known-refresh-20261029.json
entra-idgov-gap-remediation-20261030.json
entra-idgov-known-refresh-20261029.json
entra-iga-idgov-guestbilling-error-body-20261031.json
entra-iga-idgov-guestbilling-error-body-remaining-five-20261031.json
entra-iga-known-refresh-20261029.json
entra-pim-known-refresh-20261029.json
graph-research-intune-advancedhub-flightstatus-20261031.json
graph-research-intune-advancedhub-flightstatus-remaining-five-20261031.json
ibiza-iam-known-refresh-20261029.json
intune-autopatch-known-refresh-20261029.json
intune-portal-known-refresh-20261029.json
m365-admin-shell-loop-20261106.json
m365-apps-config-known-refresh-20261029.json
m365-apps-inventory-office-settings-devices-20261030.json
m365-apps-services-inventory-agreementdata-20261030.json
m365-apps-services-known-refresh-20261029.json
purview-dlp-sit-remaining-three-20261105.json
purview-home-announcements-remaining-three-20261105.json
purview-home-response-diagnostic-20261031.json
purview-label-body-enrichment-20261030.json
purview-portal-gap-remediation-20261030.json
purview-portal-known-refresh-20261029.json
purview-proxy-loop-20261106.json
security-copilot-known-refresh-20261029.json
security-copilot-purview-loki-overview-20261105.json
security-copilot-purview-loki-overview-import-20261105.json
security-copilot-purview-loki-overview-import-home-entry-20261105.json
security-copilot-purview-loki-remaining-three-20261105.json
security-copilot-purview-loki-shared-client-20261031.json
security-copilot-purview-loki-shared-client-remaining-five-20261031.json
security-copilot-viva-yammer-clients-20261030.json
teams-gap-remediation-20261030.json
teams-known-refresh-20261029.json
```

**Retired with a monthly coverage gap (19):** at least one route these
recipes refreshed had no hit in the December rotation. The gap is recorded in
each receipt (`monthlyCoverageGap: true`). The fix is to add monthly-lane
coverage, or a new reviewed approval, not to renew these approvals.

| Recipe | Uncovered surface |
| --- | --- |
| `defender-mto-gap-remediation-20261030.json`, `defender-mto-known-refresh-20261029.json` | MTO `sccManagement` TenantContext; there is no Defender MTO monthly entry |
| `entra-b2c-gap-remediation-20261030.json`, `entra-b2c-known-refresh-20261029.json` | B2C tenant routes; there is no B2C monthly entry |
| `exchange-beta-known-refresh-20261029.json` | Exchange beta admin routes |
| `m365-admin-gap-remediation-20261030.json`, `m365-admin-known-refresh-20261029.json` | M365 admin groups/permissions and GetDeviceSummary |
| `m365-admin-teams-concierge-body-20261030.json` | Teams concierge widget |
| `m365-apps-inventory-known-refresh-20261029.json` | Apps inventory routes not reached by the inventory recipe |
| `power-platform-gap-remediation-20261030.json`, `power-platform-known-refresh-20261029.json` | Power Platform `environmentGroups` |
| `purview-gap-remediation-20261030.json`, `purview-gap-remediation-20261030-neutral-retry.json`, `purview-home-body-enrichment-20261030.json`, `purview-home-irm-body-scope-repair-20261031.json`, `purview-known-refresh-20261029.json` | InsiderRiskEntityList, ProtectionCompliancePolicy and the IRM insight-metadata route |
| `sharepoint-csp-loop-20261106.json`, `sharepoint-script-sources-known-refresh.json` | SharePoint admin; SharePoint is not in the monthly rotation |
| `viva-engage-tenant-config-known-refresh.json` | TenantConfigurationAndRoles; only the shared `/graphql` route was matched |

**Monthly-lane gap closure (2026-12-04).** These are passive navigate and
reload steps added to the monthly recipes, with no new approvals. Live
capture-job probes confirmed that the lab capture account can reach Defender
MTO (`TenantContext` returned 200) and SharePoint admin. Each gap below lists
its fix and the reason for it.

- **M365 admin groups/permissions:** navigate to and reload `#/groups` on
  `admin.cloud.microsoft`. December hit this route only on the
  `admin.microsoft.com` alias.
- **M365 admin GetDeviceSummary and Apps inventory routes:** reload the
  inventory page. The live run returned 200 for GetDeviceSummary. Two device
  drilldown navigates redirected to their parent pages because the lab has no
  inventoried devices. They were removed, which leaves 12 of 16 counted
  actions as frontier headroom.
- **Teams concierge widget:** covered by the M365 admin entry. The live
  2026-12-04 run returned 200 for `DefaultMinimizeSupportWidget` on
  `admin.cloud.microsoft`. The Teams recipe also starts at
  `admin.teams.microsoft.com/dashboardV2` and reloads it, but that dashboard
  did not request the widget.
- **Exchange beta `/beta/Shell`:** no recipe change. December hit this route
  on `exchange.admin.cloud.microsoft`, the host the console now uses. The
  legacy `admin.exchange.microsoft.com` host is a different origin from the
  recipe root, so planning rejects a navigate to it. This is a host-alias gap,
  not a missing route.
- **Power Platform `environmentGroups`:** reload `/manage/environments`.
- **Purview InsiderRiskEntityList:** navigate to and reload `/home` and the
  Insider Risk overview. The live run returned 200.
- **Purview IRM insight metadata:** closed 2026-12-05. The capture account's
  roles were expanded (Global Administrator and Compliance Administrator), and
  the 2026-12-05 full-portfolio job run of the unchanged Insider Risk overview
  step returned 200 for `InsiderRiskAnalyticsInsightMetadata`,
  `di/find/InsiderRiskPolicy` and `di/find/InsiderRiskEntityList`. Before the
  role change, the page returned `RoleNotGranted` for
  `microsoft.compliance/InsiderRiskPolicy/Get`. The recipe now also opens the
  Insider Risk policies page.
- **Purview ProtectionCompliancePolicy:** not reached. The live `/home`
  reload requested the other Home insight routes but not
  `di/find/ProtectionCompliancePolicy`, and no passive monthly step is known
  to trigger it. On 2026-12-05, with expanded roles, read-only probes of the
  DLP policies, label policies and retention pages also did not request it,
  and the full-portfolio run only showed the name inside response bodies. The
  gap stays open.
- **B2C:** B2C already had a monthly entry, `entra-b2c`. Its recipe now
  opens the canonical `#view` External Identities blade, which avoids a
  redirect that left the old `#blade` navigate unsettled. It also reloads
  the Custom user attributes view that the retired recipe used for
  `GetAvailableOutputClaimsList`.
- **Defender MTO:** new monthly entry `defender-mto`, using the passive
  `defender-mto-landing-enrichment.json` landing and reload.
- **SharePoint CSP and script sources:** new monthly entry `sharepoint-admin`,
  using `sharepoint-admin-deep.json`. Three stale clicks (Migration, Service
  health, View report) were replaced by a Content Security Policy navigate and
  reload. The tenant host binding is private: it is set in the
  `private-capture` environment secret `CAPTURE_PORTFOLIO_VARIABLES`, not in
  the public list.
- **Viva Engage TenantConfigurationAndRoles:** closed 2026-12-05. With the
  capture account now a Global Administrator, `/main/admin` renders the Engage
  admin center. The 2026-12-05 full-portfolio job run returned 200 for the
  `TenantConfigurationAndRoles` GraphQL POST. The recipe now also navigates to
  the read-only admin pages: roles, tenant settings, users, data export,
  external networks, segmentation, brand center, information barriers,
  campaigns and storyline settings.

**Role-expansion restoration (2026-12-05).** Steps previously dropped for role
reasons were restored as observe-only navigations after read-only live
probes:

- **Power Platform:** Advisor, Tenant settings, Resources, Security overview,
  Data protection, Data policies, Identity and access, Copilot overview,
  Copilot settings and Power Apps licensing. Monitor is excluded because it
  calls `environments/getOrCreate`.
- **Security Copilot:** Owner settings, Plugin settings, Role assignment,
  Manage workspaces and Usage monitoring. The recipe never submits the
  landing "Create a Security capacity" dialog.
- **Teams:** the Meetings nav item now expands a group instead of navigating.
  The step navigates directly to `/policies/meetings`.
- **Still not restored:** the Apps inventory device drilldowns, because the
  lab has no inventoried devices. The M365 admin Devices menu and `#/Edge`
  are also not restored, because the product removed them.

Reviewer notes for other workstreams:

- The `sourceRecipe.sha256` pins in
  `tools/frontier-approvals/{entra-idgov,m365-apps-inventory,purview-portal}-refresh-20261029-source.json`
  no longer match the current `*-deep.json` recipes, which #271 changed. These
  pins are intentional historical provenance: they record the deep recipes the
  retired 2026-10-29 approvals came from, and they are hash-bound through the
  approvals to the receipts. They are not rewritten. Any new approval must pin
  the current recipe.

- In December, Teams `userpreference` returned 204, which the specification
  does not declare.
- The `m365-admin-shell-loop` packet showed `freshObjective` as null because
  it reads the objective from the approval file, while the objective is
  recorded in the approval's source artifact. December's 200 response
  satisfies the objective, so the decision is unaffected.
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

The December 4 agent-reviewed enrichment added 51 synthetic response examples across 12 specs after this snapshot. Current authored gap counts are in `src/generated/publicCoverage.ts`, and the details are in the [December spec enrichment report](reports/pilots/2026-12-04-spec-enrichment.md).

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
