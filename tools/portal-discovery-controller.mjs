import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildPortfolioManifest,
  compileOrchestrationPlan,
  validateOrchestrationPlan,
} from "./portal-discovery-control-plane.mjs";
import { buildReviewAssignmentPlan, validateReviewAssignmentPlan } from "./discovery-review-assignments.mjs";
import { compilePromotionPlan, validatePromotionPlan } from "./portal-discovery-promotion-planner.mjs";
import { compileRetrospective, validateRetrospective } from "./portal-discovery-retrospective.mjs";
import { calculateUnresolvedFrontier, scheduleFrontier, validateFrontier } from "./portal-discovery-frontier.mjs";
import { loadBenchmarkCorpus, runOfflineBenchmark, validateBenchmarkScorecard } from "./portal-discovery-benchmark.mjs";
import { assertPublishableEvidenceInput } from "./operation-contract.mjs";

export const controllerSchemaVersion = 1;
export const controllerStates = ["planned", "blocked", "awaiting-auth", "awaiting-capture-lease", "capture-recommended", "awaiting-artifacts", "offline-ready", "review-ready", "promotion-ready", "awaiting-PR", "awaiting-CI", "awaiting-review", "merge-ready", "merged", "retrospective-ready", "saturated-complete", "failed"];
export const controllerReasonCodes = ["portfolio-invalid", "dependency-blocked", "budget-exhausted", "capture-recommended", "artifacts-required", "offline-analysis-ready", "review-required", "promotion-required", "benchmark-regression", "frontier-unresolved", "canonical-health-incomplete", "saturation-gates-passed", "explicit-apply-required", "input-tampered", "schema-incompatible"];

const stableJson = (value) => `${JSON.stringify(value)}\n`;
const digest = (value) => createHash("sha256").update(stableJson(value), "utf8").digest("hex");
function clean(value) { if (value === undefined) return null; if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value; if (Array.isArray(value)) return value.map(clean); return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, clean(entry)])); }

const transitions = {
  planned: new Set(["blocked", "capture-recommended", "offline-ready", "failed"]),
  blocked: new Set(["planned", "failed"]),
  "capture-recommended": new Set(["awaiting-auth", "awaiting-capture-lease", "awaiting-artifacts", "offline-ready"]),
  "awaiting-auth": new Set(["capture-recommended", "failed"]),
  "awaiting-capture-lease": new Set(["capture-recommended", "failed"]),
  "awaiting-artifacts": new Set(["offline-ready", "failed"]),
  "offline-ready": new Set(["review-ready", "promotion-ready", "retrospective-ready", "blocked"]),
  "review-ready": new Set(["promotion-ready", "awaiting-review", "blocked"]),
  "promotion-ready": new Set(["awaiting-PR", "merge-ready", "blocked"]),
  "awaiting-PR": new Set(["awaiting-CI", "failed"]),
  "awaiting-CI": new Set(["awaiting-review", "merge-ready", "failed"]),
  "awaiting-review": new Set(["merge-ready", "failed"]),
  "merge-ready": new Set(["merged", "failed"]),
  merged: new Set(["retrospective-ready", "saturated-complete"]),
  "retrospective-ready": new Set(["saturated-complete", "planned"]),
  "saturated-complete": new Set(["saturated-complete"]),
  failed: new Set(["planned", "failed"]),
};

export function transitionControllerState(state, next, reasonCode) {
  if (!controllerStates.includes(state) || !controllerStates.includes(next) || !transitions[state]?.has(next)) throw new Error(`Invalid controller state transition ${state} -> ${next}.`);
  if (!controllerReasonCodes.includes(reasonCode)) throw new Error(`Unknown controller reason code ${reasonCode}.`);
  return { state: next, reasonCode };
}

function controllerAdvice(benchmark, schedule) {
  if (benchmark.measurements.failCount > 0) {
    return { state: "blocked", reasonCode: "benchmark-regression", nextActions: ["repair benchmark regression frontier items and rerun the benchmark before any apply"] };
  }
  if (schedule.terminal === "saturated-complete") {
    return { state: "saturated-complete", reasonCode: "saturation-gates-passed", nextActions: ["retain protected landing and begin retrospective"] };
  }
  if (schedule.terminal === "capture-recommended") {
    return { state: "capture-recommended", reasonCode: "frontier-unresolved", nextActions: ["review selected frontier items and authorize capture separately"] };
  }
  if (schedule.deferredCount > 0) {
    return { state: "blocked", reasonCode: "budget-exhausted", nextActions: ["review deferred frontier items and scheduling budgets before replanning"] };
  }
  return { state: "offline-ready", reasonCode: "offline-analysis-ready", nextActions: ["continue offline analysis"] };
}

