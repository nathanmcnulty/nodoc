# NoDoc architecture implementation tracker

The [architecture review](architecture-review.md) describes the 27 December 2026 baseline at `fe8abf6`. This tracker records the changes that followed, through `2bed359` on 28 December 2026 (UTC).

**28 December 2026 · 16 of 16 implementation PRs merged.** [Compare the full campaign](https://github.com/nathanmcnulty/nodoc/compare/fe8abf6d6b2075f531560df1c2bbae9f08ae3f06...2bed359e8b37a33b41f4eaeeb9662345455f9da7). Each PR received independent Grok and DeepSeek reviews and a final Astra review. The [merge record](#merged-and-verified) lists each reviewed commit and links to its squash on main. Operators restoring older captures can go directly to [archive migration](#archive-migration).

## Delivery by wave

| Wave | Review | Original goals and acceptance criteria | Status |
| --- | --- | --- | --- |
| 1.1 | A, B | Bind monthly runs to portal and period. Require evidenced Graph success statuses to have matching contracts. Check missing, swapped and rollover data. | [#292](https://github.com/nathanmcnulty/nodoc/pull/292) merged |
| 1.2 | D | Reproduce the rejection of a schema addition under an existing media entry. Reconstruct the pre-edit inventory without weakening unrelated drift checks. | [#293](https://github.com/nathanmcnulty/nodoc/pull/293) merged |
| 2.1 | A follow-up | Resolve ambiguous private proposal evidence. Keep run identity private and test reversed input order. | [#294](https://github.com/nathanmcnulty/nodoc/pull/294) merged |
| 2.2 | C | Reconcile advisory status and reason with budget decisions. Count destinations, edits and pending groups separately. Distinguish provisional recommendations from approvals and new drafts from agent-eligible changes. | [#295](https://github.com/nathanmcnulty/nodoc/pull/295) merged |
| 3.1 | F | Exercise report-only and converter-only changes, remove redundant CI entries and duplicate tests with equivalent converter coverage. | [#296](https://github.com/nathanmcnulty/nodoc/pull/296) merged |
| 3.1b | F, G | Bound retries of transient failures downloading the same public Graph YAML. Require exhausted retries and integrity failures to block publication. | [#297](https://github.com/nathanmcnulty/nodoc/pull/297) merged |
| 3.2 | H | Audit direct and transitive dependencies. Confirm removals with clean install, build, types and parity tests. | [#298](https://github.com/nathanmcnulty/nodoc/pull/298) merged |
| 4.1 | H | Consolidate recorder configuration. Prove extension and generator parity without broader permissions. | [#299](https://github.com/nathanmcnulty/nodoc/pull/299) merged |
| 4.2 | H | Share reference resolution across loading adapters. Compare 22 specifications, anchors, cycles, sibling fields and failure behavior. | [#300](https://github.com/nathanmcnulty/nodoc/pull/300) merged |
| 5 | I | Reduce repeated parsing and measure possible preview I/O savings. Require output parity and paired runtime and memory measurements. Keep full collection checks unless evidence justifies narrowing. | [#301](https://github.com/nathanmcnulty/nodoc/pull/301) merged |
| 6.1 | E | Show synthetic qualifiers on all affected Postman responses and retain legacy IDs. | [#302](https://github.com/nathanmcnulty/nodoc/pull/302) merged |
| 6.2 | E | Give authored values precedence, guard removed examples, migrate any reviewed overrides and stabilize converter placeholders. | [#303](https://github.com/nathanmcnulty/nodoc/pull/303) merged |
| 7.1 | G | Count pending entries and identify incomplete final scheduled rotations without changing execution. | [#304](https://github.com/nathanmcnulty/nodoc/pull/304) merged |
| 7.2 | G | Require synthetic checks for the released image digest while preserving source, plan and environment checks. | [#305](https://github.com/nathanmcnulty/nodoc/pull/305) merged |
| 8.1 | J | Link current gap counts to filtered results, describe request and response locations, require exact catalog joins and document preview behavior. | [#306](https://github.com/nathanmcnulty/nodoc/pull/306) merged |
| 8.2 | J | Pin source and collection links, check the local client against the published bundle and exercise a two-revision change. | [#307](https://github.com/nathanmcnulty/nodoc/pull/307) merged |
| 9 | Target architecture | Assess the release pilot, additional consumer demand, measured costs and compatibility. Proceed with larger redesigns only for demonstrated benefits. | Assessment complete. Keep static search and internal modules. Revisit expansion when demand or performance changes. |

## Delivery and review process

The existing main-branch automation publishes an image and runs a gated template refresh after a successful publish. Both workflows succeeded for each of the first three squash merges. The #294 [refresh run](https://github.com/nathanmcnulty/nodoc/actions/runs/52188022292) completed the template step. A successful step does not establish that the template changed. No separate workflow dispatch or tenant capture was requested by this campaign. The [#295 publisher](https://github.com/nathanmcnulty/nodoc/actions/runs/52189789796/job/161386544390) stopped during the build on the same upstream Graph HTTP 503 seen on #293. No image was pushed. The [refresh](https://github.com/nathanmcnulty/nodoc/actions/runs/52189962090) skipped. The next ordinary merge, #296, passed both [publication](https://github.com/nathanmcnulty/nodoc/actions/runs/52191327034) and [refresh](https://github.com/nathanmcnulty/nodoc/actions/runs/52191780847). No separate retry was dispatched.

The delivery rules called for isolated worktrees and independent reviews by Grok and DeepSeek. Astra addressed confirmed issues and a fresh Astra reviewer examined the final commit. Integration required an up-to-date base, renewed review after changes, the protected `site` check and applicable CI. Live tenant work, private evidence, manual deployments and authorization changes were outside the campaign.

## Final verification and operational notes

The [final main commit](https://github.com/nathanmcnulty/nodoc/commit/2bed359e8b37a33b41f4eaeeb9662345455f9da7) matches the last reviewed tree. Of the 802 paths compared with the isolated rehearsal, 799 matched exactly. The three differences were the recorder regression test from #299 and the multipart generator and regression test from #303. The converter-enabled suite passed 781 tests with one local Azurite skip covered by the container job. The build still logs Scalar import, CSS minimization and catalog anchor warnings. The anchor exists in the rendered home page.

The public [release manifest](https://nodoc.nathanmcnulty.com/openapi/release.json) reported `2bed359e8b37a33b41f4eaeeb9662345455f9da7` on 28 December. After substituting the squash revision for the reviewed branch revision, the entire parsed manifest matched the local build. Download checks covered all 66 public files. The 22 OpenAPI bundles and 22 Postman collections matched their SHA-256 digests and lengths. The 22 pinned OpenAPI entrypoints matched the checkout byte for byte. The manifest and all bundle responses allowed cross-origin reads. The public bundle URLs follow the current site, so a consumer using a saved manifest should verify the bytes before use.

Final main checks passed for [site validation](https://github.com/nathanmcnulty/nodoc/actions/runs/52212888228), [image publication](https://github.com/nathanmcnulty/nodoc/actions/runs/52212888180) and [automatic refresh](https://github.com/nathanmcnulty/nodoc/actions/runs/52213415026). The published digest verification took 33 seconds on this run. No template change is inferred from successful refresh. No manual deployment or live tenant capture was performed.

Wave 1.2 confirmed and fixed the schema eligibility defect in [finding D](architecture-review.md#finding-d). The [wave 5 measurements](#wave-5-build-measurements) confirmed the bundle load counts in [finding I](architecture-review.md#finding-i) and measured the time saved. All implementation milestones closed.

### Archive migration

Waves 1.1 and 2.1 addressed [monthly attribution and ambiguous proposals](architecture-review.md#finding-a). For [offline comparison](capture-monthly/README.md#offline-comparison), check both months. Each present `discovery-run.json` needs the expected `brief.specId` and a valid UTC `startedAt` in the requested month. Leave legacy runs without those fields out of the comparison roots. Conflicting metadata stops comparison. Never infer identity from a directory.

Before [proposal review](capture-monthly/README.md#archive-backed-luna-source-proposals), check each portal with added or changed operations in older `drift.private.json` files. If its row lacks a valid `inputDigest`, repeat the comparison from the original archives in a fresh output directory and regenerate refresh analyses from the same unchanged captures. Keep digests private and reconcile ambiguous matches before retrying. Baseline-only drift with no additions or changes remains usable.

### Other compatibility notes

- Keep the rotation reporting cutoff in sync with the day-three schedule. Require a new publication for older image records without a verification receipt.
- Edit Postman examples in the specifications. Only IDs are retained from existing collections. Recheck both seeded and clean conversions when changing the pinned converter.
- A clean Git checkout pins source and collection links. A dirty tree or unpacked archive uses a null revision and moving main links. A locally pinned commit must be available on GitHub for those links to work.

### Total change against the baseline

Grouped from `git diff --numstat fe8abf6 2bed359`. Counts reflect net edits between endpoints. Intermediate reductions overlap with later additions.

| Files | Count | Added lines | Removed lines | Net |
| --- | ---: | ---: | ---: | ---: |
| JavaScript and TypeScript in tools, plugins and src, excluding tests | 39 | 1,356 | 1,423 | −67 |
| Tests in tools/tests | 20 | 1,373 | 124 | +1,249 |
| Generated Postman collections | 21 | 3,553 | 3,572 | −19 |
| Workflows, shell and HTML | 4 | 69 | 91 | −22 |
| Package manifest and lockfile | 2 | 18 | 215 | −197 |
| Markdown | 9 | 130 | 49 | +81 |
| **Total** | **95** | **6,499** | **5,474** | **+1,025** |

## Measurements

### Combined rehearsal on December 28

An isolated checkout combined the reviewed #296 tree with #297 and all ten queued implementations through 8.2. The manager compared all 802 paths with the source commits, merging the two independent edits to the workflow and Azure README and using the shared resolver import for the generator. The resulting Git tree was `71bc9a14f67088cd3a3819c8dcf22e7bc5ccfbf9`. The [final comparison](#final-verification-and-operational-notes) identified three changed files. The #299 correction affected only the `tools/tests/recorder-evidence.test.mjs` fixture loader. Each PR also went through review and CI.

A fresh offline install produced 1,623 packages. Converter-enabled tests passed 781 cases with zero failures and one local Azurite skip. Quality, metadata, evaluations, generated data, all 22 collection comparisons, production build, validation of 22 manifest entries and 2,038 indexed operations and previews, and typecheck passed. The clean Git checkout supplied the revision. The manager compared each source and collection with Git, verified all published digests and lengths and checked synthetic acceptance and same-length tamper rejection. No tracked output changed.

### Wave 8.2 release pilot

The local clean Git checkout at `bf44f2720af0a93153e88cb6a2fb82aae6ff1954` pinned all 22 source and collection pairs to the same revision. The manager compared published digests, byte lengths and local Git blobs. Checksums of 2,085 payloads agreed across dirty and clean builds, covering the 22 bundles, catalog, operations, 23 search files and 2,038 previews. The manifest and its link in llms.txt are additive. A local Wrangler preview and Chromium verified 88 pinned links across the two pages, 26 CORS-enabled objects and the path from a Defender card to Scalar. These checks did not contact GitHub to resolve unpublished local revisions.

An isolated directory containing just the public catalog and Defender bundle produced the same synthetic acceptance result as the source path. Changing one byte without changing the file length failed before output. The fixture for revisions A and B verified that A still references its original collection after B changes it. A clean checkout supplies a revision. A dirty tree or archive explicitly uses a null revision and moving links. The public bundle URL still follows the current deployment. Save and verify the bundle alongside its catalog for replay.

### Wave 9 package and publication decision

Keep the shared resolver and build-phase reuse as internal modules. The local release pilot gives the site stable links and demonstrates one synthetic client consuming an exported bundle. A search for the manifest path, client catalog option and acceptance helpers in the pilot checkout found the site generator, its validation and tests, and the Defender example. No second independent client was identified in the repository. External consumer demand is unknown. The existing public endpoints and additive manifest meet the measured need. Keep the full converter parity check.

Defer a separate package hierarchy, durable cache, release service and database. Revisit when a second client needs independent release consumption, repeated mismatches survive the new verification, or measurements show a material remaining bottleneck. Preserve the separation between reviewed public contracts and private evidence. The [final verification](#final-verification-and-operational-notes) covered the integrated revision and public downloads.

### Wave 9 static search decision

Keep scoped static search. On Node 24.24.0 the manager parsed the production JSON, built the same lowercase search text as the operations page and ran five one- and two-term queries. The synthetic case replicated the catalog ten times with distinct spec IDs and titles. Timings are medians across 15 rotating-order runs after two warmups. Search time is per query. Bytes use Node default gzip. These measurements exclude React rendering, browser performance and network latency.

| Scope | Operations | Bytes | Gzip bytes | Parse and prepare | Filter |
| --- | ---: | ---: | ---: | ---: | ---: |
| Defender | 585 | 210,074 | 20,040 | 0.50 ms | 0.04 ms |
| All | 2,038 | 724,102 | 69,266 | 1.66 ms | 0.12 ms |
| Synthetic tenfold | 20,380 | 7,384,689 | 687,378 | 20.56 ms | 1.80 ms |

Preparation is the larger CPU cost. At the current size the measured cost offers little justification for a search service. Revisit if real browser traces on representative devices show slow first interaction or sustained input delay. Replicated data may compress better than a genuinely diverse catalog.

### Wave 6.2 collection migration

An integration rehearsal applied the original changes 3.1 through 7.2 before the 3.1b follow-up to the reviewed 2.2 tree and used the pointer helper from the new shared resolver. With a fresh offline installation of 1,623 packages, 71 tests and all 22 collection parity checks passed. The first checkout test required initializing a disposable Git fixture to supply HEAD. The remaining queued patches applied cleanly to the archive.

The old generator reproduced stale raw and embedded requests and restored a removed response example. Two independent generations from empty output directories on the revised implementation matched all 22 seeded collections after ID normalization. Astra also confirmed byte parity on repeated seeded runs. All 8,148 IDs and 61 synthetic labels survived. The manager’s recursive field comparison found 3,492 changes across 21 collections. These comprise 554 replaced response bodies, 19 removed bodies with no declared content, 459 raw requests, 1,031 query values, 535 path variable values, 888 header values and six collection variable values. Request counts include embedded copies. No other fields changed.

Seeds now carry IDs alone. No evidence established any intentionally curated override. Complex query serialization stays with the converter. Its bundled schema faker is an internal dependency. Require clean and seeded parity after upgrades. The alternative schema mode changed 12,367 fields and remained nondeterministic.

### Wave 3.1 Linux test timings

For successful Linux test steps on each reviewed SHA, subtract the GitHub step start timestamp from its finish timestamp. Values are seconds on shared hosted runners. Exclude queueing, setup, builds and the other jobs. Before consolidation the two scoped steps together took 25–33 seconds. They executed files also covered by discovery, with the converter enabled only in the evidence step. The four combined totals ranged from 242 to 319 seconds.

| PR run | Scoped capture | Evidence | Discovery | Total |
| --- | ---: | ---: | ---: | ---: |
| [#292](https://github.com/nathanmcnulty/nodoc/actions/runs/52182220617) | 21 | 12 | 277 | 310 |
| [#293](https://github.com/nathanmcnulty/nodoc/actions/runs/52184085220) | 18 | 9 | 229 | 256 |
| [#294](https://github.com/nathanmcnulty/nodoc/actions/runs/52186104557) | 17 | 8 | 217 | 242 |
| [#295](https://github.com/nathanmcnulty/nodoc/actions/runs/52188201846) | 21 | 11 | 287 | 319 |
| [#296](https://github.com/nathanmcnulty/nodoc/actions/runs/52189916022) | — | — | 265 | 265 |
| [#297](https://github.com/nathanmcnulty/nodoc/actions/runs/52191395750) | — | — | 391 | 391 |

The first consolidated run took 54 seconds less than #295 on the same test sources and 18 seconds less than the median of the previous four totals. It falls inside the earlier range. The reduction from 101 to 84 test file invocations is verified. The next consolidated run took 391 seconds on changed sources. Runner variation and different test workloads prevent attributing either timing difference to consolidation. There is no verified sustained runtime saving.

### Wave 5 build measurements

Astra compared the local resolver commit with the reuse change in three alternating pairs. Generation time is the sum across seven sequential processes. Peak memory is the largest process RSS. Plugin time excludes Webpack. Load varied on the shared host, so these are local phase measurements.

| Order | Generation seconds, before → after | Peak KiB | Plugin seconds, before → after | Peak KiB |
| --- | --- | --- | --- | --- |
| Before first | 19.176 → 12.658 | 322,608 → 331,512 | 4.651 → 2.182 | 371,572 → 377,696 |
| After first | 24.512 → 16.593 | 322,632 → 291,936 | 5.847 → 3.811 | 402,728 → 359,044 |
| Before first | 25.429 → 22.697 | 320,284 → 349,392 | 6.473 → 3.427 | 402,036 → 322,240 |

The generation median fell 32.3% and the plugin median fell 41.4%. Independent instrumentation verified bundle loads of 154 and 22, respectively, down 66 total. All seven generated outputs and 2,086 plugin files matched. The existing clone, anchor count and per-process isolation remain. Six additional pairs measured median paired savings of 36.3 ms for fewer directory calls and 5.7 ms for eliminating existence checks. Both regressed in individual pairs. Retain the simpler current preview implementation. No durable cache is justified by these results. On the integrated #300 and #301 builds the manager hashed each published file and all eight tracked files under src/generated separately. All 2,094 file paths and digests were equal.

### Corrections and regression evidence

Grok initially flagged a possible cross-script scope error on #299. Chromium 156 on loopback loaded the actual configuration and resolved the bare identifier in a subsequent classic script, a dedicated worker and a service worker after import. All saw 19 records and 55 URL patterns. The identifier was absent as a property of the global object, as expected for a lexical binding. A worker without the import raised ReferenceError. Replacing the 270-line literal with the single import reproduced the complete worker file byte for byte. This tests script semantics without loading a privileged extension. Grok withdrew the blocker and DeepSeek accepted the file comparison. CodeQL separately flagged the HTML extraction expression in the new test. The fix checks a fixed list and exact script order. Reordered, missing and duplicate fixture scripts each failed as intended. GitHub cleared the CodeQL check and resolved its thread on `1c8c2db`. All three in-repository generator callers pass the new array. Direct users of the internal source-text helper would need to migrate. Keep the historical fingerprint as a migration check, updating it deliberately with future configuration edits.

DeepSeek raised an issue on the initial #295 diff. With one available PR, an alphabetically earlier mixed manual group consumed the budget before a fully eligible group. A two-destination synthetic probe reproduced zero expected PRs at a limit of one. Corrected in `85815b1`. The planner now allocates budget to fully eligible groups first. Nine tests passed. The same probe returned the eligible destination alone at one, neither at zero and both at two. The manual count reflects the actual assignment route, including groups deferred by budget.

#295's revised commit passed 736 tests, with the Azurite integration skipped locally. The earlier revision passed 735. Both passed build, typecheck, spec and data checks, all 22 Postman comparisons and artifact validation.

For 4.2, the original Scalar matcher used different Unicode case handling for HTTP schemes. An initial shared predicate changed behavior on a long-s character. The corrected shared resolver takes a predicate from each adapter. Bundle parity covered 6,833,918 serialized bytes, and the change removes 138 production lines or 35 including tests.

Before 6.1 and 6.2, seeded conversion matched all 22 collections twice. Clean and seeded outputs differed on 20 after normalizing IDs. Across 2,038 requests and 6,088 responses, the first pair differed on 1,038 requests including their embedded responses. Five clean generations exposed converter randomness. The audit found 61 lost synthetic labels across 14 collections, including 18 in M365 Admin. A naive rename lost the prior ID in the fixture. The recognized legacy name preserved it.

The audit also found one raw body and nine query fields overriding explicit examples, 19 response bodies without declared content, and schema and media differences requiring reconciliation. Repeated presence in Git does not establish curation. All 147 authored response examples resolved by the previous generator matched at audit time. The synthetic fixture reproduced a seed overriding a changed request and restoring a removed response. The 6.1 change addresses labels alone. The 6.2 migration addresses value selection separately.

Wave 8 local HTTP baseline at `bb75e24` used the pinned Wrangler 4.152.0 with remote bindings disabled. All 22 scoped search files and one extensionless operation preview per spec matched their build bytes. The filtered operations route and Defender reference route matched their HTML files. CORS allowed a test origin on the 23 OpenAPI files, operations index and llms.txt. The homepage served the catalog ID. On clean `npm start`, requests without an Accept header returned 404 for data files. Browser-style requests returned the same 2,208-byte HTML shell for all tested JSON and preview URLs. The [merge record](#merged-and-verified) covers the subsequent browser checks for #306 and #307.

In the initial 2.2 patch, two synthetic offline items with identical `portal` and `spec` metadata and both distinct-key limits set to one yielded only one selection. The scheduler charged the same key twice. The follow-up covers distinct-key accounting independently of the action limit.

Wave 5 baseline at `bb75e24` — an external Node module hook counted each entry into `loadBundledSpecification`. The seven site-data scripts called it 22, 22, 22, 22, 44, 44 and 22 times in script order (198). The site artifact post-build plugin added 44. All 2,086 files emitted by the isolated plugin matched the full build byte for byte. Generated tracked files stayed clean. The three Teams operations lacking Scalar anchors are part of this baseline. The [wave 5 results](#wave-5-build-measurements) include paired timings and integrated output comparisons.

#294 passed build, types, metadata, evaluations, generated data, spec quality, all 22 collection checks and artifact validation. The full suite passed 730 tests with only the optional Azurite case skipped. DeepSeek asked whether multiple selections could overwrite a proposal. The packet allows one candidate per specification (`monthly-review.mjs:38–42`), the reviewer rejects duplicate IDs (lines 73–79) and each selection writes to its own indexed directory (`monthly-archive-proposals.mjs:106–114`).

For 3.2, two React integrations were removed and eight previously hoisted direct dependencies were declared. Non-root lock entries fell from 1,690 to 1,676, with zero additions or changes to retained entries. Offline installs went from 1,637 to 1,623 packages. The builder measured 11.11 MiB less installed file data excluding cache. The lockfile lost 7,205 bytes. Separate directories yielded different hashed asset names. Independent clean builds at the same path with the same sources and only the two dependency files changed had identical relative paths and SHA-256 values across all 2,278 files. Both passed artifact validation. DeepSeek flagged possible version drift because logger and utils are pinned exactly while core allows compatible updates. Check the three together during Docusaurus upgrades.

For 4.1, one shared table preserved 19 records, 55 URL patterns, order, aliases, manifest permissions and five generated outputs. The difference against the original tree is 367 additions and 573 deletions across 11 files, a net reduction of 206 lines including tests. VM tests were supplemented with Chromium classic script tests on loopback. The privileged extension itself was not run.

A 1.2 and 2.1 integration rehearsal resolved one overlapping line by preserving the new snapshot signature and the capture ID helper. All 40 combined tests passed in a fresh Git fixture (tree `ccac258513c637b1940e2f9078eff86f28fc161a`). Three initially required a Git revision, absent from the raw source archive. This tree matches the reviewed 2.1 commit `bb75e24`.

For 3.1, a local check used Node’s `path.matchesGlob` on every tracked path at `92d6877`. Both event filters retained all 765 existing matches and added three files (the converter config, the December aggregate and its README). A future synthetic monthly file also matched. All 17 scoped test invocations are covered by the 84-file suite, and the converter flag moves to that suite. Windows and image job definitions compared equal. This verifies the local filter simulation. At `fc75124` both event simulations retained the same coverage, the flagged converter ran in the full suite and the GitHub Windows and image jobs passed.

#293 passed build, typecheck, spec checks, metadata, evaluations, Postman parity, generated data, downloads and previews. Converter-enabled suite passed 725 tests with one optional Azurite skip. Two additional synthetic controls confirmed that parseable edits to the supplied original YAML still fail the digest check. DeepSeek's suggested non-spec override case is excluded by the YAML destination guard. Keep the snapshot boundary and generic loader errors to avoid exposing private paths. Recheck parser integration on upgrades. The first GitHub image build stopped on a Graph source HTTP 503 before running the image checks.

The CI image job for [#292](https://github.com/nathanmcnulty/nodoc/actions/runs/52182220617/job/161362133633) passed every step, including the Azurite SDK case. After two provider failures, Grok 4.7 passed the entire diff with one line of context. Fresh Astra 6.3 High confirmed the reviewed commit and passed the final diff.

DeepSeek passed #292 and independently reran all 20 focused tests. Retain variable fractional precision because it cannot change the UTC period. The existing Graph JSON schema policy still excludes bodyless 204 responses. All three current contracts use 200. Decide how to admit bodyless evidence separately if a real case arises.

Commit `cb25526` passed spec quality, portal metadata, evaluation dispositions, generated site data, all 22 collection parity checks, production build, site artifact validation and typechecking. Existing build warnings persisted. The built downloads, operation index and previews validated at 22, 2,038 and 2,038 respectively. Clean full suite with converter enabled and an isolated temporary directory returned 724 passes, zero failures and one Azurite skip in 218.7 seconds. The CI image job covers the skipped case. The worktree remained clean.

On the initial 1.1 diff, the Linux suite with the converter enabled returned 722 passes, two failures and one skipped Azurite integration case. The two failures were in monthly review fixtures. The default temporary directory contained a Git marker, so the fixtures refused to write accounting receipts there. All 14 tests in that file passed on rerun in an isolated temporary directory. The full rerun on `cb25526` passed as recorded above.

On `fe8abf6`, an isolated installation of 1,637 locked packages and one site-data run under Node 24.24.0 left all eight files in `src/generated` byte-for-byte identical to the checkout. The command regenerates seven of them. Generation took 18.74 seconds with 326,180 KiB peak child RSS. The [paired measurements](#wave-5-build-measurements) used separate runs. The production build, artifact validation (22 downloads, 2,038 operations and 2,038 previews) and typecheck succeeded. The build reported existing Scalar dynamic-import, CSS calculation and anchor warnings. The built homepage contains the warned-about `api-catalog` ID. Wave 8 later verified navigation over HTTP.

## Merged and verified

- **8.2 · [#307](https://github.com/nathanmcnulty/nodoc/pull/307)** — Generated the release manifest and verified every link and digest against local Git. The browser confirmed 88 revision links across both catalog pages and CORS on 26 objects. The offline consumer reproduced the source output and rejected a single changed byte. The local suite passed 781 with one optional Azurite skip. Grok, DeepSeek and final Astra passed `a819f824a348c01033beb56da37800e5a1cb2ff9`. All 7 checks passed. Verified squash [2bed359](https://github.com/nathanmcnulty/nodoc/commit/2bed359e8b37a33b41f4eaeeb9662345455f9da7) on main and compared its tree with the reviewed head.

- **8.1 · [#306](https://github.com/nathanmcnulty/nodoc/pull/306)** — Linked 46 gap counts to filters and checked all 22 catalog joins. The original and revised renderers both suppress zero deltas. Local browser checks confirmed filter reload, preview and Scalar navigation. Local suite passed 775 with one optional Azurite skip. Grok, DeepSeek and final Astra passed `3d3b254207d1d373bb2d0b02073fe41b9a8df473`. All 7 checks passed. Verified squash [0fa580c](https://github.com/nathanmcnulty/nodoc/commit/0fa580c529527107a770c6f59257cadbadf069c2) on main and compared its tree with the reviewed head.

- **7.2 · [#305](https://github.com/nathanmcnulty/nodoc/pull/305)** — The same synthetic checks run in CI and on the pulled digest. Refresh requires a matching successful receipt. Local suite passed 769 tests, with the Azurite case covered by the image job. Grok, DeepSeek and final Astra passed `aede7136a1406477c557bd9437e39183ff3d26e9`. All 7 checks passed. Verified squash [46d2db9](https://github.com/nathanmcnulty/nodoc/commit/46d2db92bf5c5f45564db1d182d4afe572a2d49e) on main and compared its tree with the reviewed head. The [publisher](https://github.com/nathanmcnulty/nodoc/actions/runs/52209523010) on `46d2db9` built the image in 218 seconds, pushed and pulled it in 8 seconds, verified the digest in 29 seconds and recorded it in 1 second. These are step durations from one run. The [automatic refresh](https://github.com/nathanmcnulty/nodoc/actions/runs/52210080519) succeeded.

- **7.1 · [#304](https://github.com/nathanmcnulty/nodoc/pull/304)** — Added pending counts and a nonzero exit for incomplete final scheduled rotations. Manual pending work stays nonfatal. Verified the workflow cutoff and upstream validation of the UTC period. The local suite passed 767 tests with one optional Azurite skip. Grok, DeepSeek and final Astra passed `f379f72167d6d4082265d8212afd73e1cda7d7a6`. All 7 checks passed. Verified squash [41da36e](https://github.com/nathanmcnulty/nodoc/commit/41da36e9b83eda59bc1d904ee3815e76df4b2f66) on main and compared its tree with the reviewed head.

- **6.2 · [#303](https://github.com/nathanmcnulty/nodoc/pull/303)** — Rebuilt 21 collections with 3,492 changed fields. Graph research stayed identical. Grok and DeepSeek reviewed the source and structural comparisons. Final review found an enum-order bug in multipart examples. Astra reproduced and fixed it in both copies before fresh reviews. Verified twice from empty outputs across 22 collections after excluding IDs and confirmed all 8,148 seeded IDs unchanged. All 61 synthetic values matched by specification, method and status. Local suite passed 756 with the optional Azurite skip. Grok, DeepSeek and final Astra passed `463bfeb6baeed425cb757113744037b20f5678d5`. All 7 checks passed. Verified squash [3a2710e](https://github.com/nathanmcnulty/nodoc/commit/3a2710e185fb2464fdb0d96dca220f617924cfdc) on main and compared its tree with the reviewed head.

- **6.1 · [#302](https://github.com/nathanmcnulty/nodoc/pull/302)** — Changed only 61 response names across 14 collections. Kept all 8,148 IDs and other values. A converter-supplied qualified name matches exactly. Multiple distinct matches for an unqualified name stop generation. The local suite passed 756 tests with one optional Azurite skip. Grok, DeepSeek and final Astra passed `86cc252231b8fddc0d595fcbcc5db2ae9d80adc8`. All 7 checks passed. Verified squash [bcc3358](https://github.com/nathanmcnulty/nodoc/commit/bcc3358f37dca14a8118f1432d503896eb3d24f1) on main and compared its tree with the reviewed head.

- **5 · [#301](https://github.com/nathanmcnulty/nodoc/pull/301)** — Reused spec bundles. All 2,094 compared file digests matched. 753 local tests passed with the Azurite skip covered in CI. Grok, DeepSeek and final Astra passed `fb282bb8ce59bf3501ce9e877a86c3b2c45c3702`. All 7 checks passed. Verified squash [035e9dd](https://github.com/nathanmcnulty/nodoc/commit/035e9dda81d622f097b9f0ae61d9f0394c688d15) on main and compared its tree with the reviewed head.

- **4.2 · [#300](https://github.com/nathanmcnulty/nodoc/pull/300)** — Shared the document resolver while preserving both loader adapters. 752 tests passed with the optional Azurite case covered by CI. Grok, DeepSeek and final Astra passed `a2a7d08bb5713b051acb19150dd7a166ea9dbed3`. All 7 checks passed. Verified squash [d119308](https://github.com/nathanmcnulty/nodoc/commit/d1193083cdaca1b5301de1883e92f0f9257e7ffe) on main and compared its tree with the reviewed head.

- **4.1 · [#299](https://github.com/nathanmcnulty/nodoc/pull/299)** — Replaced duplicate configuration with one table. Chromium resolved the scope concern. The fixed panel test cleared CodeQL, 747 local tests passed and CI covered the Azurite skip. Grok, DeepSeek and final Astra passed `1c8c2dbb9cc8c6338a0e3a874a1600ed03bfc2a7`. All 7 checks passed. Verified squash [9e4db7e](https://github.com/nathanmcnulty/nodoc/commit/9e4db7ef1d3ac3b038ea1f6238e4e6fd197fd527) on main and compared its tree with the reviewed head.

- **3.2 · [#298](https://github.com/nathanmcnulty/nodoc/pull/298)** — Removed unused React integrations and made eight dependencies explicit. Verified all retained lock entries, the build and 743 tests with one local Azurite skip covered by CI. Grok, DeepSeek and final Astra passed `877962fcfd2e16a1206c47e9fcc0ab9abae05977`. All 7 checks passed. Verified squash [b566935](https://github.com/nathanmcnulty/nodoc/commit/b56693536a8c9f9469f685f78698a4d2fd8e7df4) on main and compared its tree with the reviewed head.

- **3.1b · [#297](https://github.com/nathanmcnulty/nodoc/pull/297)** — Added bounded retries for immutable public Graph YAML, preserving all integrity checks. 743 tests passed with one local Azurite skip covered in CI. Grok, DeepSeek and final Astra passed `cf302cd1c86b63c52c6c4f1ddd1147065cab29b2`. All 7 checks passed. Verified squash [2288673](https://github.com/nathanmcnulty/nodoc/commit/2288673171c8c87c13de34979232d75535457888) on main and compared its tree with the reviewed head.

- **3.1 · [#296](https://github.com/nathanmcnulty/nodoc/pull/296)** — Added monthly and converter CI coverage and removed 17 duplicate Linux test invocations. Local verification passed 736 tests with one Azurite skip covered by CI. Grok, DeepSeek and final Astra passed `fc751242c914f005009c3ba1c9e2bc249d1a4e12`. All 7 checks passed. Verified squash [3813808](https://github.com/nathanmcnulty/nodoc/commit/3813808b58d40140e309dba165a0d2ce94450acc) on main and compared its tree with the reviewed head.

- **2.2 · [#295](https://github.com/nathanmcnulty/nodoc/pull/295)** — Corrected advisory decisions, destination budgets and provisional reporting. After DeepSeek highlighted the mixed-group priority, Astra prioritized fully eligible destinations and added regression tests. Grok, DeepSeek and final Astra passed `85815b146ca5572337e688b72566b8251120511f`. All seven checks passed. Verified squash [436ee33](https://github.com/nathanmcnulty/nodoc/commit/436ee33569965886a71b4b44cf847ed990a90ed3) on main and compared its tree with the reviewed head.

- **2.1 · [#294](https://github.com/nathanmcnulty/nodoc/pull/294)** — Bound private proposal selection to the intended capture, with ambiguous evidence routed to reconciliation. Grok, DeepSeek and final Astra passed `bb75e24cc935c85749e70de8e3a9da77140dd37d`. All seven checks passed. Verified squash [5345d31](https://github.com/nathanmcnulty/nodoc/commit/5345d31cec827df1178175b99f901075978117d6) on main and compared its tree with the reviewed head.

- **1.2 · [#293](https://github.com/nathanmcnulty/nodoc/pull/293)** — Reconstructed original inventory and hashes. The image retry cleared the upstream HTTP 503. Grok, DeepSeek and final Astra passed `e94678420817aa97231c5aaba77dfa4c58750287`. All seven checks passed. Verified squash [7e35da6](https://github.com/nathanmcnulty/nodoc/commit/7e35da6519967f9a119bad033aec347420c54387) on main and compared its tree with the reviewed head.

- **1.1 · [#292](https://github.com/nathanmcnulty/nodoc/pull/292)** — Grok, DeepSeek and final Astra passed `cb25526447015433c56523e57ecbb2ac9efc2879` against `fe8abf6`. All seven checks passed. Verified squash [92d6877](https://github.com/nathanmcnulty/nodoc/commit/92d68779549bb54923be7cfecb70acfe3a72ce13) on main and confirmed its tree exactly matches the reviewed head.
