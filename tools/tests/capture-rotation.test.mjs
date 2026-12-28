import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { jsonBytes, sha256 } from "../private-capture-store.mjs";
import { captureArguments, portfolioEntryPlan, selectPortfolioPlan, validatePortfolioPlan } from "../private-capture-job.mjs";
import { rotationExitCode, rotationSummary, runCaptureRotation } from "../run-capture-rotation.mjs";
import { buildPortfolioPlan, entryTimeoutSeconds } from "../build-capture-portfolio.mjs";
import { repoRoot } from "../spec-quality-lib.mjs";

function portfolio(ids = ["m365-admin", "teams", "purview"]) {
  return { schemaVersion: 2, portfolioId: "monthly", sourceRevision: "a".repeat(40),
    tenantId: "00000000-0000-0000-0000-000000000000", targetId: "job-local",
    entries: ids.map(id => ({ id, specId: id, recipe: `tools/capture-recipes/${id}-deep.json`, recipeSha256: "b".repeat(64), timeoutSeconds: 900 })) };
}

function memoryStore(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { data, async get(key) { return data.get(key) ?? null; } };
}

function stage(store, value) {
  const bytes = jsonBytes(value), digest = sha256(bytes);
  store.data.set(`plans/${digest}.json`, bytes);
  return digest;
}

// Simulates the Azure job: claim the selected entry and write its outcome.
function fakeJob(store, value, period, outcomes = {}) {
  return async () => {
    const plan = await selectPortfolioPlan({ portfolio: value, store, period });
    const planDigest = sha256(jsonBytes(plan));
    store.data.set(`runs/${plan.runId}/started.json`, jsonBytes({ runId: plan.runId, planDigest, sourceRevision: plan.sourceRevision }));
    const status = outcomes[plan.runId] ?? "capture-completed";
    store.data.set(`runs/${plan.runId}/completed.json`, jsonBytes({ status,
      reason: status === "blocked" ? "authentication-required" : "independent-review-required",
      planDigest, archiveDigest: "c".repeat(64), reused: false }));
    if (status === "blocked") throw Object.assign(new Error("failed"), { code: "execution-failed" });
  };
}

test("portfolio entries derive per-month v1 plans and reject ambiguous entries", async () => {
  const value = portfolio();
  validatePortfolioPlan(value);
  assert.equal(portfolioEntryPlan(value, value.entries[1], "2026-12").runId, "monthly-2026-12-teams");
  assert.throws(() => portfolioEntryPlan(value, value.entries[0], "2026-13"));
  assert.throws(() => validatePortfolioPlan(portfolio(["teams", "teams"])));
  assert.throws(() => validatePortfolioPlan({ ...value, extra: true }));
  assert.throws(() => validatePortfolioPlan({ ...value, entries: [{ ...value.entries[0], timeoutSeconds: 2701 }] }));

  const store = memoryStore({ "runs/monthly-2026-12-m365-admin/started.json": Buffer.from("{}") });
  assert.equal((await selectPortfolioPlan({ portfolio: value, store, period: "2026-12" })).runId, "monthly-2026-12-teams");
  assert.equal((await selectPortfolioPlan({ portfolio: value, store, period: "2027-01" })).runId, "monthly-2027-01-m365-admin");
});

test("rotation runs every unclaimed entry once, continues past failed executions and resumes", async () => {
  const value = portfolio(), store = memoryStore(), digest = stage(store, value), period = "2026-12";
  let starts = 0;
  const job = fakeJob(store, value, period, { "monthly-2026-12-teams": "blocked" });
  const start = async options => { starts += 1; assert.equal(options.planDigest, digest); await job(); };
  const result = await runCaptureRotation({ jobId: "job", planDigest: digest, store, period, budgetMs: 10 * 60 * 60 * 1000, start, log() {} });
  assert.equal(starts, 3);
  assert.equal(result.failed, 1);
  assert.equal(result.pending, 0);
  assert.equal(rotationExitCode(result, () => {}), 1);
  assert.deepEqual(result.entries.map(entry => entry.outcome.status), ["capture-completed", "blocked", "capture-completed"]);
  assert.match(rotationSummary(result), /\| teams \| blocked \| authentication-required \|/u);

  const again = await runCaptureRotation({ jobId: "job", planDigest: digest, store, period, budgetMs: 10 * 60 * 60 * 1000, start, log() {} });
  assert.equal(starts, 3, "a completed month is a no-op");
  assert.equal(again.entries.length, 3);
  assert.equal(again.failed, 0);
  assert.equal(rotationExitCode(again, () => {}), 1, "an earlier blocked outcome still needs review");
});

test("a mid-month redeploy at a new revision keeps earlier outcomes and runs only unclaimed entries", async () => {
  const store = memoryStore(), period = "2026-12", original = portfolio(["m365-admin", "teams"]);
  stage(store, original);
  await fakeJob(store, original, period)();
  assert.equal((await selectPortfolioPlan({ portfolio: original, store, period })).runId, "monthly-2026-12-teams");

  const redeployed = { ...portfolio(["m365-admin", "teams"]), sourceRevision: "d".repeat(40) };
  const digest = stage(store, redeployed);
  let starts = 0;
  const job = fakeJob(store, redeployed, period);
  const result = await runCaptureRotation({ jobId: "job", planDigest: digest, store, period, budgetMs: 1e9,
    start: async () => { starts += 1; await job(); }, log() {} });
  assert.equal(starts, 1);
  assert.deepEqual(result.entries.map(entry => entry.outcome.status), ["capture-completed", "capture-completed"]);
});

