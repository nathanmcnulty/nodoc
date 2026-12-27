import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { assertPublicMonthlyResults, buildMonthlyCaptureResults, comparePortalCaptures } from "../monthly-capture-results.mjs";
import { archiveCandidateFilter, archiveProposalPacket } from "../monthly-archive-proposals.mjs";
import { captureBinding, groupRefreshEnrichments, refreshCaptureId } from "../portal-refresh.mjs";
import { buildMonthlyPacket } from "../monthly-review.mjs";

const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const inventory = [{ specId: "teams", serverUrls: ["https://portal.example.test"],
  operations: ["/items/{id}", "/changed", "/new", "/lost", "/unknown"].map(route => ({ method: "GET", path: route })) }];
const record = (route, overrides = {}) => ({ method: "GET", url: `https://portal.example.test${route}`,
  status: 200, mimeType: "application/json", responseShapeComplete: true, requestShapeComplete: true,
  responseShapeFingerprint: "shape-a", responseBodySample: "PRIVATE_SENTINEL", ...overrides });
const step = (overrides = {}) => ({ actionIndex: 0, type: "click", scope: "root", value: "PRIVATE_SENTINEL",
  result: { clicked: true, matchCount: 1, stateTransition: true }, ...overrides });
const capture = (records = [], actions = [], overrides = {}) => ({ complete: true, records, actions, ...overrides });
const compare = (current, previous) => comparePortalCaptures({ current, previous, inventory });
const publicReport = summary => ({ schemaVersion: 1, kind: "monthly-capture-results",
  month: "2027-01", previousMonth: "2026-12", portals: [{ specId: "teams", ...summary }] });

test("drift compares operation families and complete successful shape sets, not values or IDs", () => {
  const previous = capture([record("/items/one"), record("/changed"), record("/lost"), record("/unknown")], [step()]);
  const current = capture([record("/items/two", { responseBodySample: "different value" }),
    record("/changed", { responseShapeFingerprint: "shape-b" }), record("/new"),
    record("/unknown", { status: 403, responseShapeFingerprint: "denial" })],
  [step({ result: { clicked: false, matchCount: 0 } })]);
  const { summary } = compare(current, previous);
  assert.deepEqual(summary, { status: "complete", operationsObserved: 4, operationsValidated: 3,
    failedSteps: 1, selectorsNotFound: 1, newFailedSteps: 1, new: 1, changed: 1,
    notReobserved: 1, shapeUnknown: 1, recipeNeedsRepair: true, undocumentedGraph: null });
  assertPublicMonthlyResults(publicReport(summary), new Set(["teams"]));
  assert.doesNotMatch(JSON.stringify(publicReport(summary)), /PRIVATE_SENTINEL|portal\.example|shape-a/u);
});

test("missing and partial baselines have unknown deltas; new failures are not mislabeled regressions", () => {
  for (const previous of [null, capture([], [], { complete: false })]) {
    const { summary } = compare(capture([record("/new")], [step({ result: { error: "PRIVATE_SENTINEL" } })]), previous);
    for (const key of ["new", "changed", "notReobserved", "shapeUnknown", "newFailedSteps"]) assert.equal(summary[key], null);
    assert.equal(summary.failedSteps, 1);
  }
  assert.equal(compare(capture([], [step({ result: { clicked: false, matchCount: 0 } })]), capture()).summary.newFailedSteps, 0);
  assert.equal(compare(capture([], [], { complete: false }), capture()).summary.new, null);
  assert.equal(compare(null, capture()).summary.status, "not-assessed");
});

test("shape variants deduplicate and ignore errors, aborts and record order", () => {
  const a = record("/changed"), b = record("/changed", { responseShapeFingerprint: "shape-b" });
  const before = capture([a, b]);
  const after = capture([b, a, a, record("/changed", { status: 403 }), record("/new", { abortedBeforeSend: true })]);
  assert.equal(compare(after, before).summary.changed, 0);
  assert.equal(compare(after, before).summary.operationsObserved, 1);
  assert.equal(compare(capture([record("/new", { status: 204, responseShapeFingerprint: null })]), null).summary.operationsValidated, 1);
  assert.equal(compare(capture([record("/new", { responseErrorSignature: "semantic-error" })]), null).summary.operationsValidated, 0);
});

test("requests without a recorded response are observed but never validated", () => {
  const { summary } = compare(capture([record("/new", { status: null })]), null);
  assert.equal(summary.operationsObserved, 1);
  assert.equal(summary.operationsValidated, 0);
  assert.throws(() => compare(capture([record("/new", { status: "200" })]), null), /Invalid API record/u);
});

