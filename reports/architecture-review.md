# NoDoc architecture review

**Historical baseline · 27 December 2026 · [Reviewed source at fe8abf6](https://github.com/nathanmcnulty/nodoc/tree/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06)**

> **[Implementation tracker and verified results through 28 December 2026](implementation-tracker.md)**
>
> The findings, priorities and proposed tests below describe `fe8abf6` before implementation. All 16 implementation PRs merged through `2bed359`. The tracker records what changed, what was measured and which proposals were deferred.

Six independent GPT-6.3 Astra reviews and one challenge review used high reasoning.

## Executive summary at the baseline

**Keep the static site and the OpenAPI source model. Fix how NoDoc attributes evidence and carries review decisions between tools before consolidating the build.** In synthetic tests, the monthly report credited one portal’s run to another and the separate Graph workflow accepted a run from the wrong month. A Graph fixture with evidence for HTTP 200 passed validation with only a 201 response documented. These errors can produce plausible results, so a successful build alone gives maintainers little warning.

The best low-risk efficiency opportunity is running the main Linux test suite once with the converter check enabled. Repeated spec parsing is the first build optimization to benchmark. The best code reduction opportunity is a shared recorder configuration, followed by a shared OpenAPI reference resolver. Neither requires a platform rewrite.

### Ranked decisions

| Rank | Recommendation | First useful result |
| --- | --- | --- |
| 1 | **[A. Bind monthly observations to their actual portal and month](#finding-a)** | Reject a mislabeled same-month archive before producing public counts |
| 2 | **[B. Match Graph evidence to documented response statuses](#finding-b)** | Reject a 200 versus 201 mismatch |
| 3 | **[C. Make approval and scheduling reports agree with their inputs](#finding-c)** | Reports distinguish proposals from approvals and honor zero budgets |
| 4 | **[D. Verify refresh edits against one baseline](#finding-d)** | A legitimate schema addition can be distinguished from unrelated drift |
| 5 | **[E. Make Postman example provenance explicit](#finding-e)** | Readers can distinguish synthetic values and maintainers can detect stale examples |
| 6 | **[F. Close CI coverage gaps and remove duplicate test work](#finding-f)** | Validate aggregate-only changes and avoid 17 repeated file runs |
| 7 | **[G. Test the exact release image and report unfinished rotations](#finding-g)** | Deployment and completion claims have matching evidence |
| 8 | **[H. Consolidate recorder configuration and reference resolution](#finding-h)** | Two concrete sources of divergence disappear |
| 9 | **[I. Reuse bundled specifications within a build](#finding-i)** | Remove 44 repeated bundle calls in site generation, then 22 in post-build |
| 10 | **[J. Make a release reproducible for readers](#finding-j)** | Search, previews, downloads and the example client agree on one version |

Priorities below reflect impact and cost of delay. P0 indicates a significant correctness risk in a specific path. The probes establish behavior under controlled inputs. They provide no evidence that historical reports, deployments or merges were affected.

## Architecture and ownership

The system has two main products. The public product is a versioned set of authored contracts and downloadable derivatives. The maintenance product is a set of decisions about evidence, freshness, review and publication. Their most important interface is the reviewed change to source or an approved aggregate.

```mermaid
flowchart LR
  subgraph Private["Private evidence and analysis"]
    A["Recorder drafts or retained run"] --> B["Evidence and contract comparison"]
    B --> C["Known operation or new candidate"]
    B --> G["Graph comparison with pinned contract"]
    A --> M["Monthly comparison"]
  end
  C --> R["Independent review and source checks"]
  G --> R
  R --> S["Reviewed OpenAPI sources"]
  M --> Q["Aggregate review"]
  Q --> T["Dated public reports"]
  S --> I["Inventories and ledgers"]
  S --> P["Postman converter and stabilization"]
  P --> K["Checked-in collections"]
  K -->|"Prior examples and IDs"| P
  S --> D["Docusaurus and Scalar"]
  I --> D
  T --> D
  D --> W["Static site, search, previews and downloads"]
  S --> X["Loopback example client"]
```

Arrows show dependencies and review handoffs. Publication requires review. The recorder and retained runs have different formats. The example client loaded only repository sources. The prior-collection arrow explains why collection parity alone cannot prove reproducibility.

| Component | Assessment and ownership |
| --- | --- |
| OpenAPI and conventions | Keep split YAML as the editable source. Operation identity, schema quality, observed behavior and example origin answer different questions. Centralize reference semantics and validate evidence against the exact operation and status. **B, H** |
| Discovery and orchestration | The control plane allocates work, the frontier schedules it and the controller summarizes it. Recomputing decisions in the summary creates contradictory reports. Separate report decisions from execution. **C** |
| Evidence and reconciliation | Preserve observation IDs, dates and existing review receipts. Rebuild derived inventory from the same inputs as the source hashes during verification. **A, D** |
| Refresh and monthly automation | Offline source triage, historical coverage, and monthly capture comparison have distinct calendars and denominators. Give incomplete rotations an explicit outcome. **A, G** |
| Data generation | Seven generators independently derive overlapping views. Share immutable inputs while retaining separate public projections, validation and output formats. **I** |
| Docusaurus, Scalar and search | Static scoped search and previews fit the current scale. Local browsing depends on production build outputs. Make that dependency clear and link current gap totals directly to matching operations. **J** |
| Recorder, Postman and reference client | Recorder metadata is copied into two scripts and parsed by other tools. Postman carries state forward. The client tests a different input path from download users. **E, H, J** |
| Azure and Cloudflare | The job consumes a pinned image and plan. Build verification and release are separate. Cloudflare serves the built directory, with immutable caching limited to fingerprinted assets. **G, J** |
| CI and contributors | The main Linux job overlaps smaller test lists. Its path filter omits a real public input. Keep Windows, image and platform-specific checks. **F** |

## Baseline and method

I measured an isolated `git archive` of `fe8abf6`, verified against GitHub main on 27 December. The local main branch was 43 commits behind that snapshot. Local edits and untracked evidence were excluded. Counts below cover 793 files and 52,288,514 uncompressed bytes before this report.

| Disjoint group | Files | Lines | Bytes |
| --- | ---: | ---: | ---: |
| Authored code, UI and styles | 131 | 39,187 | 1,732,464 |
| Tests and helpers | 85 | 16,686 | 901,555 |
| Specifications including their checked-in evidence | 150 | 102,852 | 3,981,325 |
| Workflows and infrastructure | 19 | 2,094 | 97,427 |
| Other JSON and JSONC inputs, reports and metadata | 339 | 30,142 | 1,147,239 |
| Generated site data and Postman collections | 30 | 651,750 | 43,083,273 |
| Dependency lock | 1 | 24,067 | 890,051 |
| Other files including docs and assets | 38 | 6,616 text lines | 455,180 |

Counts use physical lines including blanks and comments, excluding PNGs from line counts. Apply groups in this order — `src/generated` and `postman/collections`, `tools/tests`, `specifications`, root lock, workflows and `infra`, other JSON/JSONC, then JS/TS including MJS, MTS, JSX and TSX, PowerShell, HTML and CSS. All remaining files are in the last row. Use these counts to locate maintenance work. Complexity also depends on behavior and coupling.

- **Generated volume.** 22 collections occupy 37,127,638 bytes and eight site data files occupy 5,955,635 bytes. Together they account for 82.4% of tracked bytes. Deleting derived data would have very different consequences from deleting source logic. The 4,753,187-byte context ledger is a repository size measurement. Browser transfer requires separate evidence.
- **Code concentration.** The three largest authored files are `tools/cdp-deep-capture.mjs` (4,670 lines), `tools/run-portal-discovery.mjs` (2,132) and `tools/spec-quality-lib.mjs` (1,899). Combined they hold 22.2% of authored lines. Extract behavior where a testable boundary exists. File length alone is a poor reason to split a module.
- **Duplication.** Sliding a ten-line window over each authored file after trimming each line and omitting blank lines yielded 374 distinct windows repeated across 19 files. Overlapping windows count once per distinct sequence. The 270-line recorder block alone explains 261 matches between its two files. Window counts cannot be added to estimated line savings.
- **Dependencies.** [`package.json:69-101`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/package.json#L69-L101) declares 15 runtime and 11 development dependencies. The lock has 1,690 non-root package locations, 1,419 distinct names after stripping nested `node_modules/` prefixes, and 170 entries marked `dev`. No installed-size estimate was made.
- **Product.** The committed index contains 2,038 operations across 22 specifications. All produced distinct preview routes. Three lack Scalar anchors. The 6 November assessment covered 2,027 operations and observed 245 in its window. Authored totals at the baseline were 1,772 schema gaps and 1,695 example gaps, with overlap. See [`src/generated/publicCoverage.ts:4-33`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/src/generated/publicCoverage.ts#L4-L33). The December report covers 19 completed rows, 12 flagged for recipe repair. Its previous month is null. I compared its parsed JSON with the generated monthly data and found an exact match.
- **Search.** Running [`tools/operation-search-data.mjs:4-17`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/operation-search-data.mjs#L4-L17) on the committed index produced 23 files totaling 1,523,909 bytes in memory. All-spec search is 724,102 bytes, or 69,266 with Node default gzip. Individual files range from 4,771 to 210,074 raw bytes, with a median of 12,002. A scoped request need not transfer the global dataset.
- **Cost.** Worker time, provider charges and the rate of accepted changes cannot be inferred from the public pilot ([`reports/pilots/2026-11-25-m365-luna.md:63-75`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/reports/pilots/2026-11-25-m365-luna.md#L63-L75)). Track CI seconds by phase, peak memory, retries, human review minutes and private cost per accepted change over comparable cycles. Report blocked and no-change runs separately. Cost per accepted change stays undefined when none were accepted.

## Workflow traces

### Existing and newly documented operations

**Existing — `Navigation.GetDarkMode`.** The November pilot found a boolean response property and left requiredness and roles unresolved ([`reports/pilots/2026-11-25-m365-luna.md:39-58`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/reports/pilots/2026-11-25-m365-luna.md#L39-L58)). The shared schema and synthetic example remain visible at [`specifications/nodoc-m365-admin/specification/navigation.yml:7-30`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/specifications/nodoc-m365-admin/specification/navigation.yml#L7-L30). The context ledger preserves uncertainty ([`src/generated/operationContextLedger.json:90130-90134`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/src/generated/operationContextLedger.json#L90130-L90134)). The index includes it at [`src/generated/operationIndex.json:1339`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/src/generated/operationIndex.json#L1339). The collection shows “OK” and a boolean body ([`postman/collections/m365-admin.collection.json:38865-38897`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/postman/collections/m365-admin.collection.json#L38865-L38897)). The public pilot did not refresh the observation date.

**New — `Features.GetAgent365Config`.** The November review accounted for 15 candidates as ten published operations, grouping four product entries into one and excluding two telemetry entries ([`specifications/nodoc-m365-admin/evidence/live-refresh-20261126.json:8-42`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/specifications/nodoc-m365-admin/evidence/live-refresh-20261126.json#L8-L42), [`tools/tests/m365-live-contracts.test.mjs:30-53`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/tests/m365-live-contracts.test.mjs#L30-L53)). The feature contract records November 26 existence and a December 3 synthetic example separately ([`specifications/nodoc-m365-admin/specification/features.yml:9-50`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/specifications/nodoc-m365-admin/specification/features.yml#L9-L50)). Follow it into [`src/generated/operationLiveCaptureLedger.json:730`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/src/generated/operationLiveCaptureLedger.json#L730), [`src/generated/operationIndex.json:1312`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/src/generated/operationIndex.json#L1312) and [`postman/collections/m365-admin.collection.json:39456-39489`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/postman/collections/m365-admin.collection.json#L39456-L39489). The last view loses the example qualifier. The private review path that produced these outputs remains unknown.

**Consumer check.** Search, previews and the downloadable index derive from the site artifact plugin ([`plugins/nodoc-site-artifacts/index.js:14-39`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/plugins/nodoc-site-artifacts/index.js#L14-L39)). The Defender demo exercises a different pair of operations, `Incidents.Get` and `Incidents.GetAssociatedAlerts`, from a freshly bundled spec against a loopback mock ([`tools/clients/defender-incident-readonly/demo.mjs:15-34`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/clients/defender-incident-readonly/demo.mjs#L15-L34)). It provides no live acceptance evidence for the M365 examples.

### Separate Graph path

[`tools/monthly-graph-research.mjs:31-60`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/monthly-graph-research.mjs#L31-L60) checks portal membership and reclassifies restored material against one contract snapshot. It groups by version, method and path while retaining portal provenance. Queue membership alone does not publish a contract. The separate validator compares the authored operation with corroborating records and the contract pin ([`tools/validate-graph-research.mjs:76-104`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/validate-graph-research.mjs#L76-L104)). CI materializes the pinned input before validation ([`.github/workflows/ci.yml:206-215`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/.github/workflows/ci.yml#L206-L215)). Preserve this separate admission step and close the status mismatch in **B**.

### Monthly outcomes

```mermaid
flowchart TD
  Start["Monthly work"] --> Offline["Public source triage"]
  Offline --> Check["Validate report and source revision"]
  Check --> Same["Identical report → unchanged"]
  Check --> Conflict["Conflicting report → stop"]
  Check --> Branch["New report → review branch"]
  Start --> Private["Separate private portfolio"]
  Private --> Claim{"Existing run claim?"}
  Claim -->|"Complete"| Restore["Verify and reuse archive"]
  Claim -->|"Interrupted"| Block["Block for review"]
  Block -->|"Matching retained receipt"| Recover["Recover without repeating work"]
  Claim -->|"None"| Outcome["Record completion or blocker"]
  Outcome --> Archive["Archive and verify readback"]
  Recover --> Archive
  Archive --> Compare["Compare eligible months"]
  Restore --> Compare
  Compare --> Public["Review aggregate before publication"]
```

The diagram condenses several commands. The offline workflow has its own schedule and enablement flag ([`.github/workflows/monthly-review.yml:15-27`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/.github/workflows/monthly-review.yml#L15-L27)). Publication distinguishes an identical retry, a conflicting branch and an empty diff ([`tools/guarded-report-publication.mjs:18-57`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/guarded-report-publication.mjs#L18-L57)). The private job checks the plan binding, restores completed runs, blocks interrupted claims and requires a matching receipt for recovery ([`tools/private-capture-job.mjs:361-399`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/private-capture-job.mjs#L361-L399)). A missed or partial month leaves deltas unknown. A missing observation never proves removal ([`reports/capture-monthly/README.md:20-55`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/reports/capture-monthly/README.md#L20-L55)).

## Findings and decisions

Effort estimates are engineering time for a focused change and its regression tests. **S** means up to a day, **M** means two to five days and **L** means more than a week. These estimates exclude rollout and external approvals. “Probe” means a narrow offline exercise described under verification. “Static” means the code path was traced without running the whole workflow.

<a id="finding-a"></a>

### A · P0 · Verify monthly attribution before comparison

**Reproduced · high confidence · S · medium compatibility risk.** [`tools/monthly-capture-results.mjs:138-174`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/monthly-capture-results.mjs#L138-L174) checks the month and reads from the configured folder, then labels the result with the portfolio ID. In a temporary fixture, a run declaring portal beta under alpha's directory yielded a complete alpha row with one observed and one validated operation. A syntactically valid report can therefore have the wrong owner. The public schema cannot reconstruct lost identity.

**The Graph comparison has the inverse problem.** [`tools/monthly-graph-research.mjs:31-47`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/monthly-graph-research.mjs#L31-L47) checks the portal and the format of the requested period. It returns that period at [`tools/monthly-graph-research.mjs:59-60`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/monthly-graph-research.mjs#L59-L60) without verifying the run month. In a second probe the private summary accepted a December fixture under November with the correct spec ID. This path produces a private research queue.

**Baseline recommendation.** Use one portal-and-period check before either calculation. Check the current and prior inputs separately. Reject conflicting identity. For older inputs with no identity, require an independently verified archive binding or leave the row unassessed. Preserve missing rows and null deltas. For the stricter checks that shipped, see the [archive migration notes](implementation-tracker.md#archive-migration).

**Cheapest test.** Extend [`tools/tests/monthly-capture-results.test.mjs:86-103`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/tests/monthly-capture-results.test.mjs#L86-L103). Swap only the current run's spec, then only the prior run's. Both should fail before either output is written. A valid pair must reproduce the original counts. The existing fixture omits the spec identity and needs an explicit legacy case. Extend [`tools/tests/monthly-graph-research.test.mjs:30-48`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/tests/monthly-graph-research.test.mjs#L30-L48) with a correct portal and wrong month. Include the December to January boundary.

**Related P1 follow-up · M · medium risk.** The private proposal join at [`tools/monthly-archive-proposals.mjs:20-40`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/monthly-archive-proposals.mjs#L20-L40) matches month, operation and gap. The selector at [`tools/monthly-archive-proposals.mjs:70-74`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/monthly-archive-proposals.mjs#L70-L74) takes the first matching reason. Reversing two synthetic analyses with different evidence IDs left the review packet digest unchanged but changed the first matching evidence ID. This probe covered packet assembly and selection only. Bind private drift to the intended source run and flag ambiguous observations for reconciliation. Keep those identifiers out of the public data and reviewer packet. Require identical selection or an explicit ambiguity result in both orders.

<a id="finding-b"></a>

### B · P0 · Require a response contract for the evidenced Graph status

**Reproduced · high confidence · S · low risk.** [`tools/validate-graph-research.mjs:89-104`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/validate-graph-research.mjs#L89-L104) compares reported successes to artifact statuses, then checks for any explicit success response and its JSON schema. In the fixture at [`tools/tests/validate-graph-research.test.mjs:15-38`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/tests/validate-graph-research.test.mjs#L15-L38), changing only the documented 200 to 201 left validation successful. A consumer could receive a contract for a different outcome.

Require each evidenced success code to resolve to its documented response, keeping the existing explicit-code and schema policy. Handle any future range support deliberately. This needs no change to published wire formats.

**Cheapest test.** Keep the 200 control, reject the 201-only variant, then cover two observed successes with one missing response. All three current Graph operations ([`src/generated/operationIndex.json:1659-1661`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/src/generated/operationIndex.json#L1659-L1661)) declare and document HTTP 200 by inspection of [`specifications/nodoc-graph-research/specification/openapi.yml:188-228`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/specifications/nodoc-graph-research/specification/openapi.yml#L188-L228), [`specifications/nodoc-graph-research/specification/openapi.yml:297-329`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/specifications/nodoc-graph-research/specification/openapi.yml#L297-L329) and [`specifications/nodoc-graph-research/specification/openapi.yml:370-414`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/specifications/nodoc-graph-research/specification/openapi.yml#L370-L414). Preserve all three as positive controls.

<a id="finding-c"></a>

### C · P1 · Separate proposals from approvals and honor budgets

**Reproduced in report compilers · high confidence in behavior, medium in downstream impact · M · medium risk.** The runbook requires validated review results ([`AGENT_DISCOVERY_RUNBOOK.md:157-169`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/AGENT_DISCOVERY_RUNBOOK.md#L157-L169)). The portal control plane checks exact accounting and coordinator acceptance ([`tools/portal-discovery-control-plane.mjs:452-470`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/portal-discovery-control-plane.mjs#L452-L470)). Partition promotion separately interprets accepted IDs ([`tools/portal-discovery-promotion-planner.mjs:224-277`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/portal-discovery-promotion-planner.mjs#L224-L277)). With a review plan and three-candidate fixture, a result accounting only for one acceptance, without a coordinator decision, produced one proposed change and passed plan validation. The other undocumented candidate stayed blocked and the assignment remained manual. Without any worker result, both were blocked. The same contrast held in the integrated compiler. No source edit or merge occurred.

This behavior is deliberate in [`tools/tests/evidence-pipeline.test.mjs:181-196`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/tests/evidence-pipeline.test.mjs#L181-L196). Downstream preparation separately requires exact accounting ([`tools/portal-discovery-promotion-planner.mjs:354-364`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/portal-discovery-promotion-planner.mjs#L354-L364)). Label provisional proposals separately from coordinator-verified approvals. Preserve the accepted-subset contract for older inputs. If approval is needed in this report, add a versioned partition disposition with explicit candidate and evidence scope, complete accounting and a coordinator decision. Do not reuse the empty portal scope at [`tools/portal-discovery-control-plane.mjs:323`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/portal-discovery-control-plane.mjs#L323).

Mark new-operation proposals as requiring separate contract review at creation. The agent gate already excludes them ([`tools/portal-refresh-proposals.mjs:129-147`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/portal-refresh-proposals.mjs#L129-L147), [`tools/source-review-code-gates.mjs:140-148`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/source-review-code-gates.mjs#L140-L148)).

**Cheapest tests.** Start with [`tools/tests/portal-discovery-promotion-planner.test.mjs:11-45`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/tests/portal-discovery-promotion-planner.test.mjs#L11-L45). A partial disposition can propose a subset but must never be presented as verified approval. A complete disposition with explicit rejections must still permit the accepted subset. Verify a draft is routed for reconciliation without widening any gate.

**Separate small fix.** With one unresolved item, a passing fixture benchmark and zero available actions, the scheduler selected zero and returned `blocked`. The integrated report still said `capture-recommended` ([`tools/portal-discovery-frontier.mjs:95-106`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/portal-discovery-frontier.mjs#L95-L106), [`tools/portal-discovery-controller.mjs:62-70`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/portal-discovery-controller.mjs#L62-L70)). Derive state, reason and next action together. Test `maxActions: 0`, allowed work, benchmark failure and an empty frontier. Also test repeated items from the same portal at a one-portal limit. The scheduler adds one to the set size before checking whether the key is already present. Preserve offline readiness for an empty unsaturated frontier.

**PR budget.** A separate probe with `maxPrs: 0` and both undocumented fixture IDs accepted still produced two proposals in one group. [`tools/portal-discovery-promotion-planner.mjs:279-304`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/portal-discovery-promotion-planner.mjs#L279-L304) uses the number of changes as the PR counter and skips the initial zero check. Even blocked groups contribute to `expectedPrCount` ([`tools/portal-discovery-promotion-planner.mjs:315-326`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/portal-discovery-promotion-planner.mjs#L315-L326)). Count eligible destinations separately from edits and manual groups. Test zero PRs, all blocked and two allowed PRs where the first contains two edits. This is advisory scheduling only.

<a id="finding-d"></a>

### D · P0 investigation · Reconstruct the reviewed baseline consistently

**Static finding with a partial probe · medium confidence · M · medium risk.** [`tools/portal-refresh.mjs:226-249`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/portal-refresh.mjs#L226-L249) binds both file digests and route inventory. The post-edit verification path restores original hashes but derives inventory from the current working files ([`tools/portal-refresh.mjs:387-405`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/portal-refresh.mjs#L387-L405)). That inventory embeds response shapes ([`tools/spec-quality-lib.mjs:1710-1715`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/spec-quality-lib.mjs#L1710-L1715)). An example-only edit leaves the synthetic contract shape unknown. Adding a string schema changes it to string ([`tools/operation-contract.mjs:41-55`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/operation-contract.mjs#L41-L55)). Consequently a correctly reviewed schema addition could be rejected as stale by [`tools/portal-refresh-proposals.mjs:306-319`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/portal-refresh-proposals.mjs#L306-L319).

**Cheapest test before changing the design.** Extend the example-only case in [`tools/tests/portal-refresh-eligibility.test.mjs:116-129`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/tests/portal-refresh-eligibility.test.mjs#L116-L129) to add only a missing string schema beneath an existing GET status and JSON media entry in a referenced YAML file. Use a scalar body. Adding object properties or a whole media entry can independently trigger the rules at [`tools/portal-refresh-proposals.mjs:286`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/portal-refresh-proposals.mjs#L286) and [`tools/portal-refresh-proposals.mjs:376-383`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/portal-refresh-proposals.mjs#L376-L383). If the valid edit already passes, drop this change and keep the regression case. Otherwise derive both hashes and inventory from the same pre-edit view, including referenced files. Independently verify the current proposal bytes and reject unrelated edits. Avoid an exception that simply ignores inventory drift.

<a id="finding-e"></a>

### E · P1 labels, P2 reproducibility · Make Postman examples auditable

**Confirmed output and helper behavior · M · medium risk.** The synthetic values in the Agent 365 example appear beside “Observed JSON response.” The converter extracts the value without the named example's summary ([`tools/generate-postman-collections.mjs:270-282`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/generate-postman-collections.mjs#L270-L282)). The prior raw request body won over a different current body in a helper probe. Stabilization can also restore previous response bodies when the authored example disappears ([`tools/generate-postman-collections.mjs:447-455`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/generate-postman-collections.mjs#L447-L455), [`tools/generate-postman-collections.mjs:685-694`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/generate-postman-collections.mjs#L685-L694)). The parity check itself consumes the checked-in collection ([`tools/generate-postman-collections.mjs:712-750`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/generate-postman-collections.mjs#L712-L750)). This establishes a retention mechanism. No particular stale body was proved.

Carry a visible synthetic qualifier into the affected examples. Preserve stable identifiers and separately declare intentional example overrides. Inventory existing differences with a clean versus seeded generation comparison before changing precedence. Names participate in response identity ([`tools/generate-postman-collections.mjs:344-349`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/generate-postman-collections.mjs#L344-L349)), so a naive rename may churn IDs.

**Cheapest test.** Change a raw request example and remove a response example in one synthetic spec. Compare clean and seeded results after normalizing IDs. Only reviewed overrides may differ. Require both M365 examples to identify synthetic values and verify a second generation is byte-stable across all collections.

<a id="finding-f"></a>

### F · P1 · Make CI smaller and cover actual report inputs

**Static counts · high confidence · S · low risk.** Both site workflow path filters include `reports/monthly/**` and omit `reports/capture-monthly/**` ([`.github/workflows/ci.yml:13-15`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/.github/workflows/ci.yml#L13-L15), [`.github/workflows/ci.yml:63-65`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/.github/workflows/ci.yml#L63-L65)). The latter feeds [`tools/generate-monthly-results.mjs:6-20`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/generate-monthly-results.mjs#L6-L20). Add it to both triggers. Also cover the root `postman_to_openapi.json` explicitly. The existing `postman/**` filter misses this converter input ([`.github/workflows/ci.yml:5-28`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/.github/workflows/ci.yml#L5-L28), [`.github/workflows/ci.yml:55-78`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/.github/workflows/ci.yml#L55-L78), [`tools/generate-postman-collections.mjs:733-741`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/generate-postman-collections.mjs#L733-L741)). Retain the other directory for review coverage. Remove 44 redundant inclusions already covered by `tools/**` ([`.github/workflows/ci.yml:29-51`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/.github/workflows/ci.yml#L29-L51), [`.github/workflows/ci.yml:79-101`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/.github/workflows/ci.yml#L79-L101)).

The Linux site job runs 3 scoped files, 14 evidence files and the full 84-file glob ([`.github/workflows/ci.yml:190-202`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/.github/workflows/ci.yml#L190-L202), [`package.json:56-58`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/package.json#L56-L58)). Run the full suite once with `NODOC_POSTMAN_PIPELINE=1` so the converter case at [`tools/tests/evidence-pipeline.test.mjs:235-239`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/tests/evidence-pipeline.test.mjs#L235-L239) runs. That reduces 101 file invocations to 84, a 16.8% reduction in that count. Elapsed savings remain unknown. Retain the scoped local command and independent Windows and container jobs.

**Cheapest tests.** Simulate an aggregate-only change and a converter-config-only change. Confirm validation runs on each and detects stale outputs. Compare test names and skip lists under both schedules, including the flagged converter. If the global flag changes unrelated behavior, retain a separate flagged case and exclude its duplicate.

<a id="finding-g"></a>

### G · P1 completion reporting, P2 image verification · Match operational claims to tested outputs

**Static workflow review · high confidence in definitions · S and M respectively · medium risk.** The private schedule runs on days 1–3 ([`.github/workflows/private-capture.yml:4-6`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/.github/workflows/private-capture.yml#L4-L6)). Budget exhaustion promises continuation, while the final exit check only considers claimed entries ([`tools/run-capture-rotation.mjs:26-30`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/run-capture-rotation.mjs#L26-L30), [`tools/run-capture-rotation.mjs:79-86`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/run-capture-rotation.mjs#L79-L86)). A third-day run can end successfully with pending work. Report pending counts on every run and signal incomplete at the last scheduled window. Keep manual runs distinct and preserve existing interruption safeguards.

**Cheapest test.** Use the fake clock at [`tools/tests/capture-rotation.test.mjs:88-95`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/tests/capture-rotation.test.mjs#L88-L95). The same pending list should be deferred early and incomplete at the last window. No additional schedules or retries are required.

**Image identity.** The CI image and published image are separate builds ([`.github/workflows/ci.yml:108-146`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/.github/workflows/ci.yml#L108-L146), [`.github/workflows/publish-capture-image.yml:27-54`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/.github/workflows/publish-capture-image.yml#L27-L54)). OS packages and the Graph snapshot can vary at build time ([`infra/azure-capture/Dockerfile:5-7`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/infra/azure-capture/Dockerfile#L5-L7), [`infra/azure-capture/Dockerfile:33-40`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/infra/azure-capture/Dockerfile#L33-L40)). Refresh checks successful publication and revision ([`.github/workflows/refresh-private-capture.yml:20-55`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/.github/workflows/refresh-private-capture.yml#L20-L55)). The Azure job uses the configured image ([`infra/azure-capture/main.bicep:192-200`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/infra/azure-capture/main.bicep#L192-L200)). Require synthetic checks of the exact released digest before marking it eligible. Retain the existing source, plan and environment checks.

**Cheapest test.** Model two different digests for one revision. A test receipt for only the first must leave the second ineligible. A matching receipt should allow the existing unchanged-template path ([`tools/refresh-private-capture.mjs:57-77`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/refresh-private-capture.mjs#L57-L77)). Measure additional CI time before choosing whether to share a built image across jobs.

<a id="finding-h"></a>

### H · P1 recorder, P2 resolver · Remove two verified duplications

**Measured · high confidence · M each · medium risk.**

| Duplication | Proposed boundary | Cheapest disproof and acceptance |
| --- | --- | --- |
| [`tools/nodoc-recorder/background.js:1-270`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/nodoc-recorder/background.js#L1-L270) and [`tools/nodoc-recorder/panel.js:4-273`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/nodoc-recorder/panel.js#L4-L273) are byte-identical | One static portal configuration shared by both extension contexts and the three generator readers. Replace the source regex at [`tools/portal-discovery-metadata.mjs:902-910`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/portal-discovery-metadata.mjs#L902-L910) with structured input. | Compare IDs, aliases and ordering across both contexts and generated reports. Exercise the extension loading model and the panel VM tests. Stop if the proposed packaging requires extra permissions or startup races. |
| [`plugins/docusaurus-scalar/src/index.js:65-203`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/plugins/docusaurus-scalar/src/index.js#L65-L203) and [`tools/spec-quality-lib.mjs:51-189`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/spec-quality-lib.mjs#L51-L189) contain two near-identical 139-line resolver blocks | One pure reference resolver with separate loading adapters. Keep it available to the container via [`infra/azure-capture/Dockerfile:27-32`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/infra/azure-capture/Dockerfile#L27-L32) and compatible with both module formats. | Shadow both implementations against all 22 specs and fixtures for escaped pointers, cycles and siblings. Require identical bundles, anchors and error behavior before retiring either copy. |

The recorder migration must update [`tools/generate-portal-coverage-ledger.mjs:43-49`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/generate-portal-coverage-ledger.mjs#L43-L49), [`tools/generate-portal-crawl-baseline.mjs:69-73`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/generate-portal-crawl-baseline.mjs#L69-L73) and [`tools/generate-recipe-audit.mjs:234-238`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/generate-recipe-audit.mjs#L234-L238) together. The two changes could retire about 409 gross duplicate lines before adapters and tests. Net reduction will be smaller. Keep manifest permissions explicitly reviewable.

**Dependency cleanup.** There are no direct source imports of `@iconify/react` or `@ai-sdk/react` in the snapshot. Test their removal separately. [`docusaurus.config.ts:11-19`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/docusaurus.config.ts#L11-L19) resolves a hoisted AI entry and a PostCSS preset, and Scalar also brings AI dependencies ([`package-lock.json:7057-7063`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/package-lock.json#L7057-L7063)). Declare directly used packages such as `yaml` and `js-yaml` at compatible versions ([`tools/source-review-code-gates.mjs:3`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/source-review-code-gates.mjs#L3), [`tools/tests/monthly-review.test.mjs:8`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/tests/monthly-review.test.mjs#L8)). Require clean installation, build, typecheck and converter parity. A missing static import alone does not prove removability.

<a id="finding-i"></a>

### I · P2 · Reuse immutable inputs before introducing a cache

**Static call model · M for first step, L for consolidation · medium risk.** Count calls to `loadBundledSpecification` on a successful full run. Exclude Scalar's own loader, parsing inside a bundle, independent validators and Postman.

| Phase | Full passes × 22 | Evidence |
| --- | ---: | --- |
| Quality, portal ledger, live ledger, context ledger and monthly IDs | 5 × 22 | [`package.json:41`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/package.json#L41), [`tools/spec-quality-lib.mjs:1600-1614`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/spec-quality-lib.mjs#L1600-L1614), [`tools/spec-quality-lib.mjs:1627-1640`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/spec-quality-lib.mjs#L1627-L1640), [`tools/spec-quality-lib.mjs:1667-1681`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/spec-quality-lib.mjs#L1667-L1681), [`tools/spec-quality-lib.mjs:1733-1746`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/spec-quality-lib.mjs#L1733-L1746), [`tools/spec-quality-lib.mjs:1794-1807`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/spec-quality-lib.mjs#L1794-L1807) |
| Public coverage | 2 × 22 | Inventory plus another load per spec in [`tools/portal-refresh-inventory.mjs:127-137`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/portal-refresh-inventory.mjs#L127-L137) |
| Operation index | 2 × 22 | [`tools/generate-operation-index.mjs:13`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/generate-operation-index.mjs#L13) calls [`tools/site-artifacts.mjs:110-117`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/site-artifacts.mjs#L110-L117) |
| Site post-build | 2 × 22 | [`plugins/nodoc-site-artifacts/index.js:14-23`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/plugins/nodoc-site-artifacts/index.js#L14-L23) calls the same loader again |

That gives **198 calls during generation plus 44 in post-build**. Reuse the document during each inventory pass to remove 44 and 22 respectively, leaving 176 across both phases. A later single-process generator could target 22 calls for generation alone, replacing the earlier generation estimate. Do not add these overlapping savings. Keep the defensive clone at [`tools/site-artifacts.mjs:69-75`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/site-artifacts.mjs#L69-L75). Avoid durable caches until profiling shows a need for invalidation complexity.

**Cheapest test.** Count calls, elapsed time and peak resident memory on the same machine for three paired runs. Compare the seven site-data outputs byte-for-byte, then site artifacts, deep links and checksums. Abandon broader sharing if it increases peak memory materially or delivers little time improvement.

**Secondary opportunities.** With 2,038 previews across 22 folders, creating each folder once and handling missing files on read could avoid 2,016 repeated directory calls and 2,038 existence checks ([`plugins/nodoc-site-artifacts/index.js:30-39`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/plugins/nodoc-site-artifacts/index.js#L30-L39), [`tools/validate-site-artifacts.mjs:82-104`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/validate-site-artifacts.mjs#L82-L104)). Time that small change separately and keep duplicate, size and missing-file checks. Full Postman parity invokes two CLI processes per collection, 44 in total ([`tools/generate-postman-collections.mjs:712-750`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/generate-postman-collections.mjs#L712-L750)). Preserve full parity unless timings justify scoped PR checks. Test shared-input and UI-only changes against the full result before narrowing anything.

<a id="finding-j"></a>

### J · P1 navigation, P2 release consistency · Connect a task to the right artifacts

**Static product review plus index checks · S then M · low to medium risk.**

- **Make gap counts actionable.** The coverage definition describes responses ([`src/pages/coverage.tsx:151-155`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/src/pages/coverage.tsx#L151-L155)), but [`tools/portal-refresh-inventory.mjs:54-70`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/portal-refresh-inventory.mjs#L54-L70) also inspects requests. Current counts agreed with the operation index for all 22 specs in my comparison. Link them to the existing `spec` and `gap` filters ([`src/pages/operations.tsx:51-57`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/src/pages/operations.tsx#L51-L57)). Explain the field or media location in previews. Test a request-only gap and a missing example on an error response. Historical aggregates cannot identify individual operations.
- **Clarify local development.** Home links into scoped search ([`src/pages/index.tsx:65-74`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/src/pages/index.tsx#L65-L74)). The UI fetches JSON ([`src/pages/operations.tsx:137-146`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/src/pages/operations.tsx#L137-L146)) produced by `postBuild` alongside its fallback download and previews. Document `npm run preview` ([`package.json:68`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/package.json#L68)) for the complete journey. Try a clean `npm start` and preview side by side before building dev-server integration. Verify each path from card to search to preview to Scalar.
- **Drop stale catalog counts.** The Graph seed at [`src/data/siteData.ts:116-119`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/src/data/siteData.ts#L116-L119) says two. Generated data says three ([`src/generated/specQuality.ts:236-241`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/src/generated/specQuality.ts#L236-L241)) and currently wins at [`src/data/siteData.ts:512-518`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/src/data/siteData.ts#L512-L518). Require an exact join by stable spec ID before removing fallback counts. A missing join should fail a catalog test instead of quietly displaying an old number.
- **Bind downloads to the same release.** The site catalog hashes OpenAPI bundles ([`tools/site-artifacts.mjs:167-197`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/site-artifacts.mjs#L167-L197)), while collection links follow moving main ([`src/data/siteData.ts:93-95`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/src/data/siteData.ts#L93-L95)). Generate an additive release manifest keyed by spec ID with revision, bundle and collection digests, and commit-pinned links for both source and collection ([`src/pages/index.tsx:85-98`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/src/pages/index.tsx#L85-L98)). Reuse the existing mapping in [`tools/generate-postman-collections.mjs:23-48`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/generate-postman-collections.mjs#L23-L48). Preserve existing public URLs and JSON shapes. Verify a build from A still retrieves A's bytes after B changes a collection.
- **Test what readers receive.** Offer the local catalog-verified Defender bundle as an input to the existing synthetic example. Compare its result with source-based acceptance, then alter a fixture bundle and require digest rejection. Check extensionless previews and CORS through local HTTP against [`wrangler.jsonc:8-10`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/wrangler.jsonc#L8-L10) and [`static/_headers:1-13`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/static/_headers#L1-L13). File validation cannot verify HTTP behavior.

## Independent review record

The first six reviewers worked in two waves of three without seeing one another's findings. The lead checked the evidence and grouped overlapping recommendations above.

| Reviewer | Main independent conclusion | Disposition |
| --- | --- | --- |
| 1 · Architecture | Reconstruct the refresh baseline consistently and put approval and scheduling decisions in one place | **C, D**. Keep the report-only boundary |
| 2 · Code reduction | Collapse redundant CI steps and reference resolvers, check direct dependencies | **F, H, I**. Measure before removing dependencies |
| 3 · Efficiency | Reuse loaded specs and reduce repeated test and file operations | **F, I**. Retain full parity checks unless timings justify narrowing them |
| 4 · Data contracts | Distinguish synthetic Postman examples, draft ownership and status-specific evidence | **B, C, E**. Keep the narrow source review gate |
| 5 · Reliability | Verify monthly identity, final rotation status, CI triggers and tested image identity | **A, F, G**. Preserve the existing recovery protocol |
| 6 · Product | Give developers a reproducible path from current gaps to tested downloads | **J**. Keep static hosting and scoped search |

## Target architectures

**Incremental target — recommended.** Retain the repository, CLI entry points and static deploy. Each decision has one implementation and each projection consumes a consistent snapshot. Keep private evidence handling independent of site generation. Share the resolver first, then the in-memory document per build phase. Introduce release metadata additively and run old and new outputs side by side. Revert the consuming adapter if a parity check fails.

**Ambitious target — conditional.** Separate contract processing, review decisions and publication into internal packages with explicit inputs. A versioned public release would contain bundles, collections, a manifest and synthetic acceptance results. The site and example tools would consume that release. The private workflow would continue to hand off only reviewed changes and approved aggregates.

```mermaid
flowchart LR
  A["Private review decisions"] -->|"Approved changes only"| B["Authored contracts and public aggregates"]
  B --> C["Shared contract library"]
  C --> D["Reproducible release build"]
  D --> E["Revision manifest and artifacts"]
  E --> F["Static documentation"]
  E --> G["Offline client acceptance"]
  G --> H["Publication check"]
  F --> H
```

This is a multi-week direction with migration and versioning overhead. Pilot the Defender task through a clean release directory first. Require existing routes, collection identities, checksums and offline results to survive. Expand only if independent clients reuse that boundary or measured build and release drift persists. A new service or database would add operational work without evidence of demand. Stress-test a synthetic tenfold catalog before reconsidering static search.

## Keep as-is

- Independent source review and per-write receipt revalidation ([`tools/source-review-workflow.mjs:53-89`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/source-review-workflow.mjs#L53-L89)). Sharing a decision function should preserve checks at each handoff.
- Historical observation windows, explicit unknowns and allowlisted public aggregates ([`tools/public-coverage.mjs:6-19`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/public-coverage.mjs#L6-L19), [`tools/generate-public-coverage.mjs:11-32`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/generate-public-coverage.mjs#L11-L32)). Count each observation once and distinguish discovery, enrichment and freshness.
- Exact-plan recovery, archive readback and guarded publication. An interrupted run remains a review decision.
- Lazy Scalar loading, script-free previews, scoped static search and fingerprinted asset caching ([`plugins/docusaurus-scalar/src/index.js:526-531`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/plugins/docusaurus-scalar/src/index.js#L526-L531), [`tools/validate-site-artifacts.mjs:96-104`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/tools/validate-site-artifacts.mjs#L96-L104), [`static/_headers:8-13`](https://github.com/nathanmcnulty/nodoc/blob/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06/static/_headers#L8-L13)).
- Checked-in collections while downstream links and seeded generation depend on them. Keep the loopback-only example and its explicit synthetic evidence limits.

## Prioritized roadmap at the baseline

| Priority | Sequence | Exit criterion |
| --- | --- | --- |
| **P0** | Add failing fixtures for A and B first. Reproduce D before implementing a baseline change. | Wrong identity, period and status are refused. Valid edits survive and unrelated drift fails. |
| **P1** | Cover aggregate changes in CI, consolidate Linux tests, resolve ambiguous private selections, distinguish partial proposals from approvals, align budgets and controller status, label synthetic examples, clarify gaps and local preview, consolidate recorder configuration and distinguish incomplete rotations. | Test and skip coverage maintained, customer-visible claims accurate, recorder coverage unchanged. |
| **P2** | Bind image checks to release identity. Consolidate the resolver before build reuse. Migrate any confirmed curated examples before independent Postman generation. Add release-linked downloads and client acceptance. | Parity, runtime and memory measurements recorded. Release bytes match what the example consumes. |
| **P3** | Pilot internal package boundaries and one complete release-driven task. | Expand only after proving a second consumer benefits or persistent cost justifies the migration. |

## Challenge review and disagreements

Reviewer 7 endorsed the incremental target after corrections. The lead reconciled the following points against the pinned source.

| Challenge | Resolution |
| --- | --- |
| Does an accepted candidate amount to final authorization? | **No.** The existing fixture expects subset proposals and preparation has separate checks. Lowered C to P1. Added the reproduced zero-PR budget case, which has a clear expected outcome. |
| Does a portal check alone solve monthly attribution? | **No.** Added the inverse Graph month mismatch and order-dependent private selection after reproducing both. The latter belongs in private reconciliation. |
| Does the Graph mismatch affect current data? | All three contracts agree with their declared success statuses. The stale fallback explains the conflicting two-operation count. The validator still accepted the mismatched fixture. |
| Can D be called a confirmed failure? | The review exercised only the shape change. The scalar regression was the proposed test. The [later investigation](implementation-tracker.md#final-verification-and-operational-notes) confirmed the defect. |
| Is a new platform justified by the size and build counts? | The review found no measured runtime case. Retain scoped search and full converter parity. The review also added the missing converter configuration trigger and separated gross duplicated lines from potential net savings. |

## Verification and limits of the baseline review

- Node 24.24.0 was available locally. The project pins 24.22.1. In the clean archive, `node --test --test-isolation=none tools/tests/{operation-previews,operation-search-data,recorder-evidence}.test.mjs` passed 23 tests with no skips. Direct checks covered index cardinality, distinct preview keys, search sizes, current coverage parity, December JSON parity and recorder duplication.
- NoDoc's full dependencies were absent. For isolated function probes of A, B, C and E, an in-memory Node import hook supplied throwing placeholders for unavailable third-party packages on unused branches. No repository function was replaced. A used temporary synthetic files and an in-memory packet comparison, B used the checked-in validator fixture, C used a synthetic partition derived from the planner fixture and a minimal manifest with no portals for controller checks, and E exercised merge and selection helpers. D exercised only the pure contract shape function. These probes do not constitute full integration runs.
- The baseline review included no full site build, converter run, dependency installation, live tenant work, private archives, browser sessions, cloud inspection, deployment or branch-policy checks. The review sampled operation journeys and inspected architecture across components. It did not validate every YAML entry or every consumer. This review did not measure runtime savings, infrastructure state or operator costs. The [implementation measurements](implementation-tracker.md#measurements) cover the later experiments.
