import assert from "node:assert/strict";
import test from "node:test";
import { operationPreviewRoute } from "../../src/utils/operation-preview-route.mjs";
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
  assert.equal(operationPreviewRoute({ ...op, specId: "teams" }), null);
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

test("the publisher emits only pilot routes and supports base URLs and missing anchors", () => {
  const withoutAnchor = { ...op, anchor: null };
  const args = {
    specifications: [{ specId: "purview", specification: spec() }],
    operationIndex: { specs: [{ specId: "purview", title: "Fixture", route: "/purview" }], operations: [{ ...op, specId: "teams" }, withoutAnchor] },
    baseUrl: "/nodoc/",
  };
  const files = buildOperationPreviewFiles(args);
  assert.equal(files.size, 1);
  const page = files.get(operationPreviewRoute(op).slice(1) + ".html");
  assert.match(page, /href="\/nodoc\/purview"/);
  assert.match(page, /href="\/nodoc\/openapi\/purview\.json"/);
  args.operationIndex.operations.push(op);
  assert.throws(() => buildOperationPreviewFiles(args), /Duplicate operation preview URL/);
});
