import assert from "node:assert/strict";
import test from "node:test";
import { createAzureRequester, startPrivateCapture } from "../start-private-capture.mjs";

const jobId = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/synthetic/providers/Microsoft.App/jobs/synthetic-job";
const planDigest = "a".repeat(64);
function job() {
  return { properties: {
    configuration: { triggerType: "Manual", replicaRetryLimit: 0, replicaTimeout: 3600,
      manualTriggerConfig: { parallelism: 1, replicaCompletionCount: 1 } },
    template: { containers: [{ image: `example.invalid/capture@sha256:${"b".repeat(64)}`,
      env: [{ name: "CAPTURE_PLAN_DIGEST", value: planDigest }] }] },
  } };
}
function harness({ configured = job(), statuses = ["Running", "Succeeded"], startError = false,
  startResponse = { status: 200, body: { name: "synthetic-execution" } },
  operationResponses = [], executionTemplate = configured.properties.template } = {}) {
  let time = 0;
  const calls = [];
  return { jobId, planDigest, now: () => time, sleep: async ms => { time += ms; }, calls,
    request: async (method, url) => {
      calls.push({ method, url });
      if (url.includes("/start?")) {
        if (startError) throw new Error("uncertain start");
        return startResponse;
      }
      if (url.includes("/operationResults/")) return operationResponses.shift();
      if (url.includes("/executions/")) return { status: 200, body: { properties: { status: statuses.shift() ?? "Running", template: executionTemplate } } };
      return { status: 200, body: configured };
    } };
}

test("manual start uses no overrides, polls bounded execution and never publishes", async () => {
  const options = harness();
  assert.deepEqual(await startPrivateCapture(options), { status: "Succeeded", execution: "synthetic-execution" });
  assert.equal(options.calls.filter(call => call.method === "post").length, 1);
  assert.ok(options.calls.every(call => call.url.startsWith(`https://management.azure.com${jobId}`)));
});

test("asynchronous accepted start polls its ARM location without issuing a second start", async () => {
  const location = `${jobId}/operationResults/synthetic?api-version=2025-01-01`;
  const options = harness({ startResponse: { status: 202, location }, operationResponses: [
    { status: 202, location: null }, { status: 200, body: { name: "synthetic-execution" } },
  ] });
  assert.equal((await startPrivateCapture(options)).status, "Succeeded");
  assert.equal(options.calls.filter(call => call.method === "post").length, 1);
  assert.equal(options.calls.filter(call => call.url.includes("/operationResults/")).length, 2);
});

test("uncertain asynchronous starts reject unsafe locations, incomplete results and timeout without retry", async () => {
  for (const location of [null, "https://example.invalid/collect", "https://management.azure.com/subscriptions/11111111-1111-1111-1111-111111111111/providers/Microsoft.App/operationResults/x"]) {
    const options = harness({ startResponse: { status: 202, location } });
    await assert.rejects(startPrivateCapture(options), /uncertain/);
    assert.equal(options.calls.filter(call => call.method === "post").length, 1);
    assert.equal(options.calls.length, 2);
  }
  const location = `${jobId}/operationResults/synthetic`;
  const incomplete = harness({ startResponse: { status: 202, location }, operationResponses: [{ status: 200, body: { status: "Succeeded" } }] });
  await assert.rejects(startPrivateCapture(incomplete), /uncertain/);
  const timeout = harness({ startResponse: { status: 202, location } });
  await assert.rejects(startPrivateCapture({ ...timeout, timeoutMs: 1 }), /uncertain/);
  assert.equal(timeout.calls.filter(call => call.method === "post").length, 1);
});

