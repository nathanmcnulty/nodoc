import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { assertMonth } from "./monthly-review.mjs";
import { readMonthlyRun } from "./monthly-run.mjs";
import { privateRefreshDirectory, assertNoRefreshLinks } from "./portal-refresh-paths.mjs";
import { buildSpecRouteInventory } from "./spec-quality-lib.mjs";
import { captureBinding, matchRefreshOperation } from "./portal-refresh.mjs";
import { normalizeRoutePath } from "./generate-crawl-candidates.mjs";
import { validateGraphTelemetry } from "./graph-telemetry.mjs";
import { actionResultSucceeded } from "./discovery-capture-policy.mjs";

const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const count = value => Number.isSafeInteger(value) && value >= 0;
const fields = (value, names) => value && equal(Object.keys(value).sort(), [...names].sort());
const rowFields = ["specId", "status", "operationsObserved", "operationsValidated", "failedSteps", "selectorsNotFound",
  "newFailedSteps", "new", "changed", "notReobserved", "shapeUnknown", "recipeNeedsRepair", "undocumentedGraph"];
const statuses = ["complete", "partial", "not-assessed"];

export function assertPublicMonthlyResults(value, knownSpecIds) {
  if (!fields(value, ["schemaVersion", "kind", "month", "previousMonth", "portals"])
    || value.schemaVersion !== 1 || value.kind !== "monthly-capture-results" || !Array.isArray(value.portals)) throw new Error("Invalid monthly results.");
  assertMonth(value.month);
  if (value.previousMonth !== null) {
    assertMonth(value.previousMonth);
    if (value.previousMonth !== priorMonth(value.month)) throw new Error("Comparison must use the previous calendar month.");
  }
  const seen = new Set();
  for (const row of value.portals) {
    if (!fields(row, rowFields) || !knownSpecIds.has(row.specId) || seen.has(row.specId)
      || !statuses.includes(row.status) || typeof row.recipeNeedsRepair !== "boolean") throw new Error("Invalid monthly portal.");
    seen.add(row.specId);
    for (const key of ["operationsObserved", "operationsValidated", "failedSteps", "selectorsNotFound"]) {
      if (!count(row[key])) throw new Error("Invalid monthly count.");
    }
    for (const key of ["newFailedSteps", "new", "changed", "notReobserved", "shapeUnknown", "undocumentedGraph"]) {
      if (row[key] !== null && !count(row[key])) throw new Error("Invalid nullable monthly count.");
    }
    const deltas = ["newFailedSteps", "new", "changed", "notReobserved", "shapeUnknown"].map(key => row[key]);
    if (deltas.some(item => item === null) && !deltas.every(item => item === null)) throw new Error("Comparison counts must be available together.");
    if ((row.status !== "complete" || value.previousMonth === null) && deltas.some(item => item !== null)) throw new Error("Incomplete comparison.");
    if (row.operationsValidated > row.operationsObserved || row.selectorsNotFound > row.failedSteps
      || (row.new !== null && row.new + row.changed + row.shapeUnknown > row.operationsObserved)
      || (row.newFailedSteps !== null && row.newFailedSteps > row.failedSteps)
      || row.recipeNeedsRepair !== (row.failedSteps > 0 || (row.notReobserved ?? 0) > 0 || (row.changed ?? 0) > 0)
      || (row.status === "not-assessed" && (row.operationsObserved || row.failedSteps || row.undocumentedGraph !== null))) throw new Error("Inconsistent monthly counts.");
  }
  return value;
}

