import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compare, freshness, matchesTask, validate } from "../../reports/feature-review/check.mjs";
import { outcomes, reconcile, score } from "../../reports/feature-review/benchmark.mjs";

const data = file => JSON.parse(readFileSync(new URL("../../reports/feature-review/" + file, import.meta.url)));
const catalog = data("tasks.json");
const service = catalog.tasks.find(task => task.id === "m365.service-updates");
const unknown = catalog.tasks.find(task => task.automation.status === "unknown").automation;
const rows = data("garden.json");
const runs = data("reviews.json");

test("task records require scoped automation evidence and reject stray fields", () => {
  const { tasks, documented, unknown } = validate(catalog);
  assert.equal(tasks, catalog.tasks.length);
  assert.equal(documented + unknown, tasks);
  const cited = catalog.tasks.find(task => task.automation.status === "documented");
  const unresolved = catalog.tasks.find(task => task.automation.status === "unknown");
  for (const change of [
    { owner: " " }, { actor: "" }, { reviewedOn: "2026-02-29" }, { criteriaVersion: 1.1 },
    { rawEvidence: "extra" }, { featureSource: "file:///example" },
    { featureSource: "http://learn.microsoft.com/en-us/example" },
    { featureSource: "blob:https://learn.microsoft.com/invalid" },
    { featureSource: "https://learn.microsoft.com.example.org/guide" },
    { automation: { status: "unavailable" } },
    { automation: { ...cited.automation, source: "" } },
    { automation: { ...cited.automation, scope: " " } },
    { automation: { ...unresolved.automation, interface: "Unverified" } },
  ]) assert.throws(() => validate({ tasks: [{ ...cited, ...change }] }));
  assert.throws(() => validate({ tasks: [cited, cited] }), /Duplicate task/u);
});

test("access modes distinguish delegated-only time zones from unverified support", () => {
  assert.deepEqual(validate(catalog), { tasks: 18, documented: 10, unknown: 8 });
  assert.equal(service.automation.source, "https://learn.microsoft.com/en-us/graph/api/serviceannouncement-list-messages?view=graph-rest-1.0");
  for (const task of catalog.tasks) {
    const support = task.automation;
    if (support.channel === "API") {
      assert.deepEqual(support.delegated, { status: "yes", source: support.source });
      assert.deepEqual(support.appOnly, { status: task.id === "outlook.zones" ? "no" : "yes", source: support.source });
      assert.deepEqual(support.preview, { status: "no", source: support.source });
    } else {
      assert.equal(support.channel, task.id.startsWith("sharepoint.") ? "PowerShell" : "unknown");
      for (const key of ["delegated", "appOnly", "preview"]) assert.deepEqual(support[key], { status: "unknown" });
    }
  }
});

test("each yes or no needs its own Learn reference and unknowns cannot carry evidence", () => {
  const check = automation => validate({ tasks: [{ ...service, automation }] });
  const support = service.automation;
  for (const channel of ["CLI", "SDK"]) check({ ...support, channel });
  for (const channel of ["unknown", "Graph", undefined]) assert.throws(() => check({ ...support, channel }));
  assert.throws(() => check({ ...unknown, channel: "API" }));
  for (const key of ["delegated", "appOnly", "preview"]) {
    for (const status of ["yes", "no"]) {
      const claim = { status, source: support.source };
      check({ ...support, [key]: claim });
      assert.throws(() => check({ ...unknown, [key]: claim }));
      assert.throws(() => check({ ...support, [key]: { status } }));
      assert.throws(() => check({ ...support, [key]: { status, source: "https://example.org/guide" } }));
    }
    for (const status of ["unknown", "maybe", true]) {
      assert.throws(() => check({ ...support, [key]: { status, source: support.source } }));
    }
    const partial = { ...support };
    delete partial[key];
    assert.throws(() => check(partial));
  }
});

test("review freshness uses inclusive UTC day boundaries", () => {
  assert.equal(freshness("2024-01-01", "2023-12-31"), "After reference date");
  assert.equal(freshness("2024-01-01", "2024-01-01"), "Recent");
  assert.equal(freshness("2024-01-01", "2024-03-31"), "Recent");
  assert.equal(freshness("2024-01-01", "2024-04-01"), "Older");
});

