import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import YAML from "yaml";

import { parseGraphContractArgs, syncGraphContracts } from "../sync-graph-contract.mjs";
import { loadGraphContractCache } from "../graph-contract-cache.mjs";

const fixtureSha = "a".repeat(40);
const sourceBody = version => `openapi: 3.0.1\ninfo: { title: ${version}, version: 1 }\npaths:\n  /users:\n    get: {}\n`;
const fixtureFetch = async url => url.includes("/commits/master")
  ? new Response(JSON.stringify({ sha: fixtureSha }), { status: 200 })
  : new Response(sourceBody(url.includes("/beta/") ? "beta" : "v1.0"), { status: 200 });

test("Graph contract sync sends an optional token only to the commit lookup", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nodoc-graph-token-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const auth = [];
  const fetchImpl = async (url, init) => { auth.push([url.includes("/commits/master"), init?.headers?.Authorization]); return fixtureFetch(url); };
  await syncGraphContracts({ outputDir: path.join(root, "with"), fetchImpl, githubToken: "test-token" });
  assert.deepEqual(auth.filter(([commit]) => commit).map(([, value]) => value), ["Bearer test-token"]);
  assert.ok(auth.filter(([commit]) => !commit).every(([, value]) => value === undefined));
  auth.length = 0;
  await syncGraphContracts({ outputDir: path.join(root, "without"), fetchImpl, githubToken: null });
  assert.ok(auth.every(([, value]) => value === undefined));
});

async function pinnedFixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "nodoc-pinned-graph-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const baseline = await syncGraphContracts({ outputDir: path.join(root, "baseline"), fetchImpl: fixtureFetch });
  const pin = { repository: baseline.repository, commitSha: baseline.commitSha, manifestDigest: baseline.manifestDigest,
    sources: Object.fromEntries(baseline.contracts.map(entry => [entry.version, { sha256: entry.sha256, operationCount: entry.operationCount }])) };
  const pinnedSpec = path.join(root, "research.yml");
  const writePin = async value => writeFile(pinnedSpec, YAML.stringify({ "x-nodoc-graph-contract": value }));
  await writePin(pin);
  return { root, baseline, pin, pinnedSpec, writePin };
}

