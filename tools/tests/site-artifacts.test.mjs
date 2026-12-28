import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { checkoutRevision } from "../../plugins/nodoc-site-artifacts/revision.js";
import { buildSpecInventory } from "../spec-quality-lib.mjs";
import {
  assertOperationIndexShape,
  assertReleaseManifest,
  buildLlmsText,
  buildOperationIndex,
  buildOperationIndexForSpecification,
  buildReleaseManifest,
  buildSiteArtifacts,
  loadOperationIndex,
  loadSiteSpecifications,
  operationFields,
  operationIndexPath,
  serializeOperationIndex,
  serializeReleaseManifest,
  sha256,
  toSingleDocumentAnchor,
} from "../site-artifacts.mjs";

const syntheticRelease = {
  definitions: [{
    spec: "specifications/nodoc-synthetic/specification/openapi.yml",
    output: "postman/collections/synthetic.collection.json",
  }],
  readCollection: () => Buffer.from("{}\n"),
};

const syntheticSpecification = {
  openapi: "3.0.1",
  info: { title: "Synthetic Portal", version: "1.0", "x-nodoc-category": "Testing" },
  tags: [{ name: "Users" }, { name: "Admin Tools" }, { name: "Ungrouped" }],
  "x-tagGroups": [{ name: "Directory", tags: ["Users", "Admin Tools"] }],
  paths: {
    "/api/users": {
      get: {
        summary: "List users",
        operationId: "listUsers",
        tags: ["Users", "Admin Tools"],
        responses: { 200: { description: "OK", content: { "application/json": { schema: { type: "array", items: { type: "string" } }, example: ["a"] } } } },
      },
    },
    "/api/users/{id} name": {
      delete: { summary: "Delete a user", tags: ["Admin Tools"], deprecated: true, responses: { 204: { description: "Deleted" } } },
    },
    "/api/hidden": {
      post: { summary: "Hidden", tags: ["Users"], "x-internal": true, responses: { 200: { description: "OK" } } },
    },
    "/api/untagged": {
      get: { summary: "Untagged", responses: { 200: { description: "OK" } } },
    },
    "/api/double//slash": {
      get: { summary: "Double slash", tags: ["Users"], responses: { 200: { description: "OK" } } },
    },
  },
};

test("single-document anchors match Scalar hash routing and reject ids that cannot round-trip", () => {
  assert.equal(toSingleDocumentAnchor("nodoc/tag/users/GET/api/users"), "tag/users/GET/api/users");
  assert.equal(toSingleDocumentAnchor("nodoc/tag/users/GET/api/{id} name"), "tag/users/GET/api/{id}%20name");
  assert.equal(toSingleDocumentAnchor("nodoc/tag/users/GET/api/double//slash"), null);
  assert.equal(toSingleDocumentAnchor("nodoc/tag/users/GET/api/file.body.json"), null);
  assert.equal(toSingleDocumentAnchor("nodoc/tag/users/GET/api/%7Bid%7D"), null);
  assert.equal(toSingleDocumentAnchor("other/tag/users/GET/api/users"), null);
  assert.equal(toSingleDocumentAnchor(undefined), null);
});

test("operation entries use the first navigable tag, keep hidden operations unanchored, and never mutate the source", async () => {
  const before = JSON.stringify(syntheticSpecification);
  const operations = await buildOperationIndexForSpecification({ specId: "synthetic", specification: syntheticSpecification });
  assert.equal(JSON.stringify(syntheticSpecification), before);
  const byKey = new Map(operations.map(operation => [`${operation.method} ${operation.path}`, operation]));

  const listUsers = byKey.get("GET /api/users");
  assert.equal(listUsers.anchor, "tag/users/GET/api/users");
  assert.deepEqual(listUsers.tags, ["Users", "Admin Tools"]);
  assert.equal(listUsers.schemaGap, false);
  assert.equal(listUsers.exampleGap, false);

  const deleteUser = byKey.get("DELETE /api/users/{id} name");
  assert.equal(deleteUser.anchor, "tag/admin-tools/DELETE/api/users/{id}%20name");
  assert.equal(deleteUser.deprecated, true);
  assert.equal(deleteUser.operationId, null);

  assert.equal(byKey.get("POST /api/hidden").anchor, null);
  assert.equal(byKey.get("GET /api/untagged").anchor, "GET/api/untagged");
  assert.equal(byKey.get("GET /api/double//slash").anchor, null);
  // Undocumented response bodies remain gaps; absence is never treated as complete.
  assert.equal(byKey.get("GET /api/untagged").schemaGap, true);

  for (const operation of operations) assert.deepEqual(Object.keys(operation), [...operationFields]);
});

