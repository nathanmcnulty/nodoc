import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildSpecQuality,
  buildOperationContextLedger,
  buildSpecRouteInventory,
  getNormalizedOperationContextRecords,
  loadBundledSpecification,
  validateOperationIds,
} from "../spec-quality-lib.mjs";

test("operation context ledger enumerates every bundled operation and exposes conservative usage fields", async () => {
  const [ledger, routes] = await Promise.all([buildOperationContextLedger(), buildSpecRouteInventory()]);
  assert.equal(ledger.schemaVersion, 2);
  assert.equal(ledger.specifications.length, routes.length);
  const expected = routes.reduce((sum, spec) => sum + spec.operations.length, 0);
  assert.equal(ledger.summary.operationCount, expected);
  assert.equal(ledger.summary.contextOperationCount + ledger.summary.missingContextOperationCount, expected);
  const operation = ledger.specifications.flatMap((spec) => spec.operations).find(Boolean);
  assert.deepEqual(Object.keys(operation.contextCompleteness).sort(), ["audience", "authHeaders", "errors", "overall", "pagination", "prerequisites", "requestExamples", "workflow"]);
  assert.equal(operation.usage.leastPrivilege.status, "unknown");
  const operations = ledger.specifications.flatMap((spec) => spec.operations);
  assert.equal(operations.some((entry) => entry.usage.status === "observed" || Object.values(entry.contextCompleteness).includes("observed")), false);
});

test("operation context accepts agent-oriented permissions, pagination, and troubleshooting guidance", () => {
  const records = getNormalizedOperationContextRecords({
    paths: {
      "/items": {
        get: {
          operationId: "Items.List",
          "x-nodoc-operation-context": {
            permissions: ["Items.Read delegated scope"],
            pagination: {
              style: "cursor",
              requestParameters: ["cursor"],
              responseFields: ["nextCursor"],
              notes: ["Omit cursor on the first request."],
            },
            troubleshooting: ["A 403 indicates the selected principal lacks Items.Read."],
          },
          responses: { 200: { description: "ok" } },
        },
      },
    },
  }, "fixture");
  assert.deepEqual(records.operations[0].operationContext, {
    permissions: ["Items.Read delegated scope"],
    troubleshooting: ["A 403 indicates the selected principal lacks Items.Read."],
    pagination: {
      style: "cursor",
      requestParameters: ["cursor"],
      responseFields: ["nextCursor"],
      notes: ["Omit cursor on the first request."],
    },
  });
  assert.throws(() => getNormalizedOperationContextRecords({
    paths: { "/items": { get: { "x-nodoc-operation-context": { pagination: { style: "guess" } } } } },
  }, "fixture"), /invalid style/);
});

test("annotation provenance requires complete digest syntax but remains untrusted until resolved", () => {
  const bound = getNormalizedOperationContextRecords({
    paths: { "/items": { get: { "x-nodoc-operation-context": { provenance: [{ source: "capture", confidence: "high", evidenceId: "request-1", artifactSha256: "a".repeat(64), reviewDigest: "b".repeat(64) }] } } } },
  }, "fixture");
  assert.equal(bound.operations[0].operationContext.provenance[0].artifactSha256, "a".repeat(64));
  assert.throws(() => getNormalizedOperationContextRecords({
    paths: { "/items": { get: { "x-nodoc-operation-context": { provenance: [{ source: "capture", confidence: "high", evidenceId: "request-1" }] } } } },
  }, "fixture"), /immutable observation provenance/);
});

test("Entra IAM has a stable unique operation ID for every operation", async () => {
  const specification = await loadBundledSpecification(
    fileURLToPath(new URL(
      "../../specifications/nodoc-ibiza-iam/specification/openapi.yml",
      import.meta.url,
    )),
  );

  assert.deepEqual(validateOperationIds(specification, "Entra IAM"), {
    operationCount: 286,
    operationIds: 286,
  });
});

test("M365 Apps Services has agent-ready context and stable operation IDs", async () => {
  const specification = await loadBundledSpecification(
    fileURLToPath(new URL(
      "../../specifications/nodoc-m365-apps-services/specification/openapi.yml",
      import.meta.url,
    )),
  );

  assert.deepEqual(validateOperationIds(specification, "M365 Apps Services"), {
    operationCount: 9,
    operationIds: 9,
  });
  assert.equal(
    getNormalizedOperationContextRecords(specification, "M365 Apps Services").operations.length,
    9,
  );
});

test("Entra IDGov has agent-ready context and stable operation IDs", async () => {
  const specification = await loadBundledSpecification(
    fileURLToPath(new URL(
      "../../specifications/nodoc-entra-idgov/specification/openapi.yml",
      import.meta.url,
    )),
  );

  assert.deepEqual(validateOperationIds(specification, "Entra IDGov"), {
    operationCount: 17,
    operationIds: 17,
  });
  assert.equal(
    getNormalizedOperationContextRecords(specification, "Entra IDGov").operations.length,
    17,
  );
});

test("M365 Admin keeps SetTheme on its canonical company theme path", async () => {
  const specification = await loadBundledSpecification(
    fileURLToPath(new URL(
      "../../specifications/nodoc-m365-admin/specification/openapi.yml",
      import.meta.url,
    )),
  );

  assert.equal(
    specification.paths["/admin/api/Settings/company/theme/v2"].put.operationId,
    "CompanySettings.SetTheme",
  );
  assert.equal(
    specification.paths["/_api/SPOInternalUseOnly.TenantAdminSettings/AutoQuotaEnabled"].put,
    undefined,
  );
});

