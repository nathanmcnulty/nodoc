// Validate public task records offline. Scope and source relevance require editorial review.
import { freshness } from "./guide.mjs";
export { freshness };
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";

function fields(item, keys) {
  assert.ok(item && typeof item === "object" && !Array.isArray(item), "Expected a record");
  assert.deepEqual(Object.keys(item).sort(), [...keys].sort(), "Unexpected or missing fields");
}

function text(value, name) {
  assert.ok(typeof value === "string" && value.trim() && value.trim() === value
    && !/[\u0000-\u001f\u007f]/u.test(value), "Invalid " + name);
}

function citation(source) {
  text(source, "citation");
  const url = new URL(source);
  assert.ok(url.protocol === "https:" && url.host === "learn.microsoft.com" && !url.username && !url.password
    && url.href === source && url.pathname.length > 1, "Expected a Microsoft Learn reference");
}

const properties = ["id", "actor", "product", "context", "goal", "outcome", "owner", "reviewedOn"];

const claims = { delegated: "Delegated (work or school)", appOnly: "App-only", preview: "Preview" };
const capabilities = ["channel", ...Object.keys(claims)];

// Compare the escaped strings in the server-rendered article, including each link's role.
export function matchesTask(task, body, asOf = task.reviewedOn) {
  const escape = value => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#x27;");
  const link = (label, href) => `<a href="${escape(href)}">${escape(label)}</a>`;
  const support = task.automation;
  const summary = support.status === "unknown"
    ? "<strong>Automation unknown</strong><br>No official automation option verified for this task."
    : `${link(support.interface, support.source)}<br>${escape(support.scope)}`;
  const values = { yes: "Yes", no: "No", unknown: "Unknown" };
  const rows = Object.entries(claims).map(([key, label]) => {
    const { status, source } = support[key];
    return `<dt>${source ? link(label, source) : label}</dt><dd>${values[status]}</dd>`;
  }).join("");
  const channel = support.channel === "unknown" ? "Unknown" : support.channel;
  const date = task.reviewedOn;
  const html = body.replaceAll("<!-- -->", "").replaceAll("<br/>", "<br>")
    .replaceAll("dateTime=", "datetime=").replaceAll(/>\s+</gu, "><").trim();
  return html === `<div><small>${escape(task.product)} · ${escape(task.actor)}</small>`
    + `<h2>${escape(task.goal)}</h2><p>${escape(task.outcome)}</p>`
    + `<p><strong>Applies to</strong> · ${escape(task.context)}</p></div>`
    + `<div><p>${summary}</p><dl><dt>Channel</dt><dd>${channel}</dd>${rows}</dl>`
    + link("Microsoft Learn guide", task.featureSource)
    + `<small>Reviewed <time datetime="${date}">${date}</time> · ${freshness(date, asOf)}</small></div>`;
}

function validateAutomation(support, legacy) {
  const documented = support.status === "documented";
  if (!documented) assert.equal(support.status, "unknown");
  const keys = documented ? ["status", "interface", "scope", "source"] : ["status"];
  fields(support, legacy ? keys : [...keys, ...capabilities]);
  if (documented) {
    text(support.interface, "interface");
    text(support.scope, "scope");
    citation(support.source);
  }
  if (legacy) return;
  const channels = documented ? ["API", "PowerShell", "CLI", "SDK"] : ["unknown"];
  assert.ok(channels.includes(support.channel), "Invalid automation channel");
  for (const key of Object.keys(claims)) {
    const claim = support[key];
    if (claim.status === "unknown") {
      fields(claim, ["status"]);
    } else {
      assert.ok(documented && ["yes", "no"].includes(claim.status), "Invalid " + key);
      fields(claim, ["status", "source"]);
      citation(claim.source);
    }
  }
}

export function validate(register) {
  return validateRegister(register, false);
}

function validateRegister(register, legacy) {
  fields(register, ["tasks"]);
  assert.ok(Array.isArray(register.tasks) && register.tasks.length, "Expected tasks");
  const ids = new Set();
  let documented = 0;
  for (const task of register.tasks) {
    fields(task, [...properties, "featureSource", "automation", "criteriaVersion"]);
    for (const key of properties) text(task[key], key);
    assert.match(task.id, /^[a-z0-9-]+\.[a-z0-9-]+$/u);
    assert.ok(!ids.has(task.id), "Duplicate task " + task.id);
    ids.add(task.id);
    assert.match(task.reviewedOn, /^\d{4}-\d{2}-\d{2}$/u);
    assert.equal(new Date(task.reviewedOn).toISOString().slice(0, 10), task.reviewedOn, "Invalid review date");
    assert.ok(Number.isSafeInteger(task.criteriaVersion) && task.criteriaVersion > 0, "Invalid criteria version");
    citation(task.featureSource);
    validateAutomation(task.automation, legacy);
    if (task.automation.status === "documented") documented++;
  }
  return { tasks: ids.size, documented, unknown: ids.size - documented };
}

// These are editorial differences between two curated snapshots, never product releases.
export function compare(previous, current) {
  function index(register, legacy = false) {
    validateRegister(register, legacy);
    return new Map(register.tasks.map(task => [task.id, task]));
  }
  // Only a complete pre-matrix snapshot can omit the new fields. Never infer its channel.
  const legacy = previous.tasks.every(task => !Object.hasOwn(task.automation, "channel"));
  const before = index(previous, legacy);
  const after = index(current);
  const review = [];
  for (const id of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const old = before.get(id);
    const next = after.get(id);
    if (!old || !next) {
      review.push({ id, reason: old ? "missing-record" : "new-record", record: old ?? next });
      continue;
    }
    assert.ok(next.reviewedOn >= old.reviewedOn, "Review date moved backwards for " + id);
    assert.ok(next.criteriaVersion >= old.criteriaVersion, "Criteria version moved backwards for " + id);
    const prior = legacy ? { ...old, automation: { ...old.automation, channel: "unknown",
      delegated: { status: "unknown" }, appOnly: { status: "unknown" }, preview: { status: "unknown" } } } : old;
    const changed = Object.keys(prior).filter(key => !isDeepStrictEqual(prior[key], next[key])).sort();
    if (changed.some(key => ["actor", "product", "context", "outcome"].includes(key))) {
      assert.ok(next.criteriaVersion > old.criteriaVersion, "Bump criteria version for " + id);
    }
    if (changed.every(key => key === "reviewedOn" || key === "owner")) continue;
    const reason = next.criteriaVersion !== old.criteriaVersion ? "criteria-reassessment"
      : changed.includes("automation") || changed.includes("featureSource") ? "evidence-review" : "goal-review";
    // Two valid edits can share a UTC date. Ask for confirmation when the original date was retained.
    review.push({ id, reason, changed, confirmReviewDate: old.reviewedOn === next.reviewedOn,
      confirmSameGoal: changed.includes("goal") && old.criteriaVersion === next.criteriaVersion,
      before: old, after: next });
  }
  return review;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = path => JSON.parse(readFileSync(path, "utf8"));
  const [, , previous, current, ...extra] = process.argv;
  assert.equal(extra.length, 0, "Usage: node check.mjs [previous.json [current.json]]");
  const register = read(current ?? new URL("tasks.json", import.meta.url));
  const report = validate(register);
  if (previous) report.review = compare(read(previous), register);
  console.log(JSON.stringify(report, null, 2));
}
