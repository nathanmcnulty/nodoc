import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { monthlyGraphResearch, writeCaptureGraphResearch } from "../monthly-graph-research.mjs";
import { requireGraphContractCache } from "../graph-contract-cache.mjs";
import { validateGraphResearchQueue, validateGraphTelemetry } from "../graph-telemetry.mjs";
import { writeResponseBodySidecar } from "../response-body-sidecars.mjs";

const startedAt = "2026-12-31T23:59:59.999Z";
const contracts = {
  v1Contract: { paths: { "/users": { get: {} } } },
  betaContract: { paths: { "/users": { get: {} } } },
  contractSnapshot: { repository: "microsoftgraph/msgraph-metadata", commitSha: "a".repeat(40), manifestDigest: "b".repeat(64) },
};

test("all captures get contract-backed Graph artifacts and the monthly aggregate deduplicates across portals", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nodoc-monthly-graph-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const captures = [];
  for (const specId of ["example-one", "example-two", "example-empty"]) {
    const artifacts = path.join(root, specId);
    await mkdir(artifacts);
    const records = specId === "example-empty" ? [] : [
      { method: "GET", status: 200, url: "https://graph.microsoft.com/beta/privateExample", responseBodySample: '{"value":[]}' },
      { method: "GET", status: 200, url: "https://graph.microsoft.com/v1.0/users" },
    ];
    await writeFile(path.join(artifacts, "api-records.json"), JSON.stringify(records));
    await writeFile(path.join(artifacts, "discovery-run.json"), JSON.stringify({ startedAt, status: "completed", brief: { specId } }));
    const queue = await writeCaptureGraphResearch(artifacts, contracts);
    validateGraphResearchQueue(queue);
    const telemetry = validateGraphTelemetry(JSON.parse(await readFile(path.join(artifacts, "graph-telemetry.json"))));
    assert.deepEqual(telemetry.contractSnapshot, contracts.contractSnapshot);
    assert.equal(queue.undocumentedCandidates.length, specId === "example-empty" ? 0 : 1);
    captures.push({ specId, artifacts });
  }
  const report = await monthlyGraphResearch({ period: "2026-12", captures, contracts });
  assert.equal(report.portals.length, 3);
  assert.equal(report.undocumentedCandidates.length, 1);
  assert.deepEqual(report.undocumentedCandidates[0].observations.map(entry => entry.specId), ["example-one", "example-two"]);
  await assert.rejects(monthlyGraphResearch({ period: "2026-12", captures: [...captures, captures[0]], contracts }), /Invalid monthly/);
  await assert.rejects(monthlyGraphResearch({ period: "2026-12", captures, contracts: null }), /verified contract/);
  await assert.rejects(monthlyGraphResearch({ period: "2026-12", captures, contracts, expectedSpecIds: [...captures.map(capture => capture.specId), "missing-portal"] }), /every portfolio spec/);
  await writeFile(path.join(captures[1].artifacts, "discovery-run.json"), JSON.stringify({ startedAt, status: "blocked", brief: { specId: "wrong-portal" } }));
  await assert.rejects(monthlyGraphResearch({ period: "2026-12", captures, contracts }), /portal binding mismatch/);
  await writeFile(path.join(captures[1].artifacts, "discovery-run.json"), JSON.stringify({ startedAt, status: "blocked", brief: { specId: captures[1].specId } }));
  await rm(path.join(captures[1].artifacts, "api-records.json"));
  await assert.rejects(monthlyGraphResearch({ period: "2026-12", captures, contracts }), { code: "ENOENT" }, "missing evidence is never reported as zero Graph calls");
});

test("Graph reanalysis rejects wrong months and invalid run metadata before reading records", async t => {
  const artifacts = await mkdtemp(path.join(os.tmpdir(), "nodoc-monthly-graph-binding-"));
  t.after(() => rm(artifacts, { recursive: true, force: true }));
  const specId = "example", run = { startedAt, brief: { specId }, status: "blocked" };
  const writeRun = value => writeFile(path.join(artifacts, "discovery-run.json"), JSON.stringify(value));
  const research = period => monthlyGraphResearch({ period, captures: [{ specId, artifacts }], contracts });
  await writeRun(run);
  await writeFile(path.join(artifacts, "api-records.json"), "[]");
  assert.equal((await research("2026-12")).portals[0].runStatus, "blocked");
  await assert.rejects(research("2027-01"), /period mismatch/u);
  await writeRun({ ...run, startedAt: "2027-01-01T00:00:00Z" });
  assert.equal((await research("2027-01")).period, "2027-01");
  await rm(path.join(artifacts, "api-records.json"));
  await writeRun({ ...run, startedAt: "2027-02-29T00:00:00Z" });
  await assert.rejects(research("2027-02"), /period mismatch/u);
  await writeRun({ ...run, status: undefined });
  await assert.rejects(research("2026-12"), /capture status/u);
  for (const value of [undefined, null, "2026-12", "2026-12-01T24:00:00Z", "2026-12-01T00:00:00Zextra"]) {
    await writeRun({ ...run, startedAt: value });
    await assert.rejects(research("2026-12"), /period mismatch/u);
  }
  for (const brief of [undefined, {}, { specId: 1 }]) {
    await writeRun({ ...run, brief });
    await assert.rejects(research("2026-12"), /portal binding mismatch/u);
  }
  await writeFile(path.join(artifacts, "discovery-run.json"), "PRIVATE_SENTINEL");
  await assert.rejects(research("2026-12"), { message: "Invalid monthly run metadata." });
});

