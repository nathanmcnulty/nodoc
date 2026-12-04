import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  applyApprovalReviewReceipt,
  buildApprovalReviewPacket,
  recordApprovalReviewReceipt,
  validateApprovalReviewState,
  verifyApprovalReviewReceipt,
} from "../known-refresh-approval-review.mjs";
import { buildKnownOperationRefreshPlan } from "../portal-discovery-evidence-contract.mjs";
import { verifyKnownOperationRefreshApproval } from "../run-portal-discovery.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const recipePath = "tools/capture-recipes/m365-admin-shell-loop-20261106.json";
const rationale = "Code checks pass and the operation is covered by the monthly lane; decision follows the gate policy.";

async function fixtureRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), "approval-review-"));
  const recipe = JSON.parse((await readFile(path.join(repoRoot, recipePath), "utf8")).replace(/^\uFEFF/u, ""));
  // Pin the fixture to an active contract regardless of the checked-in lifecycle state.
  recipe.knownOperationRefresh.status = "active";
  delete recipe.knownOperationRefresh.retirement;
  const approvalPath = recipe.knownOperationRefresh.approvalArtifact;
  await mkdir(path.join(root, path.dirname(recipePath)), { recursive: true });
  await mkdir(path.join(root, path.dirname(approvalPath)), { recursive: true });
  await cp(path.join(repoRoot, approvalPath), path.join(root, approvalPath));
  await writeFile(path.join(root, recipePath), `${JSON.stringify(recipe, null, 2)}\n`);
  await writeFile(path.join(root, "tools/recipe-evaluations.json"), `${JSON.stringify({ schemaVersion: 1, evaluations: [] }, null, 2)}\n`);
  return root;
}

async function receiptFor(root, decision, overrides = {}) {
  const { packet, packetSha256 } = await buildApprovalReviewPacket(recipePath, { root, authorModel: "copilot-auto-orchestrator", asOf: "2026-12-05T00:00:00.000Z" });
  return recordApprovalReviewReceipt({ root, packet, packetSha256, decision, rationale, reviewerModel: "claude-opus-5.5", reviewerReasoning: "xhigh", reviewedAt: "2026-12-05T00:00:00.000Z", ...overrides });
}

test("receipt verification rejects a non-independent, disallowed or over-long review", async (t) => {
  const root = await fixtureRoot();
  t.after(() => rm(root, { recursive: true, force: true }));
  const receipt = JSON.parse(await readFile(path.join(root, await receiptFor(root, "renew")), "utf8"));
  assert.doesNotThrow(() => verifyApprovalReviewReceipt(receipt));
  assert.throws(() => verifyApprovalReviewReceipt({ ...receipt, author: { model: "claude-opus-5.5" } }), /independent/u);
  assert.throws(() => verifyApprovalReviewReceipt({ ...receipt, reviewer: { ...receipt.reviewer, model: "gpt-6-luna" } }), /not allowed/u);
  assert.throws(() => verifyApprovalReviewReceipt({ ...receipt, renewal: { expiresAt: "2027-03-01T00:00:00.000Z" } }), /within 35 days/u);
  const recipe = JSON.parse(await readFile(path.join(root, recipePath), "utf8"));
  recipe.name = `${recipe.name} changed`;
  assert.throws(() => verifyApprovalReviewReceipt(receipt, { recipe }), /recipe changed/u);
});

test("retire receipts make the contract non-runnable while keeping its approval binding", async (t) => {
  const root = await fixtureRoot();
  t.after(() => rm(root, { recursive: true, force: true }));
  const receiptPath = await receiptFor(root, "retire");
  assert.equal((await applyApprovalReviewReceipt(receiptPath, { root })).changed, true);
  const recipe = JSON.parse(await readFile(path.join(root, recipePath), "utf8"));
  assert.equal(recipe.knownOperationRefresh.status, "retired");
  assert.equal(buildKnownOperationRefreshPlan(recipe), null);
  assert.throws(() => buildKnownOperationRefreshPlan(recipe, { required: true }), (error) => error.code === "known-refresh-retired");
  assert.equal(await validateApprovalReviewState(recipe, recipePath, null, { root }), "retired");
  recipe.knownOperationRefresh.approvalDigest = "0".repeat(64);
  await assert.rejects(() => validateApprovalReviewState(recipe, recipePath, null, { root }), /approval/u);
});

test("renew receipts produce an approval the live verifier accepts until expiry", async (t) => {
  const root = await fixtureRoot();
  t.after(() => rm(root, { recursive: true, force: true }));
  const receiptPath = await receiptFor(root, "renew", { renewalDays: 30 });
  await applyApprovalReviewReceipt(receiptPath, { root });
  const recipe = JSON.parse(await readFile(path.join(root, recipePath), "utf8"));
  const plan = buildKnownOperationRefreshPlan(recipe, { required: true });
  const approval = JSON.parse(await readFile(path.join(root, plan.approvalArtifact), "utf8"));
  assert.equal(await validateApprovalReviewState(recipe, recipePath, approval, { root }), "renewed-by-agent-review");
  const verified = await verifyKnownOperationRefreshApproval(plan, { root, now: Date.parse("2026-12-20T00:00:00.000Z") });
  assert.equal(verified.expiresAt, "2027-01-04T00:00:00.000Z");
  await assert.rejects(() => verifyKnownOperationRefreshApproval(plan, { root, now: Date.parse("2027-01-05T00:00:00.000Z") }), /expiry/u);
});
