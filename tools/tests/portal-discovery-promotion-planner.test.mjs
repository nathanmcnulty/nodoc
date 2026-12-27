import assert from "node:assert/strict";
import test from "node:test";

import { buildPartitionedCandidateHandoff } from "../discovery-candidate-handoff.mjs";
import { loadBenchmarkCorpus } from "../portal-discovery-benchmark.mjs";
import { compileIntegratedController } from "../portal-discovery-controller.mjs";
import {
  compilePromotionPlan,
  promotionDigest,
  validatePromotionPlan,
  validatePromotionResult,
} from "../portal-discovery-promotion-planner.mjs";

const inventory = [
  { specId: "alpha", specPath: "specifications/nodoc-alpha/specification/openapi.yml", operations: [
    { method: "GET", path: "/v1/exact" },
    { method: "POST", path: "/v1/extend" },
  ] },
  { specId: "beta", specPath: "specifications/nodoc-beta/specification/openapi.yml", operations: [] },
];

function handoff(overrides = {}) {
  const candidates = overrides.candidates ?? [
    { candidateId: "exact", evidenceFamilyId: "ev-exact", evidence: "confirmed", documentationStatus: "documented", method: "GET", normalizedPath: "/v1/exact" },
    { candidateId: "extend", evidenceFamilyId: "ev-extend", evidence: "confirmed", documentationStatus: "undocumented", method: "PUT", normalizedPath: "/v1/extend" },
    { candidateId: "new", evidenceFamilyId: "ev-new", evidence: "successfully-probed", documentationStatus: "undocumented", method: "GET", normalizedPath: "/v1/new" },
  ];
  return {
    manifest: { totals: { candidateCount: candidates.length, evidenceFamilyCount: new Set(candidates.map((entry) => entry.evidenceFamilyId)).size }, sharedMetadata: {
      recovery: { captureComplete: true }, interactionHealthStatus: { available: true, accounting: { consistent: true } }, saturation: { eligibility: "known" },
    } },
    partitions: [{ destination: { specId: overrides.destinationSpec ?? "alpha", hostFamily: "alpha.example" }, reviewClass: overrides.reviewClass ?? "confirmed-read", candidates }],
  };
}

function approved(plan, candidateIds = ["extend", "new"]) {
  const assignment = plan.assignments[0];
  return [{ assignmentId: assignment.assignmentId, assignmentDigest: assignment.assignmentDigest, sourceHandoffDigest: plan.sourceHandoffDigest, assignmentType: "promotion-preparation", status: "completed", decision: "accept", reasonCodes: ["approved"], candidateAccounting: { accepted: candidateIds, rejected: [], escalated: [], blocked: [] } }];
}

test("maps exact, extension, and new candidates with stable focused grouping", () => {
  const first = compilePromotionPlan({ groupedHandoff: handoff(), specInventory: inventory, workerResults: [] });
  const plan = compilePromotionPlan({ groupedHandoff: handoff(), specInventory: inventory, workerResults: approved(first) });
  assert.deepEqual(plan, compilePromotionPlan({ groupedHandoff: handoff(), specInventory: inventory, workerResults: approved(first) }));
  assert.equal(plan.mappings.find((entry) => entry.candidateId === "exact").outcome, "already-documented");
  assert.equal(plan.mappings.find((entry) => entry.candidateId === "extend").mapping, "extension");
  assert.equal(plan.mappings.find((entry) => entry.candidateId === "new").mapping, "novel");
  assert.equal(plan.measurements.expectedPrCount, 1);
  validatePromotionPlan(plan);
});

test("zero PR budget and blocked-only assignments never forecast PRs", () => {
  const input = { groupedHandoff: handoff(), specInventory: inventory };
  const blocked = compilePromotionPlan(input);
  assert.equal(blocked.measurements.expectedPrCount, 0);
  assert.equal(blocked.measurements.manualAssignmentCount, 1);
  const zero = compilePromotionPlan({ ...input, workerResults: approved(blocked), budgets: { maxPrs: 0 } });
  assert.equal(zero.measurements.expectedPrCount, 0);
  assert.equal(zero.measurements.proposedCount, 0);
  assert.equal(zero.measurements.manualAssignmentCount, 1);
  assert.deepEqual(zero.mappings.filter(entry => entry.reasonCodes.includes("promotion-budget-exhausted"))
    .map(entry => entry.candidateId), ["extend", "new"]);
  validatePromotionPlan(zero);
});