test("missing and corrupt Graph contracts fail explicitly", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nodoc-missing-contract-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await assert.rejects(requireGraphContractCache(null), /Graph contract cache is missing/);
  await assert.rejects(requireGraphContractCache(root), /Graph contract cache is missing/);
  await writeFile(path.join(root, "manifest.json"), "{}");
  await assert.rejects(requireGraphContractCache(root), /manifest is invalid/);
  await assert.rejects(writeCaptureGraphResearch(root, null), /verified contract/);
});

test("monthly reanalysis hydrates verified bodies rather than replacing rich evidence with truncated previews", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nodoc-monthly-graph-body-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const body = await writeResponseBodySidecar({ artifactDir: root, evidenceId: "graph-body",
    sanitizedBody: '{"value":[{"feature":"example"}]}', previewLimit: 4 });
  assert.equal(body.bodyCapture.state, "complete");
  await writeFile(path.join(root, "api-records.json"), JSON.stringify([{
    method: "GET", status: 200, evidenceId: "graph-body", url: "https://graph.microsoft.com/beta/privateExample",
    responseBodySample: body.preview, bodyCapture: body.bodyCapture,
  }]));
  await writeFile(path.join(root, "discovery-run.json"), JSON.stringify({ startedAt, status: "blocked", brief: { specId: "example" } }));
  const queue = await writeCaptureGraphResearch(root, contracts);
  assert.deepEqual(queue.undocumentedCandidates[0].responseShapeSummaries, [{ value: [{ feature: "string" }] }]);
  const report = await monthlyGraphResearch({ period: "2026-12", captures: [{ specId: "example", artifacts: root }], contracts });
  assert.deepEqual(report.undocumentedCandidates[0].observations[0].operation.responseShapeSummaries, queue.undocumentedCandidates[0].responseShapeSummaries);
  await rm(path.join(root, body.bodyCapture.path));
  await assert.rejects(monthlyGraphResearch({ period: "2026-12", captures: [{ specId: "example", artifacts: root }], contracts }), { code: "ENOENT" });
});

test("monthly CLI loads a verified cache and requires every configured portal without capturing", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nodoc-monthly-graph-cli-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const contractDir = path.join(root, "contract");
  await mkdir(contractDir);
  const hash = value => createHash("sha256").update(value).digest("hex");
  const entries = [];
  for (const version of ["beta", "v1.0"]) {
    const index = `${JSON.stringify({ schemaVersion: 1, version, sourceSha256: "c".repeat(64), operations: [] })}\n`;
    const indexFilename = `${version}.json`;
    await writeFile(path.join(contractDir, indexFilename), index);
    entries.push({ version, indexFilename, indexSha256: hash(index), sha256: "c".repeat(64), operationCount: 0 });
  }
  const manifestCore = { schemaVersion: 2, repository: "microsoftgraph/msgraph-metadata", commitSha: "a".repeat(40), contracts: entries };
  await writeFile(path.join(contractDir, "manifest.json"), JSON.stringify({ ...manifestCore, manifestDigest: hash(`${JSON.stringify(manifestCore)}\n`) }));
  const portfolio = JSON.parse(await readFile(new URL("../../infra/azure-capture/monthly-portfolio.json", import.meta.url), "utf8"));
  const captures = [];
  for (const entry of portfolio.entries) {
    const artifacts = path.join(root, entry.specId);
    await mkdir(artifacts);
    await writeFile(path.join(artifacts, "api-records.json"), "[]");
    await writeFile(path.join(artifacts, "discovery-run.json"), JSON.stringify({ startedAt, status: "completed", brief: { specId: entry.specId } }));
    captures.push({ specId: entry.specId, artifacts });
  }
  const input = path.join(root, "captures.json"), output = path.join(root, "report.json");
  const args = [fileURLToPath(new URL("../monthly-graph-research.mjs", import.meta.url)), "--manifest", input, "--contract-dir", contractDir, "--output", output];
  await writeFile(input, JSON.stringify({ period: "2026-11", captures }));
  assert.throws(() => execFileSync(process.execPath, args, { stdio: "pipe" }), error => /period mismatch/u.test(error.stderr.toString()));
  await assert.rejects(readFile(output), { code: "ENOENT" });
  await writeFile(input, JSON.stringify({ period: "2026-12", captures }));
  execFileSync(process.execPath, args, { stdio: "pipe" });
  const report = JSON.parse(await readFile(output));
  assert.equal(report.portals.length, portfolio.entries.length);
  assert.ok(report.portals.every(portal => portal.graphOperationCount === 0 && portal.undocumentedCount === 0));
  captures.pop();
  await writeFile(input, JSON.stringify({ period: "2026-12", captures }));
  assert.throws(() => execFileSync(process.execPath, args, { stdio: "pipe" }), error => /every portfolio spec/u.test(error.stderr.toString()));
});
