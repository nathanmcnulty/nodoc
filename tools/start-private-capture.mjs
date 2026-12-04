import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const execute = promisify(execFile);
const apiVersion = "2025-01-01";
const jobPattern = /^\/subscriptions\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/resourceGroups\/[a-zA-Z0-9_-]{1,90}\/providers\/Microsoft\.App\/jobs\/[a-z][a-z0-9-]{0,30}[a-z0-9]$/iu;
const digestPattern = /^[a-f0-9]{64}$/u;

function matchesTemplate(template, planDigest, expectedImage) {
  const containers = template?.containers;
  const variables = containers?.[0]?.env;
  const planVariables = Array.isArray(variables) ? variables.filter(variable => variable?.name === "CAPTURE_PLAN_DIGEST") : [];
  return Array.isArray(containers) && containers.length === 1 && !template.initContainers?.length
    && /^.+@sha256:[a-f0-9]{64}$/u.test(containers[0]?.image ?? "")
    && (!expectedImage || containers[0].image === expectedImage)
    && planVariables.length === 1 && planVariables[0].value === planDigest && !planVariables[0].secretRef;
}

function pollLocation(location, jobId) {
  if (typeof location !== "string" || !location.trim()) throw new Error("Missing Azure operation location.");
  const url = new URL(location, `https://management.azure.com${jobId}`);
  const subscription = jobId.split("/")[2];
  const path = url.pathname.toLowerCase();
  const prefix = `/subscriptions/${subscription.toLowerCase()}/`;
  if (url.protocol !== "https:" || url.host !== "management.azure.com" || url.username || url.password || url.hash
    || path.includes("%") || !path.startsWith(prefix)
    || !path.includes("/providers/microsoft.app/")) {
    throw new Error("Invalid Azure operation location; inspect executions privately before any retry.");
  }
  return url.href;
}

export function createAzureRequester({ token = azureToken, send = fetch } = {}) {
  return async (method, url, body) => {
    try {
      const accessToken = await token();
      const response = await send(url, {
        method: method.toUpperCase(), headers: {
          authorization: `Bearer ${accessToken}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: "error", signal: AbortSignal.timeout(60000),
      });
      if (![200, 202].includes(response.status)) throw new Error("Azure request failed");
      const declaredLength = Number(response.headers.get("content-length") || 0);
      if (declaredLength > 1024 * 1024) throw new Error("Azure response too large");
      const chunks = [];
      let length = 0;
      if (response.body) {
        for await (const chunk of response.body) {
          length += chunk.length;
          if (length > 1024 * 1024) throw new Error("Azure response too large");
          chunks.push(chunk);
        }
      }
      const text = Buffer.concat(chunks).toString("utf8");
      return { status: response.status, body: text ? JSON.parse(text) : null, location: response.headers.get("location") };
    } catch {
      // Azure errors and job templates can contain private configuration. Do not echo them to CI.
      throw new Error("Azure capture control request failed; inspect the approved Azure resource privately.");
    }
  };
}

async function azureToken() {
  const { stdout } = await execute("az", ["account", "get-access-token", "--resource", "https://management.azure.com/",
    "--query", "accessToken", "--output", "tsv", "--only-show-errors"], {
    timeout: 60000, maxBuffer: 1024 * 1024, windowsHide: true,
  });
  if (!stdout.trim()) throw new Error("Azure authentication failed");
  return stdout.trim();
}

const azure = createAzureRequester();

export async function readConfiguredCapture({ jobId, planDigest, request = azure }) {
  if (!jobPattern.test(jobId ?? "") || (planDigest !== undefined && !digestPattern.test(planDigest))) {
    throw new Error("Supply an approved job resource ID and plan SHA-256.");
  }
  const response = await request("get", `https://management.azure.com${jobId}?api-version=${apiVersion}`);
  const job = response.body;
  const config = job?.properties?.configuration, template = job?.properties?.template;
  const variables = template?.containers?.[0]?.env;
  const configuredDigest = Array.isArray(variables) ? variables.find(variable => variable?.name === "CAPTURE_PLAN_DIGEST")?.value : undefined;
  if (response.status !== 200 || config?.triggerType !== "Manual" || config.replicaRetryLimit !== 0
    || !Number.isInteger(config.replicaTimeout) || config.replicaTimeout < 1 || config.replicaTimeout > 3600
    || config.manualTriggerConfig?.parallelism !== 1 || config.manualTriggerConfig?.replicaCompletionCount !== 1
    || !digestPattern.test(configuredDigest ?? "") || !matchesTemplate(template, planDigest ?? configuredDigest)) {
    throw new Error("Job configuration does not match the approved manual capture bounds and plan.");
  }
  return { job, planDigest: configuredDigest };
}

export async function startPrivateCapture({
  jobId, planDigest, request = azure, sleep = delay, now = Date.now, timeoutMs = 65 * 60 * 1000,
}) {
  if (!jobPattern.test(jobId ?? "") || !digestPattern.test(planDigest ?? "")
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 65 * 60 * 1000) {
    throw new Error("Supply an approved job resource ID, plan SHA-256 and bounded timeout.");
  }
  const base = `https://management.azure.com${jobId}`;
  const { job } = await readConfiguredCapture({ jobId, planDigest, request });
  const template = job.properties.template;
  const deadline = now() + timeoutMs;
  // Never retry start: an uncertain response may already have launched a capture.
  let started;
  try { started = await request("post", `${base}/start?api-version=${apiVersion}`); }
  catch { throw new Error("Capture start response is uncertain; inspect executions privately before any retry."); }
  let operationLocation = started.location;
  while (started.status === 202 && now() < deadline) {
    let location;
    try { location = pollLocation(operationLocation, jobId); }
    catch { throw new Error("Capture start response is uncertain; inspect executions privately before any retry."); }
    await sleep(Math.min(5000, Math.max(0, deadline - now())));
    if (now() >= deadline) break;
    try {
      started = await request("get", location);
      operationLocation = started.location ?? operationLocation;
    }
    catch { throw new Error("Capture start response is uncertain; inspect executions privately before any retry."); }
  }
  const execution = started.body;
  if (started.status !== 200 || !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/u.test(execution?.name ?? "")) {
    throw new Error("Capture start response is uncertain; inspect executions privately before any retry.");
  }
  while (now() < deadline) {
    const result = (await request("get", `${base}/executions/${execution.name}?api-version=${apiVersion}`)).body;
    if (!matchesTemplate(result?.properties?.template, planDigest, template.containers[0].image)) {
      throw new Error("Execution template differs from the checked plan/image; it may be running. Inspect privately before any retry.");
    }
    const status = result?.properties?.status;
    if (status === "Succeeded") return { status, execution: execution.name };
    if (!["Running", "Processing", "Pending"].includes(status)) {
      // A terminal non-success is definite (the run is over), unlike the uncertain errors above.
      throw Object.assign(new Error("Capture execution did not succeed; inspect private receipts before any retry."),
        { code: "execution-failed" });
    }
    await sleep(Math.min(15000, Math.max(0, deadline - now())));
  }
  throw new Error("Capture wait timed out; the Azure execution may still be running. Inspect it before any retry.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startPrivateCapture({ jobId: process.env.CAPTURE_JOB_ID, planDigest: process.env.CAPTURE_PLAN_DIGEST })
    .then(() => console.log("Azure execution succeeded. Independent private receipt review is still required; no publication performed."))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