function twoDestinationInput(firstSpec = "alpha") {
  const groupedHandoff = handoff({ destinationSpec: firstSpec });
  const [alpha] = groupedHandoff.partitions;
  groupedHandoff.partitions.unshift({
    ...alpha, destination: { specId: "beta", hostFamily: "beta.example" },
    candidates: [{ ...alpha.candidates[2], candidateId: "other", evidenceFamilyId: "ev-other" }],
  });
  groupedHandoff.manifest.totals = { candidateCount: 4, evidenceFamilyCount: 4 };
  return { groupedHandoff, specInventory: [{ ...inventory[0], specId: firstSpec }, inventory[1]] };
}

test("PR budgets count destinations independently of edits and files", () => {
  const input = twoDestinationInput();
  const workerResults = approved(compilePromotionPlan(input), ["extend", "new", "other"]);
  for (const [budgets, expected, prs] of [
    [{ maxPrs: 2 }, ["extend", "new", "other"], 2],
    [{ maxPrs: 1 }, ["extend", "new"], 1],
    [{ maxPrs: 2, maxFiles: 1 }, ["extend", "new"], 1],
    [{ maxPrs: 1, maxChanges: 1 }, ["other"], 1],
  ]) {
    const plan = compilePromotionPlan({ ...input, workerResults, budgets });
    assert.deepEqual(plan.mappings.filter(entry => entry.outcome === "proposed").map(entry => entry.candidateId), expected);
    assert.equal(plan.measurements.expectedPrCount, prs);
    assert.equal(plan.measurements.manualAssignmentCount, 2 - prs);
    assert.equal(plan.measurements.changeGroupCount, 2);
    validatePromotionPlan(plan);
  }
});

test("fully eligible destinations get budget before mixed manual groups regardless of order", () => {
  for (const mixedSpec of ["alpha", "gamma"]) {
    for (const reverse of [false, true]) {
      const input = twoDestinationInput(mixedSpec);
      if (reverse) input.groupedHandoff.partitions.reverse();
      const workerResults = approved(compilePromotionPlan(input), ["new", "other"]);
      for (const [maxPrs, expected] of [[1, ["other"]], [0, []], [2, ["new", "other"]]]) {
        const plan = compilePromotionPlan({ ...input, workerResults, budgets: { maxPrs } });
        assert.deepEqual(plan.mappings.filter(entry => entry.outcome === "proposed").map(entry => entry.candidateId), expected);
        assert.equal(plan.measurements.expectedPrCount, maxPrs === 0 ? 0 : 1);
        assert.equal(plan.assignments.find(entry => entry.destinationSpec === mixedSpec).route, "manual");
        assert.equal(plan.proposalStatus, maxPrs === 0 ? "none" : "provisional");
      }
    }
  }
});

test("integrated partition acceptances remain provisional with partial or complete accounting", async () => {
  const fixture = handoff();
  const groupedHandoff = buildPartitionedCandidateHandoff({
    schemaVersion: 1, spec: { id: "alpha" }, ...fixture.manifest.sharedMetadata,
    confirmedReadCandidates: fixture.partitions[0].candidates, confirmedSafetyReviewCandidates: [],
    successfullyProbedCandidates: [], bundleOnlyCandidates: [], suppressedCandidates: [],
    adjacentConfirmedReadCandidates: [], adjacentConfirmedSafetyReviewCandidates: [], adjacentSuccessfullyProbedCandidates: [], adjacentBundleOnlyCandidates: [],
  });
  const input = {
    manifest: { schemaVersion: 1, manifestId: "synthetic", portals: [], surfaces: [] },
    benchmarkCorpus: await loadBenchmarkCorpus(), groupedHandoff, specInventory: inventory,
  };
  const { reviewPlan, promotionPlan } = compileIntegratedController(input);
  assert.equal(promotionPlan.measurements.proposedCount, 0);
  const { assignmentId, assignmentDigest, sourceHandoffDigest } = reviewPlan.assignments[0];
  for (const candidateAccounting of [{ accepted: ["new"] }, { accepted: ["new"], rejected: ["extend", "exact"] }]) {
    const result = { assignmentId, assignmentDigest, sourceHandoffDigest, status: "completed", decision: "accept", candidateAccounting };
    const { promotionPlan: plan } = compileIntegratedController({ ...input, stageInputs: { workerResults: [result] } });
    assert.deepEqual(plan.mappings.map(entry => entry.outcome), ["already-documented", "blocked", "proposed"]);
    assert.equal(plan.assignments[0].route, "manual");
    assert.equal(plan.proposalStatus, "provisional");
    assert.equal(plan.coordinatorApprovalVerified, false);
    assert.equal(plan.measurements.acceptedCount, 1);
    assert.equal(plan.measurements.approvedCount, 0);
    assert.equal(plan.measurements.expectedPrCount, 0);
    assert.match(plan.nextActions.join(" "), /coordinator/iu);
    validatePromotionPlan(plan);
  }
});

