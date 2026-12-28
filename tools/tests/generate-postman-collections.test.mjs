import assert from "node:assert/strict";
import { closeSync, existsSync, mkdtempSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  assertCollectionParity,
  getMediaTypeExample,
  parseCollectionOptions,
  runPostmanTool,
  stabilizeCollection,
} from "../generate-postman-collections.mjs";

test("Postman tools preserve literal Windows metacharacters and all temporary path arguments", t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "nodoc-postman spaces &^%PATH%! (test)-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = path.join(root, "CLI spaces &^%PATH%!.mjs");
  writeFileSync(script, "import { writeSync } from 'node:fs'; writeSync(1, JSON.stringify(process.argv.slice(2)));\n");
  const bundled = path.join(root, "m365-admin.collection.bundled.json");
  const checked = path.join(root, "m365-admin.collection.json");
  const generated = path.join(root, "repository & (copy)", "postman", "collections", "m365-admin.collection.json");
  const bundleArgs = ["bundle", "specification/openapi.yml", "--ext", "json", "-o", bundled];
  assert.deepEqual(JSON.parse(runPostmanTool(script, bundleArgs, { cwd: root, stdio: ["ignore", "pipe", "pipe"] }).stdout.toString()), bundleArgs);
  for (const output of [checked, generated]) {
    const args = ["-s", bundled, "-o", output, "-c", "postman_to_openapi.json", "spaces here", "%PATH%", "!PATH!", "^", "&", "|", ">", "<", '(parentheses)', 'embedded"quote', "trailing\\", "& echo injected > injected.txt"];
    const result = runPostmanTool(script, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    assert.deepEqual(JSON.parse(result.stdout.toString()), args);
  }
  assert.equal(existsSync(path.join(root, "injected.txt")), false);
});

test("Postman check mode uses real pinned CLIs under a Windows TEMP path with spaces and metacharacters", { timeout: 120000 }, t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "nodoc-postman TEMP &^%PATH%! (test)-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const temporary = path.join(root, "temporary &^%PATH%! (files)");
  mkdirSync(temporary);
  const repository = path.resolve(import.meta.dirname, "../..");
  const collection = path.join(repository, "postman/collections/m365-admin.collection.json");
  const before = readFileSync(collection);
  const log = path.join(root, "check.log");
  const stdout = openSync(log, "w");
  const result = spawnSync(process.execPath, [path.join(repository, "tools/generate-postman-collections.mjs"), "--check", "M365 Admin"], {
    cwd: root, encoding: "utf8", timeout: 110000, stdio: ["ignore", stdout, "pipe"],
    env: { ...process.env, TEMP: temporary, TMP: temporary, TMPDIR: temporary, COMSPEC: path.join(root, "no-shell.exe"), npm_execpath: path.join(root, "no-npm-cli.js") },
    shell: false,
  });
  closeSync(stdout);
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.match(readFileSync(log, "utf8"), /Verified M365 Admin collection parity/u);
  assert.deepEqual(readFileSync(collection), before);
  assert.equal(existsSync(path.join(temporary, "injected.txt")), false);
});

test("Postman check mode selects all collections or the exact requested subset", () => {
  const all = parseCollectionOptions(["--check"]);
  assert.equal(all.check, true);
  assert.equal(all.definitions.length, 22);
  assert.deepEqual(parseCollectionOptions(["--check", "Teams"]).definitions.map(({ name }) => name), ["Teams"]);
  assert.deepEqual(parseCollectionOptions(["--check"], "Teams,Exchange").definitions.map(({ name }) => name), ["Exchange", "Teams"]);
  assert.equal(parseCollectionOptions(["Teams"]).check, false);
});

test("Windows Git checkout preserves canonical collection bytes with autocrlf enabled", () => {
  const cwd = path.resolve(import.meta.dirname, "../..");
  const collection = "postman/collections/m365-admin.collection.json";
  const original = spawnSync("git", ["show", `HEAD:${collection}`], {cwd, maxBuffer: 20 * 1024 * 1024});
  const checkout = spawnSync("git", ["-c", "core.autocrlf=true", "cat-file", "--filters", `--path=${collection}`, `HEAD:${collection}`], {cwd, maxBuffer: 20 * 1024 * 1024});
  assert.equal(original.status, 0);
  assert.equal(checkout.status, 0);
  assert.deepEqual(checkout.stdout, original.stdout);
});