for (const [eventName, date, expected] of [
  ["schedule", "2026-12-01T09:17:00Z", "deferred"],
  ["schedule", "2026-12-02T09:17:00Z", "deferred"],
  // A delayed run finishes 40 minutes later, just before or at the last scheduled time.
  ["schedule", "2026-12-03T08:36:59Z", "deferred"],
  ["schedule", "2026-12-03T08:37:00Z", "incomplete"],
  ["schedule", "2026-12-03T09:17:00Z", "incomplete"],
  ["schedule", "2026-12-04T00:00:00Z", "incomplete"],
  ["workflow_dispatch", "2026-12-03T09:17:00Z", "manual"],
  [undefined, "2026-12-04T00:00:00Z", "manual"],
]) {
  test(`partial rotation on ${eventName} at ${date} reports ${expected} work`, async () => {
    const value = portfolio(), store = memoryStore(), planDigest = stage(store, value);
    const job = fakeJob(store, value, "2026-12"), logs = [];
    let clock = Date.parse(date);
    const timed = await runCaptureRotation({ jobId: "job", planDigest, store, eventName, budgetMs: 100 * 60 * 1000,
      now: () => clock, start: async () => { clock += 40 * 60 * 1000; await job(); }, log: line => logs.push(line) });
    assert.deepEqual(timed.entries.map(entry => entry.claimed), [true, false, false]);
    assert.doesNotMatch(logs.join("\n"), /next scheduled run/u);
    assert.equal(timed.pending, 2);
    assert.equal(timed.pendingStatus, expected);
    assert.ok(rotationSummary(timed).includes(`Pending: 2 (${expected})`));
    const errors = [];
    assert.equal(rotationExitCode(timed, message => errors.push(message)), expected === "incomplete" ? 1 : 0);
    if (expected === "incomplete") assert.match(errors.join("\n"), /Incomplete 2026-12 rotation.*Pending: 2/u);
    else assert.deepEqual(errors, []);
  });
}

test("a delayed schedule keeps the original UTC period across year rollover", async () => {
  const value = portfolio(), store = memoryStore(), planDigest = stage(store, value);
  const job = fakeJob(store, value, "2025-12");
  let clock = Date.parse("2025-12-31T23:50:00Z");
  const result = await runCaptureRotation({ jobId: "job", planDigest, store, eventName: "schedule",
    budgetMs: 75 * 60 * 1000, now: () => clock, log() {},
    start: async () => { await job(); clock += 20 * 60 * 1000; } });
  assert.equal(result.period, "2025-12");
  assert.equal(result.pending, 2);
  assert.equal(result.pendingStatus, "incomplete");
  assert.equal(rotationExitCode(result, () => {}), 1);
});

test("an interrupted claim needs review separately from pending work, including on manual runs", async () => {
  const store = memoryStore({ "runs/monthly-2026-12-teams/started.json": Buffer.from("{}") });
  const planDigest = stage(store, portfolio());
  for (const eventName of ["workflow_dispatch", "schedule"]) {
    const result = await runCaptureRotation({ jobId: "job", planDigest, store, eventName, budgetMs: 60_000,
      now: () => Date.parse("2026-12-03T09:17:00Z"), start: assert.fail, log() {} });
    assert.equal(result.pending, 2);
    assert.match(rotationSummary(result), /\| teams \| interrupted \|/u);
    const errors = [];
    assert.equal(rotationExitCode(result, message => errors.push(message)), 1);
    assert.match(errors[0], /private review \(blocked or interrupted\): 1\./u);
    assert.equal(errors.length, eventName === "schedule" ? 2 : 1);
  }
});

test("a retry can clear all pending work and a no-op still reports zero", async () => {
  const value = portfolio(), store = memoryStore(), planDigest = stage(store, value);
  const options = { jobId: "job", planDigest, store, eventName: "schedule", log() {},
    now: () => Date.parse("2026-12-03T09:17:00Z"), start: assert.fail, budgetMs: 60_000 };
  const exhausted = await runCaptureRotation(options);
  assert.equal(exhausted.pending, 3);
  assert.equal(rotationExitCode(exhausted, () => {}), 1);
  const retry = await runCaptureRotation({ ...options, start: fakeJob(store, value, "2026-12"), budgetMs: 1e9 });
  const unchanged = await runCaptureRotation({ ...options, budgetMs: 1e9 });
  assert.deepEqual(unchanged, retry);
  assert.equal(retry.pending, 0);
  assert.equal(retry.pendingStatus, null);
  assert.match(rotationSummary(retry), /^Pending: 0$/mu);
  assert.equal(rotationExitCode(retry, assert.fail), 0);
});

