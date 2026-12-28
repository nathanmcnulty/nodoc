import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compare, matchesTask, validate } from "../../reports/feature-review/check.mjs";
import { outcomes, reconcile, score } from "../../reports/feature-review/benchmark.mjs";

const data = file => JSON.parse(readFileSync(new URL("../../reports/feature-review/" + file, import.meta.url)));
const catalog = data("tasks.json");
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

test("each rendered claim and citation must match its own field", () => {
  const task = { ...catalog.tasks.find(row => row.automation.status === "documented"),
    product: "Garden", actor: "Author", goal: "Plant & water", outcome: "Saved", context: "Spring" };
  const { featureSource, automation } = task;
  const html = (guide, reference) => `<small>Garden · Author</small><h2>Plant &amp; water</h2>
    <p>Saved</p><p><strong>Applies to</strong> · <!-- -->Spring</p>
    <time datetime="${task.reviewedOn}">${task.reviewedOn}</time>
    <a href="${guide}">Microsoft Learn guide</a>
    <p><a href="${reference}">${automation.interface}</a><br>${automation.scope}</p>`;
  const original = html(featureSource, automation.source);
  assert.ok(matchesTask(task, original));
  for (const text of ["Plant", "Saved", "Spring", automation.scope]) {
    assert.ok(!matchesTask(task, original.replace(text, "Wrong")));
  }
  assert.ok(!matchesTask(task, html(automation.source, featureSource)));
  const unresolved = { ...task, automation: { status: "unknown" } };
  const unknownHtml = original.slice(0, original.lastIndexOf("<p>"))
    + "<p><strong>Automation unknown</strong><br>No official automation option verified for this task.</p>";
  assert.ok(matchesTask(unresolved, unknownHtml));
  assert.ok(!matchesTask(unresolved, unknownHtml.replace("No official automation option verified", "Automation is unavailable")));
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
  for (const automation of [{ status: "unknown" }, { ...one.automation, source: two.automation.source }]) {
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
