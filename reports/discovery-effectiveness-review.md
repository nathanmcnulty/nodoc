# How can NoDoc tell when a task changes?

28 December 2026 · [Reviewed revision](https://github.com/nathanmcnulty/nodoc/tree/032632cceff31d4e8b5c6cdcd03b0ee82e4df505) · [Current task catalog](feature-review/tasks.json) · [Release history and follow-up experiment](feature-review/README.md) · [Offline browser experiment](feature-review/papergarden.html)

The revision identifies the repository baseline. The review sessions, public documentation checks and local experiments below are author-reported work on 28 December 2026, performed after that revision. The six specialist reviewers and seventh challenge reviewer used GPT-6.3 Astra with high reasoning. They reviewed repository evidence offline. The author separately consulted Microsoft Learn and ran the local checks.

**Start with the job a person wants to do.** A useful change report can tell someone which task changed, who it affects, what the evidence establishes and whether an officially documented automation option exists. Publish the assessment date and preserve unknowns. Keep CI responsible for repeatable checks. Use Paseo to review ambiguous changes when there is something new to read.

The [previous campaign](implementation-tracker.md) improved attribution, advisory budgets, recorder configuration consistency and reporting of incomplete runs (#292–295, #299, #304). The reduction in bundle loads in #301 concerns building OpenAPI documents. It says nothing about browser JavaScript. The campaign did not establish an increase in endpoint discovery, feature recall or successful user journeys. This review evaluates public reporting and documented tasks. No private captures, live accounts, third-party scripts or undocumented interface discovery were involved.

## What December can tell us

All 19 rows were complete. **Twelve had failed steps.** A completed run can still leave an important task unresolved.

| December 2026 subset | Rows | Observed | Validated | Failed steps | Comparable rows |
|---|---:|---:|---:|---:|---:|
| Repair flag | 12 | 1,077 | 278 | 45 | 0 |
| No flag | 7 | 1,546 | 61 | 0 | 0 |
| Total | 19 | 2,623 | 339 | 45 | 0 |

I grouped [the December report](capture-monthly/2026-12.json) by `recipeNeedsRepair`, summed the three integer columns and counted rows with non-null `new`. All five delta fields were null in every row. The parsed report matched [generated output](../src/generated/monthlyResults.json). Counts sum operation families within each portal, with no global deduplication. In this [first published baseline](capture-monthly/README.md#L40-L44), the flags reflect failed steps alone. There is no measured trend.

Consider the consequences of two tempting shortcuts.

- Dropping every flagged portal would discard **278 of 339** validated counts. A repair flag cannot localize the affected task. A single qualifying success also persists in the family count even if followed by many failures. See [the accumulator and summary](../tools/monthly-capture-results.mjs#L73-L86).
- Dividing 339 by 2,623 cannot estimate task recall. Neither count is a list of expected tasks. The [November assessment](../src/generated/publicCoverage.ts#L15-L32) measured 245 current observations among 2,027 documented operations and recorded 12 latest errors. The source inventory at this revision contains 2,038 operations. The net increase of eleven tells us neither how many operations were added or retired nor how many user features changed.

## Starter register from official documentation

The [original task catalog](https://github.com/nathanmcnulty/nodoc/blob/e201419a3ceed87af3c73526352b4cb5e0ee6d8a/reports/feature-review/tasks.json) presented ten examples from Microsoft Learn, five with separate automation citations. The sample was selected for this experiment and has no portfolio-wide denominator. The four original examples below illustrate the evidence standard. No tenant availability was assessed and no administrative action was performed.

| User goal | Applicability and outcome | Automation evidence |
|---|---|---|
| [Assign a Microsoft 365 group theme](https://learn.microsoft.com/en-us/microsoft-365/admin/setup/customize-your-organization-theme?view=o365-worldwide) | An administrator assigns the theme. A member with one applicable theme sees it in the header. Overlapping assignments can change the outcome. | Unknown in this review |
| [Read Microsoft 365 service updates](https://learn.microsoft.com/en-us/microsoft-365/admin/manage/message-center?view=o365-worldwide) | Message center provides change notices. Only some announcements include release status. | [Graph v1.0 lists service update messages](https://learn.microsoft.com/en-us/graph/api/serviceannouncement-list-messages?view=graph-rest-1.0). Coverage of every UI status field remains unverified. |
| [Apply a SharePoint site theme](https://learn.microsoft.com/en-us/sharepoint/dev/declarative-customization/site-theming/sharepoint-site-theming-overview) | The selected site uses an available custom theme. | [SharePoint Online PowerShell](https://learn.microsoft.com/en-us/powershell/module/microsoft.online.sharepoint.powershell/set-spowebtheme?view=sharepoint-ps) documents the specific action. |
| [Provide a Teams meeting background](https://learn.microsoft.com/en-us/MicrosoftTeams/custom-meeting-backgrounds) | The organization image is available to a Teams Premium user under the relevant policy. Personal uploads are a separate task. | Unknown in this review |

The SharePoint command cannot establish support for the Microsoft 365 group theme just because both tasks mention themes. That distinction is where an editorial reviewer can help. For an unresolved task, retain the supported manual instructions and a dated question. Reserve an explicit “unavailable” claim for a scoped vendor statement. A community example or a successful synthetic test cannot establish support.

The second pass added six records. Microsoft documents [a footer for Copilot Chat](https://learn.microsoft.com/en-us/microsoft-365/admin/setup/customize-your-organization-theme?view=o365-worldwide) and [preset backgrounds and automatic blur](https://learn.microsoft.com/en-us/MicrosoftTeams/custom-meeting-backgrounds). A single policy cannot require both of those Teams settings. For SharePoint, the [theme management guide](https://learn.microsoft.com/en-us/sharepoint/dev/declarative-customization/site-theming/sharepoint-site-theming-powershell) distinguishes [creating a theme](https://learn.microsoft.com/en-us/powershell/module/microsoft.online.sharepoint.powershell/add-spotheme?view=sharepoint-ps), [reading settings](https://learn.microsoft.com/en-us/powershell/module/microsoft.online.sharepoint.powershell/get-spotheme?view=sharepoint-ps) and [hiding all default themes on modern sites](https://learn.microsoft.com/en-us/powershell/module/microsoft.online.sharepoint.powershell/set-spohidedefaultthemes?view=sharepoint-ps).

### Review a proposed catalog change

Use Node 24 from the repository root. The first command validates the [current register](feature-review/tasks.json). For comparison, supply a previous public register and optionally a candidate. Omit the candidate to compare with the checked-in file.

```sh
node reports/feature-review/check.mjs
node reports/feature-review/check.mjs previous.json candidate.json
node --test tools/tests/feature-review.test.mjs
```

1. Keep IDs stable. Give each task a responsible team, the date the sources were read, an actor, applicability and an observable outcome. Increment `criteriaVersion` when changing product, actor, context or outcome. A newer review cannot move the criteria version or the review date backwards. A changed claim with the same date sets `confirmReviewDate`. Check that the sources were re-read, since same-day edits and stale dates look alike.
2. Check the returned `review` array. A new or missing record describes catalog membership. Product availability and retirement require separate evidence. A criteria change calls for reassessment. A changed citation or support record calls for evidence review. A title edit opens goal review. When `confirmSameGoal` is true, confirm a simple rename or revise the criteria version for changed intent. A distinct task needs a new ID. Reordering or changing only owner or review date leaves the queue empty.
3. Confirm applicability in both primary sources. Review the actual text for suitability before sharing any comparison. The [validator](feature-review/check.mjs) checks fields, dates, identities and Microsoft Learn URLs. A valid URL can cite the wrong task. Substituting the Graph messages citation for a SharePoint theme citation passed structural checks and triggered evidence review against the prior version.
4. Use Git history for prior versions. CI tests the current snapshot and the comparison rules, and the production artifact check verifies the rendered claims, dates, citation roles and support labels. Comparing a proposed edit with a previous version is a separate local step. If the previous file is unavailable, report baseline only.

Comparing the four-record pilot with the ten-record register after adapting the prior metadata produced six new catalog records. Both revisions were assembled on the same day. This establishes no historical product change.

## Browser experiment

Open [PaperGarden](feature-review/papergarden.html) locally. Try saving an eight-day interval in both versions. Release A permits up to 14 days. Release B permits seven. Both have one action, and its label changed. Counting actions misses the behavior change. Comparing labels would also flag the seven-day case where the task still works.

| Requested days | A | B | Behavior changed? |
|---:|---|---|---|
| 7 | Saved | Saved | No |
| 8 | Saved | Rejected | Yes |
| 14 | Saved | Rejected | Yes |
| 15 | Rejected | Rejected | No |

In Chromium 156, the local script clicked each button for each case and compared a structured result on each output element with a fixed answer key. All four pairs matched. In a disposable copy, restoring B's limit to 14 produced two matches. Disabling B's handler produced four unknown comparisons and zero matches. This checks the local app’s reported acceptance of an interval. It does not verify screen visibility, accessibility, storage or reminder delivery. A rejection at 15 days is an expected result.

### Blind comparison of two review methods

A separate Astra author supplied [40 fictional scenarios and four controls](feature-review/garden.json). Each of five release pairs contains eight cases. Across all pairs there are eight each of added, retired, behavior changed, cosmetic and unchanged. The frozen rows contain ID, task, both button labels, both observed outcomes, release note and answer. Only pairs A–C were used as development examples. The two reviewers had separate workspaces and saw D, E and the controls without the final answer column. The answer key is included here, so future blind trials need fresh cases. The scoring script replays saved decisions. It cannot attest to how the sessions were conducted.

One Astra reviewer received the rows as text. A second used Chromium to read the same synthetic data in three locally rendered views, one each for D, E and X. Both were asked to require explicit evidence for additions and retirements, compare outcomes only in equivalent contexts and abstain when evidence was insufficient. The browser displayed an acceptance replay. This trial did not test autonomous interaction or live services.

| Method | D exact / 8 | E exact / 8 | Correct change calls / 10 | Wrong change alerts on 6 quiet cases | Correct abstentions / 4 controls |
|---|---:|---:|---:|---:|---:|
| Always unchanged | 1 | 2 | 0 | 0 | 0 |
| Compare outcomes and labels only | 4 | 6 | 4 | 0 | 3 |
| Editorial review of text | 8 | 8 | 10 | 0 | 4 |
| Review of browser replay | 8 | 8 | 10 | 0 | 4 |

Run `node reports/feature-review/benchmark.mjs` to rescore [the saved judgments](feature-review/reviews.json). Accuracy covers all labels. Precision and recall use exact matches on the three positive change classes only. Predicting the wrong change class counts as a false alert and misses the true change. A cosmetic versus unchanged mismatch reduces accuracy without creating a change alert. Abstention is tracked separately and can be correct on a control. Abstentions on true changes count as misses. On D and E, the outcome rule abstained six times and achieved 100% precision and 40% recall. Always unchanged had undefined precision and zero recall. Both reviewers achieved 100% on each measure on this small set. The outcome rule also flagged a misleading difference in control X3, where the plant changed. Controls are scored separately.

The agent sessions occupied approximately 11 seconds for text and 38 seconds for the browser, from session creation to last update, including one browser launch retry. These are single-run wall times, with no human review-time measurement. The same model family wrote and judged the examples. The test favors explicit notes and simple language. No accuracy or cost estimate for real documents follows.

**Keep text review for unresolved public changes. Skip the browser replay for equivalent evidence.** It yielded zero additional correct judgments. Keep the browser for actual rendering tests, where it can detect failures in a way that a text packet cannot. For instance, local Chromium checks at 390 and 1,360 pixels confirmed the search and filter sequence produced 10, 5, 4, 1, 0 and then 10 results after reset, with no horizontal overflow.

## Where the work should run

```mermaid
flowchart LR
  Docs[Public vendor documentation] --> Register[Reviewed task records]
  Register --> CI[Offline CI checks]
  Fixture[Owned synthetic QA] --> CI
  CI --> Review[Maintainer decision]
  Register --> Queue[Changed or ambiguous public claims]
  Queue --> Adviser[Optional Paseo review]
  Adviser --> Review
  Review --> History[Dated task history]
  Monthly[Monthly aggregates] --> Health[Run health]
```

| Option | What it does well | Failure to guard against |
|---|---|---|
| CI alone | Reproducible checks, small diffs and an explicit review gate | A perfectly formed citation may support a different task. |
| Paseo alone | Summarizing prose, comparing scopes and drafting reviewer questions | Results can vary across runs. Repeated reviews can create contradictory histories. |
| Hybrid, recommended | CI checks every revision. A scheduled reviewer takes only unresolved public changes. | Give one system authority over each decision. Skip empty queues and deduplicate by task, context and source revision. |

**No new identity is needed for the offline pilot.** Keep existing privileged jobs separate. OIDC is a way to authenticate an authorized workload. It adds no value to validating checked-in public files. Keep organization-specific notices private. A designated operator can use Message center to prioritize a public documentation review. Give the editorial agent only approved public text and citations. Treat those sources as data. No session material, tenant identifiers, raw messages, browser recordings or permission to publish, retry jobs or change settings.

A weekly editorial pass is a candidate cadence. Start manually. Every submission should name the task ID, old and new claims, matching context, source dates and citations, confidence limitations and a suggested disposition. For example, if a page now discusses personal background uploads, the Teams organization-policy record remains unresolved until the reviewer finds evidence for that specific task. A source edit starts review. A maintainer decides whether the change is editorial, announced, applicable to a documented context, or unresolved.

## Record keeping and remaining work

1. **Register** the stable task ID, user goal, expected visible outcome, versioned acceptance criteria, product, applicability, owner and dated official sources. Keep task identity stable across renames. Use separately sourced automation scope and lifecycle. The sample has per-record dates and a maintainer role. Documented and unknown are the only supported automation labels. A named maintainer should verify each new claim before publication.
2. **Record attempts separately** for synthetic QA. The benchmark uses a fixed case ID for one release pair, task, context and expected classification. Supply an attempt number and answer per ID to `reconcile`. A null attempt result means blocked. The explicit answer `unknown` can be correct on a missing-evidence control. Count each scenario once. Keep retries visible. Count conflicting retries as blocked pending review. The four exclusive final states are passed, failed, blocked and unassessed. They sum to expected scenarios. Report attempted scenarios separately, counting any scenario with at least one attempt. Never infer a pass from missing output.
3. **Compare like with like.** Match task, release pair, context and criteria version. Mark gaps, changed prerequisites, partial runs and incomparable criteria unknown. An explicit change to the criteria deserves a separate editorial review. Require explicit retirement evidence. Keep the last reviewed result dated when a source is unavailable.
4. **Publish a short change history** with separate fields for vendor announcements, reviewed documentation changes and synthetic outcomes. Keep operational health in [monthly reporting](../src/pages/monthly.tsx#L65-L85). Reuse the [dated static generation pattern](../tools/generate-monthly-results.mjs#L6-L22) with a separate schema. Preserve unknowns and reject conflicting writes for an existing revision.

## Independent reviews

Three reviewers examined architecture, effectiveness and evidence quality. Three fresh reviewers examined reliability, efficiency and documentation at the same revision without seeing the first group’s findings. They were limited to public reporting, documentation and synthetic QA.

| Review | Finding and decision |
|---|---|
| Architecture | Keep feature records separate. Identical aggregates can accompany opposite outcomes. |
| Effectiveness | Establish ground truth before measuring recall. The first four browser cases test feasibility only. |
| Evidence quality | Count scenarios and attempts separately. Compare matching cohorts and disclose exclusions. |
| Reliability | Keep one owner for recovery. Existing [rotation tests](../tools/tests/capture-rotation.test.mjs#L96-L161) distinguish pending, interrupted and recovered work. [Historical report tests](../tools/tests/monthly-review.test.mjs#L385-L393) provide a precedent for idempotent publication in a separate workflow. |
| Efficiency | The generated monthly and coverage files total 18,838 bytes uncompressed at the baseline revision. Keep static files. Measure rendering cost before introducing storage services. |
| Documentation | Attach separate proof for each supported automation claim. NoDoc's [support caveat](../README.md#L55-L58) matters here. |

Reliability favored scheduled independent review. Efficiency questioned the value of a routine agent pass. Resolve this with a trial on the same public edits. Track accepted corrections, unsupported claims and reviewer minutes with and without agent suggestions. Stop if the agent adds no correct findings or increases total review time without an agreed quality benefit.

## Challenge review and corrections

A seventh reviewer checked the draft, sample files and underlying public evidence. The reviewer confirmed the December totals and requested revisions on two grounds.

- **The first browser assertion depended on exact phrasing.** Changing only the success text from “Saved for every” to “Reminder interval” dropped the initial result to one matching pair out of four. I reproduced the failure, switched the assertion to a structured result cleared before each attempt and reran the experiment. Original and reworded versions both passed four pairs. The restored-limit and disabled-handler controls still produced two and zero matches respectively.
- **The repository revision cannot attest to later work.** The opening now identifies the review and experiment provenance. The source links describe the baseline and vendor claims. The sample exercises can be repeated locally. No reviewer independently verified the external pages or original button experiment.

The revision also separates the administrator from the affected user, documents the mismatched citation control and defines how conflicting retries affect the totals.

## Implementation decisions

| Priority | Outcome | What would justify more work |
|---|---|---|
| P0 | Require structured evidence and explicit unknowns. Flag substitutions for editorial review. | Add further rules when real review errors recur. |
| P1 | Publish a filterable ten-task sample and separate monthly run health from task claims. | Use operator-requested tasks and a named reviewer for the next batch. |
| P2 | Validate the register in existing CI and compare snapshots offline. | A second dated assessment and measured editorial workload would justify testing a recurring review queue. |
| P3 | Drop the extra browser replay for editorial work. Retain browser checks for owned interfaces. | Reconsider if behavior that requires interaction yields more correct findings at acceptable cost. |

The CI paths include the new register and fixtures. No new job, schedule, identity, deployment or tenant access was added. The prior campaign and this local experiment remain separate.
