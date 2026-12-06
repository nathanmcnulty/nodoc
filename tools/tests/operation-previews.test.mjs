import assert from "node:assert/strict";
import test from "node:test";
import { operationPreviewRoute, operationSearchRoute } from "../../src/utils/operation-preview-route.mjs";
import { buildOperationPreviewFiles, renderOperationPreview } from "../operation-previews.mjs";

const op = { specId: "purview", method: "GET", path: "/x//{id}", anchor: "tag/read/GET/x" };
const options = { title: "Fixture", home: "/nodoc/", search: "/nodoc/operations", full: "/nodoc/full#original", download: "/nodoc/openapi/purview.json" };
const spec = () => ({
  paths: {
    [op.path]: {
      parameters: [{ name: "item", in: "query", description: "old description" }, { name: "item", in: "header", required: true }],
      get: {
        summary: "Fixture operation",
        description: "<script>alert(1)</script>",
        parameters: [{ $ref: "#/components/parameters/Item" }],
        responses: { "200": { $ref: "#/components/responses/Success" }, "404": { $ref: "https://example.com/not-fetched" }, "500": { $ref: "#/components/responses/Cycle" } },
      },
    },
  },
  components: {
    parameters: { Item: { name: "item", in: "query", description: "operation description" } },
    responses: {
      Success: { description: "Resolved response", content: { "application/json": { schema: { $ref: "#/components/schemas/Example" } } } },
      Cycle: { $ref: "#/components/responses/Cycle" },
    },
    schemas: { Example: { type: "object", properties: { fixtureValue: { type: "integer" } } } },
  },
});

test("preview keys preserve exact path and do not depend on operation IDs or Scalar anchors", () => {
  const route = operationPreviewRoute(op);
  assert.match(route, /^\/operation\/purview\/[a-f0-9]{16}$/);
  assert.equal(route, operationPreviewRoute({ ...op, operationId: "changed", anchor: null }));
  assert.notEqual(route, operationPreviewRoute({ ...op, path: "/x/{id}" }));
  assert.notEqual(route, operationPreviewRoute({ ...op, method: "POST" }));
  assert.match(operationPreviewRoute({ ...op, specId: "teams" }), /^\/operation\/teams\/[a-f0-9]{16}$/);
  assert.equal(operationPreviewRoute({ ...op, specId: ".." }), null);
  assert.equal(operationPreviewRoute({ ...op, specId: "teams/version" }), null);
  assert.equal(operationPreviewRoute({ specId: "defender-xdr", method: "GET", path: "/aatp/api/alertthresholds/withExpiry" }), "/operation/defender-xdr/f936e08fe0269a30");
  assert.equal(operationPreviewRoute({ specId: "purview", method: "GET", path: "/adtsch/AuditEnabled" }), "/operation/purview/3f71f517e9d60cf0");
});

test("static HTML shows inherited and overridden content without executable inputs", () => {
  const html = renderOperationPreview(spec(), op, options);
  for (const expected of [
    "GET /x//{id}", "(header, required)", "operation description", "Resolved response", "fixtureValue",
    "Response reference unavailable.", "&lt;script&gt;", 'href="/nodoc/full#original"',
  ]) assert.ok(html.includes(expected), expected);
  for (const forbidden of ["old description", "<script", "https://example.com", "<iframe"]) {
    assert.ok(!html.includes(forbidden), forbidden);
  }
  assert.throws(() => renderOperationPreview(spec(), op, { ...options, full: "//example.com" }), /internal URL/);
  assert.throws(() => renderOperationPreview(spec(), op, { ...options, full: "/" + String.fromCharCode(92) + "example.com" }), /internal URL/);
});

test("long schema excerpts and unknown shapes are labelled", () => {
  const doc = spec();
  doc.components.schemas.Example = { description: "x".repeat(4001) };
  assert.match(renderOperationPreview(doc, op, options), /Schema excerpt/);
  doc.components.schemas.Example = { $ref: "#/components/schemas/Unknown" };
  assert.match(renderOperationPreview(doc, op, options), /No schema documented or the reference is unavailable/);
});

test("the publisher supports base URLs and missing Scalar anchors", () => {
  const withoutAnchor = { ...op, anchor: null };
  const args = {
    specifications: [{ specId: "purview", specification: spec() }],
    operationIndex: { specs: [{ specId: "purview", title: "Fixture", route: "/purview" }], operations: [withoutAnchor] },
    baseUrl: "/nodoc/",
  };
  const files = buildOperationPreviewFiles(args);
  assert.equal(files.size, 1);
  const page = files.get(operationPreviewRoute(op).slice(1) + ".html");
  assert.match(page, /href="\/nodoc\/purview"/);
  assert.match(page, /href="\/nodoc\/operations\?spec=purview"/);
  assert.match(page, /href="\/nodoc\/openapi\/purview\.json"/);
  args.operationIndex.operations.push(op);
  assert.throws(() => buildOperationPreviewFiles(args), /Duplicate operation preview URL/);
});

test("catalog shortcuts use the inventory ID, not the title or Scalar slug", () => {
  assert.equal(operationSearchRoute("specifications/nodoc-exchange-beta/specification/openapi.yml"), "/operations?spec=exchange-beta");
  assert.equal(operationSearchRoute("specifications/nodoc-entra-b2c/specification/openapi.yaml"), "/operations?spec=entra-b2c");
  assert.equal(operationSearchRoute("specifications/nodoc-teams/../openapi.json"), null);
  assert.equal(operationSearchRoute(""), null);
});