test("Postman selection rejects any unknown selector instead of silently checking a subset", () => {
  assert.throws(() => parseCollectionOptions(["Teams", "typo"]), /No collections matched: typo/u);
  assert.throws(() => parseCollectionOptions(["--check", "--unknown"]), /Unknown options/u);
});

test("Postman parity requires exact bytes and detects missing or changed collections", () => {
  const committed = Buffer.from('{"item":[]}\n');
  assert.equal(assertCollectionParity(committed, Buffer.from(committed)), true);
  assert.throws(() => assertCollectionParity(committed, Buffer.from('{"item":[{}]}\n'), "Teams"), /Teams differs/u);
  assert.throws(() => assertCollectionParity(committed, Buffer.from('{"item":[]}\r\n')), /differs/u);
  assert.throws(() => assertCollectionParity(null, committed), /differs/u);
  assert.equal(committed.toString(), '{"item":[]}\n');
});

test("selects inline named media-type examples before schema fallback", () => {
  assert.equal(getMediaTypeExample({
    examples: {
      external: { externalValue: "https://example.invalid/example.json" },
      observed: { value: false },
    },
    schema: { example: "fallback" },
  }), false);

  assert.deepEqual(getMediaTypeExample({
    examples: { observedEmpty: { value: [] } },
    schema: { example: ["fallback"] },
  }), []);

  assert.equal(getMediaTypeExample({
    examples: { observedNull: { value: null } },
    schema: { example: "fallback" },
  }), null);
});

test("preserves single media-type example priority and ignores externalValue", () => {
  assert.equal(getMediaTypeExample({
    example: "single",
    examples: { named: { value: "named" } },
    schema: { example: "schema" },
  }), "single");

  assert.equal(getMediaTypeExample({
    examples: { external: { externalValue: "https://example.invalid/example.json" } },
    schema: { example: "schema" },
  }), "schema");
});