test("public validation rejects fields and identifiers rather than attempting to sanitize strings", () => {
  const report = publicReport(compare(capture([record("/new")]), capture()).summary);
  for (const change of [
    v => { v.raw = "PRIVATE_SENTINEL"; },
    v => { v.portals[0].url = "PRIVATE_SENTINEL"; },
    v => { v.portals[0].specId = "PRIVATE_SENTINEL"; },
    v => { v.portals[0].new = -1; },
    v => { v.portals[0].undocumentedGraph = "PRIVATE_SENTINEL"; },
    v => { v.portals[0].status = "PRIVATE_SENTINEL"; },
    v => { v.portals[0].operationsValidated = 5; },
    v => { v.portals.push(v.portals[0]); },
    v => { v.previousMonth = "2026-11"; },
    v => { v.portals[0].shapeUnknown = null; },
  ]) {
    const value = structuredClone(report);
    change(value);
    assert.throws(() => assertPublicMonthlyResults(value, new Set(["teams"])));
  }
});

test("archive period binding rejects mislabeled months and preserves missing portals", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "nodoc-monthly-fixture-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = path.join(root, "teams", "capture");
  await mkdir(directory, { recursive: true });
  const write = (name, value) => writeFile(path.join(directory, name), JSON.stringify(value));
  await write("discovery-run.json", { brief: { specId: "teams" }, startedAt: "2027-01-02T00:00:00Z", status: "completed", capture: { captureComplete: true } });
  await write("api-records.json", [record("/new")]);
  await write("action-results.json", []);
  const options = { currentRoot: root, month: "2027-01",
    portfolio: { entries: [{ id: "teams", specId: "teams" }, { id: "missing", specId: "other" }] },
    inventory: [...inventory, { specId: "other", operations: [] }] };
  const result = await buildMonthlyCaptureResults(options);
  assert.equal(result.publicReport.portals[0].operationsObserved, 1);
  assert.equal(result.publicReport.portals[1].status, "not-assessed");
  assert.equal(result.privateEvidence.portals[1].inputDigest, null);
  assert.equal(result.publicReport.portals[0].new, null);
  await assert.rejects(buildMonthlyCaptureResults({ ...options, month: "2027-02" }), /period mismatch/u);
  await assert.rejects(buildMonthlyCaptureResults({ ...options, previousRoot: root, previousMonth: "2026-11" }), /previous month/u);
  await assert.rejects(buildMonthlyCaptureResults({ ...options, portfolio: { entries: [{ id: "../escape", specId: "teams" }] } }), /portfolio/u);
});

test("current and prior captures must each belong to their portal and UTC month", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "nodoc-monthly-pair-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const options = { currentRoot: path.join(root, "current"), previousRoot: path.join(root, "prior"),
    month: "2027-01", previousMonth: "2026-12", inventory, portfolio: { entries: [{ id: "entry", specId: "teams" }] } };
  const build = () => buildMonthlyCaptureResults(options);
  const current = { brief: { specId: "teams" }, startedAt: "2027-01-01T00:00:00.000Z", status: "completed", capture: { captureComplete: true } };
  const prior = { ...current, startedAt: "2026-12-31T23:59:59.999Z" };
  async function archive(directory, run, route) {
    const folder = path.join(directory, "entry", "capture");
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "api-records.json"), JSON.stringify([record(route)]));
    await writeFile(path.join(folder, "action-results.json"), "[]");
    const writeRun = value => writeFile(path.join(folder, "discovery-run.json"), JSON.stringify(value));
    await writeRun(run);
    return writeRun;
  }
  const writeCurrent = await archive(options.currentRoot, current, "/new");
  const writePrior = await archive(options.previousRoot, prior, "/lost");
  const result = await build();
  assert.deepEqual(result.publicReport, publicReport({ status: "complete", operationsObserved: 1, operationsValidated: 1,
    failedSteps: 0, selectorsNotFound: 0, newFailedSteps: 0, new: 1, changed: 0, notReobserved: 1,
    shapeUnknown: 0, recipeNeedsRepair: true, undocumentedGraph: null }));
  assert.doesNotMatch(JSON.stringify(result.publicReport), /PRIVATE_SENTINEL|startedAt|portal\.example|inputDigest|captureId/u);
  const directory = path.join(options.currentRoot, "entry", "capture");
  const { inputDigest } = result.privateEvidence.portals[0];
  assert.equal(inputDigest, await captureBinding(directory));
  // An input used only by refresh still distinguishes two runs with identical public counts.
  await writeFile(path.join(directory, "raw-requests.json"), "[]");
  const other = await build();
  assert.notEqual(other.privateEvidence.portals[0].inputDigest, inputDigest);
  assert.deepEqual(other.publicReport, result.publicReport);

  for (const [side, write, run, swapped] of [["current", writeCurrent, current, prior], ["prior", writePrior, prior, current]]) {
    await t.test(`${side} run rejects invalid bindings and preserves partial outcomes`, async t => {
      t.after(() => write(run));
      // A present legacy receipt without identity cannot inherit it from the directory.
      for (const brief of [{ specId: "other" }, undefined, { specId: ["teams"] }]) {
        await write({ ...run, brief });
        await assert.rejects(build(), /portal binding mismatch/u);
      }
      await write(null);
      await assert.rejects(build(), /portal binding mismatch/u);
      const month = run.startedAt.slice(0, 7);
      for (const startedAt of [swapped.startedAt, undefined, 42, month, `${month}-private`, `${month}-32T00:00:00Z`]) {
        await write({ ...run, startedAt });
        await assert.rejects(build(), /period mismatch/u);
      }
      await write({ ...run, status: "blocked" });
      const [row] = (await build()).publicReport.portals;
      assert.equal(row.status, side === "current" ? "partial" : "complete");
      assert.equal(row.operationsObserved, 1);
      for (const key of ["new", "changed", "notReobserved", "shapeUnknown", "newFailedSteps"]) assert.equal(row[key], null);
    });
  }
});

