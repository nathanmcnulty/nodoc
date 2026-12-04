#!/usr/bin/env node
// Automated known-operation refresh approval gate.
//
// Renewal and retirement need no human authority. Code checks build a
// deterministic packet; an independent higher-quality agent reviewer records
// a receipt that binds the exact recipe projection, prior approval and packet;
// `apply` then rewrites the recipe/approval from that receipt only. Validators
// and the live verifier re-check receipts, so an unreviewed renewal never runs.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildApprovalReviewBindingDigest,
  buildKnownOperationRefreshPlan,
  classifyKnownOperationExecutionApproval,
  hasUnmaterializedKnownOperationApproval,
  isValidKnownOperationRefreshExpiryTimestamp,
} from "./portal-discovery-evidence-contract.mjs";
import { portalDiscoveryModelPolicy } from "./portal-discovery-model-policy.mjs";

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const approvalReviewReceiptKind = "known-refresh-approval-review";
export const approvalReviewDecisions = Object.freeze(["renew", "retire", "recapture-required"]);
export const approvalReviewDirectory = "tools/approval-reviews";
const hashPattern = /^[a-f0-9]{64}$/u;
const dayMs = 24 * 60 * 60 * 1000;

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}
export const packetDigest = (value) => createHash("sha256").update(`${JSON.stringify(canonical(value))}\n`, "utf8").digest("hex");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const stripBom = (text) => text.replace(/^\uFEFF/u, "");
const toJson = (value) => `${JSON.stringify(value, null, 2)}\n`;

function insideRoot(root, relativePath, label) {
  const absolute = path.resolve(root, String(relativePath ?? ""));
  const relative = path.relative(root, absolute);
  if (!relativePath || relative.startsWith("..") || path.isAbsolute(relative)) throw new Error(`${label} must remain inside the repository.`);
  return absolute;
}