export function compileIntegratedController({ manifest, groupedHandoff = null, specInventory = [], discovery = {}, retrospectiveInput = null, benchmarkCorpus, options = {}, budgets = {}, stageInputs = {} } = {}) {
  assertPublishableEvidenceInput({ groupedHandoff, discovery, retrospectiveInput, benchmarkCorpus, options, budgets, stageInputs }, "controller input");
  if (!manifest || manifest.schemaVersion !== 1) throw new Error("A validated materialized portfolio manifest is required.");
  const plan = compileOrchestrationPlan(manifest, { budgets, options: { ...options, apply: false } });
  validateOrchestrationPlan(plan);
  const reviewPlan = groupedHandoff ? buildReviewAssignmentPlan(groupedHandoff, stageInputs.derivatives ?? {}) : null;
  if (reviewPlan) validateReviewAssignmentPlan(reviewPlan);
  const promotionPlan = groupedHandoff ? compilePromotionPlan({ groupedHandoff, reviewPlan, workerResults: stageInputs.workerResults ?? [], derivativeRecommendations: stageInputs.derivativeRecommendations ?? [], specInventory, options: { apply: false }, budgets: budgets.promotion ?? {} }) : null;
  if (promotionPlan) validatePromotionPlan(promotionPlan);
  const retrospective = retrospectiveInput ? compileRetrospective(retrospectiveInput) : null;
  if (retrospective) validateRetrospective(retrospective);
  const benchmark = runOfflineBenchmark(benchmarkCorpus, { inputs: stageInputs.benchmarkInputs ?? {}, mode: stageInputs.benchmarkMode ?? "fixture" });
  validateBenchmarkScorecard(benchmark);
  const frontier = calculateUnresolvedFrontier({ discovery, portfolio: manifest, benchmark, metadata: stageInputs.metadata ?? {} });
  validateFrontier(frontier);
  const frontierSchedule = scheduleFrontier(frontier, { budgets: budgets.frontier ?? {}, saturation: discovery.saturation ?? "unknown" });
  const { state, reasonCode, nextActions } = controllerAdvice(benchmark, frontierSchedule);
  const core = {
    schemaVersion: controllerSchemaVersion, mode: "report-only", state, reasonCode,
    portfolio: { manifestId: manifest.manifestId, planId: plan.planId, planDigest: plan.planDigest },
    execution: { preflight: { dependencies: "validated", budgets: clean(budgets), apply: false }, captureQueue: plan.assignments.filter((entry) => entry.type === "capture"), offlineParallelUnits: plan.totals.parallelOfflineCount },
    reviewPlan, promotionPlan, retrospective, benchmark, frontier, frontierSchedule, nextActions,
    measurements: { synthetic: benchmark.measurements.synthetic, serializedCaptureCount: plan.totals.serializedCaptureCount, parallelOfflineCount: plan.totals.parallelOfflineCount, maxControllerPayloadBytes: Buffer.byteLength(stableJson({ plan, reviewPlan, promotionPlan, retrospective, benchmark, frontier }), "utf8") },
  };
  return { ...core, executionId: `controller-${digest(core).slice(0, 24)}`, executionDigest: digest(core) };
}

export async function compileIntegratedControllerFromFiles({ manifestPath, benchmarkPath, stageInputPath, ...options } = {}) {
  const manifest = await buildPortfolioManifest(manifestPath);
  const benchmarkCorpus = await loadBenchmarkCorpus(benchmarkPath);
  const stageInputs = stageInputPath ? JSON.parse(await readFile(path.resolve(stageInputPath), "utf8")) : {};
  return compileIntegratedController({ ...options, manifest, benchmarkCorpus, stageInputs });
}

export function summarizeRefreshProposals(manifest) {
  const newOperationDraftCount = manifest.evidence.filter(item => item.kind === "new-operation").length;
  return {
    mode: "proposal-only", changeCount: manifest.changes.length, independentReviewRequired: true,
    newOperationDraftCount, separateContractReconciliationRequired: newOperationDraftCount > 0,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const command = process.argv[2];
  const refresh = ["refresh", "refresh-proposals", "refresh-eligibility"].includes(command);
  const inputPath = process.argv[refresh ? 3 : 2];
  if (!inputPath) throw new Error("Use node tools/portal-discovery-controller.mjs <stage-input.json>.");
  let compile = compileIntegratedControllerFromFiles;
  if (command === "refresh") compile = (await import("./portal-refresh.mjs")).runPortfolioRefresh;
  if (command === "refresh-proposals") compile = async input => {
    const { prepareRefreshProposals } = await import("./portal-refresh-proposals.mjs");
    const { loadVerifiedRefreshAnalysis } = await import("./portal-refresh.mjs");
    const manifest = await prepareRefreshProposals({ ...input, analysis: await loadVerifiedRefreshAnalysis(input.analysisPath), inventory: await (await import("./spec-quality-lib.mjs")).buildSpecRouteInventory() });
    return summarizeRefreshProposals(manifest);
  };
  if (command === "refresh-eligibility") compile = async input => {
    const { reportRefreshMergeEligibility } = await import("./portal-refresh-proposals.mjs");
    const read = async file => file ? JSON.parse(await readFile(file, "utf8")) : null;
    return reportRefreshMergeEligibility({ manifest: await read(input.manifestPath), review: await read(input.reviewPath), checks: await read(input.checksPath), sourceRevision: input.sourceRevision, sourceReview: input.sourceReview, proposalRoot: input.proposalRoot, analysisPath: input.analysisPath, captureIdentityEvidence: input.captureIdentityEvidence });
  };
  compile(JSON.parse(await readFile(path.resolve(inputPath), "utf8"))).then((report) => process.stdout.write(refresh ? `${JSON.stringify(report, null, 2)}\n` : stableJson(report))).catch((error) => { console.error(refresh ? "Controller failed; inspect the private inputs and retained artifacts." : error.message); process.exitCode = 1; });
}