test("rejects adjacent, suppressed, bundle-only, and incomplete health", () => {
  for (const [reviewClass, evidence, expected] of [["adjacent-confirmed-read", "confirmed", "adjacent-scope"], ["suppressed", "confirmed", "suppressed-candidate"], ["bundle-only", "bundle-discovered", "bundle-only-candidate"]]) {
    const plan = compilePromotionPlan({ groupedHandoff: handoff({ reviewClass, candidates: [{ candidateId: "x", evidenceFamilyId: "ev-x", evidence, documentationStatus: "undocumented", method: "GET", normalizedPath: "/v1/x" }] }), specInventory: inventory });
    assert.ok(plan.mappings[0].reasonCodes.includes(expected));
  }
  const incomplete = handoff();
  incomplete.manifest.sharedMetadata.recovery.captureComplete = false;
  assert.equal(compilePromotionPlan({ groupedHandoff: incomplete, specInventory: inventory }).mappings[0].reasonCodes[0], "incomplete-health");
});

test("preserves multi-evidence traceability and routes ambiguous destinations", () => {
  const grouped = handoff({ destinationSpec: "unassigned", candidates: [{ candidateId: "multi", evidenceIds: ["ev-a", "ev-b"], evidenceFamilyId: "ev-a", evidence: "confirmed", documentationStatus: "undocumented", method: "GET", normalizedPath: "/v1/multi" }] });
  const plan = compilePromotionPlan({ groupedHandoff: grouped, specInventory: inventory });
  assert.deepEqual(plan.mappings[0].evidenceIds, ["ev-a", "ev-b"]);
  assert.ok(plan.mappings[0].reasonCodes.includes("ambiguous-destination"));
  assert.equal(plan.measurements.exactTraceabilityCount, 1);
  assert.doesNotMatch(JSON.stringify(plan), /tenant|bearer|cookie|https?:\/\//i);
});

test("validates promotion result capability and exact cardinality", () => {
  const initial = compilePromotionPlan({ groupedHandoff: handoff(), specInventory: inventory });
  const plan = compilePromotionPlan({ groupedHandoff: handoff(), specInventory: inventory, workerResults: approved(initial) });
  const assignment = plan.assignments[0];
  const result = { assignmentId: assignment.assignmentId, assignmentDigest: assignment.assignmentDigest, sourceHandoffDigest: plan.sourceHandoffDigest, assignmentType: "promotion-preparation", status: "completed", decision: "accept", candidateAccounting: { accepted: assignment.candidateIds, rejected: [], escalated: [], blocked: [] } };
  assert.equal(validatePromotionResult({ schemaVersion: 1, ...result }, plan).sanitized, true);
  assert.throws(() => validatePromotionResult({ schemaVersion: 1, ...result, sourceHandoffDigest: undefined }, plan), /evidence binding/);
  assert.throws(() => validatePromotionResult({ schemaVersion: 1, ...result, candidateAccounting: { accepted: ["extend"], rejected: [], escalated: [], blocked: [] } }, plan), /exact/);
  assert.equal(typeof promotionDigest(plan), "string");
});

test("fails closed on incompatible schemas and promotion budgets", () => {
  const input = { groupedHandoff: handoff(), specInventory: inventory, workerResults: [] };
  input.budgets = { maxChanges: 1, maxPrs: 1, maxFiles: 1 };
  input.groupedHandoff.partitions.push({
    ...input.groupedHandoff.partitions[0],
    destination: { specId: "missing-spec", hostFamily: "service" },
    candidates: [{ candidateId: "conflict", evidenceFamilyId: "ev-conflict", evidence: "confirmed", documentationStatus: "undocumented", method: "GET", normalizedPath: "/v1/conflict", responseShapeFingerprint: "changed" }],
  });
  input.groupedHandoff.manifest.totals.candidateCount += 2;
  input.groupedHandoff.manifest.totals.evidenceFamilyCount += 2;
  assert.throws(() => compilePromotionPlan(input), /candidate cardinality|evidence cardinality|digest/i);
});
