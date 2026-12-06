import assert from "node:assert/strict";
import test from "node:test";
import { buildSearchDataFiles } from "../operation-search-data.mjs";

const specs = [
  { specId: "teams", title: "Teams", route: "/teams", operationCount: 1 },
  { specId: "defender-xdr", title: "Defender XDR", route: "/defender", operationCount: 2 },
];
const operations = [
  { specId: "defender-xdr", method: "GET", path: "/one" },
  { specId: "teams", method: "POST", path: "/two//x" },
  { specId: "defender-xdr", method: "PATCH", path: "/three" },
];

test("a scoped response holds shared filters and only its own operations in original order", () => {
  const source = { specs, operations };
  const original = JSON.stringify(source);
  const files = buildSearchDataFiles(source);
  assert.deepEqual(JSON.parse(files.get("operation-search/v1/spec-teams.json")), {
    scope: "teams", specs, methods: ["GET", "PATCH", "POST"], totalOperations: 3, operations: [operations[1]],
  });
  assert.deepEqual(JSON.parse(files.get("operation-search/v1/spec-defender-xdr.json")).operations, [operations[0], operations[2]]);
  assert.deepEqual(JSON.parse(files.get("operation-search/v1/all.json")).operations, operations);
  assert.equal(JSON.stringify(source), original);
});

test("invalid artifact identifiers or orphan operations fail the build", () => {
  assert.throws(() => buildSearchDataFiles({ specs: [{ specId: "../foo" }], operations: [] }), /Invalid search specification ID/);
  assert.throws(() => buildSearchDataFiles({ specs, operations: [{ specId: "unknown", method: "GET" }] }), /Missing search specification/);
});