test("Azure transport preserves 202 location and suppresses response details on failure", async () => {
  const calls = [];
  const request = createAzureRequester({
    token: async () => "synthetic-token",
    send: async (url, options) => {
      calls.push({ url, options });
      return new Response(null, { status: 202, headers: { location: `${jobId}/operationResults/synthetic` } });
    },
  });
  const response = await request("post", `https://management.azure.com${jobId}/start`);
  assert.equal(response.status, 202);
  assert.match(response.location, /operationResults/);
  assert.equal(response.body, null);
  assert.equal(calls[0].options.body, undefined);
  assert.equal(calls[0].options.redirect, "error");
  const failure = createAzureRequester({ token: async () => "synthetic-token", send: async () => {
    throw new Error("private diagnostic");
  } });
  await assert.rejects(failure("get", "https://management.azure.com/"), error =>
    error.message === "Azure capture control request failed; inspect the approved Azure resource privately.");
});

test("rejects unsafe configuration and wrong plans before starting", async () => {
  for (const mutate of [
    value => { value.properties.configuration.triggerType = "Schedule"; },
    value => { value.properties.configuration.replicaRetryLimit = 1; },
    value => { value.properties.configuration.replicaTimeout = 3601; },
    value => { value.properties.configuration.manualTriggerConfig.parallelism = 2; },
    value => { value.properties.template.containers[0].image = "example.invalid/latest"; },
    value => { value.properties.template.containers[0].env[0].value = "b".repeat(64); },
    value => { value.properties.template.containers.push(value.properties.template.containers[0]); },
    value => { value.properties.template.containers[0].env.push(value.properties.template.containers[0].env[0]); },
    value => { value.properties.template.initContainers = [{ image: "synthetic" }]; },
  ]) {
    const configured = job(); mutate(configured);
    const options = harness({ configured });
    await assert.rejects(startPrivateCapture(options), /configuration/);
    assert.equal(options.calls.length, 1);
  }
  for (const patch of [{ jobId: `${jobId}/../other` }, { planDigest: "bad" }, { timeoutMs: Infinity }]) {
    const options = harness();
    await assert.rejects(startPrivateCapture({ ...options, ...patch }), /approved job/);
    assert.equal(options.calls.length, 0);
  }
});

test("Azure transport sends a template PATCH as JSON without exposing the response on error", async () => {
  const body = { properties: { template: { containers: [{ image: "synthetic" }] } } };
  const request = createAzureRequester({
    token: async () => "synthetic-token",
    send: async (_url, options) => {
      assert.equal(options.method, "PATCH");
      assert.equal(options.headers["content-type"], "application/json");
      assert.deepEqual(JSON.parse(options.body), body);
      return new Response('{"private":"not logged"}', { status: 403 });
    },
  });
  await assert.rejects(request("patch", `https://management.azure.com${jobId}`, body), error =>
    error.message === "Azure capture control request failed; inspect the approved Azure resource privately.");
});

test("failed, unknown and uncertain executions never automatically retry", async () => {
  for (const statuses of [["Failed"], ["Stopped"], ["Unknown"]]) {
    const options = harness({ statuses });
    await assert.rejects(startPrivateCapture(options), /did not succeed/);
    assert.equal(options.calls.filter(call => call.method === "post").length, 1);
  }
  const uncertain = harness({ startError: true });
  await assert.rejects(startPrivateCapture(uncertain), /start response is uncertain/);
  assert.equal(uncertain.calls.filter(call => call.method === "post").length, 1);
  const timeout = harness({ statuses: ["Running"] });
  await assert.rejects(startPrivateCapture({ ...timeout, timeoutMs: 1 }), /may still be running/);
  assert.equal(timeout.calls.filter(call => call.method === "post").length, 1);
});

test("changed or missing execution bindings cannot report success", async () => {
  for (const mutate of [
    template => { template.containers[0].env[0].value = "c".repeat(64); },
    template => { template.containers[0].image = `example.invalid/changed@sha256:${"c".repeat(64)}`; },
  ]) {
    const executionTemplate = job().properties.template;
    mutate(executionTemplate);
    const options = harness({ statuses: ["Succeeded"], executionTemplate });
    await assert.rejects(startPrivateCapture(options), /Execution template differs/);
    assert.equal(options.calls.filter(call => call.method === "post").length, 1);
  }
});