// Node strips TypeScript but needs the extension that Docusaurus resolves implicitly.
async function loadCatalog() {
  const hooks = registerHooks({
    resolve(name, context, next) {
      return next(name === "../generated/specQuality" ? `${name}.ts` : name, context);
    },
  });
  try {
    return await import("../../src/data/siteData.ts");
  } finally {
    hooks.deregister();
  }
}

test("Teams catalog and quality count operations rather than path keys", async () => {
  const specification = await loadBundledSpecification(
    fileURLToPath(new URL(
      "../../specifications/nodoc-teams/specification/openapi.yml",
      import.meta.url,
    )),
  );
  const qualityByTitle = await buildSpecQuality();
  const { apiCatalog } = await loadCatalog();
  const teams = apiCatalog.find(api => api.specId === "teams");

  assert.equal(Object.keys(specification.paths).length, 99);
  assert.equal(qualityByTitle.Teams.operationCount, 100);
  assert.equal(teams.operations, qualityByTitle.Teams.operationCount);
  assert.equal(teams.collectionPath, "postman/collections/teams.collection.json");
});

test("catalog and current coverage agree with the operation index for every stable ID", async () => {
  const { apiCatalog } = await loadCatalog();
  const { publicCoverage } = await import("../../src/generated/publicCoverage.ts");
  const { default: index } = await import("../../src/generated/operationIndex.json", { with: { type: "json" } });
  const ids = rows => rows.map(row => row.specId).sort();
  assert.deepEqual(ids(apiCatalog), ids(index.specs));
  assert.deepEqual(ids(publicCoverage.specs), ids(index.specs));
  for (const spec of index.specs) {
    const api = apiCatalog.find(item => item.specId === spec.specId);
    assert.equal(api.operations, spec.operationCount, spec.specId);
    assert.equal(api.slug, spec.route, spec.specId);
  }
  for (const { specId, current } of [...publicCoverage.specs, { current: publicCoverage.currentSource }]) {
    const rows = index.operations.filter(op => !specId || op.specId === specId);
    assert.equal(current.operations, rows.length, specId);
    assert.equal(current.schemaGaps, rows.filter(op => op.schemaGap).length, specId);
    assert.equal(current.exampleGaps, rows.filter(op => op.exampleGap).length, specId);
  }
});

test("catalog joins retain editorial titles and reject missing, extra or duplicate IDs", async () => {
  const { buildApiCatalog } = await loadCatalog();
  const seed = { specId: "alpha", title: "Editorial label" };
  const quality = {
    title: "Renamed specification", specPath: "specifications/nodoc-alpha/specification/openapi.yml", operationCount: 3,
  };
  const collections = new Map([["alpha", { spec: quality.specPath, output: "postman/collections/alpha.collection.json" }]]);
  const [api] = buildApiCatalog([seed], [quality], collections);
  assert.throws(() => buildApiCatalog([seed], [quality]), /Missing matching collection.*alpha/);
  assert.equal(api.title, seed.title);
  assert.equal(api.operations, 3);
  assert.throws(() => buildApiCatalog([seed], []), /Missing generated data.*alpha/);
  assert.throws(() => buildApiCatalog([], [quality]), /missing from catalog.*alpha/);
  assert.throws(() => buildApiCatalog([seed, seed], [quality], collections), /Duplicate catalog.*alpha/);
  assert.throws(() => buildApiCatalog([seed], [quality, quality]), /Duplicate generated.*alpha/);
  assert.throws(() => buildApiCatalog([seed], [{ ...quality, specPath: "" }]), /Invalid generated specification path/);
});

test("Defender sibling specs separate native and MTO wrapper ownership under one category", async () => {
  const defender = await loadBundledSpecification(
    fileURLToPath(new URL(
      "../../specifications/nodoc-defender-xdr/specification/openapi.yml",
      import.meta.url,
    )),
  );
  const mto = await loadBundledSpecification(
    fileURLToPath(new URL(
      "../../specifications/nodoc-defender-mto/specification/openapi.yml",
      import.meta.url,
    )),
  );

  assert.equal(defender.info.title, "Defender XDR");
  assert.equal(mto.info.title, "Defender XDR (MTO)");
  assert.equal(defender.info["x-nodoc-category"], "Defender");
  assert.equal(mto.info["x-nodoc-category"], "Defender");
  assert.equal(Object.keys(defender.paths).some((path) => path.startsWith("/mtoapi/")), false);
  assert.equal(mto.paths["/mtoapi/mtp/incidentDashboard/Dashboard/ActiveIncidentsSummary"].get.operationId, "MultiTenant.GetActiveIncidentsSummary");
  assert.equal(mto.paths["/mtoapi/mtp/rbacManagementApi/rbac/machine_groups"].get["x-nodoc-shared-semantics"].operationId, "EndpointDevices.GetMachineGroups");
  assert.deepEqual(validateOperationIds(mto, "Defender XDR (MTO)"), {
    operationCount: 19,
    operationIds: 19,
  });
});

test("operation ID validation rejects missing and duplicate IDs", () => {
  assert.throws(
    () => validateOperationIds({ paths: {
      "/items": {
        get: { operationId: "Items.Get" },
        post: { operationId: "Items.Get" },
        delete: {},
      },
    } }, "fixture"),
    /fixture has invalid operation IDs .*missing: DELETE \/items.*duplicates: Items\.Get/,
  );
});