function packet(candidateFilter = () => true) {
  return buildMonthlyPacket({ month: "2027-01", sourceRevision: "a".repeat(40),
    snapshot: { snapshotId: "2026-11-06", totals: {}, source: {} },
    inventory: { specs: [{ specId: "teams", title: "Teams", specPath: "public.yml", operationCount: 2,
      freshness: { schemaGaps: 2, exampleGaps: 2 },
      operations: ["/ahead", "/changed"].map(route => ({ method: "GET", path: route,
        schema: { gapLocations: ["responses/200/content/application~1json"] }, examples: { gapLocations: ["responses/200/content/application~1json"] } })) }] },
    candidateFilter,
  });
}

function archiveFixture() {
  const inputDigest = hash("PRIVATE_CAPTURE");
  const captureId = refreshCaptureId(inputDigest);
  const drift = { schemaVersion: 1, month: "2027-01", portals: [{ specId: "teams", inputDigest, added: [],
    changed: [hash(["teams", "GET", "/changed"])] }] };
  const entry = { specId: "teams", method: "GET", path: "/changed", captureId,
    observedAt: "2027-01-02T00:00:00Z", status: "200", mimeType: "application/json", comparison: "schema-missing", evidenceId: "PRIVATE_SENTINEL",
    schema: { PRIVATE_SENTINEL: true }, exampleMissing: true };
  const analysis = { specId: "teams", captureComplete: true, inputDigest, captureId, enrichments: [entry] };
  const input = packet(archiveCandidateFilter(drift.month, drift, [analysis]));
  return { input, drift, analysis, entry };
}

test("archive proposal selection excludes private material and ineligible gaps", () => {
  const { input, drift, analysis } = archiveFixture();
  assert.equal(input.candidates[0].path, "/changed");
  const result = archiveProposalPacket(input, drift, [analysis]);
  assert.equal(result.packet.candidates.length, 1);
  assert.deepEqual(result.packet.candidates[0].kinds, ["response-schema-gap", "example-gap"]);
  assert.doesNotMatch(JSON.stringify(result.packet), /PRIVATE_SENTINEL/u);
  assert.equal(result.bindings.get(input.candidates[0].id)[0].evidenceId, "PRIVATE_SENTINEL");
  const error = { ...analysis.enrichments[0], status: "404", evidenceId: "ERROR_SENTINEL" };
  const wrongMedia = { ...analysis.enrichments[0], mimeType: "application/problem+json", evidenceId: "MEDIA_SENTINEL" };
  const mixed = archiveProposalPacket(input, drift, [{ ...analysis, enrichments: [error, wrongMedia, ...analysis.enrichments] }]);
  assert.ok(mixed.bindings.get(input.candidates[0].id).every(binding => binding.evidenceId === "PRIVATE_SENTINEL"));
  assert.equal(archiveProposalPacket(input, drift, [{ ...analysis, enrichments: [error, wrongMedia] }]).packet.candidates.length, 0);
  for (const comparison of ["contract-conflict", "contract-unverified"]) {
    analysis.enrichments[0].comparison = comparison;
    assert.equal(archiveProposalPacket(input, drift, [analysis]).packet.candidates.length, 0);
  }
  assert.throws(() => archiveProposalPacket(input, { ...drift, month: "2026-12" }, [analysis]), /period/u);
});

