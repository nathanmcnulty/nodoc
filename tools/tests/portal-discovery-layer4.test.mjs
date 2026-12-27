import assert from "node:assert/strict";
import test from "node:test";
import { benchmarkDigest, loadBenchmarkCorpus, runOfflineBenchmark, validateBenchmarkScorecard } from "../portal-discovery-benchmark.mjs";
import { calculateUnresolvedFrontier, compileOfflineFrontier, scheduleFrontier, validateFrontier, validateOfflineFrontier } from "../portal-discovery-frontier.mjs";
import { compileIntegratedController, transitionControllerState } from "../portal-discovery-controller.mjs";
import { buildPortfolioManifest } from "../portal-discovery-control-plane.mjs";
import { buildObservation, buildSpecContext, aggregateCandidates } from "../generate-crawl-candidates.mjs";
import { buildPartitionedCandidateHandoff } from "../discovery-candidate-handoff.mjs";
import { compilePromotionPlan } from "../portal-discovery-promotion-planner.mjs";
import { operationContract } from "../operation-contract.mjs";

test("offline benchmark corpus is sanitized and stable", async () => {
  const corpus = await loadBenchmarkCorpus();
  const first = runOfflineBenchmark(corpus);
  assert.deepEqual(first, runOfflineBenchmark(corpus));
  assert.equal(first.measurements.failCount, 0);
  assert.ok(first.measurements.inputBytes > 0);
  assert.doesNotMatch(JSON.stringify(corpus), /tenant|bearer|cookie|https?:\/\//iu);
  assert.equal(first.mode, "fixture");
  assert.equal(first.measurements.synthetic, true);
  assert.equal(first.measurements.fixtureFallbackCount, corpus.scenarios.length);
  assert.deepEqual(first.regressions, []);
  validateBenchmarkScorecard(first);
});

test("measured benchmark scores only supplied worker outputs", async () => {
  const corpus = await loadBenchmarkCorpus();
  const [first, second, ...rest] = corpus.scenarios;
  const inputs = { [first.scenarioId]: structuredClone(first.assertions), [second.scenarioId]: { ...second.assertions, unexpected: true } };
  const key = Object.keys(second.assertions)[0];
  inputs[second.scenarioId][key] = "drifted";

  const measured = runOfflineBenchmark(corpus, { inputs, mode: "measured" });
  assert.deepEqual(measured, runOfflineBenchmark(corpus, { inputs, mode: "measured" }));
  const byId = Object.fromEntries(measured.results.map((result) => [result.scenarioId, result]));
  assert.equal(measured.mode, "measured");
  assert.equal(measured.measurements.synthetic, false);
  assert.equal(byId[first.scenarioId].status, "pass");
  assert.equal(byId[first.scenarioId].evidenceSource, "caller-supplied-result");
  assert.deepEqual(byId[second.scenarioId].reasonCodes, [`assertion:${key}`]);
  for (const scenario of rest) {
    assert.equal(byId[scenario.scenarioId].status, "missing-input");
    assert.equal(byId[scenario.scenarioId].actual, null);
    assert.deepEqual(byId[scenario.scenarioId].reasonCodes, ["missing-worker-output"]);
  }
  assert.deepEqual(
    [measured.measurements.passCount, measured.measurements.driftCount, measured.measurements.missingInputCount, measured.measurements.failCount, measured.measurements.fixtureFallbackCount],
    [1, 1, rest.length, rest.length + 1, 0],
  );
  assert.deepEqual(measured.regressions.map((entry) => entry.scenarioId), measured.regressions.map((entry) => entry.scenarioId).sort((a, b) => a.localeCompare(b)));
  assert.equal(measured.regressions.length, rest.length + 1);
  assert.deepEqual(measured.regressions.find((entry) => entry.scenarioId === second.scenarioId), {
    scenarioId: second.scenarioId, scenarioDigest: byId[second.scenarioId].scenarioDigest,
    mode: "measured", status: "fail", evidenceSource: "caller-supplied-result", failedChecks: [`assertion:${key}`],
  });
  assert.ok(measured.regressions.filter((entry) => entry.status === "missing-input").every((entry) => entry.failedChecks[0] === "missing-worker-output" && entry.mode === "measured"));
  validateBenchmarkScorecard(measured);
  const tampered = structuredClone(measured);
  tampered.regressions.pop();
  const core = Object.fromEntries(Object.entries(tampered).filter(([name]) => !["benchmarkId", "benchmarkDigest"].includes(name)));
  tampered.benchmarkDigest = benchmarkDigest(core);
  tampered.benchmarkId = `benchmark-${tampered.benchmarkDigest.slice(0, 24)}`;
  assert.throws(() => validateBenchmarkScorecard(tampered), /regressions mismatch/u);

  const fixture = runOfflineBenchmark(corpus, { inputs });
  assert.equal(fixture.measurements.suppliedInputCount, 2);
  assert.equal(fixture.measurements.fixtureFallbackCount, rest.length);
  assert.equal(fixture.measurements.failCount, 1);
  assert.equal(fixture.regressions[0].mode, "fixture");
  assert.equal(fixture.regressions[0].evidenceSource, "caller-supplied-result");
  const brokenFixture = structuredClone(corpus);
  brokenFixture.scenarios[0].syntheticResult = {};
  const fixtureSelfCheck = runOfflineBenchmark(brokenFixture);
  assert.equal(fixtureSelfCheck.regressions[0].mode, "fixture");
  assert.equal(fixtureSelfCheck.regressions[0].evidenceSource, "fixture-self-check");
  validateBenchmarkScorecard(fixtureSelfCheck);

  assert.throws(() => runOfflineBenchmark(corpus, { inputs: { "not-a-scenario": {} }, mode: "measured" }), /unknown scenario/u);
  assert.throws(() => runOfflineBenchmark(corpus, { inputs: { [first.scenarioId]: [] } }), /must be an object/u);
  assert.throws(() => runOfflineBenchmark(corpus, { inputs: [] }), /keyed by scenarioId/u);
  assert.throws(() => runOfflineBenchmark(corpus, { mode: "live" }), /Unsupported benchmark mode/u);
  assert.throws(() => runOfflineBenchmark(corpus, { inputs: { [first.scenarioId]: { note: "bearer abc" } } }), /prohibited sensitive data/u);
  assert.throws(() => runOfflineBenchmark({ ...corpus, scenarios: [] }, { mode: "measured" }), /corrupt benchmark corpus/u);
});

test("controller blocks when measured benchmark outputs are missing", async () => {
  const manifest = await buildPortfolioManifest();
  const benchmarkCorpus = await loadBenchmarkCorpus();
  const discovery = { health: { complete: true, available: true, accountingConsistent: true }, saturation: "unknown" };
  const report = compileIntegratedController({ manifest, benchmarkCorpus, discovery, stageInputs: { benchmarkMode: "measured", benchmarkInputs: {} } });
  assert.equal(report.state, "blocked");
  assert.equal(report.reasonCode, "benchmark-regression");
  assert.equal(report.measurements.synthetic, false);
  const items = report.frontier.items.filter((item) => item.class === "benchmark-regression");
  assert.equal(items.length, benchmarkCorpus.scenarios.length);
  for (const regression of report.benchmark.regressions) {
    const item = items.find((entry) => entry.subject === regression.scenarioId);
    assert.deepEqual(item.metadata.benchmarkRegression, regression);
    assert.deepEqual(item.sourceRefs, [report.benchmark.benchmarkId]);
    assert.ok(report.frontierSchedule.blockers.includes(item.itemId));
  }
  const inputs = Object.fromEntries(benchmarkCorpus.scenarios.map((scenario) => [scenario.scenarioId, scenario.assertions]));
  const pass = compileIntegratedController({ manifest, benchmarkCorpus, discovery, stageInputs: { benchmarkMode: "measured", benchmarkInputs: inputs } });
  assert.equal(pass.state, "capture-recommended");
  assert.equal(pass.reasonCode, "frontier-unresolved");
  assert.equal(pass.mode, "report-only");
  assert.equal(pass.execution.preflight.apply, false);
  assert.deepEqual(pass.benchmark.regressions, []);
  assert.equal(pass.frontier.items.filter((item) => item.class === "benchmark-regression").length, 0);
  assert.ok(pass.frontier.items.some((item) => item.class === "portfolio-gap"));
  assert.ok(pass.frontier.items.some((item) => item.class === "unassessed-workflow"));
  const scenario = benchmarkCorpus.scenarios[0];
  inputs[scenario.scenarioId] = {};
  const fail = compileIntegratedController({ manifest, benchmarkCorpus, discovery, stageInputs: { benchmarkMode: "measured", benchmarkInputs: inputs } });
  assert.equal(fail.state, "blocked");
  assert.equal(fail.frontier.items.filter((item) => item.class === "benchmark-regression").length, 1);
  const fixtureFail = compileIntegratedController({ manifest, benchmarkCorpus, discovery, stageInputs: { benchmarkInputs: inputs } });
  assert.equal(fixtureFail.state, "blocked");
  assert.equal(fixtureFail.benchmark.regressions[0].mode, "fixture");
});

test("frontier covers classes, preserves IDs, and respects deterministic budgets", () => {
  const frontier = calculateUnresolvedFrontier({
    discovery: {
      unvisitedStates: ["state-a"], eligibleButUnattempted: ["control-a"], failedTransitions: ["transition-a"],
      bundleOnlyFamilies: ["family-a"], missingSchemaShapes: ["shape-a"], unassignedAdjacent: ["host-a"],
      specEvidenceGaps: ["gap-a"], safetyOwnershipSchemaConflicts: ["conflict-a"],
      health: { complete: false, available: true, accountingConsistent: true },
    },
    benchmark: { regressions: [{ scenarioId: "scenario-a", mode: "fixture", status: "fail", evidenceSource: "fixture-self-check", failedChecks: ["assertion:status"] }] },
  });
  validateFrontier(frontier);
  assert.equal(frontier.items.length, 10);
  const schedule = scheduleFrontier(frontier, { budgets: { maxActions: 2 } });
  assert.equal(schedule.selected.length, 2);
  assert.deepEqual(schedule, scheduleFrontier(frontier, { budgets: { maxActions: 2 } }));
});

test("frontier charges distinct portal and spec keys independently, falling back to subjects", () => {
  const health = { complete: true, available: true, accountingConsistent: true };
  const frontier = calculateUnresolvedFrontier({ discovery: { health, unvisitedStates: ["state-a", "state-b"] } });
  const shared = { portal: "alpha", spec: "one" };
  const limits = { maxPortals: 1, maxSpecs: 1 };
  const schedule = (budgets, first = shared, second = shared) => scheduleFrontier({
    ...frontier,
    items: frontier.items.map((item, index) => ({ ...item, metadata: index ? second : first, tokenEstimate: 3 })),
  }, { budgets });

  const both = schedule(limits);
  assert.equal(both.selected.length, 2);
  assert.equal(both.deferredCount, 0);
  const otherPortal = { ...shared, portal: "beta" };
  const otherSpec = { ...shared, spec: "two" };
  assert.equal(schedule(limits, shared, otherPortal).selected.length, 1);
  assert.equal(schedule(limits, shared, otherSpec).selected.length, 1);
  assert.equal(schedule({ maxSpecs: 1 }, shared, otherPortal).selected.length, 2);
  assert.equal(schedule({ maxPortals: 1 }, shared, otherSpec).selected.length, 2);
  assert.equal(schedule(limits, { spec: "one" }, { spec: "one" }).selected.length, 1);
  assert.equal(schedule(limits, { portal: "alpha" }, { portal: "alpha" }).selected.length, 1);
  const sameSubject = calculateUnresolvedFrontier({ discovery: { health, unvisitedStates: ["a"], eligibleButUnattempted: ["a"] } });
  assert.equal(scheduleFrontier(sameSubject, { budgets: limits }).selected.length, 2);

  for (const budgets of [{ maxPortals: 0 }, { maxSpecs: 0 }]) {
    const blocked = schedule(budgets);
    assert.equal(blocked.terminal, "blocked");
    assert.equal(blocked.deferredCount, 2);
  }
  for (const cap of [{ maxActions: 1 }, { maxPayloadBytes: both.selected[0].serializedBytes }, { maxTokenEstimate: 3 }]) {
    const capped = schedule({ ...limits, ...cap });
    assert.deepEqual(capped.selected, both.selected.slice(0, 1));
    assert.equal(capped.deferredCount, 1);
  }
});

test("offline frontier compiler never authorizes capture without an exact approved UI state", () => {
  const specification = { servers: [{ url: "https://api.example.test" }], paths: { "/items": { get: { responses: { 200: { description: "ok" } } } } } };
  const blocked = compileOfflineFrontier({ specId: "alpha", specification, coverage: {}, recipe: {} });
  validateOfflineFrontier(blocked);
  assert.equal(blocked.terminal, "blocked-no-exact-frontier");
  assert.ok(blocked.items.every((item) => item.status === "candidate"));
  assert.deepEqual(
    [...new Set(blocked.items.map((item) => item.gapClass))].sort(),
    ["error-behavior", "operation-context", "permissions", "response-example", "response-metadata", "response-shape"],
  );
  assert.equal(blocked.measurements.countsByGapClass["response-example"], 1);
  assert.equal(blocked.measurements.countsByGapClass.pagination, 0);

  const recipe = {
    url: "https://portal.example.test",
    actions: ["navigate=https://portal.example.test/items", "capture=items"],
    noveltyFrontier: {
      approvalDigest: "d".repeat(64),
      baselineSignals: { queryMetadata: [], requestShapes: [], responseMetadata: [], responseShapes: [], routes: [] },
      reopenCondition: "The items view has an undocumented response shape.",
      targets: [{ acceptanceKey: "items-shape", actionIndexes: [0, 1], evidenceLevel: "confirmed", expectedDocumentationObjectives: ["response-example"], expectedHostFamilies: ["api.example.test"], expectedInformationClasses: ["response-shape"], expectedRoutePrefixes: ["/items"], id: "items-shape", rationale: "Schema is opaque.", safeAction: "Open the read-only items view.", state: "Items" }],
    },
  };
  const approved = compileOfflineFrontier({ specId: "alpha", specification, coverage: {}, recipe });
  assert.equal(approved.terminal, "capture-authorized");
  assert.equal(approved.items.find((item) => item.gapClass === "response-shape")?.requiredActionState.targetId, "items-shape");
  assert.equal(approved.items.find((item) => item.gapClass === "response-example")?.status, "approved");

  const ownershipBlocked = compileOfflineFrontier({ specId: "alpha", specification: { paths: {} }, recipe, candidateHandoff: { adjacentConfirmedReadCandidates: [{ hostFamily: "other.example", method: "GET", normalizedPath: "/items", evidenceIds: ["evidence-1"] }] } });
  assert.equal(ownershipBlocked.terminal, "blocked-adjacent-ownership");
});

test("controller distinguishes deferred work, selected work, and empty frontiers", async () => {
  const manifest = { schemaVersion: 1, manifestId: "synthetic", portals: [], surfaces: [] };
  const benchmarkCorpus = await loadBenchmarkCorpus();
  const health = { complete: true, available: true, accountingConsistent: true };
  const report = (discovery, frontier = { maxActions: 0 }, stageInputs = {}) => compileIntegratedController({
    manifest, benchmarkCorpus, discovery: { health, ...discovery }, budgets: { frontier }, stageInputs, options: { apply: true },
  });
  const work = { unvisitedStates: ["state-a"] };
  const deferred = report(work);
  assert.equal(deferred.frontierSchedule.terminal, "blocked");
  assert.equal(deferred.frontierSchedule.deferredCount, 1);
  assert.equal(deferred.state, "blocked");
  assert.equal(deferred.reasonCode, "budget-exhausted");
  assert.match(deferred.nextActions[0], /deferred.*budget/iu);
  assert.doesNotMatch(deferred.nextActions.join(" "), /capture|benchmark/iu);
  assert.equal(deferred.mode, "report-only");
  assert.equal(deferred.execution.preflight.apply, false);

  const selected = report({ unvisitedStates: ["state-a", "state-b"] }, { maxPortals: 1 }, { metadata: { portal: "alpha" } });
  assert.equal(selected.frontierSchedule.selected.length, 2);
  assert.equal(selected.frontierSchedule.deferredCount, 0);
  assert.equal(selected.state, "capture-recommended");
  assert.equal(selected.reasonCode, "frontier-unresolved");
  assert.match(selected.nextActions[0], /authorize capture separately/u);

  const failed = report({ ...work, saturation: "reached" }, { maxActions: 0 }, { benchmarkMode: "measured" });
  assert.equal(failed.state, "blocked");
  assert.equal(failed.reasonCode, "benchmark-regression");
  assert.match(failed.nextActions[0], /rerun the benchmark/u);

  const ready = report({});
  assert.equal(ready.state, "offline-ready");
  assert.equal(ready.reasonCode, "offline-analysis-ready");
  assert.match(ready.nextActions[0], /offline/u);
  assert.doesNotMatch(ready.nextActions[0], /capture/u);
  const complete = report({ saturation: "reached" });
  assert.equal(complete.state, "saturated-complete");
  assert.equal(complete.reasonCode, "saturation-gates-passed");
  assert.match(complete.nextActions[0], /retrospective/u);
});

test("controller is report-only, idempotent, and recommends selected frontier work", async () => {
  const manifest = await buildPortfolioManifest();
  const benchmarkCorpus = await loadBenchmarkCorpus();
  const input = { manifest, benchmarkCorpus, discovery: { health: { complete: true, available: true, accountingConsistent: true }, saturation: "unknown", unvisitedStates: ["state-a"] }, options: {}, budgets: {} };
  const first = compileIntegratedController(input);
  const second = compileIntegratedController(input);
  assert.deepEqual(first, second);
  assert.equal(first.mode, "report-only");
  assert.equal(first.state, "capture-recommended");
  assert.equal(first.execution.preflight.apply, false);
});

test("controller state transitions fail closed", () => {
  assert.deepEqual(transitionControllerState("planned", "offline-ready", "offline-analysis-ready"), { state: "offline-ready", reasonCode: "offline-analysis-ready" });
  assert.throws(() => transitionControllerState("planned", "merged", "offline-analysis-ready"), /Invalid controller state/);
});

test("actual grouped handoff reaches integrated review with canonical typed API vocabulary", async () => {
  const manifest = await buildPortfolioManifest();
  const benchmarkCorpus = await loadBenchmarkCorpus();
  const responseShape = { tenantId: "string", authorization: "string", secret: "string" };
  const operation = { responses: { 200: { content: { "application/json": { schema: { type: "object", properties: Object.fromEntries(Object.keys(responseShape).map((key) => [key, { type: "string" }])) } } } } } };
  const spec = { specId: "alpha", title: "alpha", serverUrls: ["https://alpha.example"], pathPrefixes: ["/items"], operations: [{ method: "GET", path: "/items", serverUrls: ["https://alpha.example"], contract: operationContract(operation) }] };
  const candidates = aggregateCandidates([buildObservation({ method: "GET", url: "https://alpha.example/items", status: 200, mimeType: "application/json", responseShapeSummary: responseShape, responseShapeComplete: true, observationId: "obs-safe" }, "api-records.json", "confirmed")], buildSpecContext(spec), false);
  const groupedHandoff = buildPartitionedCandidateHandoff({
    schemaVersion: 1, spec: { id: "alpha" }, recovery: { captureComplete: true }, interactionHealthStatus: { available: true, accounting: { consistent: true } }, saturation: { eligibility: "known" },
    confirmedReadCandidates: candidates, confirmedSafetyReviewCandidates: [], successfullyProbedCandidates: [], bundleOnlyCandidates: [], suppressedCandidates: [],
    adjacentConfirmedReadCandidates: [], adjacentConfirmedSafetyReviewCandidates: [], adjacentSuccessfullyProbedCandidates: [], adjacentBundleOnlyCandidates: [],
  });
  const input = { manifest, benchmarkCorpus, groupedHandoff, specInventory: [spec], discovery: { health: { complete: true, available: true, accountingConsistent: true }, saturation: "unknown" } };
  const controller = compileIntegratedController(input);
  assert.equal(controller.reviewPlan.totals.candidateCount, 1);
  assert.equal(controller.promotionPlan.mappings[0].outcome, "already-documented");
  assert.deepEqual(controller.promotionPlan.mappings[0].contractObservations[0].responseShape, responseShape);
  assert.deepEqual(controller, compileIntegratedController(input));
  for (const mutate of [
    (observation) => { observation.responseShape.tenantId = "raw-captured-value"; },
    (observation) => { observation.responseShape.secret = "https://private.example"; },
    (observation) => { observation.errorSignatures = ["sensitivecode"]; },
    (observation) => { observation.observationIds = ["Bearer-private"]; },
    (observation) => { observation.responseBody = "private-captured-body"; },
  ]) {
    const unsafe = structuredClone(groupedHandoff);
    mutate(unsafe.partitions[0].candidates[0].contractObservations[0]);
    assert.throws(() => compileIntegratedController({ ...input, groupedHandoff: unsafe }), /prohibited sensitive data/u);
    assert.throws(() => compilePromotionPlan({ groupedHandoff: unsafe, specInventory: [spec] }), /prohibited sensitive data/u);
  }
});
