import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { validatePartitionedCandidateHandoff } from "./discovery-candidate-handoff.mjs";
import { validateReviewAssignmentPlan } from "./discovery-review-assignments.mjs";
import { buildSpecRouteInventory } from "./spec-quality-lib.mjs";
import { assertPublishableEvidenceInput, compareOperationContract, mergeContractObservations } from "./operation-contract.mjs";

export const promotionPlanSchemaVersion = 1;
export const promotionResultSchemaVersion = 1;

const stableJson = (value) => `${JSON.stringify(value)}\n`;
export const promotionDigest = (value) => createHash("sha256").update(stableJson(value), "utf8").digest("hex");
const clone = (value) => JSON.parse(JSON.stringify(value));
const sorted = (values) => [...values].sort((a, b) => String(a).localeCompare(String(b)));
const routeClasses = new Set(["confirmed-read", "successfully-probed"]);

function clean(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.replace(/[\u0000-\u001f\u007f]/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 1000);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 100).map(clean);
  if (typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, clean(entry)]));
  return null;
}

function nonEmpty(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label} must be a non-empty string.`);
  return value.trim();
}

function candidateEvidenceIds(candidate) {
  const ids = Array.isArray(candidate.evidenceIds) ? candidate.evidenceIds : [candidate.evidenceFamilyId];
  if (!ids.length || ids.some((id) => typeof id !== "string" || !id.trim())) throw new Error(`Candidate ${candidate.candidateId} has no valid evidence IDs.`);
  return sorted([...new Set(ids.map((id) => id.trim()))]);
}

function allCandidateRecords(grouped) {
  const records = grouped.partitions.flatMap((partition) => {
    if (!partition || !Array.isArray(partition.candidates) || !partition.destination) throw new Error("Corrupt grouped handoff partition.");
    return partition.candidates.map((candidate) => ({ candidate, partition }));
  });
  if (records.length !== grouped.manifest.totals.candidateCount) throw new Error("Grouped handoff candidate cardinality mismatch.");
  const evidenceCount = new Set(records.flatMap(({ candidate }) => candidateEvidenceIds(candidate))).size;
  if (evidenceCount < grouped.manifest.totals.evidenceFamilyCount) throw new Error("Grouped handoff evidence cardinality mismatch.");
  return records;
}

function healthGate(metadata) {
  if (!metadata || metadata.recovery?.captureComplete !== true) return "incomplete-health";
  if (metadata.interactionHealthStatus?.available !== true || metadata.interactionHealthStatus?.accounting?.consistent === false) return "unknown-health";
  if (metadata.saturation?.eligibility === "unknown") return "unknown-health";
  return null;
}

function normalizedRoute(value) {
  return `/${String(value ?? "").replace(/^\/+|\/+$/gu, "").replace(/\/+/gu, "/")}`;
}

function canonicalTemplate(value) {
  return normalizedRoute(value).replace(/\{[^{}]+\}/gu, "{}");
}

function operationRoutes(operation, spec) {
  const route = normalizedRoute(operation.path);
  const servers = operation.serverUrls ?? spec.serverUrls ?? [];
  const routes = new Set(servers.length ? [] : [route]);
  for (const server of servers) {
    try {
      const basePath = normalizedRoute(new URL(server).pathname);
      routes.add(basePath !== "/" && route !== basePath && !route.startsWith(`${basePath}/`)
        ? normalizedRoute(`${basePath}/${route}`)
        : route);
    } catch {
      // Invalid server bindings cannot expand the route.
    }
  }
  return [...routes];
}

function matchesOperationHost(operation, spec, hostFamily) {
  const servers = operation.serverUrls ?? spec.serverUrls ?? [];
  if (!hostFamily || !servers.length) return true;
  return servers.some((serverUrl) => {
    try {
      const hostname = new URL(serverUrl).hostname;
      const pattern = hostname.split(/(\{[^{}]+\})/u)
        .map((part) => /^\{/u.test(part)
          ? "[^.]+"
          : part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
        .join("");
      return new RegExp(`^${pattern}$`, "iu").test(hostFamily);
    } catch {
      return false;
    }
  });
}

function matchingOperations(operations, spec, route) {
  const equivalent = operations.filter((operation) => operationRoutes(operation, spec)
    .some((item) => canonicalTemplate(item) === canonicalTemplate(route)));
  if (equivalent.length) return equivalent;
  return operations.filter((operation) => operationRoutes(operation, spec).some((item) => {
    const pattern = item.split(/(\{[^{}]+\})/u)
      .map((part) => /^\{/u.test(part) ? "[^/]+" : part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
      .join("");
    return new RegExp(`^${pattern}$`, "u").test(normalizedRoute(route));
  }));
}

function verifyOriginBinding(operation, spec, originBindingId) {
  const servers = operation.serverUrls ?? spec.serverUrls ?? [];
  if (!servers.length) return "unknown";
  if (!/^[a-f0-9]{64}$/u.test(originBindingId ?? "")) return "unknown";
  let incomplete = false;
  for (const server of servers) {
    try {
      const origin = new URL(server).origin;
      if (/\{[^{}]+\}/u.test(origin)) {
        incomplete = true;
        continue;
      }
      if (createHash("sha256").update(origin).digest("hex") === originBindingId) return "match";
    } catch {
      incomplete = true;
    }
  }
  return incomplete ? "unknown" : "mismatch";
}

function findExisting(inventory, destinationSpec, candidate, hostFamily) {
  const spec = inventory.find((entry) => entry.specId === destinationSpec);
  if (!spec) return { kind: "ambiguous-destination", reasonCodes: ["ambiguous-destination"] };
  const method = String(candidate.method || "GET").toUpperCase();
  const route = String(candidate.normalizedPath || "");
  const matches = matchingOperations((spec.operations || []).filter((operation) => operation.method === method), spec, route);
  const scopedMatches = matches.filter((operation) => matchesOperationHost(operation, spec, hostFamily));
  if (scopedMatches.length > 1) return { kind: "ambiguous-destination", reasonCodes: ["ambiguous-operation-template"] };
  if (matches.length && !scopedMatches.length) return { kind: "conflict", reasonCodes: ["architecture-host-binding-conflict"] };
  const exact = scopedMatches[0];
  if (exact) {
    if ((exact.serverUrls ?? spec.serverUrls)?.length) {
      const binding = verifyOriginBinding(exact, spec, candidate.originBindingId);
      if (binding !== "match") {
        return {
          kind: binding === "mismatch" ? "conflict" : "unverified",
          reasonCodes: [binding === "mismatch" ? "architecture-origin-binding-conflict" : "origin-binding-unverified"],
        };
      }
    }
    if (candidate.contractObservations?.length) {
      if (!exact.contract) {
        return {
          kind: "unverified",
          reasonCodes: ["contract-inventory-missing"],
          observations: mergeContractObservations(candidate.contractObservations),
        };
      }
      return compareOperationContract(exact.contract, candidate.contractObservations);
    }
    if (candidate.responseShapeFingerprint && exact.responseShapeFingerprint && candidate.responseShapeFingerprint !== exact.responseShapeFingerprint) {
      return { kind: "conflict", reasonCodes: ["architecture-schema-conflict"] };
    }
    return { kind: "exact", operation: exact, reasonCodes: ["already-documented"] };
  }
  const samePath = matchingOperations(spec.operations || [], spec, route)
    .some((operation) => matchesOperationHost(operation, spec, hostFamily));
  if (samePath) return { kind: "extension", reasonCodes: ["extend-existing"] };
  return { kind: "novel", reasonCodes: ["add-new"] };
}

function mapCandidate(record, inventory, metadata) {
  const { candidate, partition } = record;
  const destinationSpec = partition.destination?.specId;
  const evidenceIds = candidateEvidenceIds(candidate);
  const base = {
    candidateId: nonEmpty(candidate.candidateId, "candidateId"),
    evidenceIds,
    destinationSpec,
    hostFamily: partition.destination?.hostFamily ?? null,
    ...(candidate.contractObservations?.length
      ? { contractObservations: mergeContractObservations(candidate.contractObservations) }
      : {}),
  };
  const healthReason = healthGate(metadata);
  if (healthReason) return { ...base, outcome: "blocked", reasonCodes: [healthReason] };
  if (!routeClasses.has(partition.reviewClass) || partition.reviewClass.includes("adjacent")) return { ...base, outcome: "rejected", reasonCodes: [partition.reviewClass.includes("adjacent") ? "adjacent-scope" : `${partition.reviewClass}-candidate`] };
  if (candidate.evidence === "bundle-discovered") return { ...base, outcome: "rejected", reasonCodes: ["bundle-only-candidate"] };
  if (!destinationSpec || destinationSpec === "unassigned" || !candidate.normalizedPath?.startsWith("/")) return { ...base, outcome: "blocked", reasonCodes: ["ambiguous-destination"] };
  const mapping = findExisting(inventory, destinationSpec, candidate, candidate.hostFamily ?? partition.destination?.hostFamily);
  return {
    ...base,
    method: String(candidate.method || "GET").toUpperCase(),
    normalizedPath: candidate.normalizedPath,
    outcome: mapping.kind === "exact" ? "already-documented"
      : ["conflict", "unverified", "ambiguous-destination"].includes(mapping.kind) ? "blocked" : "proposed",
    mapping: mapping.kind,
    reasonCodes: mapping.reasonCodes,
    ...(mapping.observations ? { contractObservations: mapping.observations } : {}),
  };
}

function assignmentFor(destinationSpec, mappings, options) {
  const candidateIds = sorted(mappings.map((mapping) => mapping.candidateId));
  const evidenceIds = sorted([...new Set(mappings.flatMap((mapping) => mapping.evidenceIds))]);
  const route = mappings.some((mapping) => mapping.outcome === "blocked") ? "manual" : "cheap";
  const metadata = {
    schemaVersion: promotionPlanSchemaVersion,
    assignmentType: "promotion-preparation",
    destinationSpec,
    candidateIds,
    evidenceIds,
    sourceHandoffDigest: options.sourceHandoffDigest,
    route,
    requiredCapabilities: route === "cheap" ? ["promotion-preparation", "scope-validation"] : ["promotion-preparation", "architecture-schema-review"],
    reasonCodes: sorted([...new Set(mappings.flatMap((mapping) => mapping.reasonCodes))]),
    budgets: clean(options.budgets ?? {}),
  };
  return { ...metadata, assignmentId: `promotion-${promotionDigest(metadata).slice(0, 24)}`, assignmentDigest: promotionDigest(metadata) };
}

export function compilePromotionPlan({ groupedHandoff, reviewPlan = null, workerResults = [], derivativeRecommendations = [], specInventory = [], options = {}, budgets = {} } = {}) {
  if (!groupedHandoff?.manifest || !Array.isArray(groupedHandoff.partitions)) throw new Error("A grouped candidate handoff is required.");
  assertPublishableEvidenceInput(groupedHandoff, "grouped handoff");
  if (reviewPlan) validateReviewAssignmentPlan(reviewPlan);
  if (!Array.isArray(specInventory)) throw new Error("A checked-in spec inventory is required.");
  const records = allCandidateRecords(groupedHandoff);
  const sourceHandoffDigest = promotionDigest(groupedHandoff);
  const metadata = groupedHandoff.manifest.sharedMetadata;
  const mappings = records.map((record) => mapCandidate(record, specInventory, metadata)).sort((a, b) => a.candidateId.localeCompare(b.candidateId));
  const candidateIds = new Set(records.map(({ candidate }) => candidate.candidateId));
  // Older partition results can identify a subset without a coordinator decision.
  const acceptedIds = new Set();
  const approvalBlockers = new Map();
  const approvalWarnings = [];
  for (const result of workerResults.filter((entry) => entry?.decision === "accept" && entry.status === "completed")) {
    const accepted = result.candidateAccounting?.accepted;
    let reason = !result.sourceHandoffDigest
      ? "approval-evidence-binding-required"
      : result.sourceHandoffDigest !== sourceHandoffDigest ? "approval-evidence-binding-mismatch" : null;
    if (!Array.isArray(accepted) || accepted.some((id) => typeof id !== "string" || !candidateIds.has(id))) {
      reason = "approval-candidate-accounting-invalid";
    }
    if (!reason && reviewPlan) {
      const assignment = reviewPlan.assignments.find((entry) => entry.assignmentId === result.assignmentId
        && entry.assignmentDigest === result.assignmentDigest);
      const partition = assignment && groupedHandoff.partitions.find((entry) => promotionDigest(entry) === assignment.partitionDigest);
      const members = new Set(partition?.candidates.map((entry) => entry.candidateId) ?? []);
      if (reviewPlan.sourceHandoffDigest !== sourceHandoffDigest
          || !assignment
          || assignment.sourceHandoffDigest !== sourceHandoffDigest
          || !partition
          || accepted.some((id) => !members.has(id))) {
        reason = "approval-assignment-mismatch";
      }
    }
    if (reason) {
      approvalWarnings.push(reason);
      for (const id of Array.isArray(accepted) ? accepted : []) approvalBlockers.set(id, reason);
    } else {
      for (const id of accepted) acceptedIds.add(id);
    }
  }
  const proposals = mappings.map((mapping) => {
    if (mapping.outcome === "proposed" && !acceptedIds.has(mapping.candidateId)) {
      return {
        ...mapping,
        outcome: "blocked",
        reasonCodes: [
          ...mapping.reasonCodes,
          "manual-approval-required",
          ...(approvalBlockers.has(mapping.candidateId) ? [approvalBlockers.get(mapping.candidateId)] : []),
        ],
      };
    }
    return mapping;
  });
  const maxFiles = Number.isInteger(budgets.maxFiles) ? budgets.maxFiles : null;
  const maxChanges = Number.isInteger(budgets.maxChanges) ? budgets.maxChanges : null;
  const maxPrs = Number.isInteger(budgets.maxPrs) ? budgets.maxPrs : null;
  const proposedBySpec = new Map();
  for (const proposal of proposals.filter((entry) => entry.outcome === "proposed")) proposedBySpec.set(proposal.destinationSpec, [...(proposedBySpec.get(proposal.destinationSpec) ?? []), proposal]);
  const budgetBlocked = new Set();
  const manualSpecs = new Set(proposals.filter(entry => entry.outcome === "blocked").map(entry => entry.destinationSpec));
  const budgetSpecs = [...proposedBySpec.keys()].sort((a, b) =>
    Number(manualSpecs.has(a)) - Number(manualSpecs.has(b)) || a.localeCompare(b));
  let usedPrs = 0;
  let usedFiles = 0;
  let usedChanges = 0;
  for (const destinationSpec of budgetSpecs) {
    const entries = proposedBySpec.get(destinationSpec);
    const expectedFile = specInventory.find((entry) => entry.specId === destinationSpec)?.specPath ?? null;
    const fileCost = expectedFile ? 1 : 0;
    if ((maxPrs !== null && usedPrs >= maxPrs)
        || (maxFiles !== null && usedFiles + fileCost > maxFiles)
        || (maxChanges !== null && usedChanges + entries.length > maxChanges)) {
      for (const entry of entries) budgetBlocked.add(entry.candidateId);
      continue;
    }
    usedPrs += 1;
    usedFiles += fileCost;
    usedChanges += entries.length;
  }
  const budgetedProposals = proposals.map((proposal) => budgetBlocked.has(proposal.candidateId) ? { ...proposal, outcome: "blocked", reasonCodes: ["promotion-budget-exhausted"] } : proposal);
  const bySpec = new Map();
  for (const proposal of budgetedProposals.filter((entry) => entry.outcome === "proposed" || entry.outcome === "blocked")) bySpec.set(proposal.destinationSpec, [...(bySpec.get(proposal.destinationSpec) ?? []), proposal]);
  const assignments = [...bySpec.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([destinationSpec, entries]) => assignmentFor(destinationSpec, entries, { budgets, sourceHandoffDigest }));
  const changes = budgetedProposals.filter((entry) => entry.outcome === "proposed");
  const manualAssignmentCount = assignments.filter(entry => entry.route === "manual").length;
  const planCore = {
    schemaVersion: promotionPlanSchemaVersion,
    mode: options.apply === true ? "report-only-apply-opt-in" : "report-only",
    proposalStatus: changes.length ? "provisional" : "none",
    coordinatorApprovalVerified: false,
    sourceManifestDigest: promotionDigest(groupedHandoff.manifest),
    sourceHandoffDigest,
    approvalWarnings: sorted([...new Set(approvalWarnings)]),
    sourceReviewDigest: reviewPlan ? promotionDigest(reviewPlan) : null,
    derivativeRecommendations: clean(derivativeRecommendations),
    mappings: budgetedProposals,
    assignments,
    changeGroups: assignments.map((assignment) => ({ changeGroupId: `change-${promotionDigest(assignment).slice(0, 24)}`, assignmentId: assignment.assignmentId, destinationSpec: assignment.destinationSpec, candidateIds: assignment.candidateIds, expectedFiles: specInventory.find((entry) => entry.specId === assignment.destinationSpec)?.specPath ? [specInventory.find((entry) => entry.specId === assignment.destinationSpec).specPath] : [], validationCommands: ["npm run validate:spec-quality", "npm run validate:portal-discovery"], route: assignment.route })),
    budgets: clean(budgets),
    nextActions: changes.length
      ? ["review provisional proposals and resolve blockers", "verify exact candidate and evidence accounting and obtain coordinator approval before preparing a PR"]
      : ["review candidate dispositions and resolve any blockers"],
    measurements: {
      inputBytes: Buffer.byteLength(stableJson(groupedHandoff), "utf8"),
      outputBytes: 0,
      acceptedCount: acceptedIds.size,
      approvedCount: 0,
      rejectedCount: budgetedProposals.filter((entry) => entry.outcome === "rejected").length,
      alreadyDocumentedCount: budgetedProposals.filter((entry) => entry.outcome === "already-documented").length,
      proposedCount: changes.length,
      changeGroupCount: assignments.length,
      manualAssignmentCount,
      expectedPrCount: assignments.length - manualAssignmentCount,
      exactTraceabilityCount: proposals.filter((entry) => entry.candidateId && entry.evidenceIds.length).length,
      maxPromotionWorkerPayload: Math.max(0, ...assignments.map((entry) => Buffer.byteLength(stableJson(entry), "utf8"))),
      escalationOrBlockCount: budgetedProposals.filter((entry) => entry.outcome === "blocked").length,
    },
  };
  planCore.measurements.outputBytes = Buffer.byteLength(stableJson(planCore), "utf8");
  const plan = { ...planCore, planId: `promotion-plan-${promotionDigest(planCore).slice(0, 24)}`, planDigest: promotionDigest(planCore) };
  return plan;
}

export function validatePromotionPlan(plan) {
  if (!plan || plan.schemaVersion !== promotionPlanSchemaVersion || !Array.isArray(plan.mappings) || !Array.isArray(plan.assignments)) throw new Error("Unsupported or corrupt promotion plan schema.");
  if (!/^[a-f0-9]{64}$/u.test(plan.sourceHandoffDigest ?? "")) throw new Error("Promotion plan evidence binding is missing or invalid.");
  if (plan.planDigest !== promotionDigest(Object.fromEntries(Object.entries(plan).filter(([key]) => !["planId", "planDigest"].includes(key))))) throw new Error("Promotion plan digest mismatch.");
  const ids = new Set();
  for (const assignment of plan.assignments) {
    if (assignment.assignmentType !== "promotion-preparation"
        || assignment.sourceHandoffDigest !== plan.sourceHandoffDigest
        || ids.has(assignment.assignmentId)
        || assignment.assignmentDigest !== promotionDigest(Object.fromEntries(Object.entries(assignment).filter(([key]) => !["assignmentId", "assignmentDigest"].includes(key))))) {
      throw new Error("Invalid promotion-preparation assignment.");
    }
    ids.add(assignment.assignmentId);
  }
  return plan;
}

export function validatePromotionResult(result, plan) {
  validatePromotionPlan(plan);
  if (!result || result.schemaVersion !== promotionResultSchemaVersion) throw new Error("Unsupported promotion result schema.");
  if (result.sourceHandoffDigest !== plan.sourceHandoffDigest) throw new Error("Promotion result evidence binding mismatch.");
  const assignment = plan.assignments.find((entry) => entry.assignmentId === result.assignmentId);
  if (!assignment || result.assignmentType !== "promotion-preparation" || result.assignmentDigest !== assignment.assignmentDigest) throw new Error("Promotion result assignment mismatch.");
  if (result.status !== "completed" || !["accept", "reject", "escalate", "block"].includes(result.decision)) throw new Error("Promotion result status or decision is invalid.");
  const accounting = result.candidateAccounting ?? {};
  const ids = Object.values(accounting).flat();
  if (new Set(ids).size !== ids.length || ids.some((id) => !assignment.candidateIds.includes(id)) || new Set(ids).size !== assignment.candidateIds.length) throw new Error("Promotion result candidate accounting is not exact.");
  if (assignment.route === "cheap" && ["escalate", "block"].includes(result.decision) === false && (result.reasonCodes ?? []).some((code) => /safety|scope|schema|conflict|unsafe/iu.test(code))) throw new Error("Cheap promotion capability cannot override safety, scope, or schema conflicts.");
  return { ...clone(result), sanitized: true };
}

export async function loadSpecRouteInventory() { return buildSpecRouteInventory(); }

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, inputPath] = process.argv.slice(2);
  if (command !== "compile" || !inputPath) throw new Error("Use compile <input.json>.");
  readFile(path.resolve(inputPath), "utf8").then((text) => {
    const input = JSON.parse(text);
    const plan = compilePromotionPlan(input);
    console.log(stableJson(plan));
  }).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