test("rendered capabilities bind each label, value and citation to its task", () => {
  const task = { ...service, product: "Garden", actor: "Author", goal: "Plant & water",
    outcome: "Saved", context: "Spring", automation: { ...service.automation,
      preview: { status: "unknown" },
      appOnly: { status: "no", source: "https://learn.microsoft.com/en-us/example" } } };
  const { featureSource, automation, reviewedOn } = task;
  const html = (summary, matrix) => `<div><small>Garden · Author</small><h2>Plant &amp; water</h2>
    <p>Saved</p><p><strong>Applies to</strong> · <!-- -->Spring</p></div>
    <div><p>${summary}</p><dl>${matrix}<dt>Preview</dt><dd>Unknown</dd></dl>
    <a href="${featureSource}">Microsoft Learn guide</a>
    <small>Reviewed <time datetime="${reviewedOn}">${reviewedOn}</time> · Recent</small></div>`;
  const original = html(`<a href="${automation.source}">${automation.interface}</a><br/>${automation.scope}`,
    `<dt>Channel</dt><dd>API</dd>
    <dt><a href="${automation.delegated.source}">Delegated (work or school)</a></dt><dd>Yes</dd>
    <dt><a href="${automation.appOnly.source}">App-only</a></dt><dd>No</dd>`);
  assert.ok(matchesTask(task, original));
  for (const text of ["Plant", "Saved", "Spring", automation.scope, "API", "Delegated", "App-only",
    "Yes", "No</dd>", "Preview", "Unknown", "Recent", reviewedOn]) {
    assert.ok(!matchesTask(task, original.replace(text, "Wrong")), text);
  }
  assert.ok(!matchesTask(task, original.replace(automation.appOnly.source, automation.source)));
  assert.ok(!matchesTask(task, original.replace(featureSource, automation.source)));
  assert.ok(!matchesTask(task, original, "2099-01-01"));
  const unresolved = { ...task, automation: unknown };
  const unknownHtml = html("<strong>Automation unknown</strong><br>No official automation option verified for this task.",
    "<dt>Channel</dt><dd>Unknown</dd><dt>Delegated (work or school)</dt><dd>Unknown</dd><dt>App-only</dt><dd>Unknown</dd>");
  assert.ok(matchesTask(unresolved, unknownHtml));
  assert.ok(!matchesTask(unresolved, unknownHtml.replace("No official automation option verified", "Automation is unavailable")));
  assert.ok(!matchesTask(unresolved, unknownHtml.replace("App-only</dt><dd>Unknown", "App-only</dt><dd>No")));
});

test("previous snapshots keep their original evidence without treating unknown defaults as claims", () => {
  const previous = structuredClone(catalog);
  for (const { automation } of previous.tasks) {
    for (const key of ["channel", "delegated", "appOnly", "preview"]) delete automation[key];
  }
  assert.throws(() => validate(previous));
  const review = compare(previous, catalog);
  assert.equal(review.length, 10);
  for (const item of review) {
    assert.equal(item.reason, "evidence-review");
    assert.equal(item.before.automation.channel, undefined);
    assert.equal(item.after.automation.status, "documented");
  }
  previous.tasks[0].automation.appOnly = { status: "unknown" };
  assert.throws(() => compare(previous, catalog));
});

test("comparison keeps renames, changed evidence, changed context and omissions distinct", () => {
  const [first, second, third, fourth] = catalog.tasks;
  const previous = { tasks: [first, second, third] };
  assert.deepEqual(compare(previous, { tasks: [third, first, second] }), []);
  const current = { tasks: [{ ...first, goal: "New title" },
    { ...second, featureSource: fourth.featureSource }, fourth] };
  const review = compare(previous, current);
  assert.deepEqual(new Map(review.map(item => [item.id, item.reason])), new Map([
    [first.id, "goal-review"], [second.id, "evidence-review"], [third.id, "missing-record"], [fourth.id, "new-record"],
  ]));
  assert.equal(review.find(item => item.id === first.id).confirmSameGoal, true);
  assert.deepEqual(compare(previous, current), review);
  assert.equal(review.find(item => item.id === second.id).confirmReviewDate, true);
  const dated = structuredClone(current);
  dated.tasks[1].reviewedOn = "2099-01-01";
  assert.equal(compare(previous, dated).find(item => item.id === second.id).confirmReviewDate, false);
  assert.throws(() => compare(dated, current), /date moved backwards/u);
  const changed = { tasks: [{ ...first, context: "Different conditions" }, second, third] };
  assert.throws(() => compare(previous, changed), /Bump criteria/u);
  changed.tasks[0].criteriaVersion++;
  assert.equal(compare(previous, changed)[0].reason, "criteria-reassessment");
  assert.throws(() => compare(changed, previous), /backwards/u);
});