// Recipes are public; reject anything that looks like a credential, mailbox or
// session artifact before an agent is asked to bless it.
export function scanRecipePrivacy(text) {
  const findings = [];
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/u.test(text)) findings.push("email-address");
  if (/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./u.test(text)) findings.push("jwt-like-token");
  if (/\b(?:authorization|cookie|set-cookie|x-ms-client-session)\b\s*["']?\s*:/iu.test(text)) findings.push("credential-header");
  if (/sharemylabs/iu.test(text)) findings.push("lab-tenant-name");
  return { status: findings.length ? "fail" : "pass", findings };
}

async function readMonthlyRecipes(root) {
  try {
    const portfolio = JSON.parse(stripBom(await readFile(path.join(root, "infra/azure-capture/monthly-portfolio.json"), "utf8")));
    return new Set((portfolio.entries ?? []).map((entry) => entry.recipe));
  } catch { return new Set(); }
}

export async function buildApprovalReviewPacket(recipePath, { root = defaultRoot, asOf = new Date().toISOString(), monthlyObservations = null, authorModel } = {}) {
  if (typeof authorModel !== "string" || !authorModel.trim()) throw new Error("Packet authorModel is required so reviewer independence can be checked.");
  const recipeBytes = await readFile(insideRoot(root, recipePath, "recipe"));
  const recipeText = stripBom(recipeBytes.toString("utf8"));
  const recipe = JSON.parse(recipeText);
  const contract = recipe.knownOperationRefresh;
  if (!contract) throw new Error(`${recipePath} does not declare knownOperationRefresh.`);
  if (contract.status === "retired") throw new Error(`${recipePath} is already retired.`);
  const plan = buildKnownOperationRefreshPlan(recipe, { required: true });
  const approvalSource = await readFile(insideRoot(root, contract.approvalArtifact, "approvalArtifact"), "utf8");
  const approval = JSON.parse(stripBom(approvalSource));
  const hasRuntimeVariables = recipeText.includes("${");
  let executionBinding;
  try { executionBinding = classifyKnownOperationExecutionApproval(approval, plan, { hasRuntimeVariables }); } catch { executionBinding = "invalid"; }
  const evaluations = JSON.parse(stripBom(await readFile(path.join(root, "tools/recipe-evaluations.json"), "utf8"))).evaluations;
  const evaluation = evaluations.find((entry) => entry.recipePath === recipePath) ?? null;
  const monthlyRecipes = await readMonthlyRecipes(root);
  const expiry = Date.parse(contract.approvalExpiresAt);
  const privacy = scanRecipePrivacy(recipeText);
  const codeChecks = {
    approvalDigestMatches: sha256(approvalSource) === contract.approvalDigest,
    approvalExpired: !Number.isFinite(expiry) || expiry <= Date.parse(asOf),
    executionBinding,
    liveAuthorityRecorded: approval.liveAuthorized !== false && approval.reviewRequirement?.status !== "not-performed" && !String(approval.status ?? "").startsWith("proposal-pending"),
    materialized: !hasUnmaterializedKnownOperationApproval(approval),
    runtimeVariables: hasRuntimeVariables,
    observeOnlyPolicy: recipe.inspectionPolicy?.mode === "observe-only",
    responseBodyLimitsExplicit: plan.responseBodyLimitsExplicit === true,
    inMonthlyPortfolio: monthlyRecipes.has(recipePath),
    privacy,
  };
  // Renewal is only offered for contracts the live verifier could execute.
  codeChecks.renewalEligible = codeChecks.approvalDigestMatches && codeChecks.observeOnlyPolicy && codeChecks.responseBodyLimitsExplicit
    && !codeChecks.runtimeVariables && privacy.status === "pass" && ["bound", "legacy-non-runnable"].includes(executionBinding);
  const packet = {
    schemaVersion: 1,
    kind: "known-refresh-approval-review-packet",
    gate: portalDiscoveryModelPolicy.approvalReview.gate,
    asOf,
    author: { model: authorModel.trim() },
    recipe: {
      recipePath,
      specId: approval.specId ?? evaluation?.specId ?? null,
      recipeSha256: sha256(recipeBytes),
      bindingDigest: buildApprovalReviewBindingDigest(recipe),
      method: plan.method,
      host: plan.host,
      routes: plan.routes,
      state: plan.state,
      documentationObjectives: plan.documentationObjectives,
      evidenceIds: plan.evidenceIds,
      capturePrerequisite: recipe.capturePrerequisite ?? null,
    },
    approval: {
      artifact: contract.approvalArtifact,
      digest: contract.approvalDigest,
      expiresAt: contract.approvalExpiresAt,
      workerModel: approval.workerModel ?? null,
      liveAuthorized: approval.liveAuthorized ?? null,
      status: approval.status ?? null,
      freshObjective: approval.freshObjective ?? null,
    },
    evaluation: evaluation ? { disposition: evaluation.disposition, nextRequirement: evaluation.nextRequirement, limitations: evaluation.limitations } : null,
    codeChecks,
    monthlyObservations: monthlyObservations ?? { status: "not-supplied" },
    policy: {
      decisions: approvalReviewDecisions,
      renew: "Only when renewalEligible is true AND a scheduled or explicitly planned bounded live run will consume the renewal before expiry. Renewal never extends evidence; it only re-authorizes the exact contract.",
      retire: "When the contract is superseded (monthly lane observes the same operation), obsolete, a proposal that was never authorized, or has no execution lane. Retirement keeps the recipe, approval and evidence as history and makes the contract non-runnable.",
      "recapture-required": "When the recorded objective needs fresh bounded live evidence before any decision; the contract stays expired until a capture and a new review.",
      maxRenewalDays: portalDiscoveryModelPolicy.approvalReview.maxRenewalDays,
    },
  };
  return { packet, packetSha256: packetDigest(packet) };
}

export function verifyApprovalReviewReceipt(receipt, { recipe = null, recipePath = null, decision = null } = {}) {
  const policy = portalDiscoveryModelPolicy.approvalReview;
  const fail = (message) => { throw new Error(`approval review receipt: ${message}`); };
  if (receipt?.schemaVersion !== 1 || receipt.kind !== approvalReviewReceiptKind || receipt.gate !== policy.gate) fail("unsupported schema, kind or gate.");
  if (recipePath && receipt.recipePath !== recipePath) fail("recipePath mismatch.");
  if (!approvalReviewDecisions.includes(receipt.decision) || (decision && receipt.decision !== decision)) fail("decision mismatch.");
  if (!policy.models.includes(receipt.reviewer?.model) || !policy.allowedReasoning.includes(receipt.reviewer?.reasoning)) fail("reviewer model or reasoning is not allowed.");
  if (typeof receipt.author?.model !== "string" || !receipt.author.model.trim() || receipt.author.model === receipt.reviewer.model) fail("reviewer must be independent of the packet author.");
  if (typeof receipt.rationale !== "string" || receipt.rationale.trim().length < 40) fail("rationale is missing.");
  if (!isValidKnownOperationRefreshExpiryTimestamp(receipt.reviewedAt)) fail("reviewedAt is invalid.");
  for (const key of ["packetSha256"]) if (!hashPattern.test(receipt[key] ?? "")) fail(`${key} is invalid.`);
  for (const key of ["bindingDigest", "recipeSha256", "approvalDigest"]) if (!hashPattern.test(receipt.reviewed?.[key] ?? "")) fail(`reviewed.${key} is invalid.`);
  if (!receipt.reviewed.approvalArtifact) fail("reviewed.approvalArtifact is missing.");
  if (!receipt.codeChecks || typeof receipt.codeChecks !== "object") fail("codeChecks are missing.");
  if (receipt.codeChecks.privacy?.status !== "pass" && receipt.decision === "renew") fail("privacy checks must pass before renewal.");
  if (recipe && receipt.reviewed.bindingDigest !== buildApprovalReviewBindingDigest(recipe)) fail("recipe changed after review.");
  if (receipt.decision === "renew") {
    if (receipt.codeChecks.renewalEligible !== true) fail("renewal requires renewalEligible code checks.");
    const reviewed = Date.parse(receipt.reviewedAt), expires = Date.parse(receipt.renewal?.expiresAt);
    if (!isValidKnownOperationRefreshExpiryTimestamp(receipt.renewal?.expiresAt) || expires <= reviewed || expires - reviewed > policy.maxRenewalDays * dayMs) fail(`renewal expiry must be within ${policy.maxRenewalDays} days of review.`);
  } else if (receipt.renewal !== undefined) fail("only renew receipts carry renewal terms.");
  return receipt;
}

export async function readVerifiedReceipt(root, receiptPath, expectedSha256, options) {
  const bytes = await readFile(insideRoot(root, receiptPath, "approval review receipt"));
  if (expectedSha256 !== undefined && sha256(bytes) !== expectedSha256) throw new Error("approval review receipt hash mismatch.");
  return { receipt: verifyApprovalReviewReceipt(JSON.parse(stripBom(bytes.toString("utf8"))), options), sha256: sha256(bytes) };
}

export async function recordApprovalReviewReceipt({ root = defaultRoot, packet, packetSha256, decision, rationale, reviewerModel, reviewerReasoning, reviewedAt, renewalDays = null, extra = {} }) {
  if (packetDigest(packet) !== packetSha256) throw new Error("packet digest mismatch.");
  const recipeText = stripBom(await readFile(insideRoot(root, packet.recipe.recipePath, "recipe"), "utf8"));
  if (buildApprovalReviewBindingDigest(JSON.parse(recipeText)) !== packet.recipe.bindingDigest) throw new Error("recipe changed since the packet was built.");
  const receipt = {
    schemaVersion: 1,
    kind: approvalReviewReceiptKind,
    gate: portalDiscoveryModelPolicy.approvalReview.gate,
    recipePath: packet.recipe.recipePath,
    specId: packet.recipe.specId,
    packetSha256,
    reviewed: {
      bindingDigest: packet.recipe.bindingDigest,
      recipeSha256: packet.recipe.recipeSha256,
      approvalArtifact: packet.approval.artifact,
      approvalDigest: packet.approval.digest,
      approvalExpiresAt: packet.approval.expiresAt,
    },
    codeChecks: packet.codeChecks,
    monthlyObservations: packet.monthlyObservations,
    author: packet.author,
    reviewer: { model: reviewerModel, reasoning: reviewerReasoning, channel: "agent-subagent" },
    decision,
    rationale,
    reviewedAt,
    ...extra,
  };
  if (decision === "renew") receipt.renewal = { expiresAt: new Date(Date.parse(reviewedAt) + Number(renewalDays ?? portalDiscoveryModelPolicy.approvalReview.maxRenewalDays) * dayMs).toISOString() };
  verifyApprovalReviewReceipt(receipt, { recipePath: packet.recipe.recipePath });
  const base = path.basename(packet.recipe.recipePath, ".json");
  const receiptPath = `${approvalReviewDirectory}/${base}-${reviewedAt.slice(0, 10).replaceAll("-", "")}.json`;
  await mkdir(path.join(root, approvalReviewDirectory), { recursive: true });
  await writeFile(path.join(root, receiptPath), toJson(receipt));
  return receiptPath;
}

async function updateEvaluation(root, recipePath, recipeBytes, receiptPath, receiptSha256, decision) {
  const manifestPath = path.join(root, "tools/recipe-evaluations.json");
  const manifest = JSON.parse(stripBom(await readFile(manifestPath, "utf8")));
  const entry = manifest.evaluations.find((candidate) => candidate.recipePath === recipePath);
  if (!entry) return;
  entry.recipeSha256 = sha256(recipeBytes);
  entry.approvalReview = { receiptPath, receiptSha256, decision };
  await writeFile(manifestPath, toJson(manifest));
}

export async function applyApprovalReviewReceipt(receiptPath, { root = defaultRoot } = {}) {
  const { receipt, sha256: receiptSha256 } = await readVerifiedReceipt(root, receiptPath);
  const recipeAbsolute = insideRoot(root, receipt.recipePath, "recipe");
  const recipe = JSON.parse(stripBom(await readFile(recipeAbsolute, "utf8")));
  verifyApprovalReviewReceipt(receipt, { recipe, recipePath: receipt.recipePath });
  const contract = recipe.knownOperationRefresh;
  if (contract.status === "retired") throw new Error("recipe contract is already retired.");
  if (contract.approvalDigest !== receipt.reviewed.approvalDigest || contract.approvalArtifact !== receipt.reviewed.approvalArtifact) throw new Error("recipe approval changed after review.");
  if (receipt.decision === "recapture-required") return { recipePath: receipt.recipePath, decision: receipt.decision, changed: false };
  if (receipt.decision === "retire") {
    contract.status = "retired";
    contract.retirement = { receiptPath, receiptSha256, reviewedAt: receipt.reviewedAt };
  } else {
    const base = path.basename(receipt.recipePath, ".json");
    const approvalArtifact = `tools/frontier-approvals/${base}-renewal-${receipt.reviewedAt.slice(0, 10).replaceAll("-", "")}.json`;
    contract.status = "active";
    contract.approvalArtifact = approvalArtifact;
    contract.approvalExpiresAt = receipt.renewal.expiresAt;
    delete contract.retirement;
    const plan = buildKnownOperationRefreshPlan(recipe, { required: true });
    const approval = {
      schemaVersion: 1,
      decision: "accept-bounded-known-operation-refresh",
      gate: receipt.gate,
      specId: receipt.specId,
      workerModel: receipt.reviewer.model,
      workerReasoning: receipt.reviewer.reasoning,
      refreshDigest: plan.refreshDigest,
      executionDigest: plan.executionDigest,
      expiresAt: receipt.renewal.expiresAt,
      approvalArtifactPath: approvalArtifact,
      liveAuthorized: true,
      previousApproval: { artifact: receipt.reviewed.approvalArtifact, digest: receipt.reviewed.approvalDigest },
      source: { artifactPath: receiptPath, artifactSha256: receiptSha256 },
    };
    const approvalText = toJson(approval);
    await writeFile(insideRoot(root, approvalArtifact, "approvalArtifact"), approvalText);
    contract.approvalDigest = sha256(approvalText);
  }
  const recipeText = toJson(recipe);
  await writeFile(recipeAbsolute, recipeText);
  await updateEvaluation(root, receipt.recipePath, Buffer.from(recipeText, "utf8"), receiptPath, receiptSha256, receipt.decision);
  return { recipePath: receipt.recipePath, decision: receipt.decision, changed: true };
}

// Static checks shared by CI validation for retired contracts and receipt-backed renewals.
export async function validateApprovalReviewState(recipe, recipePath, approval, { root = defaultRoot } = {}) {
  const contract = recipe.knownOperationRefresh;
  if (contract.status === "retired") {
    const retirement = contract.retirement ?? {};
    const { receipt } = await readVerifiedReceipt(root, retirement.receiptPath, retirement.receiptSha256, { recipe, recipePath, decision: "retire" });
    if (receipt.reviewed.approvalDigest !== contract.approvalDigest || receipt.reviewed.approvalArtifact !== contract.approvalArtifact) throw new Error("retirement receipt does not bind the retained approval.");
    if (retirement.reviewedAt !== receipt.reviewedAt) throw new Error("retirement reviewedAt mismatch.");
    return "retired";
  }
  if (approval?.gate === portalDiscoveryModelPolicy.approvalReview.gate) {
    const { receipt } = await readVerifiedReceipt(root, approval.source?.artifactPath, approval.source?.artifactSha256, { recipe, recipePath, decision: "renew" });
    if (approval.workerModel !== receipt.reviewer.model || approval.workerReasoning !== receipt.reviewer.reasoning || approval.expiresAt !== receipt.renewal.expiresAt
        || approval.previousApproval?.digest !== receipt.reviewed.approvalDigest) throw new Error("renewal approval does not match its review receipt.");
    return "renewed-by-agent-review";
  }
  return "legacy";
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value.startsWith("--")) args[value.slice(2)] = argv[index + 1] && !argv[index + 1].startsWith("--") ? argv[++index] : true;
    else args._.push(value);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0];
  if (command === "packet") {
    const monthly = args["monthly-observations"] ? JSON.parse(stripBom(await readFile(args["monthly-observations"], "utf8"))) : null;
    const result = await buildApprovalReviewPacket(args.recipe, { asOf: args["as-of"], authorModel: args["author-model"], monthlyObservations: monthly?.[args.recipe] ?? null });
    const text = toJson(result);
    if (args.out) await writeFile(args.out, text); else process.stdout.write(text);
    return;
  }
  if (command === "record") {
    const { packet, packetSha256 } = JSON.parse(stripBom(await readFile(args.packet, "utf8")));
    const rationale = stripBom(await readFile(args["rationale-file"], "utf8")).trim();
    const receiptPath = await recordApprovalReviewReceipt({ packet, packetSha256, decision: args.decision, rationale,
      reviewerModel: args["reviewer-model"], reviewerReasoning: args["reviewer-reasoning"], reviewedAt: args["reviewed-at"], renewalDays: args["renewal-days"] });
    console.log(receiptPath);
    return;
  }
  if (command === "apply") {
    console.log(JSON.stringify(await applyApprovalReviewReceipt(args.receipt)));
    return;
  }
  console.error("Usage: known-refresh-approval-review.mjs packet --recipe <path> --author-model <model> [--monthly-observations <file>] [--as-of <iso>] [--out <file>]\n"
    + "       known-refresh-approval-review.mjs record --packet <file> --decision renew|retire|recapture-required --rationale-file <file> --reviewer-model <model> --reviewer-reasoning xhigh|max --reviewed-at <iso> [--renewal-days <n>]\n"
    + "       known-refresh-approval-review.mjs apply --receipt <path>");
  process.exitCode = 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
