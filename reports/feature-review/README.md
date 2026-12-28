# Reviewing documented tasks and release changes

28 December 2026 · [Original experiment](../discovery-effectiveness-review.md) · [Task register](tasks.json) · [Historical sample](releases.json) · [Subsequent notices](updates.json)

## What changed

The [first catalog](https://github.com/nathanmcnulty/nodoc/pull/309) had ten tasks. The current catalog has 18, including six Microsoft Graph examples, four SharePoint PowerShell tasks and eight with unverified automation. The sample has no portfolio-wide denominator.

At `/tasks`, combine product, automation, channel, app-only support and review freshness. Each task includes the expected outcome and conditions. Follow linked labels for the evidence. The default reference date is the latest review. Set today's UTC date to see which reviews are over 90 days old. The threshold is an editorial reminder. A newer source may still need correction.

- The five new Graph tasks cover [direct team membership](https://learn.microsoft.com/en-us/graph/api/user-list-joinedteams?view=graph-rest-1.0), [To Do lists](https://learn.microsoft.com/en-us/graph/api/todo-list-lists?view=graph-rest-1.0), [assigned Planner tasks](https://learn.microsoft.com/en-us/graph/api/planneruser-list-tasks?view=graph-rest-1.0), [Outlook time zones](https://learn.microsoft.com/en-us/graph/api/outlookuser-supportedtimezones?view=graph-rest-1.0) and [calendars](https://learn.microsoft.com/en-us/graph/api/user-list-calendars?view=graph-rest-1.0). For time zones, Microsoft explicitly excludes application access. Unknown means the reviewer did not establish the answer. A v1.0 citation describes the stable API variant. The modes refer to delegated work or school and application access for that particular operation. They do not guarantee permission in any organization.
- The [Teams notes](https://learn.microsoft.com/en-us/officeupdates/teams-admin) support three new tasks covering bulk breakout assignment, temporarily pausing notifications and transcript masking. Their automation status remains unknown. The register distinguishes a feature description from evidence for a particular automation option.
- `/changes` covers those notes and the [Teams PowerShell notes](https://learn.microsoft.com/en-us/microsoftteams/teams-powershell-release-notes). Use the filters to isolate breaking changes, previews or a specific version. The site publishes `/features/tasks.json`, `/features/changes.json` and RSS at `/features/changes.xml`. Stable notice IDs link feed items to the page. The feed omits publication timestamps because the PowerShell notes specify months only. Vendor announcement dates cannot establish rollout dates or tenant behavior.

## Historical replay

One editor paraphrased and labeled every dated bullet for the six complete calendar months before this review. These are retrospective observations of the current pages. Contemporaneous snapshots, publication delays and changes since original publication are unknown. Counts reconcile against normalized section fingerprints. A matching count cannot prove the summary is faithful.

| 2026 | Teams | PowerShell preview | PowerShell GA | Use |
|---|---:|---:|---:|---|
| June | 8 | — | — | Development |
| July | 8 | 7 | 14 | Development |
| August | 2 | 4 | — | Development |
| September | 4 | — | 15 | Held out |
| October | 5 | 2 | — | Held out |
| November | 5 | — | 9 | Held out |
| December | 15 | — | — | Partial, excluded from scoring |

A dash means no entry listed. Of 83 historical notices, 32 were product announcements. PowerShell had 39 automation additions, four breaking changes and eight maintenance notices. The 13 preview topics also appeared at GA. Counting a preview and its release once per topic gives 70 distinct historical topics. Topic identity is editorial. The time split permits repeated topics across periods.

### What the comparison measures

The editor froze the study file before sending September–November summaries to three separate Paseo sessions. The file's SHA-256 was `cbe4006b471b7cbb353789ea9e9a0e9fe3bf174448d75beae5a0db8f74a2f293`. A separate Astra implementation wrote the fixed rules without the real rows. GPT-6.3 Astra, Grok 4.7 and DeepSeek V4.1 Flash each received IDs, sources, dates or versions, summaries and the same rubric. They had no answer key or external tools. The [saved answers](judgments.json) and [scorer](history.mjs) support replay. Session independence and timing are author-reported. Use fresh material for another blind run.

The rubric assigns product to user or admin announcements without a specified programmatic interface. For PowerShell, additions to commands or outputs count as automation, removals and new requirements count as breaking, and diagnostics, sign-in mechanics and renames retaining aliases count as maintenance. Insufficient evidence merits an abstention. Exact scores include all 40 cases. The binary review queue treats both automation and breaking as actionable within the 26 PowerShell notices. Abstentions on actionable cases count as misses.

| Method | Exact / 40 | Actionable caught / 24 | False alarms / 2 | Breaking correctly labeled / 3 |
|---|---:|---:|---:|---:|
| Assume maintenance for all PowerShell | 16 | 0 | 0 | 0 |
| Fixed keyword rules | 23 | 9 | 0 | 0 |
| Most common development class per source, added after the experiment | 35 | 24 | 2 | 0 |
| Astra | 40 | 24 | 0 | 3 |
| Grok | 40 | 24 | 0 | 3 |
| DeepSeek | 40 | 24 | 0 | 3 |

**Keep every changed section in the review queue.** An always-automation PowerShell assumption already gets 35/40 overall, yet misses the breaking label on a mandatory setting and on the same output removal announced twice. The three reviewers offer a useful second opinion on wording. The source reveals all 14 product answers and an editor wrote both the summaries and reference labels. The experiment cannot estimate end-to-end recall, operating costs, time savings or the value of running three reviewers routinely.

## Operating procedure

1. Run the public check from the repository root with Node 24. It makes two bounded, unauthenticated requests for Learn Markdown. It uses no tenant identity, follows no links and writes no files. CI runs the offline tests and site checks.
2. Review every new or edited section in its original context, including prerequisites and licensing notes. A missing section warrants investigation. It cannot establish removal. A failed read or unsupported format yields an unassessed source and a failing exit status. An unchanged result means only that the parsed sections matched. Reordering bullets and changing whitespace alone should be quiet.
3. For an independent Paseo opinion, provide only the changed public summaries, source, dates, IDs and rubric above. Ask for a label and rationale per ID, with unknown for ambiguous evidence. Compare to a separate human assessment. Route disagreement to a maintainer. The reviewer has no publication or execution role. Skip unchanged inputs. Keep CI as the sole validation authority.
4. Append later notices in [updates.json](updates.json). Keep the study frozen. Reuse a topic when a preview ships and assign a new notice ID. Check for historical corrections separately before changing public descriptions. Update the page's review date and coverage text. For task edits, run the [snapshot comparison](../discovery-effectiveness-review.md#review-a-proposed-catalog-change).
5. Save a proposed fingerprint snapshot outside the working tree. Compare its section keys with the check and reconcile all counts with the candidate notices. Replace [sections.json](sections.json) only after review. A missing section blocks automatic snapshot output. Retain prior evidence pending manual reconciliation. Run tests, build, inspect the feed and verify the site before proposing a PR.

```sh
node reports/feature-review/monitor.mjs --check
node reports/feature-review/monitor.mjs --snapshot > /tmp/nodoc-review-candidate.json
node reports/feature-review/check.mjs
node reports/feature-review/history.mjs
node --test tools/tests/feature*.test.mjs
npm run build
npm run validate:site-artifacts
```

**Trial results.** The two downloaded documents totaled 294,008 bytes. A second read matched 15 Teams sections and seven PowerShell versions. The offline controls cover edited license text, reordered bullets, additions, missing sections, failed reads and retries. The local Chromium check at 390 and 1,360 pixels exercised filters and reset on both pages. A browser is useful for this interaction test. The [controlled browser experiment](../discovery-effectiveness-review.md#browser-experiment) showed no extra classification benefit.

**Bounds and next decision.** Learn markup can change. The monitor assumes newest-first sections, checks from June 2026 onward and ignores introductions and older history. Hashes alone cannot explain edits or recover old prose. Keep one on-demand check for now. Before scheduling, compare effort and accepted corrections on two independently dated updates. Keep a weekly read-only check only if it surfaces useful changes sooner. Run a Paseo review only on changed material where it improves the human result. No live schedules, privileged credentials or approval rules were added.