test("unknown automation and evidence substitutions trigger review despite valid structure", () => {
  const [one, two] = catalog.tasks.filter(task => task.automation.status === "documented");
  for (const automation of [unknown, { ...one.automation, source: two.automation.source },
    { ...one.automation, channel: "SDK" },
    { ...one.automation, delegated: { status: "unknown" } },
    { ...one.automation, appOnly: { status: "no", source: one.automation.source } },
    { ...one.automation, appOnly: { status: "yes", source: two.automation.source } },
    { ...one.automation, preview: { status: "yes", source: one.automation.source } }]) {
    const [item] = compare({ tasks: [one] }, { tasks: [{ ...one, automation }] });
    assert.equal(item.reason, "evidence-review");
    assert.deepEqual(item.changed, ["automation"]);
    assert.deepEqual(item.before.automation, one.automation);
    assert.deepEqual(item.after.automation, automation);
  }
});

test("PaperGarden answer key, held-out groups and scores remain reproducible", () => {
  assert.deepEqual(rows.map(row => row[0]), [..."ABCDEX"].flatMap(group =>
    Array.from({ length: group === "X" ? 4 : 8 }, (_, i) => group + (i + 1))));
  for (const label of ["added", "retired", "behavior", "unchanged", "cosmetic"]) {
    assert.equal(rows.slice(0, 40).filter(row => row[7] === label).length, 8);
  }
  const held = rows.slice(24, 40);
  const controls = rows.slice(40);
  const baseline = Object.fromEntries(rows.map(row => [row[0], outcomes(row.slice(0, 7))]));
  assert.equal(score(held, baseline).recall, 0.4);
  assert.equal(score(controls, baseline).falseAlerts, 1);
  for (const run of [runs.gardenEditor, runs.gardenBrowser]) {
    assert.equal(score(held, run).exact, 16);
    assert.equal(score(controls, run).abstained, 4);
    assert.equal(score(controls, run).exact, 4);
  }
  const wrong = score([held[0]], { D1: "retired" });
  assert.equal(wrong.misses, 1);
  assert.equal(wrong.falseAlerts, 1);
  const quiet = score([rows[0]], { A1: "unchanged" });
  assert.equal(quiet.mismatches, 1);
  assert.equal(quiet.accuracy, 0);
  assert.equal(quiet.falseAlerts, 0);
  assert.equal(quiet.precision, null);
  assert.equal(score([held[0]], { D1: "unknown" }).misses, 1);
  assert.throws(() => score(held, {}), /Missing/u);
});

test("retries cannot inflate passes or hide conflicts, missing output or absent cases", () => {
  const cases = rows.slice(0, 5);
  const attempts = [
    { id: "A1", number: 1, answer: "cosmetic" }, { id: "A1", number: 2, answer: "cosmetic" },
    { id: "A2", number: 1, answer: "added" }, { id: "A2", number: 2, answer: "unknown" },
    { id: "A3", number: 1, answer: null }, { id: "A4", number: 1, answer: "unchanged" },
  ];
  const expected = { expected: 5, attempts: 6, attempted: 4, passed: 1, failed: 1, blocked: 2, unassessed: 1 };
  assert.deepEqual(reconcile(cases, attempts), expected);
  assert.deepEqual(reconcile(cases, [...attempts].reverse()), expected);
  assert.throws(() => reconcile(cases, [...attempts, attempts[0]]), /Duplicate attempt/u);
  assert.throws(() => reconcile(cases, [{ id: "X9", number: 1, answer: null }]), /Invalid attempt/u);
});
