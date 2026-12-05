import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import test from "node:test";
import { analyzeRefreshCapture, compareRefreshResponse, contractProjectedExample, groupRefreshEnrichments, inferRefreshSchema, loadVerifiedRefreshAnalysis, matchRefreshOperation, responseHealth, syntheticRefreshExample } from "../portal-refresh.mjs";
import { buildSpecRouteInventory, loadBundledSpecification, repoRoot } from "../spec-quality-lib.mjs";
import { writeResponseBodySidecar } from "../response-body-sidecars.mjs";
import { aggregateInteractionHealth } from "../discovery-capture-policy.mjs";

test("refresh operation identity binds scheme, host, port, base path and method", () => {
  const inventory = [{ specId: "alpha", operations: [{ method: "GET", path: "/items/{id}", serverUrls: ["https://api.example:8443/v2"] }] }];
  const record = { method: "GET", url: "https://api.example:8443/v2/items/one?select=name" };
  assert.equal(matchRefreshOperation(record, inventory).length, 1);
  for (const url of ["http://api.example:8443/v2/items/one", "https://api.example/v2/items/one", "https://other.example:8443/v2/items/one", "https://api.example:8443/items/one", "https://user@api.example:8443/v2/items/one"]) assert.equal(matchRefreshOperation({ ...record, url }, inventory).length, 0);
  assert.equal(matchRefreshOperation({ ...record, method: "POST" }, inventory).length, 0);
  const variable = [{ specId: "variable", operations: [{ method: "GET", path: "/items", serverUrls: ["https://{name}.example/v2"] }] }];
  assert.equal(matchRefreshOperation({ method: "GET", url: "https://selected.example/v2/items" }, variable).length, 1);
  assert.equal(matchRefreshOperation({ method: "GET", url: "https://selected.other.example/v2/items" }, variable).length, 0);
});

test("refresh health keeps incomplete, semantic errors, aborts and 404 distinct", () => {
  const record = { status: 200, bodyCapture: { state: "complete" }, responseBodyForAnalysis: '{"items":[]}' };
  assert.equal(responseHealth(record), "successful-body-observed");
  for (const body of ['{"errors":[{"message":"private"}]}', '{"data":{"items":[]},"errors":[{"message":"private"}]}', '{"error":"private"}', '{"ErrorData":{"ErrorMessage":"private"}}', '{"errorData":{"errorMessage":"private"}}', '{"success":false}']) assert.equal(responseHealth({ ...record, responseBodyForAnalysis: body }), "semantic-error-observed");
  assert.equal(responseHealth({ ...record, bodyCapture: { state: "oversize" } }), "body-unverified");
  assert.equal(responseHealth({ ...record, responseBodyForAnalysis: '{"partial":' }), "body-unverified");
  assert.equal(responseHealth({ ...record, status: 404 }), "http-error-observed");
  assert.equal(responseHealth({ ...record, status: 204 }), "no-content-observed");
  assert.equal(responseHealth({ ...record, abortedBeforeSend: true }), "not-executed");
  assert.equal(responseHealth({ ...record, graphQlOperationName: "Items" }), "body-unverified");
});

test("inference preserves integers, null-only and empty arrays and uses synthetic values", () => {
  const privateValue = { count: 19, fraction: 1.25, name: "private-scalar-986", nullOnly: null, empty: [], entries: [{ enabled: true }] };
  const schema = inferRefreshSchema(privateValue);
  assert.deepEqual(schema.properties.nullOnly, { nullable: true });
  assert.deepEqual(schema.properties.empty, { type: "array", items: {} });
  assert.equal(schema.properties.count.type, "integer");
  assert.equal(schema.properties.fraction.type, "number");
  assert.ok(!JSON.stringify(schema).includes("private-scalar"));
  assert.deepEqual(syntheticRefreshExample(privateValue), { count: 0, empty: [], entries: [{ enabled: false }], fraction: 0.5, name: "example", nullOnly: null });
  assert.throws(() => inferRefreshSchema(Array.from({ length: 25 }).reduce(value => ({ nested: value }), null)), /depth/u);
});

test("review grouping reuses identical shapes without combining request variants", () => {
  const entry = { specId: "alpha", method: "GET", path: "/items", status: "200", mimeType: "application/json", comparison: "schema-missing", schema: { type: "array", items: {} }, exampleMissing: true,
    requestVariantDigest: "first", evidenceId: "one", captureId: "capture", actionIndex: 0, observedAt: "2026-11-05T10:00:00Z" };
  const groups = groupRefreshEnrichments([entry, { ...entry, evidenceId: "two", actionIndex: 1 }, { ...entry, requestVariantDigest: "different-query", evidenceId: "three" }]);
  assert.equal(groups.length, 2);
  assert.equal(groups.reduce((sum, group) => sum + group.supportingObservations.length, 0), 3);
  assert.equal(groups.find(group => group.requestVariantDigest === "first").supportingObservations.length, 2);
});