test("the committed operation index is current, allowlisted, and consistent with the specification inventory", async () => {
  const [committedText, inventory] = await Promise.all([readFile(operationIndexPath, "utf8"), buildSpecInventory()]);
  assert.ok(inventory.every(entry => !Object.hasOwn(entry, "specification")));
  const committed = JSON.parse(committedText);
  assertOperationIndexShape(committed);
  assert.deepEqual(committed.specs.map(spec => spec.specId), inventory.map(spec => spec.specId));
  for (const spec of inventory) {
    assert.equal(committed.specs.find(entry => entry.specId === spec.specId).operationCount, spec.operationCount, spec.specId);
  }
  const anchored = committed.operations.filter(operation => operation.anchor);
  assert.ok(anchored.length / committed.operations.length > 0.99, "nearly every operation should deep-link into the reference");
  for (const operation of anchored) {
    assert.equal(toSingleDocumentAnchor(`nodoc/${decodeURIComponent(operation.anchor)}`), operation.anchor);
  }
  const teams = committed.operations.filter(operation => operation.specId === "teams" && operation.anchor);
  assert.ok(teams.length > 0 && teams.every(operation => operation.anchor.startsWith("tag/")), "x-tagGroups specs link through their tags");
});

test("indexing one bundle at a time matches the site publisher and the committed bytes", async () => {
  const generated = serializeOperationIndex(await loadOperationIndex());
  assert.equal(generated, await readFile(operationIndexPath, "utf8"));
  const specifications = await loadSiteSpecifications();
  assert.equal(serializeOperationIndex(await buildOperationIndex(specifications)), generated);
});