test("same-month analyses select the full current capture digest in either order", () => {
  const { input, drift, analysis, entry } = archiveFixture();
  // Even equal shortened capture IDs cannot substitute for the full binding.
  const other = { ...analysis, inputDigest: analysis.inputDigest.slice(0, 24) + "0".repeat(40),
    enrichments: [{ ...entry, evidenceId: "PRIVATE_OTHER" }] };
  const single = archiveProposalPacket(input, drift, [analysis]);
  for (const analyses of [[analysis, other], [other, analysis], [analysis, structuredClone(analysis)]]) {
    const result = archiveProposalPacket(input, drift, analyses);
    assert.deepEqual(result, single);
    assert.doesNotMatch(JSON.stringify(result.packet), /PRIVATE|capture-|inputDigest|evidenceId/u);
    assert.ok(!JSON.stringify(result.packet).includes(analysis.inputDigest));
  }
  for (const unmatched of [other, { ...analysis, specId: "other" }, { ...analysis, captureComplete: false },
    { ...analysis, captureId: undefined }, { ...analysis, inputDigest: undefined },
    { ...analysis, enrichments: [{ ...entry, captureId: "PRIVATE_OTHER" }] },
    { ...analysis, enrichments: [{ ...entry, observedAt: "2026-12-31T23:59:59Z" }] }]) {
    assert.deepEqual(archiveProposalPacket(input, drift, [unmatched]).packet.candidates, []);
  }
});

test("one refresh group per reason remains selectable with repeated supporting observations", () => {
  const { input, drift, analysis, entry } = archiveFixture();
  const schema = { ...entry, exampleMissing: false };
  const example = { ...entry, comparison: "compatible-observed-types", evidenceId: "PRIVATE_EXAMPLE" };
  const groups = groupRefreshEnrichments([schema, { ...schema, evidenceId: "PRIVATE_SUPPORT" }, example]);
  for (const enrichments of [groups, groups.toReversed()]) {
    const { bindings, packet } = archiveProposalPacket(input, drift, [{ ...analysis, enrichments }]);
    assert.deepEqual(bindings.get(input.candidates[0].id).map(({ reason, evidenceId }) => [reason, evidenceId]),
      [["response-schema-gap", schema.evidenceId], ["example-gap", example.evidenceId]]);
    assert.deepEqual(packet, input);
  }
});

test("competing observations and duplicate lookup rows fail before review in either order", () => {
  const { input, drift, analysis, entry } = archiveFixture();
  const other = { ...entry, evidenceId: "PRIVATE_OTHER", requestVariantDigest: "PRIVATE_VARIANT" };
  const reconciliation = { message: "Ambiguous archive evidence requires manual reconciliation." };
  for (const second of [other, { ...entry }, { ...entry, path: "/ahead" }]) {
    for (const enrichments of [[entry, second], [second, entry]]) {
      const analyses = [{ ...analysis, enrichments }];
      assert.throws(() => packet(archiveCandidateFilter(drift.month, drift, analyses)), reconciliation);
      assert.throws(() => archiveProposalPacket(input, drift, analyses), reconciliation);
    }
  }
  const conflict = { ...analysis, enrichments: [other] };
  for (const analyses of [[analysis, conflict], [conflict, analysis]]) {
    assert.throws(() => archiveProposalPacket(input, drift, analyses), reconciliation);
  }
  const [portal] = drift.portals;
  const different = { ...portal, inputDigest: hash("PRIVATE_OTHER") };
  for (const portals of [[portal, different], [different, portal], [portal, portal]]) {
    assert.throws(() => archiveProposalPacket(input, { ...drift, portals }, [analysis]), reconciliation);
  }
});

test("unbound legacy drift must be regenerated only when there is actionable drift", () => {
  const { input, drift, analysis } = archiveFixture();
  delete drift.portals[0].inputDigest;
  assert.throws(() => archiveProposalPacket(input, drift, [analysis]), /Regenerate private drift/u);
  drift.portals[0].changed = [];
  assert.deepEqual(archiveProposalPacket(input, drift, [analysis]).packet.candidates, []);
});

test("wrong capture or gap cannot consume the per-spec slot or hide ambiguity", () => {
  const { drift, analysis, entry } = archiveFixture();
  drift.portals[0].added.push(hash(["teams", "GET", "/ahead"]));
  const ahead = { ...entry, path: "/ahead", evidenceId: "PRIVATE_AHEAD" };
  const inputDigest = hash("PRIVATE_OTHER");
  const captureId = refreshCaptureId(inputDigest);
  const other = { ...analysis, inputDigest, captureId, enrichments: [{ ...ahead, captureId }] };
  const select = analyses => packet(archiveCandidateFilter(drift.month, drift, analyses));
  assert.equal(packet().candidates[0].path, "/ahead");
  for (const analyses of [[analysis, other], [other, analysis], [{ ...analysis, enrichments: [entry, { ...ahead, status: "404" }] }]]) {
    assert.equal(select(analyses).candidates[0].path, "/changed");
  }
  assert.throws(() => select([{ ...analysis, enrichments: [ahead, entry, { ...entry, evidenceId: "PRIVATE_SECOND" }] }]), /manual reconciliation/u);
});