test("unsupported constraints never authorize potentially invalid synthetic examples", () => {
  assert.equal(compareRefreshResponse("abc", { type: "string", maxLength: 3 }), "contract-unverified");
  assert.equal(compareRefreshResponse([1, 2], { type: "array", minItems: 2, items: { type: "integer" } }), "contract-unverified");
  assert.equal(compareRefreshResponse([1, 2], { type: "array", uniqueItems: true, items: { type: "integer" } }), "contract-unverified");
  assert.equal(compareRefreshResponse({ count: "x" }, { type: "object", properties: { count: { type: "integer" } } }), "contract-conflict");
});

test("partial contracts project synthetic examples onto declared names only", () => {
  const schema = { type: "object", required: ["items"], properties: { items: { type: "array", items: { type: "object", properties: { name: { type: "string" }, created: { type: "string", format: "date-time" } } } }, next: { nullable: true, type: "string" } } };
  const observed = syntheticRefreshExample({ items: [{ name: "private", created: "2026-12-04", tenantKey: "private" }], next: null, undeclared: { secret: 1 } });
  assert.equal(compareRefreshResponse(observed, schema), "contract-unverified");
  assert.deepEqual(contractProjectedExample(observed, schema), { items: [{ name: "example" }], next: null });
  assert.equal(contractProjectedExample({ items: [] }, schema), undefined);
  assert.equal(contractProjectedExample({ other: "example" }, schema), undefined);
  assert.equal(contractProjectedExample({ items: [{ name: "example" }] }, { ...schema, additionalProperties: false, required: ["items", "next"] }), undefined);
  assert.equal(contractProjectedExample({ value: "example" }, { type: "object", properties: { value: { type: "string", enum: ["a"] } } }), undefined);
});