test("site artifacts publish digests that match the served bytes and stay deterministic", async () => {
  const specifications = [{ specId: "synthetic", title: "Synthetic Portal", specification: syntheticSpecification }];
  const operationIndex = await buildOperationIndex(specifications);
  assertOperationIndexShape(operationIndex);
  const first = buildSiteArtifacts({ ...syntheticRelease, specifications, operationIndex, siteUrl: "https://example.test/", baseUrl: "/" });
  const second = buildSiteArtifacts({ ...syntheticRelease, specifications, operationIndex: await buildOperationIndex(specifications), siteUrl: "https://example.test/", baseUrl: "/" });
  assert.deepEqual([...first.files], [...second.files]);
  assert.equal(serializeOperationIndex(operationIndex), serializeOperationIndex(JSON.parse(serializeOperationIndex(operationIndex))));

  const [entry] = first.catalog.specifications;
  assert.equal(entry.page, "https://example.test/synthetic-portal");
  assert.equal(entry.openapi, "https://example.test/openapi/synthetic.json");
  const served = first.files.get("openapi/synthetic.json");
  assert.equal(entry.sha256, sha256(served));
  assert.equal(entry.bytes, Buffer.byteLength(served));
  assert.deepEqual(JSON.parse(served), syntheticSpecification);

  const operations = JSON.parse(first.files.get("operations.json"));
  const hidden = operations.operations.find(operation => operation.path === "/api/hidden");
  assert.equal(hidden.href, "https://example.test/synthetic-portal");
  const listUsers = operations.operations.find(operation => operation.path === "/api/users");
  assert.equal(listUsers.href, "https://example.test/synthetic-portal#tag/users/GET/api/users");

  const llms = buildLlmsText({ catalog: first.catalog, operationCount: operationIndex.operations.length, siteUrl: "https://example.test" });
  assert.match(llms, /^# nodoc\n\n> /u);
  assert.match(llms, /\[Synthetic Portal\]\(https:\/\/example\.test\/synthetic-portal\): 5 operations\./u);
  assert.match(llms, /not supported by Microsoft/u);
});

test("operation index rejects fields outside the public allowlist", () => {
  const index = {
    schemaVersion: 1,
    specs: [{ specId: "a", title: "A", category: null, route: "/a", version: "1", openapiVersion: "3.0.1", operationCount: 1 }],
    operations: [{ specId: "a", method: "GET", path: "/x", operationId: null, summary: null, tags: [], deprecated: false, schemaGap: true, exampleGap: true, anchor: null, tenantId: "t" }],
  };
  assert.throws(() => assertOperationIndexShape(index), /Unexpected operation fields/u);
  delete index.operations[0].tenantId;
  assert.equal(assertOperationIndexShape(index), true);
  index.specs[0].operationCount = 2;
  assert.throws(() => assertOperationIndexShape(index), /count mismatch/u);
});

test("only a clean checkout supplies a revision, including detached CI checkouts", async t => {
  const directory = await mkdtemp(path.join(tmpdir(), "nodoc-revision-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const hash = "a".repeat(40);
  const status = `# branch.oid ${hash}\n# branch.head (detached)\n`;
  const clean = () => status;
  // Archives must not inherit the enclosing repository's HEAD or CI variables.
  assert.equal(checkoutRevision(directory, clean), null);
  await mkdir(path.join(directory, ".git"));
  assert.equal(checkoutRevision(directory, clean), hash);
  for (const change of ["1 .M tracked", "1 M. staged", "? untracked"]) {
    assert.equal(checkoutRevision(directory, () => status + change), null);
  }
  assert.equal(checkoutRevision(directory, () => "# branch.oid main\n"), null);
  assert.equal(checkoutRevision(directory, () => { throw new Error("no git"); }), null);
});

test("a saved release still selects A's exact bytes after main advances to B", async () => {
  const a = "a".repeat(40);
  const b = "b".repeat(40);
  const revisions = new Map();
  const [{ output, spec }] = syntheticRelease.definitions;
  async function publish(revision, version) {
    const files = new Map([[output, Buffer.from(`{"name":"π ${version}"}\r\n`)], [spec, Buffer.from(version)]]);
    revisions.set(revision, files);
    revisions.set("main", files);
    const specification = structuredClone(syntheticSpecification);
    specification.info.version = version;
    const specifications = [{ specId: "synthetic", title: "Synthetic Portal", specification }];
    const built = buildSiteArtifacts({
      specifications, operationIndex: await buildOperationIndex(specifications), revision,
      definitions: syntheticRelease.definitions, readCollection: file => files.get(file),
    });
    const manifest = JSON.parse(built.files.get("openapi/release.json"));
    assert.equal(manifest.revision, revision);
    const entry = manifest.specifications.synthetic;
    const bundle = Buffer.from(built.files.get("openapi/synthetic.json"));
    assert.deepEqual(entry.bundle, { url: built.catalog.specifications[0].openapi, bytes: bundle.length, sha256: sha256(bundle) });
    return entry;
  }
  const first = await publish(a, "A");
  const second = await publish(b, "B");
  function readRaw(url) {
    const [, owner, repo, ref, ...parts] = new URL(url).pathname.split("/");
    assert.equal(`${owner}/${repo}`, "nathanmcnulty/nodoc");
    return revisions.get(ref).get(parts.join("/"));
  }
  assert.equal(first.source.url, `https://github.com/nathanmcnulty/nodoc/tree/${a}/specifications/nodoc-synthetic/specification`);
  assert.equal(readRaw(first.source.download).toString(), "A");
  assert.equal(first.collection.url, `https://raw.githubusercontent.com/nathanmcnulty/nodoc/${a}/${output}`);
  const bytes = readRaw(first.collection.url);
  assert.equal(bytes.toString(), '{"name":"π A"}\r\n');
  assert.equal(bytes.length, first.collection.bytes);
  assert.equal(sha256(bytes), first.collection.sha256);
  assert.notEqual(first.collection.sha256, second.collection.sha256);
  assert.notEqual(first.bundle.sha256, second.bundle.sha256);
  assert.equal(first.bundle.url, second.bundle.url);
  assert.equal(readRaw(first.collection.url.replace(a, "main")), revisions.get(b).get(output));
});

test("release joins require one distinct collection and catalog row per ID", () => {
  const entry = { specId: "synthetic", openapi: "https://example.test/openapi/synthetic.json", bytes: 3, sha256: sha256("{}\n") };
  const [definition] = syntheticRelease.definitions;
  const build = (specifications, overrides = {}) => buildReleaseManifest({
    ...syntheticRelease, catalog: { specifications }, ...overrides,
  });
  const fallback = build([entry]);
  assert.equal(fallback.revision, null);
  assert.match(fallback.specifications.synthetic.collection.url, /\/main\//u);
  assert.match(fallback.specifications.synthetic.source.url, /\/tree\/main\//u);
  assert.throws(() => build([]), /Missing catalog/u);
  assert.throws(() => build([entry, entry]), /Duplicate catalog/u);
  assert.throws(() => build([entry], { definitions: [] }), /Missing collection/u);
  assert.throws(() => build([entry], { revision: "main" }), /Invalid release revision/u);
  assert.throws(() => build([entry], { definitions: [definition, definition] }), /Duplicate collection/u);
  const wrong = { ...definition, spec: definition.spec.replace("synthetic", "other") };
  assert.throws(() => build([entry], { definitions: [wrong] }), /Missing collection/u);
  assert.throws(() => build([entry], { definitions: [definition, wrong] }), /Duplicate collection/u);
});

test("release validation rejects missing, duplicate and mismatched published entries", () => {
  const catalog = { specifications: [{
    specId: "synthetic", openapi: "https://example.test/openapi/synthetic.json", bytes: 3, sha256: sha256("{}\n"),
  }] };
  const expected = buildReleaseManifest({ ...syntheticRelease, catalog, revision: "a".repeat(40) });
  const text = serializeReleaseManifest(expected);
  assertReleaseManifest(text, expected);
  assert.throws(() => assertReleaseManifest(null, expected), /Missing release manifest/u);
  for (const changed of [
    text.replace('"synthetic":', '"synthetic": {}, "synthetic":'),
    text.replace('"synthetic":', '"other":'),
    text.replaceAll("a".repeat(40), "b".repeat(40)),
    text.replace("/tree/", "/blob/"),
    text.replace("synthetic.collection.json", "other.collection.json"),
    text.replaceAll(sha256("{}\n"), sha256("[]\n")),
    text.replaceAll('"bytes": 3', '"bytes": 4'),
  ]) assert.throws(() => assertReleaseManifest(changed, expected), /manifest mismatch/u);
});
