import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { collectionDefinitions } from "../../src/data/collection-definitions.mjs";
import { buildOperationIndex, buildSiteArtifacts } from "../site-artifacts.mjs";
import {
  buildAcceptanceEvidence,
  createOfflineReadOnlyClient,
  findOperation,
  inspectIncident,
} from "../clients/defender-incident-readonly/client.mjs";
import { startSyntheticMockServer } from "../clients/defender-incident-readonly/mock-server.mjs";
import {
  buildSpecInventory,
  loadBundledSpecification,
  repoRoot,
} from "../spec-quality-lib.mjs";

const exampleDirectory = path.join(repoRoot, "tools", "clients", "defender-incident-readonly");
const examples = JSON.parse(await readFile(path.join(exampleDirectory, "synthetic-examples.json"), "utf8"));
const inventory = await buildSpecInventory();
const specEntry = inventory.find((entry) => entry.specId === "defender-xdr");
assert.ok(specEntry, "Defender XDR must be present in the published spec inventory.");
const specification = await loadBundledSpecification(path.resolve(repoRoot, specEntry.specPath));

test("offline incident workflow fetches details then associated alerts from synthetic examples", async () => {
  const requests = [];
  const server = await startSyntheticMockServer({
    specification,
    examples,
    onRequest: (request) => requests.push({
      operationId: request.operationId,
      method: request.method,
      pathname: request.url.pathname,
      incidentId: request.url.searchParams.get("incidentId"),
    }),
  });
  try {
    const client = createOfflineReadOnlyClient({ specification, baseUrl: server.baseUrl });
    const result = await inspectIncident(client, "SYNTHETIC-INCIDENT-001");
    assert.deepEqual(result.incident, examples.responses["Incidents.Get"].body);
    assert.deepEqual(result.alerts, examples.responses["Incidents.GetAssociatedAlerts"].body);
    assert.deepEqual(requests, [
      {
        operationId: "Incidents.Get",
        method: "GET",
        pathname: "/mtp/incidentQueue/incidents/SYNTHETIC-INCIDENT-001",
        incidentId: null,
      },
      {
        operationId: "Incidents.GetAssociatedAlerts",
        method: "GET",
        pathname: "/mtp/incidentQueue/incidents/alerts",
        incidentId: "SYNTHETIC-INCIDENT-001",
      },
    ]);
  } finally {
    await server.close();
  }
});

test("client refuses non-GET operations before making a request and blocks remote hosts", async () => {
  let fetchCalls = 0;
  const client = createOfflineReadOnlyClient({
    specification,
    baseUrl: "http://127.0.0.1:1/",
    fetchImplementation: async () => {
      fetchCalls += 1;
      throw new Error("fetch should not be called");
    },
  });
  assert.equal(findOperation(specification, "Alerts.List").method, "POST");
  await assert.rejects(client.get("Alerts.List"), /refuses POST operation/u);
  assert.equal(fetchCalls, 0);
  assert.throws(() => createOfflineReadOnlyClient({
    specification,
    baseUrl: "https://security.microsoft.com/apiproxy/",
  }), /loopback mock server/u);
});

test("evidence report separates documented contract, typed observations, and unknowns", async () => {
  assert.match(examples.label, /^Synthetic example only/u);
  const report = await buildAcceptanceEvidence(specification, [
    "Incidents.Get",
    "Incidents.GetAssociatedAlerts",
  ]);
  assert.equal(report.observedEvidenceSource, "published typed behavior evidence only; synthetic replay is not observation evidence");
  assert.equal(report.operations.length, 2);
  for (const operation of report.operations) {
    assert.equal(operation.method, "GET");
    assert.equal(operation.documented.auth.state, "documented");
    assert.deepEqual(operation.documented.auth.schemes, [
      { name: "PortalSession", type: "apiKey", in: "cookie", parameterName: "sccauth" },
    ]);
    assert.ok(operation.documented.statusMediaTypes.some((response) => response.status === "200" && response.mediaType === "application/json"));
    assert.ok(operation.documented.errors.some((response) => response.status === "401"));
    assert.equal(operation.observed.auth.state, "unknown");
    assert.equal(operation.observed.statusMediaTypes.state, "unknown");
    assert.equal(operation.observed.errors.state, "unknown");
    assert.equal(operation.observed.pagination.state, "unknown");
    assert.equal(operation.observed.concurrency.state, "unknown");
    assert.equal(operation.observed.async.state, "unknown");
    assert.ok(operation.unknown.includes("observed.statusMediaTypes"));
    assert.ok(operation.unknown.includes("observed.errors"));
  }
});

test("demo accepts the exported Defender bytes, reproduces source acceptance and rejects tampering before parsing", async t => {
  const directory = await mkdtemp(path.join(tmpdir(), "nodoc-export-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const specifications = [{ ...specEntry, specification }];
  const { files } = buildSiteArtifacts({
    specifications, operationIndex: await buildOperationIndex(specifications),
    definitions: collectionDefinitions.filter(row => row.spec === specEntry.specPath),
  });
  const catalog = path.join(directory, "index.json");
  const bundle = path.join(directory, "defender-xdr.json");
  await writeFile(catalog, files.get("openapi/index.json"));
  await writeFile(bundle, files.get("openapi/defender-xdr.json"));
  const run = (...args) => promisify(execFile)(process.execPath, [path.join(exampleDirectory, "demo.mjs"), ...args]);
  const source = JSON.parse((await run()).stdout);
  const exported = JSON.parse((await run("--catalog", catalog)).stdout);
  assert.deepEqual(exported, source);
  assert.deepEqual(exported.result.incident, examples.responses["Incidents.Get"].body);
  const bytes = await readFile(bundle);
  bytes[0] = 0; // Same size, invalid JSON. The digest check must fail first.
  await writeFile(bundle, bytes);
  await assert.rejects(run("--catalog", catalog), /bundle SHA-256 or byte length/u);
  const index = JSON.parse(files.get("openapi/index.json"));
  await writeFile(bundle, files.get("openapi/defender-xdr.json"));
  index.specifications[0].bytes++;
  await writeFile(catalog, JSON.stringify(index));
  await assert.rejects(run("--catalog", catalog), /bundle SHA-256 or byte length/u);
  index.specifications.push(index.specifications[0]);
  await writeFile(catalog, JSON.stringify(index));
  await assert.rejects(run("--catalog", catalog), /exactly one defender-xdr/u);
  await assert.rejects(run("--catalog", "https://example.invalid/index.json"), /local file path/u);
});

test("a route from a bundle cannot redirect the client away from its loopback server", async () => {
  const client = createOfflineReadOnlyClient({
    specification: { paths: { "//example.invalid/incident": { get: { operationId: "Incidents.Get" } } } },
    baseUrl: "http://127.0.0.1:1/",
    fetchImplementation: () => assert.fail("unexpected fetch"),
  });
  await assert.rejects(client.get("Incidents.Get"), /loopback mock server/u);
});
