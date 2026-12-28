import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { load } from "js-yaml";
import { parsePortfolioVariables, refreshPrivateCapture, validatePublishedImage } from "../refresh-private-capture.mjs";
import { jsonBytes, sha256 } from "../private-capture-store.mjs";
import { readConfiguredCapture } from "../start-private-capture.mjs";

const jobId = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/synthetic/providers/Microsoft.App/jobs/synthetic-job";
const serviceUrl = "https://synthetic.blob.core.windows.net";
const container = "capture-private";
const revision = "a".repeat(40);
const image = `ghcr.io/synthetic/nodoc-capture@sha256:${"b".repeat(64)}`;
const context = { repository: "synthetic/nodoc", revision };
const published = (reference = image, sourceRevision = revision) => ({
  schemaVersion: 1, image: reference, sourceRevision,
  verification: { result: "success", image: reference, sourceRevision },
});
const plan = {
  schemaVersion: 2, portfolioId: "monthly", sourceRevision: revision,
  tenantId: "00000000-0000-0000-0000-000000000000", targetId: "job-local",
  entries: [{ id: "teams", specId: "teams", recipe: "tools/capture-recipes/teams-deep.json",
    recipeSha256: "c".repeat(64), timeoutSeconds: 900 }],
};
const digest = sha256(jsonBytes(plan));

function harness({ unchanged = false, states = ["Updating", "Succeeded"] } = {}) {
  const calls = [], writes = [], checks = [];
  let time = 0, patched = false;
  const job = {
    identity: { type: "UserAssigned", userAssignedIdentities: { synthetic: {} } },
    properties: {
      provisioningState: "Succeeded", environmentId: "synthetic",
      configuration: { triggerType: "Manual", replicaRetryLimit: 0, replicaTimeout: 3600,
        manualTriggerConfig: { parallelism: 1, replicaCompletionCount: 1 }, secrets: [{ name: "private-secret" }] },
      template: { containers: [{ name: "capture", image: unchanged ? image : image.replace(/b/gu, "d"),
        resources: { cpu: 2, memory: "4Gi" },
        env: [{ name: "CAPTURE_PLAN_DIGEST", value: unchanged ? digest : "d".repeat(64) },
          { name: "CAPTURE_BLOB_SERVICE_URL", value: `${serviceUrl}/` },
          { name: "CAPTURE_BLOB_CONTAINER", value: container },
          { name: "CAPTURE_PASSKEY_CREDENTIAL", secretRef: "private-secret" }] }] },
    },
  };
  const original = structuredClone(job);
  const data = new Map(unchanged ? [[`plans/${digest}.json`, jsonBytes(plan)]] : []);
  return {
    jobId, image, plan, serviceUrl, container, job, original, calls, writes, checks, data,
    now: () => time, sleep: async ms => { time += ms; },
    assertCurrentRevision: async value => { checks.push(value); },
    store: { get: async key => data.get(key) ?? null, put: async (key, bytes) => {
      writes.push(key); data.set(key, bytes);
    } },
    request: async (method, url, body) => {
      calls.push({ method, url, body });
      if (method === "patch") {
        patched = true;
        job.properties.template = structuredClone(body.properties.template);
        return { status: 202 };
      }
      if (patched) job.properties.provisioningState = states.shift() ?? "Updating";
      return { status: 200, body: structuredClone(job) };
    },
  };
}

test("refresh stages canonical portfolio before one template-only PATCH and verifies provisioning", async () => {
  const options = harness();
  const result = await refreshPrivateCapture(options);
  assert.deepEqual(result, { changed: true, planDigest: digest });
  assert.deepEqual(options.writes, [`plans/${digest}.json`]);
  assert.equal(sha256(options.data.get(options.writes[0])), digest);
  const patches = options.calls.filter(call => call.method === "patch");
  assert.equal(patches.length, 1);
  const expected = structuredClone(options.original.properties.template);
  expected.containers[0].image = image;
  expected.containers[0].env[0].value = digest;
  assert.deepEqual(patches[0].body, { properties: { template: expected } });
  assert.deepEqual(options.job.identity, options.original.identity);
  assert.deepEqual(options.job.properties.configuration, options.original.properties.configuration);
  assert.ok(options.calls.every(call => call.url === `https://management.azure.com${jobId}?api-version=2025-01-01`));
  assert.deepEqual(options.checks, [revision, revision]);
});

test("verified matching image and plan skip all writes; an absent immutable plan is repaired without redeploy", async () => {
  const options = harness({ unchanged: true });
  options.image = validatePublishedImage(published(), context);
  assert.deepEqual(await refreshPrivateCapture(options), { changed: false, planDigest: digest });
  assert.equal(options.calls.length, 1);
  assert.equal(options.writes.length, 0);
  options.data.clear();
  assert.equal((await refreshPrivateCapture(options)).changed, false);
  assert.equal(options.writes.length, 1);
  assert.ok(options.calls.every(call => call.method === "get"));
});

test("rotation discovers the job digest and still enforces the approved template and optional pin", async () => {
  const options = harness({ unchanged: true });
  assert.equal((await readConfiguredCapture(options)).planDigest, digest);
  await assert.rejects(readConfiguredCapture({ ...options, planDigest: "e".repeat(64) }), /configuration/u);
  options.job.properties.template.containers[0].env.push({ name: "CAPTURE_PLAN_DIGEST", value: digest });
  await assert.rejects(readConfiguredCapture(options), /configuration/u);
});

