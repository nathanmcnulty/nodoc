import { execFile, execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { repoRoot, buildSpecInventory } from "./spec-quality-lib.mjs";
import { assertNoRefreshLinks, privateRefreshDirectory } from "./portal-refresh-paths.mjs";
import { archiveAccounting, archiveDirectory, digestPattern, jsonBytes, openPrivateBlobStore, readArchiveManifest, readArchiveArtifact, restoreArchive, sha256 } from "./private-capture-store.mjs";
import { prepareSignedInBrowser } from "./private-capture-browser.mjs";
import { validateRecipeTargetMetadata } from "./portal-discovery-recipe.mjs";
import { resolveRecipeVariables, validateVariableBindings } from "./recipe-variables.mjs";
import { buildExplorationFrontier, planExploration, validateExplorationFrontier } from "./portal-discovery-exploration.mjs";
import { requireGraphContractCache } from "./graph-contract-cache.mjs";
import { writeCaptureGraphResearch } from "./monthly-graph-research.mjs";

export function validateCapturePlan(plan) {
  const keys = ["schemaVersion", "runId", "sourceRevision", "specId", "recipe", "recipeSha256", "tenantId", "targetId", "timeoutSeconds"];
  if (Object.hasOwn(plan ?? {}, "variables")) {
    keys.push("variables");
    validateVariableBindings(plan.variables);
    if (plan.variables.TenantId !== undefined && plan.variables.TenantId.toLowerCase() !== plan.tenantId?.toLowerCase()) {
      throw new Error("Recipe TenantId must match the capture plan tenant.");
    }
  }
  if (!plan || Object.keys(plan).sort().join() !== keys.sort().join() || plan.schemaVersion !== 1
    || !/^[a-z0-9][a-z0-9-]{0,79}$/u.test(plan.runId) || !/^[a-f0-9]{40}$/u.test(plan.sourceRevision)
    || !/^[a-z0-9][a-z0-9-]{0,79}$/u.test(plan.specId) || !/^tools\/capture-recipes\/[a-zA-Z0-9_-]+\.json$/u.test(plan.recipe)
    || !digestPattern.test(plan.recipeSha256) || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(plan.tenantId)
    || !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/u.test(plan.targetId)
    || !Number.isInteger(plan.timeoutSeconds) || plan.timeoutSeconds < 1 || plan.timeoutSeconds > 2700) {
    throw new Error("Invalid private capture plan.");
  }
  return plan;
}

const periodPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/u;

export function capturePeriod(date = new Date()) {
  return date.toISOString().slice(0, 7);
}

export function previousCapturePeriod(period) {
  if (!periodPattern.test(period ?? "")) throw new Error("Invalid capture period.");
  const date = new Date(`${period}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - 1);
  return capturePeriod(date);
}

export async function previousExploration({ portfolio, plan, store, period, recipe }) {
  const entry = portfolio.entries.find(candidate => portfolioEntryPlan(portfolio, candidate, period).runId === plan.runId);
  if (!entry || sha256(jsonBytes(portfolioEntryPlan(portfolio, entry, period))) !== sha256(jsonBytes(plan))) {
    throw new Error("Capture does not belong to this portfolio period.");
  }
  let priorPeriod = previousCapturePeriod(period), priorPlan, prefix, started;
  for (let lookback = 0; lookback < 12; lookback++) {
    priorPlan = portfolioEntryPlan(portfolio, entry, priorPeriod);
    prefix = `runs/${priorPlan.runId}`;
    started = await store.get(`${prefix}/started.json`, 1024 * 1024);
    if (started) break;
    priorPeriod = previousCapturePeriod(priorPeriod);
  }
  if (!started) return { previous: null, seedStatus: "no-previous-period" };
  const binding = JSON.parse(started);
  if (binding.runId !== priorPlan.runId || !digestPattern.test(binding.planDigest ?? "")
    || !/^[a-f0-9]{40}$/u.test(binding.sourceRevision ?? "")) throw new Error("Previous capture claim binding mismatch.");
  const completed = await store.get(`${prefix}/completed.json`, 1024 * 1024);
  if (!completed) throw new Error("Previous capture is interrupted; review it before exploring.");
  const result = readCompleted(completed, binding.planDigest);
  const manifest = await readArchiveManifest(store, result.archiveDigest, binding);
  const bytes = await readArchiveArtifact(store, manifest, "exploration-frontier.json");
  if (bytes) {
    const previous = validateExplorationFrontier(JSON.parse(bytes), { specId: plan.specId, tenantId: plan.tenantId, entryUrl: recipe.url });
    return { previous, seedStatus: "previous-frontier", seedRunId: priorPlan.runId };
  }
  // Older archives lack a tenant-bound frontier. Only bootstrap if their exact plan can be verified.
  if (sha256(jsonBytes({ ...priorPlan, sourceRevision: binding.sourceRevision })) !== binding.planDigest) {
    return { previous: null, seedStatus: "legacy-plan-incompatible" };
  }
  const pages = await readArchiveArtifact(store, manifest, "capture/page-states.json");
  if (!pages) return { previous: null, seedStatus: "previous-capture-has-no-states" };
  const bundles = await readArchiveArtifact(store, manifest, "capture/bundle-candidates.json");
  return { seedStatus: "verified-legacy-archive", seedRunId: priorPlan.runId, previous: buildExplorationFrontier({
    specId: plan.specId, tenantId: plan.tenantId, recipe, pageStates: JSON.parse(pages),
    bundleCandidates: bundles ? JSON.parse(bundles) : {},
  }) };
}

// One entry per execution: the rotation derives an ordinary v1 plan with a per-month run ID, so
// claim, archive and restore semantics are unchanged and each month gets exactly one attempt per entry.
export function portfolioEntryPlan(portfolio, entry, period) {
  if (!periodPattern.test(period ?? "")) throw new Error("Invalid capture period.");
  return validateCapturePlan({
    schemaVersion: 1, runId: `${portfolio.portfolioId}-${period}-${entry.id}`, sourceRevision: portfolio.sourceRevision,
    specId: entry.specId, recipe: entry.recipe, recipeSha256: entry.recipeSha256, tenantId: portfolio.tenantId,
    targetId: portfolio.targetId, timeoutSeconds: entry.timeoutSeconds,
    ...(entry.variables === undefined ? {} : { variables: entry.variables }),
  });
}

export function validatePortfolioPlan(portfolio) {
  const keys = ["schemaVersion", "portfolioId", "sourceRevision", "tenantId", "targetId", "entries"];
  const entryKeys = ["id", "specId", "recipe", "recipeSha256", "timeoutSeconds"].sort().join();
  if (!portfolio || Object.keys(portfolio).sort().join() !== keys.sort().join() || portfolio.schemaVersion !== 2
    || !/^[a-z0-9][a-z0-9-]{0,23}$/u.test(portfolio.portfolioId)
    || !Array.isArray(portfolio.entries) || portfolio.entries.length < 1 || portfolio.entries.length > 60
    || portfolio.entries.some(entry => !entry || Object.keys(entry).filter(key => key !== "variables").sort().join() !== entryKeys || !/^[a-z0-9][a-z0-9-]{0,39}$/u.test(entry.id))
    || new Set(portfolio.entries.map(entry => entry.id)).size !== portfolio.entries.length) {
    throw new Error("Invalid private capture portfolio.");
  }
  for (const entry of portfolio.entries) portfolioEntryPlan(portfolio, entry, "2000-01");
  return portfolio;
}

export async function portfolioStatus({ portfolio, store, period }) {
  const entries = [];
  for (const entry of validatePortfolioPlan(portfolio).entries) {
    const plan = portfolioEntryPlan(portfolio, entry, period);
    const started = await store.get(`runs/${plan.runId}/started.json`, 1024 * 1024);
    const completed = started ? await store.get(`runs/${plan.runId}/completed.json`, 1024 * 1024) : null;
    let outcome = null;
    if (completed) {
      // A month's claim may predate a redeploy at a newer revision; bind to the claimed plan.
      const claim = JSON.parse(started);
      if (claim?.runId !== plan.runId || !digestPattern.test(claim.planDigest ?? "")) throw new Error("Completed run binding mismatch.");
      const { status, reason } = readCompleted(completed, claim.planDigest);
      outcome = { status, reason };
    }
    entries.push({ id: entry.id, specId: entry.specId, runId: plan.runId, plan, claimed: Boolean(started), outcome });
  }
  return entries;
}

export async function selectPortfolioPlan({ portfolio, store, period }) {
  return (await portfolioStatus({ portfolio, store, period })).find(entry => !entry.claimed)?.plan ?? null;
}

export async function verifyCaptureSource(plan) {
  validateCapturePlan(plan);
  let revision;
  try { revision = (await readFile(path.join(repoRoot, ".capture-revision"), "utf8")).trim(); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim();
    if (execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: repoRoot, encoding: "utf8" }).trim()) throw new Error("Capture requires a clean source checkout.");
  }
  if (plan.sourceRevision !== revision) throw new Error("Capture image/source revision mismatch.");
  const filename = path.join(repoRoot, plan.recipe);
  await assertNoRefreshLinks(filename);
  if (sha256(await readFile(filename)) !== plan.recipeSha256) throw new Error("Approved recipe digest mismatch.");
  const { recipe, variables } = resolveRecipeVariables(JSON.parse(await readFile(filename, "utf8")),
    Object.entries(plan.variables ?? {}).map(([name, value]) => `${name}=${value}`));
  if (variables.TenantId !== undefined && variables.TenantId.toLowerCase() !== plan.tenantId.toLowerCase()) {
    throw new Error("Recipe TenantId must match the capture plan tenant.");
  }
  validateRecipeTargetMetadata(recipe);
  if (!(await buildSpecInventory()).some(spec => spec.specId === plan.specId)) throw new Error("Unknown capture specification.");
}

export function captureArguments(plan, directory, explorationFile = null) {
  return ["--portal", plan.specId, "--recipe", path.join(repoRoot, plan.recipe), "--phase", "all",
    "--profile", "bounded", "--operation-ceiling", "observe-only", "--novelty-advisory",
    "--target-id", plan.targetId,
    "--cdp-endpoint", "http://127.0.0.1:9222", "--expected-product", "Chrome",
    "--artifacts", path.join(directory, "capture"), "--ledger-path", path.join(directory, "ledger.jsonl"),
    "--bundle-cache-dir", path.join(directory, "bundle-cache"),
    "--capture-supervision-timeout-ms", String(plan.timeoutSeconds * 1000),
    ...Object.entries(plan.variables ?? {}).flatMap(([name, value]) => ["--var", `${name}=${value}`]),
    ...(explorationFile ? ["--exploration-frontier", explorationFile] : [])];
}

// A plan targeting "job-local" asks the job to launch its own browser and sign in the dedicated
// lab account; the real CDP target ID is only known after launch.
export const jobLocalTarget = "job-local";

async function resolvedPlanRecipe(plan) {
  return resolveRecipeVariables(JSON.parse(await readFile(path.join(repoRoot, plan.recipe), "utf8")),
    Object.entries(plan.variables ?? {}).map(([name, value]) => `${name}=${value}`)).recipe;
}

async function prepareJobBrowser(plan, runtime) {
  const { recipe } = resolveRecipeVariables(JSON.parse(await readFile(path.join(repoRoot, plan.recipe), "utf8")),
    Object.entries(plan.variables ?? {}).map(([name, value]) => `${name}=${value}`));
  const { entryUrl } = validateRecipeTargetMetadata(recipe);
  return prepareSignedInBrowser({ plan, runtime, entryUrl });
}

// The cloud supervisor owns the entire subprocess tree. Child diagnostics never enter job logs.
export async function executeCapture(plan, directory, signal, { driver = path.join(repoRoot, "tools", "run-portal-discovery.mjs"), refreshPortfolio = null, prepareBrowser = prepareJobBrowser, exploration = null, contracts = null } = {}) {
  const recipe = exploration ? await resolvedPlanRecipe(plan) : null;
  if (exploration?.previous) validateExplorationFrontier(exploration.previous, { specId: plan.specId, tenantId: plan.tenantId, entryUrl: recipe.url });
  const explorationPlan = exploration ? planExploration(recipe, exploration.previous) : null;
  const runtime = await mkdtemp(path.join(path.dirname(directory), ".capture-runtime-"));
  let browser = null;
  let explorationFile = null;
  try {
    if (exploration?.previous) {
      explorationFile = path.join(runtime, "exploration-seed.json");
      await writeFile(explorationFile, jsonBytes(exploration.previous), { mode: 0o600 });
    }
    let targetId = plan.targetId;
    if (targetId === jobLocalTarget) {
      try { browser = await prepareBrowser(plan, runtime); }
      catch (error) {
        // Only a coarse stage name is retained; cookies, tokens and identity claims never reach evidence.
        const stage = /^[a-z-]{1,40}$/u.test(error?.stage ?? "") ? error.stage : "browser-preparation";
        await writeFile(path.join(directory, "driver-error.private.json"), jsonBytes({ stage }), { flag: "wx", mode: 0o600 });
        return { status: "blocked", reason: "authentication-required" };
      }
      targetId = browser.targetId;
    }
    return await executeWithRuntime({ ...plan, targetId }, directory, signal, { driver, refreshPortfolio, runtime, explorationFile, contracts });
  } finally {
    try {
      if (exploration) {
        const readOptional = async (name, fallback) => {
          try { return JSON.parse(await readFile(path.join(directory, "capture", name), "utf8")); }
          catch (error) { if (error.code === "ENOENT") return fallback; throw error; }
        };
        const frontier = buildExplorationFrontier({
          specId: plan.specId, tenantId: plan.tenantId, recipe, previous: exploration.previous, plan: explorationPlan,
          pageStates: await readOptional("page-states.json", []),
          bundleCandidates: await readOptional("bundle-candidates.json", {}),
          actionResults: await readOptional("action-results.json", []),
        });
        await writeFile(path.join(directory, "exploration-frontier.json"), jsonBytes({ ...frontier, seedStatus: exploration.seedStatus, seedRunId: exploration.seedRunId ?? null }), { mode: 0o600 });
      }
    } finally {
      try { await browser?.close(); }
      finally { await rm(runtime, { recursive: true, force: true }); }
    }
  }
}

async function executeWithRuntime(plan, directory, signal, { driver, refreshPortfolio, runtime, explorationFile, contracts }) {
  const log = [];
  let size = 0, stopReason = null, escalation;
  const child = spawn(process.execPath, [driver, ...captureArguments(plan, directory, explorationFile)], {
    cwd: repoRoot, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...Object.fromEntries(["PATH", "SystemRoot", "DISPLAY", "NODOC_GRAPH_CONTRACT_DIR"].filter(key => process.env[key]).map(key => [key, process.env[key]])),
      HOME: runtime, USERPROFILE: runtime, TEMP: runtime, TMP: runtime, TMPDIR: runtime,
    },
  });
  function kill(signalName) {
    if (!child.pid) return;
    if (process.platform === "win32") {
      execFile("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], error => {
        if (error && child.exitCode === null) child.kill();
      });
    } else {
      try { process.kill(-child.pid, signalName); }
      catch (error) { if (error.code !== "ESRCH") throw error; }
    }
  }
  function stop(reason) {
    if (stopReason) return;
    stopReason = reason;
    kill("SIGTERM");
    escalation = setTimeout(() => kill("SIGKILL"), 5000);
  }
  const abort = () => stop("capture-cancelled");
  const deadline = setTimeout(() => stop("capture-timeout"), plan.timeoutSeconds * 1000);
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  const consume = chunk => {
    size += chunk.length;
    if (size <= 4 * 1024 * 1024) log.push(chunk);
    else stop("diagnostic-budget-exhausted");
  };
  child.stdout.on("data", consume);
  child.stderr.on("data", consume);
  try {
    const code = await new Promise((resolve, reject) => { child.once("error", reject); child.once("close", resolve); });
    await writeFile(path.join(directory, "driver-private.log"), Buffer.concat(log), { flag: "wx", mode: 0o600 });
    if (contracts) {
      try { await writeCaptureGraphResearch(path.join(directory, "capture"), contracts); }
      catch (error) {
        if (error.code !== "ENOENT" || error.path !== path.join(directory, "capture", "api-records.json") || code === 0) throw error;
      }
    }
    if (stopReason) return { status: "blocked", reason: stopReason };
    const run = JSON.parse(await readFile(path.join(directory, "capture", "discovery-run.json"), "utf8"));
    if (code !== 0 || run.status !== "completed") return { status: "blocked", reason: "capture-driver-blocked" };
    const runPortfolioRefresh = refreshPortfolio ?? (await import("./portal-refresh.mjs")).runPortfolioRefresh;
    const refresh = await runPortfolioRefresh({
      captures: [{ specId: plan.specId, artifacts: path.join(directory, "capture") }],
      cacheDir: path.join(directory, "refresh-cache"), outputDir: path.join(directory, "refresh"),
      asOf: new Date().toISOString(), freshnessDays: 30,
    });
    return refresh.execution.blockedCaptureCount || !Array.isArray(refresh.report?.captures)
      || refresh.report.captures.length !== 1 || refresh.report.captures[0]?.specId !== plan.specId
      || refresh.report.captures[0]?.captureComplete !== true
      ? { status: "blocked", reason: "capture-analysis-blocked" }
      : { status: "capture-completed", reason: "independent-review-required" };
  } catch (error) {
    await writeFile(path.join(directory, "driver-error.private.json"), jsonBytes({ message: error.message }), { flag: "wx", mode: 0o600 });
    return { status: "blocked", reason: "capture-process-failed" };
  } finally {
    clearTimeout(deadline);
    clearTimeout(escalation);
    signal.removeEventListener("abort", abort);
  }
}

const evidenceRoots = new Set(["capture", "bundle-cache", "refresh-cache", "refresh", "ledger.jsonl",
  "driver-private.log", "driver-error.private.json", "cloud-receipt.json", "exploration-frontier.json"]);

async function assertEvidenceWorkspace(directory) {
  if ((await readdir(directory)).some(name => !evidenceRoots.has(name))) {
    throw new Error("Unexpected evidence workspace content; keep browser profiles, credentials and authentication scratch outside it.");
  }
}

const outcomeReasons = new Set(["independent-review-required", "capture-cancelled", "capture-timeout",
  "diagnostic-budget-exhausted", "capture-driver-blocked", "capture-analysis-blocked",
  "capture-process-failed", "authentication-required", "rate-limited"]);

function assertOutcome(outcome) {
  if (!["blocked", "capture-completed"].includes(outcome?.status) || !outcomeReasons.has(outcome.reason)) throw new Error("Invalid capture outcome.");
}

function readCompleted(bytes, planDigest) {
  const result = JSON.parse(bytes);
  assertOutcome(result);
  if (Object.keys(result).sort().join() !== ["status", "reason", "planDigest", "archiveDigest", "reused"].sort().join()
    || result.planDigest !== planDigest || !digestPattern.test(result.archiveDigest) || result.reused !== false) throw new Error("Completed run binding mismatch.");
  return result;
}

export async function restorePrivateCapture({ plan, store, directory }) {
  validateCapturePlan(plan);
  const planDigest = sha256(jsonBytes(plan));
  const binding = { runId: plan.runId, planDigest, sourceRevision: plan.sourceRevision };
  const started = await store.get(`runs/${plan.runId}/started.json`, 1024 * 1024);
  const completed = await store.get(`runs/${plan.runId}/completed.json`, 1024 * 1024);
  if (!started?.equals(jsonBytes(binding)) || !completed) throw new Error("No completed archive exists for this exact plan.");
  const result = readCompleted(completed, planDigest);
  const manifest = await restoreArchive(store, result.archiveDigest, directory, binding);
  return { ...result, reused: true, storage: archiveAccounting(manifest) };
}

export async function runPrivateCapture({ plan, store, directory, execute = executeCapture, verify = verifyCaptureSource, renewalMs = 20000, recover = false }) {
  validateCapturePlan(plan);
  await verify(plan);
  directory = await privateRefreshDirectory(directory, { create: true });
  const planDigest = sha256(jsonBytes(plan));
  const binding = { runId: plan.runId, planDigest, sourceRevision: plan.sourceRevision };
  const prefix = `runs/${plan.runId}`;
  const lease = await store.acquire();
  const aborter = new AbortController();
  let leaseError = null, stopped = false, renew = Promise.resolve(), timer;
  const scheduleRenewal = () => {
    timer = setTimeout(() => {
      renew = lease.renew().then(() => { if (!stopped) scheduleRenewal(); }).catch(error => {
        leaseError = error;
        aborter.abort();
      });
    }, renewalMs);
  };
  scheduleRenewal();
  try {
    const started = await store.get(`${prefix}/started.json`, 1024 * 1024);
    if (started && !started.equals(jsonBytes(binding))) throw new Error("Run ID already belongs to a different plan.");
    const completed = await store.get(`${prefix}/completed.json`, 1024 * 1024);
    if (completed) {
      if (!started) throw new Error("Completed run lacks its original claim.");
      const result = readCompleted(completed, planDigest);
      const manifest = await restoreArchive(store, result.archiveDigest, directory, binding);
      return { ...result, reused: true, storage: archiveAccounting(manifest) };
    }
    if (started && !recover) {
      // A lost runner may have sent requests. Do not infer it is safe to capture again.
      return { status: "blocked", reason: "interrupted-run-requires-review", planDigest, reused: true };
    }
    let outcome;
    if (recover) {
      if (!started) throw new Error("Recovery requires an existing claim; it never starts a capture.");
      const receipt = JSON.parse(await readFile(path.join(directory, "cloud-receipt.json")));
      if (Object.keys(receipt).sort().join() !== ["runId", "planDigest", "sourceRevision", "status", "reason"].sort().join()
        || Object.entries(binding).some(([key, value]) => receipt[key] !== value)) throw new Error("Retained capture receipt does not match the interrupted run.");
      outcome = { status: receipt.status, reason: receipt.reason };
    } else {
      if ((await readdir(directory)).length) throw new Error("A new run needs an empty private work directory.");
      await lease.renew();
      await store.put(`${prefix}/started.json`, jsonBytes(binding));
      outcome = await execute(plan, directory, aborter.signal);
      assertOutcome(outcome);
      await writeFile(path.join(directory, "cloud-receipt.json"), jsonBytes({ ...binding, status: outcome.status, reason: outcome.reason }), { flag: "wx", mode: 0o600 });
    }
    if (leaseError) throw leaseError;
    assertOutcome(outcome);
    await assertEvidenceWorkspace(directory);
    const archiveDigest = await archiveDirectory(store, directory, binding);
    if (leaseError) throw leaseError;
    const result = { ...outcome, planDigest, archiveDigest, reused: false };
    // Completion is published only after every archived file has passed a remote readback.
    await lease.renew();
    await store.put(`${prefix}/completed.json`, jsonBytes(result));
    const manifest = await readArchiveManifest(store, archiveDigest, binding);
    return { ...result, storage: archiveAccounting(manifest) };
  } finally {
    stopped = true;
    clearTimeout(timer);
    await renew;
    await lease.release();
    if (leaseError) throw leaseError;
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    plan: { type: "string" }, "plan-digest": { type: "string" }, directory: { type: "string" },
    stage: { type: "boolean", default: false }, restore: { type: "boolean", default: false }, recover: { type: "boolean", default: false },
    entry: { type: "string" }, period: { type: "string" },
  } });
  if ([values.stage, values.restore, values.recover].filter(Boolean).length > 1) throw new Error("Select one operation.");
  const planDigest = values["plan-digest"] ?? process.env.CAPTURE_PLAN_DIGEST;
  const store = await openPrivateBlobStore();
  let bytes;
  if (values.plan) {
    if (planDigest) throw new Error("Use one private plan input.");
    await privateRefreshDirectory(path.dirname(path.resolve(values.plan)));
    await assertNoRefreshLinks(values.plan);
    bytes = await readFile(values.plan);
  } else if (digestPattern.test(planDigest ?? "")) {
    bytes = await store.get(`plans/${planDigest}.json`, 1024 * 1024);
    if (!bytes || sha256(bytes) !== planDigest) throw new Error("Private plan integrity failed.");
  } else throw new Error("Supply a private --plan or --plan-digest.");
  if (bytes.length > 1024 * 1024) throw new Error("Private plan exceeds the size limit.");
  const parsed = JSON.parse(bytes);
  let plan, monthlyPortfolio = null, monthlyPeriod = null;
  if (parsed?.schemaVersion === 2) {
    const portfolio = validatePortfolioPlan(parsed);
    if (values.stage) plan = portfolio;
    else if (values.restore || values.recover) {
      const entry = portfolio.entries.find(candidate => candidate.id === values.entry);
      if (!entry) throw new Error("Select a portfolio --entry and --period to restore or recover.");
      plan = portfolioEntryPlan(portfolio, entry, values.period);
    } else {
      const period = capturePeriod();
      monthlyPortfolio = portfolio;
      monthlyPeriod = period;
      plan = await selectPortfolioPlan({ portfolio, store, period });
      if (!plan) {
        console.log(`Private capture portfolio complete for ${period}; nothing captured.`);
        return;
      }
      console.log(`Private capture portfolio entry: ${plan.runId}`);
    }
  } else plan = validateCapturePlan(parsed);
  if (values.stage) {
    const normalized = jsonBytes(plan), digest = sha256(normalized);
    await store.put(`plans/${digest}.json`, normalized);
    console.log(`Private plan staged: ${digest}`);
    return;
  }
  const contracts = values.restore || values.recover ? null : await requireGraphContractCache(process.env.NODOC_GRAPH_CONTRACT_DIR);
  const exploration = monthlyPortfolio && !values.restore && !values.recover
    ? await previousExploration({
      portfolio: monthlyPortfolio, plan, store, period: monthlyPeriod,
      recipe: await resolvedPlanRecipe(plan),
    }) : null;
  const options = { plan, store, directory: values.directory ?? "/work/capture" };
  const result = values.restore ? await restorePrivateCapture(options) : await runPrivateCapture({
    ...options, recover: values.recover,
    execute: (selected, directory, signal) => executeCapture(selected, directory, signal, { contracts, exploration }),
  });
  if (result.storage) console.log(`Private archive bytes: ${JSON.stringify(result.storage)}`);
  if (values.restore) {
    console.log("Private archive restored and verified. No capture or publication performed.");
    return;
  }
  console.log(`Private capture: ${result.status}; ${result.reason}. No publication or fresh coverage claim.`);
  if (result.status === "blocked") process.exitCode = 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => {
  // Only the top-level message is printed; causes may carry service responses and stay out of job logs.
  const message = typeof error?.message === "string" ? error.message.replace(/[^\x20-\x7e]/gu, "").slice(0, 200) : "unknown";
  console.error(`Private capture failed (${message}). Preserve the private work directory and inspect private storage; do not blindly retry.`);
  process.exitCode = 1;
});