test("Graph contract sync pins one official commit and hashes both versions", async () => {
  const outputDir = await mkdtemp(path.join(os.tmpdir(), "nodoc-graph-contract-"));
  const sha = "a".repeat(40);
  const fetchImpl = async (url) => {
    if (url.includes("/commits/master")) return new Response(JSON.stringify({ sha }), { status: 200 });
    const version = url.includes("/beta/") ? "beta" : "v1.0";
    return new Response(`openapi: 3.0.1\ninfo: { title: ${version}, version: 1 }\npaths:\n  /users:\n    get: {}\n`, { status: 200 });
  };
  try {
    const manifest = await syncGraphContracts({ outputDir, fetchImpl });
    assert.equal(manifest.commitSha, sha);
    assert.deepEqual(manifest.contracts.map((entry) => entry.version), ["v1.0", "beta"]);
    assert.ok(manifest.contracts.every((entry) => /^[a-f0-9]{64}$/u.test(entry.sha256)));
    assert.ok(manifest.contracts.every((entry) => entry.operationCount === 1));
    assert.ok(manifest.contracts.every((entry) => /^[a-f0-9]{64}$/u.test(entry.indexSha256)));
    assert.equal(JSON.parse(await readFile(path.join(outputDir, "graph-beta-operations.json"), "utf8")).operations[0].path, "/users");
    assert.equal(JSON.parse(await readFile(path.join(outputDir, "manifest.json"), "utf8")).manifestDigest, manifest.manifestDigest);
    const loaded = await loadGraphContractCache(outputDir);
    assert.equal(loaded.contractSnapshot.commitSha, sha);
    assert.equal(loaded.betaContract.operations.length, 1);
    await writeFile(path.join(outputDir, "graph-beta-operations.json"), "{}\n", "utf8");
    await assert.rejects(loadGraphContractCache(outputDir), /digest mismatch/u);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test("an explicit specification pin skips master and materializes the exact verified manifest", async t => {
  const { root, baseline, pinnedSpec } = await pinnedFixture(t);
  const calls = [];
  const outputDir = path.join(root, "pinned");
  const manifest = await syncGraphContracts({ outputDir, pinnedSpec, fetchImpl: async url => { calls.push(url); return fixtureFetch(url); } });
  assert.deepEqual(manifest, baseline);
  assert.deepEqual(calls, ["v1.0", "beta"].map(version => `https://raw.githubusercontent.com/microsoftgraph/msgraph-metadata/${fixtureSha}/openapi/${version}/openapi.yaml`));
  const verified = await loadGraphContractCache(outputDir);
  assert.equal(verified.contractSnapshot.manifestDigest, baseline.manifestDigest);
});

test("gateway failures retry only the same immutable YAML URL and preserve the verified manifest", async t => {
  const { root, baseline, pinnedSpec } = await pinnedFixture(t);
  const [stable, beta] = baseline.contracts.map(entry => entry.sourceUrl);
  const responses = [
    new Response("unavailable", { status: 503, headers: { "Retry-After": "1" } }),
    await fixtureFetch(stable),
    new Response("bad gateway", { status: 502 }),
    new Response("timeout", { status: 504 }),
    await fixtureFetch(beta),
  ];
  const calls = [], waits = [];
  const manifest = await syncGraphContracts({ outputDir: path.join(root, "retried"), pinnedSpec,
    fetchImpl: async (url, init) => {
      assert.equal(init.headers.Authorization, undefined);
      calls.push(url);
      return responses[calls.length - 1];
    },
    sleep: async ms => {
      assert.ok(responses[calls.length - 1].bodyUsed);
      waits.push(ms);
    },
  });
  assert.deepEqual(calls, [stable, stable, beta, beta, beta]);
  assert.deepEqual(waits, [1000, 500, 1000]);
  assert.deepEqual(manifest, baseline);
});

test("exhausted gateway retries release every body and report the last HTTP status", async t => {
  const { root, pinnedSpec } = await pinnedFixture(t);
  const responses = [503, 503, 504].map(status => new Response("gateway", { status }));
  const waits = [];
  let calls = 0;
  await assert.rejects(syncGraphContracts({ outputDir: path.join(root, "exhausted"), pinnedSpec,
    fetchImpl: async () => responses[calls++], sleep: async ms => waits.push(ms),
  }), { message: "Graph contract source returned HTTP 504." });
  assert.equal(calls, 3);
  assert.deepEqual(waits, [500, 1000]);
  assert.ok(responses.every(response => response.bodyUsed));
});

test("non-gateway responses and excessive Retry-After fail without waiting", async t => {
  const { root, pinnedSpec } = await pinnedFixture(t);
  for (const status of [404, 429, 500, 503]) {
    const response = new Response("error", { status, headers: { "Retry-After": status === 503 ? "3" : "1" } });
    let calls = 0;
    await assert.rejects(syncGraphContracts({ outputDir: path.join(root, String(status)), pinnedSpec,
      fetchImpl: async () => { calls++; return response; }, sleep: assert.fail,
    }), { message: `Graph contract source returned HTTP ${status}.` });
    assert.equal(calls, 1);
    assert.ok(response.bodyUsed);
  }
});

test('Retry-After "Invalid Date" fails with the original 503 without scheduling a retry', async t => {
  const { root, pinnedSpec } = await pinnedFixture(t);
  const response = new Response("unavailable", { status: 503, headers: { "Retry-After": "Invalid Date" } });
  let calls = 0;
  await assert.rejects(syncGraphContracts({ outputDir: path.join(root, "invalid-date"), pinnedSpec,
    fetchImpl: async () => { calls++; return response; }, sleep: assert.fail,
  }), { message: "Graph contract source returned HTTP 503." });
  assert.equal(calls, 1);
  assert.ok(response.bodyUsed);
});

test("Retry-After dates and seconds share a two-second wait budget per source", async t => {
  const { root, pinnedSpec } = await pinnedFixture(t);
  const now = Date.UTC(2026, 0, 1);
  t.mock.method(Date, "now", () => now);
  const headers = [new Date(now + 1000).toUTCString(), "2"];
  const waits = [];
  let calls = 0;
  await assert.rejects(syncGraphContracts({ outputDir: path.join(root, "budget"), pinnedSpec,
    fetchImpl: async () => new Response(null, { status: 503, headers: { "Retry-After": headers[calls++] } }),
    sleep: async ms => waits.push(ms),
  }), { message: "Graph contract source returned HTTP 503." });
  assert.equal(calls, 2);
  assert.deepEqual(waits, [1000]);
});

test("fetch exceptions and empty YAML fail on the first attempt", async t => {
  const { root, pinnedSpec } = await pinnedFixture(t);
  for (const [fetchSource, message] of [
    [() => { throw new Error("offline"); }, "offline"],
    [() => new Response(""), "Graph contract source has an invalid byte length."],
  ]) {
    let calls = 0;
    await assert.rejects(syncGraphContracts({ outputDir: path.join(root, "failed"), pinnedSpec,
      fetchImpl: async () => { calls++; return fetchSource(); }, sleep: assert.fail,
    }), { message });
    assert.equal(calls, 1);
  }
});

test("a 503 on commit lookup is never retried", async () => {
  let calls = 0;
  await assert.rejects(syncGraphContracts({ outputDir: "unused", githubToken: null,
    fetchImpl: async () => { calls++; return new Response(null, { status: 503 }); }, sleep: assert.fail,
  }), { message: "Graph metadata commit lookup returned HTTP 503." });
  assert.equal(calls, 1);
});

test("invalid pin metadata fails before any fetch or output materialization", async t => {
  const { root, pin, pinnedSpec, writePin } = await pinnedFixture(t);
  const cases = [
    [{ ...pin, repository: "other/repository" }, /repository is invalid/u],
    [{ ...pin, commitSha: "master" }, /exact lowercase SHA/u],
    [{ ...pin, manifestDigest: "not-a-digest" }, /manifest digest is invalid/u],
    [{ ...pin, sources: { beta: pin.sources.beta } }, /exactly beta and v1.0/u],
    [{ ...pin, sources: { ...pin.sources, beta: { ...pin.sources.beta, sha256: "invalid" } } }, /source hash or operation count is invalid/u],
    [{ ...pin, sources: { ...pin.sources, beta: { ...pin.sources.beta, operationCount: "1" } } }, /source hash or operation count is invalid/u],
  ];
  for (const [index, [invalid, expected]] of cases.entries()) {
    await writePin(invalid);
    let fetched = false;
    const outputDir = path.join(root, `invalid-${index}`);
    await assert.rejects(syncGraphContracts({ outputDir, pinnedSpec, fetchImpl: async () => { fetched = true; throw new Error("Fetch must not run."); } }), expected);
    assert.equal(fetched, false);
    await assert.rejects(readFile(path.join(outputDir, "manifest.json")), { code: "ENOENT" });
  }
});

test("pinned source bytes, operation counts and generated manifest must all match before publication", async t => {
  const { root, pin, pinnedSpec, writePin } = await pinnedFixture(t);
  const cases = [
    ["source", { ...pin, sources: { ...pin.sources, beta: { ...pin.sources.beta, sha256: "b".repeat(64) } } }, /source digest mismatch/u],
    ["count", { ...pin, sources: { ...pin.sources, beta: { ...pin.sources.beta, operationCount: 2 } } }, /operation count mismatch/u],
    ["manifest", { ...pin, manifestDigest: "b".repeat(64) }, /generated manifest digest mismatch/u],
  ];
  for (const [name, invalid, expected] of cases) {
    await writePin(invalid);
    const outputDir = path.join(root, name);
    await assert.rejects(syncGraphContracts({ outputDir, pinnedSpec, fetchImpl: fixtureFetch }), expected);
    await assert.rejects(readFile(path.join(outputDir, "graph-v1.0-openapi.yaml")), { code: "ENOENT" });
    await assert.rejects(readFile(path.join(outputDir, "manifest.json")), { code: "ENOENT" });
  }
  await writePin(pin);
  const alteredDir = path.join(root, "altered-source");
  const waits = [];
  let calls = 0;
  await assert.rejects(syncGraphContracts({ outputDir: alteredDir, pinnedSpec,
    fetchImpl: async () => ++calls === 1 ? new Response(null, { status: 503 }) : new Response(sourceBody("v1.0") + "# altered bytes\n"),
    sleep: async ms => waits.push(ms),
  }), { message: "Pinned Graph v1.0 source digest mismatch." });
  assert.equal(calls, 2);
  assert.deepEqual(waits, [500]);
  await assert.rejects(readFile(path.join(alteredDir, "manifest.json")), { code: "ENOENT" });
});

test("explicit commit mode skips lookup and rejects a conflicting specification pin", async t => {
  const { root, baseline, pinnedSpec } = await pinnedFixture(t);
  const calls = [];
  const manifest = await syncGraphContracts({ outputDir: path.join(root, "explicit"), commitSha: fixtureSha,
    fetchImpl: async url => { calls.push(url); return fixtureFetch(url); } });
  assert.deepEqual(manifest, baseline);
  assert.equal(calls.length, 2);
  assert.equal(calls.some(url => url.includes("/commits/")), false);
  await assert.rejects(syncGraphContracts({ outputDir: path.join(root, "conflict"), commitSha: "b".repeat(40), pinnedSpec, fetchImpl: fixtureFetch }), /does not match/u);
  await assert.rejects(syncGraphContracts({ outputDir: path.join(root, "branch"), commitSha: "master", fetchImpl: fixtureFetch }), /exact lowercase SHA/u);
});

test("sync CLI keeps latest mode and parses exact pin arguments without silently accepting unknown options", () => {
  assert.deepEqual(parseGraphContractArgs(["--output-dir", "cache"]), { outputDir: "cache" });
  assert.deepEqual(parseGraphContractArgs(["--pinned-spec", "research.yml", "--output-dir", "cache"]), { pinnedSpec: "research.yml", outputDir: "cache" });
  assert.deepEqual(parseGraphContractArgs(["--output-dir", "cache", "--commit", fixtureSha]), { outputDir: "cache", commitSha: fixtureSha });
  for (const args of [["--output-dir"], ["--unknown", "cache"], ["--output-dir", "cache", "constructor", "unknown"], ["--output-dir", "one", "--output-dir", "two"], ["--pinned-spec", "research.yml"]]) assert.throws(() => parseGraphContractArgs(args), /Use --output-dir/u);
});