function priorMonth(month) {
  const date = new Date(`${assertMonth(month)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - 1);
  return date.toISOString().slice(0, 7);
}

function operations(records, inventory) {
  const result = new Map();
  for (const record of records) {
    if (record.abortedBeforeSend === true) continue;
    // A null status means the request was sent but no response was recorded.
    if (typeof record.method !== "string" || typeof record.url !== "string"
      || (record.status !== null && !Number.isInteger(record.status))) throw new Error("Invalid API record.");
    const url = new URL(record.url);
    const matches = matchRefreshOperation(record, inventory);
    const match = matches.length === 1 ? matches[0] : null;
    const identity = match ? [match.specId, match.method, match.path]
      : [url.origin, record.method, normalizeRoutePath(url.pathname)];
    const key = digest(identity);
    const entry = result.get(key) ?? { key, match, shapes: new Set(), validated: false };
    const success = record.status >= 200 && record.status < 300;
    // Transport success is not semantic success or a validated minimum permission.
    const validated = success && (record.status === 204 || (record.responseShapeComplete === true
      && typeof record.responseShapeFingerprint === "string" && !record.responseErrorSignature));
    entry.validated ||= validated;
    if (validated && (record.requestShapeComplete === true || !record.requestShapeFingerprint)) {
      entry.shapes.add(JSON.stringify([record.status, record.mimeType ?? null,
        record.requestShapeFingerprint ?? null, record.responseShapeFingerprint ?? null]));
    }
    result.set(key, entry);
  }
  return new Map([...result].sort(([a], [b]) => a.localeCompare(b))
    .map(([key, entry]) => [key, { ...entry, shapes: [...entry.shapes].sort() }]));
}

function steps(actions) {
  return actions.map(action => {
    const r = action.result;
    if (!r || typeof r !== "object") throw new Error("Invalid action result.");
    const selectorMissing = r.matchCount === 0 && r.clicked === false;
    const failed = !actionResultSucceeded(action) || selectorMissing || r.clicked === false || r.success === false || Boolean(r.error)
      || r.eligibility?.status === "ineligible" || r.status === "not-found";
    return { key: digest([action.actionIndex, action.type, action.scope ?? null, action.value ?? null]), failed, selectorMissing };
  });
}

export function comparePortalCaptures({ current, previous = null, inventory = [] }) {
  const observed = current ? operations(current.records, inventory) : new Map();
  const actions = current ? steps(current.actions) : [];
  const complete = current?.complete === true;
  const comparable = complete && previous?.complete === true;
  const before = comparable ? operations(previous.records, inventory) : new Map();
  const beforeSteps = comparable ? new Map(steps(previous.actions).map(step => [step.key, step])) : new Map();
  const added = [], changed = [], missing = [], unknown = [];
  if (comparable) {
    for (const [key, entry] of observed) {
      const old = before.get(key);
      if (!old) added.push(key);
      else if (!entry.shapes.length || !old.shapes.length) unknown.push(key);
      else if (!equal(entry.shapes, old.shapes)) changed.push(key);
    }
    for (const key of before.keys()) if (!observed.has(key)) missing.push(key);
  }
  const failedSteps = actions.filter(step => step.failed).length;
  const summary = {
    status: !current ? "not-assessed" : complete ? "complete" : "partial",
    operationsObserved: observed.size,
    operationsValidated: [...observed.values()].filter(entry => entry.validated).length,
    failedSteps, selectorsNotFound: actions.filter(step => step.selectorMissing).length,
    newFailedSteps: comparable ? actions.filter(step => step.failed && beforeSteps.get(step.key)?.failed === false).length : null,
    new: comparable ? added.length : null, changed: comparable ? changed.length : null,
    notReobserved: comparable ? missing.length : null, shapeUnknown: comparable ? unknown.length : null,
    recipeNeedsRepair: failedSteps > 0 || missing.length > 0 || changed.length > 0,
    undocumentedGraph: current?.undocumentedGraph ?? null,
  };
  return { summary, evidence: { operations: [...observed.values()], steps: actions,
    added, changed, notReobserved: missing, shapeUnknown: unknown } };
}

async function optionalJson(filename) {
  await assertNoRefreshLinks(filename);
  try { return JSON.parse(await readFile(filename, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

async function loadCapture(root, entry, month, { bind = false } = {}) {
  const directory = path.join(root, entry.id, "capture");
  const run = await readMonthlyRun(directory, entry.specId, month, { allowMissing: true });
  if (!run) return null;
  const complete = run.capture?.captureComplete === true && run.status === "completed";
  const inputDigest = bind && complete ? await captureBinding(directory) : null;
  const records = await optionalJson(path.join(directory, "api-records.json"));
  const actions = await optionalJson(path.join(directory, "action-results.json"));
  if (!Array.isArray(records) || !Array.isArray(actions)) throw new Error("Capture artifacts missing.");
  const graph = await optionalJson(path.join(directory, "graph-telemetry.json"));
  if (graph) {
    validateGraphTelemetry(graph);
    if (!count(graph.measurements?.undocumentedCandidateCount)
      || graph.measurements.undocumentedCandidateCount !== graph.operations.filter(operation => operation.contractDisposition === "undocumented-candidate").length) {
      throw new Error("Inconsistent Graph telemetry aggregate.");
    }
  }
  if (inputDigest && (!equal(run, await readMonthlyRun(directory, entry.specId, month)) || inputDigest !== await captureBinding(directory))) {
    throw new Error("Capture changed during monthly comparison.");
  }
  return { records, actions, complete, inputDigest,
    undocumentedGraph: graph?.measurements.undocumentedCandidateCount ?? null };
}

export async function buildMonthlyCaptureResults({ currentRoot, previousRoot = null, month, previousMonth = null, portfolio, inventory }) {
  assertMonth(month);
  if (previousRoot ? previousMonth !== priorMonth(month) : previousMonth !== null) throw new Error("Bind the previous archive to the previous month.");
  await privateRefreshDirectory(currentRoot);
  if (previousRoot) await privateRefreshDirectory(previousRoot);
  const portals = [], evidence = [];
  const ids = new Set();
  for (const entry of portfolio.entries) {
    if (!/^[a-z0-9][a-z0-9-]*$/u.test(entry.id) || !inventory.some(spec => spec.specId === entry.specId) || ids.has(entry.specId)) throw new Error("Invalid portfolio entry.");
    ids.add(entry.specId);
    const current = await loadCapture(currentRoot, entry, month, { bind: true });
    const result = comparePortalCaptures({
      current,
      previous: previousRoot ? await loadCapture(previousRoot, entry, previousMonth) : null,
      inventory: inventory.filter(spec => spec.specId === entry.specId),
    });
    portals.push({ specId: entry.specId, ...result.summary });
    evidence.push({ specId: entry.specId, inputDigest: current?.inputDigest ?? null, ...result.evidence });
  }
  return { publicReport: assertPublicMonthlyResults({ schemaVersion: 1, kind: "monthly-capture-results",
    month, previousMonth, portals }, ids), privateEvidence: { schemaVersion: 1, month, previousMonth, portals: evidence } };
}

async function main() {
  const { values } = parseArgs({ options: {
    current: { type: "string" }, previous: { type: "string" }, month: { type: "string" },
    "previous-month": { type: "string" }, output: { type: "string" },
  } });
  if (!values.current || !values.month || !values.output) throw new Error("Required: --current --month --output.");
  const roots = [values.current, values.previous].filter(Boolean).map(root => path.resolve(root));
  const portfolio = JSON.parse(await readFile(new URL("../infra/azure-capture/monthly-portfolio.json", import.meta.url), "utf8"));
  const result = await buildMonthlyCaptureResults({ currentRoot: roots[0], previousRoot: roots[1],
    month: values.month, previousMonth: values["previous-month"] ?? null, portfolio, inventory: await buildSpecRouteInventory() });
  const output = await privateRefreshDirectory(path.resolve(values.output), { create: true, readOnlyRoots: roots });
  for (const [name, value] of [["public-results.json", result.publicReport], ["drift.private.json", result.privateEvidence]]) {
    await writeFile(path.join(output, name), `${JSON.stringify(value, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  }
  console.log("Prepared private drift evidence and aggregate projection. Review before publishing; no endpoint removal is proved.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(() => {
  console.error("Monthly capture comparison failed; inspect private inputs, period binding and output location.");
  process.exitCode = 1;
});