test("rotation stops on uncertain starts, unclaimed executions and invalid plans", async () => {
  const value = portfolio(), period = "2026-12", store = memoryStore(), digest = stage(store, value);
  await assert.rejects(runCaptureRotation({ jobId: "job", planDigest: digest, store, period, budgetMs: 1e9,
    start: async () => { throw new Error("uncertain"); }, log() {} }), /uncertain/u);
  await assert.rejects(runCaptureRotation({ jobId: "job", planDigest: digest, store, period, budgetMs: 1e9,
    start: async () => {}, log() {} }), /not claimed/u);
  store.data.set(`plans/${digest}.json`, Buffer.from("{}"));
  await assert.rejects(runCaptureRotation({ jobId: "job", planDigest: digest, store, period, budgetMs: 1e9, log() {} }), /integrity/u);
});

test("portfolio builder pins committed template bytes and carries validated bindings into capture", async () => {
  const recipeBytes = await readFile(path.join(repoRoot, "tools/capture-recipes/teams-deep.json"));
  const list = { portfolioId: "monthly", entries: [{ id: "teams", specId: "teams", recipe: "tools/capture-recipes/teams-deep.json" }] };
  const built = await buildPortfolioPlan({ list, revision: "a".repeat(40), tenantId: "00000000-0000-0000-0000-000000000000",
    readBlob: async () => recipeBytes });
  assert.equal(built.entries[0].recipeSha256, sha256(recipeBytes));
  assert.equal(built.entries[0].timeoutSeconds, entryTimeoutSeconds(JSON.parse(recipeBytes.toString("utf8").replace(/^\uFEFF/u, "")).actions.length));
  assert.equal(entryTimeoutSeconds(1), 600);
  assert.equal(entryTimeoutSeconds(500), 2700);
  const templated = Buffer.from(recipeBytes.toString("utf8").replace('"url": "https://admin.teams.microsoft.com"', '"url": "https://admin.teams.microsoft.com/${TenantId}"'));
  assert.notDeepEqual(templated, recipeBytes);
  await assert.rejects(buildPortfolioPlan({ list, revision: "a".repeat(40), tenantId: "00000000-0000-0000-0000-000000000000",
    readBlob: async () => templated }), /not provided/u);
  const boundList = structuredClone(list);
  boundList.entries[0].variables = { TenantId: "00000000-0000-0000-0000-000000000000" };
  const bound = await buildPortfolioPlan({ list: boundList, revision: "a".repeat(40),
    tenantId: boundList.entries[0].variables.TenantId, readBlob: async () => templated });
  const privateBindings = await buildPortfolioPlan({ list, revision: "a".repeat(40),
    tenantId: boundList.entries[0].variables.TenantId, readBlob: async () => templated,
    variablesByEntry: { teams: boundList.entries[0].variables } });
  assert.deepEqual(privateBindings, bound);
  await assert.rejects(buildPortfolioPlan({ list, variablesByEntry: { unknown: {} } }), /declared entry IDs/);
  assert.equal(bound.entries[0].recipeSha256, sha256(templated));
  const plan = portfolioEntryPlan(bound, bound.entries[0], "2026-12");
  assert.deepEqual(plan.variables, boundList.entries[0].variables);
  assert.deepEqual(captureArguments(plan, "private").slice(-2), ["--var", `TenantId=${plan.tenantId}`]);
  const reboundList = structuredClone(boundList);
  reboundList.entries[0].variables = { TenantId: "11111111-1111-1111-1111-111111111111" };
  await assert.rejects(buildPortfolioPlan({ list: reboundList, revision: "a".repeat(40),
    tenantId: plan.tenantId, readBlob: async () => templated }), /must match/u);
  const objectTemplate = Buffer.from(JSON.stringify({ url: "https://portal.example/objects/${ObjectId}", actions: [] }));
  const buildObject = ObjectId => buildPortfolioPlan({ list: { ...list, entries: [{ ...list.entries[0], variables: { ObjectId } }] },
    revision: "a".repeat(40), tenantId: plan.tenantId, readBlob: async () => objectTemplate });
  const one = await buildObject("object-one"), two = await buildObject("object-two");
  assert.equal(one.entries[0].recipeSha256, two.entries[0].recipeSha256);
  assert.notDeepEqual(one.entries[0].variables, two.entries[0].variables);
  await assert.rejects(buildObject("https://evil.example/"), /scalar identifier/);
  assert.throws(() => validatePortfolioPlan({ ...bound, entries: [{ ...bound.entries[0], variables: { Extra: 42 } }] }), /Recipe variables/);
});

test("checked-in monthly portfolio covers distinct inventory specs", async () => {
  const list = JSON.parse(await readFile(path.join(repoRoot, "infra/azure-capture/monthly-portfolio.json"), "utf8"));
  const { buildSpecInventory } = await import("../spec-quality-lib.mjs");
  const specs = new Set((await buildSpecInventory()).map(spec => spec.specId));
  assert.equal(new Set(list.entries.map(entry => entry.id)).size, list.entries.length);
  for (const entry of list.entries) assert.ok(specs.has(entry.specId), entry.specId);
});