function responseFixture(t, name = "Observed JSON response.") {
  const root = mkdtempSync(path.join(os.tmpdir(), "nodoc-postman-example-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const spec = path.join(root, "spec.json");
  const output = path.join(root, "collection.json");
  return (media, previous = null, id = "generated") => {
    const response = { description: name, content: { "application/json": media } };
    writeFileSync(spec, JSON.stringify({ paths: { "/things": { get: { responses: { 200: response } } } } }));
    const request = { method: "GET", url: { path: ["things"] } };
    const generated = { name, id, code: 200, originalRequest: request, body: "converter" };
    writeFileSync(output, JSON.stringify({ info: {}, item: [{ request, response: [generated] }] }));
    stabilizeCollection(spec, output, previous);
    return JSON.parse(readFileSync(output, "utf8"));
  };
}

test("synthetic examples retain legacy and qualified response IDs and switch back without a stale label", t => {
  const generate = responseFixture(t);
  const legacy = generate({ example: true }, null, "stable");
  const media = { examples: { illustrated: { summary: "Synthetic values illustrating a response shape", value: false } } };
  const labeled = generate(media, legacy);
  const [response] = labeled.item[0].response;
  assert.equal(response.id, "stable");
  assert.equal(response.body, "false");
  assert.match(response.name, /^Synthetic example\b/u);
  assert.doesNotMatch(response.name, /observed|captured/iu);
  assert.deepEqual(generate(media, labeled), labeled);
  const removed = generate({}, labeled);
  assert.deepEqual(removed, generate({}, null, "stable"));
  assert.equal(removed.item[0].response[0].body, "converter");
  assert.equal(removed.item[0].response[0].name, "Observed JSON response.");
  assert.deepEqual(generate({ ...media, example: true }, labeled), legacy);
});

test("only the selected inline example determines the synthetic label", t => {
  const generate = responseFixture(t, "List results");
  const external = { summary: "Synthetic values", externalValue: "https://example.invalid/sample" };
  const syntheticRefresh = { value: null };
  const labeled = generate({ examples: { external, syntheticRefresh } });
  const [response] = labeled.item[0].response;
  assert.equal(response.name, "Synthetic example — List results");
  assert.equal(response.body, "null");
  assert.deepEqual(responseFixture(t, response.name)({ examples: { syntheticRefresh } }, labeled), labeled);
  const first = generate({ examples: { external, regular: { value: true }, syntheticRefresh } }, labeled);
  assert.equal(first.item[0].response[0].name, "List results");
  assert.equal(first.item[0].response[0].body, "true");
  const fallback = generate({ examples: { external }, schema: { example: [] } }, labeled);
  assert.equal(fallback.item[0].response[0].name, "List results");
  assert.equal(fallback.item[0].response[0].body, "[]");
});

test("ambiguous legacy and synthetic response names cannot silently reuse an ID", t => {
  const generate = responseFixture(t, "200 captured response");
  const legacy = generate({ example: true }, null, "legacy");
  const media = { examples: { syntheticRefresh: { value: true } } };
  const labeled = generate(media);
  assert.doesNotMatch(labeled.item[0].response[0].name, /captured/iu);
  legacy.item[0].response.push(labeled.item[0].response[0]);
  assert.throws(() => generate(media, legacy), /Ambiguous Postman response/u);
  legacy.item[0].response[1].name = legacy.item[0].response[0].name;
  assert.throws(() => generate(media, legacy), /Ambiguous Postman response/u);
});

test("clean and seeded conversions agree after authored request, query and response changes", t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "nodoc-postman-convert-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const spec = path.join(root, "spec.json");
  const output = path.join(root, "collection.json");
  const schema = { type: "object", properties: {
    id: { type: "string", format: "uuid" },
    when: { type: "string", format: "date-time" },
    count: { type: "integer" },
  } };
  function convert(value, prior) {
    const response = value === "old" ? { schema, example: { old: true } } : { schema };
    const request = value ? { schema, example: { value } } : { schema };
    const parameter = { name: "page", in: "query", schema: { type: "integer" } };
    if (value) {
      parameter.schema.example = 99;
      parameter.examples = { current: { value: value === "old" ? 12 : 0 } };
    }
    const operation = {
      parameters: [parameter],
      requestBody: { content: { "application/json": request } },
      responses: {
        200: { description: "OK", content: { "application/json": response } },
        204: { description: "Empty" },
      },
    };
    writeFileSync(spec, JSON.stringify({
      openapi: "3.0.3", info: { title: "Fixture", version: "1" },
      servers: [{ url: "https://{region}.example.invalid", variables: { region: { default: value || "current" } } }],
      paths: { "/items": { parameters: [{ in: "query", name: "page", schema: { type: "integer" }, example: 88 }], post: operation } },
    }));
    runPostmanTool(path.resolve(import.meta.dirname, "../convert-postman.cjs"), [
      "-s", spec, "-o", output, "-p", "-c", "postman_to_openapi.json",
    ], { stdio: "ignore" });
    stabilizeCollection(spec, output, prior);
    return JSON.parse(readFileSync(output));
  }
  const item = collection => collection.item[0].item[0];
  const withoutIds = collection => {
    const copy = structuredClone(collection);
    delete copy.info._postman_id;
    delete item(copy).id;
    for (const response of item(copy).response) delete response.id;
    return copy;
  };
  const old = convert("old");
  const before = item(old);
  assert.deepEqual(JSON.parse(before.response[0].body), { old: true });
  assert.equal(before.request.url.query[0].value, "12");
  before.response[1].body = "obsolete";
  before.request.header[0].value = "text/obsolete";
  const changed = convert("new", old);
  const after = item(changed);
  assert.equal(changed.info._postman_id, old.info._postman_id);
  assert.equal(after.id, before.id);
  assert.deepEqual(after.response.map(r => r.id), before.response.map(r => r.id));
  assert.equal(changed.variable.find(v => v.key === "region").value, "new");
  for (const request of [after.request, ...after.response.map(r => r.originalRequest)]) {
    assert.deepEqual(JSON.parse(request.body.raw), { value: "new" });
    assert.equal(request.url.query[0].value, "0");
  }
  assert.equal(JSON.parse(after.response[0].body).when, "2000-01-01T00:00:00.000Z");
  assert.equal(Object.hasOwn(after.response[1], "body"), false);
  assert.deepEqual(withoutIds(changed), withoutIds(convert("new")));
  const clean = convert();
  assert.notEqual(item(clean).request.url.query[0].value, "88");
  assert.deepEqual(withoutIds(clean), withoutIds(convert()));
  assert.deepEqual(withoutIds(clean), withoutIds(convert(undefined, changed)));
  assert.deepEqual(convert(undefined, clean), clean);
});

test("multipart migration keeps files and safe flags while respecting authored fields", t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "nodoc-postman-form-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const spec = path.join(root, "spec.json");
  const output = path.join(root, "collection.json");
  const properties = {
    file: { type: "string", format: "binary" },
    hasParameters: { type: "boolean" },
    overrideIfExists: { type: "boolean" },
  };
  const media = { schema: { type: "object", properties } };
  const requestBody = { content: { "multipart/form-data": media } };
  const request = { method: "POST", url: { path: ["upload"] }, body: { mode: "formdata", formdata: [
    { key: "file", type: "file" },
    { key: "hasParameters", type: "text", value: "true" },
    { key: "overrideIfExists", type: "text", value: "true" },
    { key: "description", type: "text", value: "current" },
  ] } };
  function generate(seed) {
    writeFileSync(spec, JSON.stringify({ paths: { "/upload": { post: { requestBody } } } }));
    writeFileSync(output, JSON.stringify({
      info: {}, item: [{ request, response: [{ code: 200, originalRequest: request }] }],
    }));
    stabilizeCollection(spec, output, seed);
    const result = JSON.parse(readFileSync(output));
    const [item] = result.item;
    assert.deepEqual(item.response[0].originalRequest.body, item.request.body);
    assert.deepEqual(item.request.body.formdata[0], { key: "file", type: "file" });
    return result;
  }
  const fields = c => c.item[0].request.body.formdata;
  const legacy = generate();
  assert.deepEqual(fields(legacy).map(f => f.value), [undefined, "false", "false", "current"]);
  fields(legacy)[3].value = "obsolete";

  const override = req => req.body.formdata.find(field => field.key === "overrideIfExists").value;
  for (const [constraints, expected] of [
    [{ enum: [true, false] }, "false"],
    [{ enum: [false, true] }, "false"],
    [{ enum: [true] }, "true"],
    [{ enum: [false] }, "false"],
    [{ const: true }, "true"],
    [{ const: false }, "false"],
    [{ enum: [false, true], default: true }, "true"],
    [{ enum: [true, false], default: false }, "false"],
    [{ enum: [false, true], default: false, example: true }, "true"],
    [{ enum: [true, false], default: true, example: false }, "false"],
  ]) {
    properties.overrideIfExists = { type: "boolean", ...constraints };
    const [item] = generate(legacy).item;
    assert.deepEqual({
      request: override(item.request),
      originalRequest: override(item.response[0].originalRequest),
    }, { request: expected, originalRequest: expected }, JSON.stringify(constraints));
  }

  properties.hasParameters.example = true;
  properties.overrideIfExists = { type: "boolean", enum: [false, true], default: true, example: true };
  assert.deepEqual(fields(generate(legacy)).map(f => f.value), [undefined, "true", "true", "current"]);
  media.example = { overrideIfExists: false, description: "authored" };
  assert.deepEqual(fields(generate(legacy)).map(f => f.value), [undefined, "true", "false", "authored"]);
});

