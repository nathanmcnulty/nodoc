// PaperGarden only. Score labeled release pairs independently from task catalog edits.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const classes = ["behavior", "cosmetic", "unchanged", "added", "retired", "unknown"];
const changed = new Set(["added", "retired", "behavior"]);

// Each frozen case ID identifies one task, pair, context and expected classification.
// Repeated attempts change the evidence for that case, never the denominator.
export function reconcile(rows, attempts) {
  const cases = new Map(rows.map(row => [row[0], { expected: row[7], results: new Set() }]));
  assert.equal(cases.size, rows.length, "Duplicate case ID");
  const seen = new Set();
  for (const { id, number, answer } of attempts) {
    assert.ok(cases.has(id) && Number.isSafeInteger(number) && number > 0, "Invalid attempt");
    const key = JSON.stringify([id, number]);
    assert.ok(!seen.has(key), "Duplicate attempt number");
    seen.add(key);
    assert.ok(answer === null || classes.includes(answer), "Invalid answer");
    cases.get(id).results.add(answer);
  }
  const totals = { expected: cases.size, attempts: attempts.length, attempted: 0,
    passed: 0, failed: 0, blocked: 0, unassessed: 0 };
  for (const { expected, results } of cases.values()) {
    if (!results.size) {
      totals.unassessed++;
      continue;
    }
    totals.attempted++;
    if (results.size > 1 || results.has(null)) totals.blocked++;
    else if (results.has(expected)) totals.passed++;
    else totals.failed++;
  }
  return totals;
}

export function outcomes([, , labelA, labelB, resultA, resultB]) {
  if (!resultA || !resultB) return "unknown";
  if (resultA !== resultB) return "behavior";
  return labelA !== labelB ? "cosmetic" : "unchanged";
}

// Accuracy covers every label. Precision and recall cover the positive change classes
// only. Abstention describes a decision and can overlap a correct or missed case.
export function score(rows, answers) {
  const counts = { cases: rows.length, exact: 0, hits: 0, falseAlerts: 0, misses: 0, abstained: 0, quietAlerts: 0 };
  for (const [id, , , , , , , expected] of rows) {
    const answer = answers[id];
    assert.ok(classes.includes(answer) && classes.includes(expected), "Missing or invalid class for " + id);
    if (answer === "unknown") counts.abstained++;
    if (answer === expected) {
      counts.exact++;
      if (changed.has(expected)) counts.hits++;
    } else {
      if (changed.has(answer)) {
        counts.falseAlerts++;
        if (expected === "cosmetic" || expected === "unchanged") counts.quietAlerts++;
      }
      if (changed.has(expected)) counts.misses++;
    }
  }
  const { hits, falseAlerts, misses } = counts;
  return { ...counts, mismatches: rows.length - counts.exact, accuracy: rows.length ? counts.exact / rows.length : null,
    precision: hits + falseAlerts ? hits / (hits + falseAlerts) : null,
    recall: hits + misses ? hits / (hits + misses) : null };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = file => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
  const rows = read("garden.json");
  const held = rows.filter(([id]) => /^[DE]/u.test(id));
  const controls = rows.filter(([id]) => id.startsWith("X"));
  const predict = fn => Object.fromEntries(rows.map(row => [row[0], fn(row.slice(0, -1))]));
  const runs = { unchanged: predict(() => "unchanged"), outcomes: predict(outcomes), ...read("reviews.json") };
  for (const [name, answers] of Object.entries(runs)) {
    for (const [pair, group] of Object.entries({
      D: held.filter(([id]) => id.startsWith("D")), E: held.filter(([id]) => id.startsWith("E")),
      held, controls,
    })) console.log(JSON.stringify({ name, pair, ...score(group, answers) }));
  }
}