test("refresh blocks storage drift, unsafe bounds, mutable images and corrupt staging before PATCH", async () => {
  for (const mutate of [
    options => { options.container = "other-private"; },
    options => { options.job.properties.template.containers[0].env[1].value = "https://other.blob.core.windows.net"; },
    options => { options.job.properties.template.containers[0].env[2].secretRef = "secret"; },
    options => { options.job.properties.configuration.replicaRetryLimit = 1; },
    options => { options.job.properties.provisioningState = "Updating"; },
    options => { options.image = "ghcr.io/synthetic/nodoc-capture:latest"; },
    options => { options.data.set(`plans/${digest}.json`, Buffer.from("corrupt")); },
  ]) {
    const options = harness();
    mutate(options);
    await assert.rejects(refreshPrivateCapture(options));
    assert.equal(options.calls.filter(call => call.method !== "get").length, 0);
    assert.equal(options.writes.length, 0);
  }
});

test("staging or stale-main failure never updates the job, including main advancing after staging", async () => {
  for (const failAt of [1, 2]) {
    const options = harness();
    let checks = 0;
    options.assertCurrentRevision = async () => {
      if (++checks === failAt) throw new Error("Main advanced");
    };
    await assert.rejects(refreshPrivateCapture(options), /Main advanced/u);
    assert.ok(options.calls.every(call => call.method === "get"));
  }
  const options = harness();
  options.store.put = async () => { throw new Error("upload failed"); };
  await assert.rejects(refreshPrivateCapture(options), /upload failed/u);
  assert.ok(options.calls.every(call => call.method === "get"));
});

test("failed, uncertain and timed-out updates never retry PATCH or start captures", async () => {
  for (const states of [["Failed"], ["Updating"]]) {
    const options = harness({ states });
    await assert.rejects(refreshPrivateCapture({ ...options, timeoutMs: 1 }), /failed|timed out/u);
    assert.equal(options.calls.filter(call => call.method === "patch").length, 1);
  }
  const options = harness();
  const request = options.request;
  options.request = async (...args) => {
    if (args[0] === "patch") throw new Error("uncertain");
    return request(...args);
  };
  await assert.rejects(refreshPrivateCapture(options), /uncertain/u);
  assert.ok(options.calls.every(call => call.method === "get"));
});

test("CI and main publication share the image checks, with the pushed digest verified before upload", async () => {
  const workflow = async name => load(await readFile(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), "utf8"));
  const ci = await workflow("ci");
  const { publish } = (await workflow("publish-capture-image")).jobs;
  const script = "bash infra/azure-capture/verify-image.sh";
  const checks = job => job.steps.find(step => step.run?.includes(script));
  assert.equal(ci.permissions.contents, "read");
  assert.equal(checks(ci.jobs["capture-image"]).run, `${script} nodoc-capture:test "$GITHUB_SHA"`);
  assert.equal(publish.if, "github.ref == 'refs/heads/main'");
  const push = publish.steps.find(step => step.id === "push");
  const verify = checks(publish);
  const upload = publish.steps.find(step => step.with?.path === "capture-image.json");
  assert.ok(publish.steps.indexOf(push) < publish.steps.indexOf(verify));
  assert.ok(publish.steps.indexOf(verify) < publish.steps.indexOf(upload));
  assert.ok(push.run.includes('docker pull "$digest"'));
  assert.ok(push.run.includes('echo "image=$digest" >> "$GITHUB_OUTPUT"'));
  assert.deepEqual(verify.env, { IMAGE: "${{ steps.push.outputs.image }}" });
  assert.ok(!verify.if && !verify["continue-on-error"] && !upload.if);
  const run = verify.run.indexOf(`${script} "$IMAGE" "$GITHUB_SHA"`);
  assert.ok(run >= 0 && run < verify.run.indexOf("> capture-image.json"));
});

test("verification of one digest cannot authorize another build of the same revision", () => {
  const first = published();
  const second = published(`ghcr.io/synthetic/nodoc-capture@sha256:${"c".repeat(64)}`);
  assert.equal(validatePublishedImage(first, context), first.image);
  assert.throws(() => validatePublishedImage({ ...second, verification: first.verification }, context), /Published image/u);
  assert.equal(validatePublishedImage(second, context), second.image);
});

test("published metadata requires the current format and successful verification for checked-out main", () => {
  const { verification, ...metadata } = published();
  for (const manifest of [
    null, { image, sourceRevision: revision }, metadata,
    { ...published(), schemaVersion: "1" },
    { ...published(), schemaVersion: 2 },
    { ...published(), sourceRevision: "e".repeat(40) },
    published(image, "e".repeat(40)),
    published(image.replace("synthetic", "other")),
    published(`${image}extra`),
    published("ghcr.io/synthetic/nodoc-capture:latest"),
  ]) assert.throws(() => validatePublishedImage(manifest, context), /Published image/u);
  for (const receipt of [
    null, true, "success", [], {}, { ...verification, result: "failure" },
    { ...verification, result: true }, { ...verification, image: [image] },
    { ...verification, sourceRevision: "e".repeat(40) },
    { image, sourceRevision: revision }, { result: "success", image },
    { result: "success", sourceRevision: revision },
  ]) assert.throws(() => validatePublishedImage({ ...metadata, verification: receipt }, context), /Published image/u);
});

test("optional private portfolio bindings parse as an entry-keyed object without echoing values", () => {
  assert.deepEqual(parsePortfolioVariables(undefined), {});
  assert.deepEqual(parsePortfolioVariables(" "), {});
  assert.deepEqual(parsePortfolioVariables('{"sharepoint-admin":{"tenant":"examplefixture"}}'), { "sharepoint-admin": { tenant: "examplefixture" } });
  for (const text of ["[]", "null", '"x"']) assert.throws(() => parsePortfolioVariables(text), /keyed by portfolio entry ID/u);
  assert.throws(() => parsePortfolioVariables("{secretvalue"), error => !error.message.includes("secretvalue"));
});