test("one immutable capture feeds all axes, repeats reuse analysis, tampering fails", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nodoc-refresh-test-"));
  const artifacts = path.join(root, "capture"), cacheDir = path.join(root, "cache");
  await mkdir(artifacts);
  const inventory = await buildSpecRouteInventory();
  const spec = inventory.find(entry => entry.specId === "power-platform");
  const operation = spec.operations.find(entry => entry.method === "GET" && entry.path === "/providers/Microsoft.BusinessAppPlatform/t2tmigrationapprovals");
  assert.ok(operation);
  const url = `${operation.serverUrls[0].replace(/\/$/u, "")}${operation.path}`;
  const sidecar = await writeResponseBodySidecar({ artifactDir: artifacts, evidenceId: "refresh-fixture", sanitizedBody: '{"count":4,"items":[]}' });
  const records = [{ evidenceId: "refresh-fixture", method: "GET", url, path: new URL(url).pathname,
    mimeType: "application/json", status: 200, observedAt: "2026-11-05T10:00:00Z", attribution: { actionIndex: 0 }, bodyCapture: sidecar.bodyCapture }];
  const files = {
    "api-records.json": [{ ...records[0], url: "https://other.example/aggregated-loss" }],
    "raw-requests.json": records,
    "summary.json": { portal: spec.title, interactionHealth: aggregateInteractionHealth([]), actionValidation: { requiredActionFailures: [] } },
    "action-results.json": [{ actionIndex: 0, type: "capture", required: true, result: {} }],
  };
  for (const [filename, data] of Object.entries(files)) await writeFile(path.join(artifacts, filename), JSON.stringify(data));
  const before = new Map(await Promise.all((await readdir(artifacts)).filter(file => file.endsWith(".json")).map(async file => [file, await readFile(path.join(artifacts, file), "utf8")])));
  const first = await analyzeRefreshCapture({ artifacts, cacheDir, specId: spec.specId, inventory });
  const second = await analyzeRefreshCapture({ artifacts, cacheDir, specId: spec.specId, inventory });
  assert.equal(first.reused, false); assert.equal(second.reused, true);
  assert.deepEqual(first.analysis, second.analysis);
  assert.deepEqual(first.analysisReference, second.analysisReference);
  assert.equal(first.analysisReference.captureId, first.analysis.captureId);
  assert.equal(first.analysisReference.inputDigest, first.analysis.inputDigest);
  assert.equal(first.analysisReference.analyzerDigest, first.analysis.analyzerDigest);
  assert.equal(first.analysisReference.analysisFileSha256, createHash("sha256").update(await readFile(first.analysisReference.analysisPath)).digest("hex"));
  assert.deepEqual(JSON.parse(await readFile(first.analysisReference.analysisPath)).analysis, first.analysis);
  assert.equal(first.analysisReference.analysisDigest, JSON.parse(await readFile(first.analysisReference.analysisPath)).analysisDigest);
  assert.equal(first.analysis.captureComplete, true);
  assert.equal(first.analysis.recordSource, "raw-requests.json");
  assert.ok(first.analysis.observations.some(entry => entry.path === operation.path && entry.bodyVerified && entry.attributed));
  // Keep the absent-media regression independent of real schema/example additions.
  const fixtureSpec = await loadBundledSpecification(path.join(repoRoot, spec.specPath));
  delete fixtureSpec.paths[operation.path].get.responses["200"].content;
  const fixturePath = path.join(root, "missing-media.yml");
  await writeFile(fixturePath, JSON.stringify(fixtureSpec));
  const fixtureInventory = structuredClone(inventory);
  fixtureInventory.find(entry => entry.specId === spec.specId).specPath = path.relative(repoRoot, fixturePath);
  const missingMedia = await analyzeRefreshCapture({ artifacts, cacheDir, specId: spec.specId, inventory: fixtureInventory });
  assert.equal(missingMedia.analysis.enrichments.find(entry => entry.path === operation.path).comparison, "schema-missing");
  assert.equal(missingMedia.analysis.enrichments.find(entry => entry.path === operation.path).exampleMissing, true, "An absent media definition is an example gap, not a supplied example.");
  assert.ok(first.analysis.candidateQueue.candidates.some(entry => entry.documentationStatus === "documented"));
  assert.ok(first.analysis.groupedHandoff.manifest);
  for (const [filename, bytes] of before) assert.equal(await readFile(path.join(artifacts, filename), "utf8"), bytes);
  assert.equal(first.analysis.observations.some(entry => entry.removalRecommended), false);
  const changedInventory = structuredClone(inventory);
  changedInventory.find(entry => entry.specId === spec.specId).title += " fixture revision";
  const changed = await analyzeRefreshCapture({ artifacts, cacheDir, specId: spec.specId, inventory: changedInventory });
  assert.equal(changed.reused, false);
  assert.notEqual(changed.cacheKey, first.cacheKey);
  const rawPath = path.join(artifacts, "raw-requests.json"), originalRaw = await readFile(rawPath, "utf8");
  await writeFile(rawPath, JSON.stringify([{...records[0], status: 404}]));
  const changedEvidence = await analyzeRefreshCapture({artifacts, cacheDir, specId: spec.specId, inventory});
  assert.equal(changedEvidence.reused, false);
  assert.notEqual(changedEvidence.cacheKey, first.cacheKey);
  assert.equal(changedEvidence.analysis.observations[0].health, "http-error-observed");
  assert.equal(changedEvidence.analysis.observations[0].removalRecommended, false);
  assert.equal(changedEvidence.analysis.observations[0].observedAt, records[0].observedAt);
  const errorEnrichment = changedEvidence.analysis.enrichments.find(entry => entry.status === "404");
  assert.ok(errorEnrichment, "A complete JSON HTTP-error body can supply an observed shape without becoming a success.");
  assert.deepEqual(errorEnrichment.syntheticExample, { count: 0, items: [] });
  assert.equal(errorEnrichment.comparison, "schema-missing");
  for (const responseBodyForAnalysis of ['{"partial":', "null"]) {
    const evidenceId = `invalid-error-${responseBodyForAnalysis.length}`;
    const errorSidecar = await writeResponseBodySidecar({ artifactDir: artifacts,
      evidenceId, sanitizedBody: responseBodyForAnalysis });
    await writeFile(rawPath, JSON.stringify([{ ...records[0], evidenceId, status: 404, bodyCapture: errorSidecar.bodyCapture }]));
    const invalidError = await analyzeRefreshCapture({ artifacts, cacheDir, specId: spec.specId, inventory });
    assert.equal(invalidError.analysis.observations[0].health, "http-error-observed");
    assert.equal(invalidError.analysis.enrichments.length, 0);
    await unlink(path.join(artifacts, errorSidecar.bodyCapture.path));
  }
  await writeFile(rawPath, JSON.stringify([{ ...records[0], status: 404 }]));
  await assert.rejects(loadVerifiedRefreshAnalysis(first.analysisReference.analysisPath), /stale/u);
  await writeFile(rawPath, originalRaw);
  const cacheFile = path.join(cacheDir, `${first.cacheKey}.json`), cached = JSON.parse(await readFile(cacheFile));
  cached.analysis.captureComplete = false;
  await writeFile(cacheFile, JSON.stringify(cached));
  await assert.rejects(loadVerifiedRefreshAnalysis(cacheFile), /cache binding/u);
  await assert.rejects(analyzeRefreshCapture({ artifacts, cacheDir, specId: spec.specId, inventory }), /integrity/u);
  await writeFile(path.join(artifacts, "response-body-sidecars/refresh-fixture.body"), "{}");
  await assert.rejects(analyzeRefreshCapture({ artifacts, cacheDir, specId: spec.specId, inventory }), /hash or length/u);
});
