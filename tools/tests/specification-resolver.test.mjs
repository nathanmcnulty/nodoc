import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import scalar from "../../plugins/docusaurus-scalar/src/index.js";
import { loadBundledSpecification } from "../spec-quality-lib.mjs";

async function fixture(t, fields, files = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "nodoc-resolver-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const document = {
    openapi: "3.0.3",
    info: { title: "Fixture", version: "1" },
    paths: {},
    ...fields,
  };
  for (const [name, value] of Object.entries({ "openapi.json": document, ...files })) {
    await writeFile(path.join(directory, name), JSON.stringify(value));
  }
  return path.join(directory, "openapi.json");
}

async function loadScalar(filename) {
  const plugin = scalar({}, {
    paths: [{ path: path.dirname(filename), include: [path.basename(filename)] }],
  });
  const [entry] = await plugin.loadContent();
  return entry.scalarConfiguration.content;
}

test("both loaders expand nested and escaped pointers and merge siblings in the referring file", async t => {
  const ref = { $ref: "types.json#/a~1b~0c" };
  const filename = await fixture(t, {
    "x-local": { type: "string" },
    "x-items": [
      { ...ref, description: "first", extra: { $ref: "#/x-local" } },
      { ...ref, description: "second", extra: { $ref: "#/x-local" } },
      ref,
    ],
  }, {
    "types.json": { "a/b~c": { description: "base", items: { $ref: "values.json#/choices/0" } } },
    "values.json": { choices: [{ type: "integer" }] },
  });
  const quality = await loadBundledSpecification(filename);
  assert.deepEqual(await loadScalar(filename), quality);
  const items = quality["x-items"];
  assert.deepEqual(items, [
    { description: "first", items: { type: "integer" }, extra: { type: "string" } },
    { description: "second", items: { type: "integer" }, extra: { type: "string" } },
    { description: "base", items: { type: "integer" } },
  ]);
  assert.notEqual(items[0].items, items[1].items);
});

test("both loaders expand local pointers and leave a cycle's closing reference intact", async t => {
  const link = { $ref: "#/x-node" };
  const filename = await fixture(t, { "x-root": link, "x-node": { child: link } });
  const quality = await loadBundledSpecification(filename);
  assert.deepEqual(await loadScalar(filename), quality);
  assert.deepEqual(quality["x-root"], { child: link });
});

test("both loaders report the original reference and file on resolution failures", async t => {
  for (const [ref, message] of [
    ["missing.json#/x", 'Unable to resolve external reference "missing.json#/x" from "types.json"'],
    ["#/missing", 'Unable to resolve pointer "#/missing" in "types.json"'],
  ]) {
    const filename = await fixture(t, { "x-item": { $ref: "types.json" } }, {
      "types.json": { nested: { $ref: ref } },
    });
    for (const load of [loadBundledSpecification, loadScalar]) {
      await assert.rejects(load(filename), { name: "Error", message });
    }
  }
});

test("only the Scalar adapter loads HTTP references", async t => {
  const url = "https://example.invalid/types.json";
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ item: { type: "integer" } }));
  const filename = await fixture(t, { "x-item": { $ref: `${url}#/item` } });
  await assert.rejects(loadBundledSpecification(filename), {
    message: `Unable to resolve external reference "${url}#/item" from "."`,
  });
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual((await loadScalar(filename))["x-item"], { type: "integer" });
  assert.deepEqual(fetch.mock.calls.map(call => call.arguments[0]), [url]);
});

test("snapshot loading uses only supplied bytes for the entrypoint and its dependencies", async t => {
  const filename = await fixture(t, { "x-item": "disk" }, { "types.json": { type: "string" } });
  const types = path.join(path.dirname(filename), "types.json");
  const snapshot = new Map([
    [filename, Buffer.from('{"x-item":{"$ref":"types.json"}}')],
    [types, Buffer.from('{"type":"integer"}')],
  ]);
  assert.deepEqual(await loadBundledSpecification(filename, { snapshot }), { "x-item": { type: "integer" } });
  snapshot.delete(types);
  await assert.rejects(loadBundledSpecification(filename, { snapshot }), {
    message: 'Unable to resolve external reference "types.json" from "."',
  });
});