test("raw requests and responses use the matching current media and local examples", t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "nodoc-postman-media-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const spec = path.join(root, "spec.json");
  const output = path.join(root, "collection.json");
  const json = { examples: { named: { $ref: "#/components/examples/current" } }, schema: { example: "fallback" } };
  const content = { "application/example+json": json, "text/plain": { example: "plain" } };
  const responses = { "2XX": { $ref: "#/components/responses/result" }, 204: { description: "Empty" } };
  writeFileSync(spec, JSON.stringify({
    paths: { "/items": { post: { requestBody: { content }, responses } } },
    components: { examples: { current: { value: false } }, responses: { result: { content } } },
  }));
  const headers = value => [{ key: "Content-Type", value }];
  const request = { method: "POST", url: { path: ["items"] }, header: headers("Application/Example+JSON; charset=utf-8"), body: { mode: "raw", raw: "generated" } };
  const response = [
    { code: 200, originalRequest: request, header: headers("text/plain") },
    { code: 201, header: request.header },
    { code: 202, header: headers("text/html"), body: "converter" },
    { code: 204, body: "converter" },
  ];
  writeFileSync(output, JSON.stringify({ info: {}, item: [{ request, response }] }));
  stabilizeCollection(spec, output, null);
  const [item] = JSON.parse(readFileSync(output)).item;
  assert.equal(item.request.body.raw, "false");
  assert.equal(item.response[0].originalRequest.body.raw, "false");
  assert.deepEqual(item.response.map(r => r.body), ["plain", "false", "converter", undefined]);
});

test("pins the external Postman generation tools to exact versions", () => {
  const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  const lock = JSON.parse(readFileSync(new URL("../../package-lock.json", import.meta.url), "utf8"));
  for (const [name, version] of [["@redocly/cli", "2.46.0"], ["openapi-to-postmanv2", "6.0.0"]]) {
    assert.equal(manifest.devDependencies[name], version);
    assert.equal(lock.packages[""].devDependencies[name], version);
    assert.equal(lock.packages[`node_modules/${name}`].version, version);
  }
});
