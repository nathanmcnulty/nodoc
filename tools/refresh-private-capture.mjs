import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { buildCommittedPortfolio } from "./build-capture-portfolio.mjs";
import { validatePortfolioPlan } from "./private-capture-job.mjs";
import { jsonBytes, openPrivateBlobStore, sha256, validateStorageTarget } from "./private-capture-store.mjs";
import { createAzureRequester, readConfiguredCapture } from "./start-private-capture.mjs";

const execute = promisify(execFile);

export function validatePublishedImage(manifest, { repository, revision }) {
  const prefix = `ghcr.io/${repository.toLowerCase().split("/")[0]}/nodoc-capture@sha256:`;
  const verification = manifest?.verification;
  if (manifest?.schemaVersion !== 1 || typeof revision !== "string" || !/^[a-f0-9]{40}$/u.test(revision)
    || manifest.sourceRevision !== revision
    || typeof manifest.image !== "string" || !manifest.image.startsWith(prefix)
    || !/^[a-f0-9]{64}$/u.test(manifest.image.slice(prefix.length))
    || verification?.result !== "success" || verification.image !== manifest.image
    || verification.sourceRevision !== revision) {
    throw new Error("Published image requires successful verification for the exact digest and main revision in the approved registry.");
  }
  return manifest.image;
}

// Optional private bindings keyed by portfolio entry ID, same shape as build-capture-portfolio --variables.
export function parsePortfolioVariables(text) {
  if (text === undefined || text.trim() === "") return {};
  let value;
  try { value = JSON.parse(text); } catch { throw new Error("CAPTURE_PORTFOLIO_VARIABLES is not valid JSON."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("CAPTURE_PORTFOLIO_VARIABLES must be an object keyed by portfolio entry ID.");
  }
  return value;
}

export async function refreshPrivateCapture({
  jobId, image, plan, store, serviceUrl, container, assertCurrentRevision,
  request = createAzureRequester(), sleep = delay, now = Date.now, timeoutMs = 10 * 60 * 1000,
}) {
  validatePortfolioPlan(plan);
  if (!/^ghcr\.io\/[a-z0-9-]+\/nodoc-capture@sha256:[a-f0-9]{64}$/u.test(image ?? "")
    || typeof assertCurrentRevision !== "function"
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 10 * 60 * 1000) {
    throw new Error("Supply a pinned capture image, revision check and bounded update timeout.");
  }
  const { job, planDigest: configuredDigest } = await readConfiguredCapture({ jobId, request });
  if (job.properties.provisioningState !== "Succeeded") {
    throw new Error("Capture job is not in a succeeded provisioning state; inspect it privately.");
  }
  const template = structuredClone(job.properties.template);
  const capture = template.containers[0];
  const storageValue = name => capture.env.filter(variable => variable.name === name);
  const urls = storageValue("CAPTURE_BLOB_SERVICE_URL"), containers = storageValue("CAPTURE_BLOB_CONTAINER");
  if (urls.length !== 1 || containers.length !== 1 || urls[0].secretRef || containers[0].secretRef
    || validateStorageTarget(urls[0].value, containers[0].value) !== validateStorageTarget(serviceUrl, container)
    || containers[0].value !== container) {
    throw new Error("Staging storage differs from the capture job configuration.");
  }
  await assertCurrentRevision(plan.sourceRevision);
  const bytes = jsonBytes(plan), planDigest = sha256(bytes);
  const existing = await store.get(`plans/${planDigest}.json`, bytes.length);
  if (existing && !existing.equals(bytes)) throw new Error("Staged portfolio integrity failed.");
  if (!existing) await store.put(`plans/${planDigest}.json`, bytes);
  if (capture.image === image && configuredDigest === planDigest) return { changed: false, planDigest };

  capture.image = image;
  capture.env.find(variable => variable.name === "CAPTURE_PLAN_DIGEST").value = planDigest;
  await assertCurrentRevision(plan.sourceRevision);
  const url = `https://management.azure.com${jobId}?api-version=2025-01-01`;
  // JSON Merge Patch leaves configuration/secrets/identity untouched; arrays require the full template.
  await request("patch", url, { properties: { template } });
  const deadline = now() + timeoutMs;
  while (now() < deadline) {
    await sleep(Math.min(5000, Math.max(0, deadline - now())));
    const { job: updated, planDigest: actualDigest } = await readConfiguredCapture({ jobId, request });
    const state = updated.properties.provisioningState;
    if (["Failed", "Canceled"].includes(state)) throw new Error("Capture job update failed; inspect it privately.");
    if (state === "Succeeded" && actualDigest === planDigest && updated.properties.template.containers[0].image === image) {
      return { changed: true, planDigest };
    }
  }
  throw new Error("Capture job update timed out; inspect its configuration before retrying. No capture was started.");
}

async function main() {
  const { stdout } = await execute("git", ["rev-parse", "HEAD"]);
  const revision = stdout.trim();
  const manifest = JSON.parse(await readFile(process.env.CAPTURE_IMAGE_MANIFEST, "utf8"));
  const image = validatePublishedImage(manifest, { repository: process.env.GITHUB_REPOSITORY, revision });
  const plan = await buildCommittedPortfolio({
    revision, tenantId: process.env.AZURE_TENANT_ID,
    variablesByEntry: parsePortfolioVariables(process.env.CAPTURE_PORTFOLIO_VARIABLES),
  });
  const result = await refreshPrivateCapture({
    jobId: process.env.CAPTURE_JOB_ID, image, plan,
    serviceUrl: process.env.CAPTURE_BLOB_SERVICE_URL, container: process.env.CAPTURE_BLOB_CONTAINER,
    store: await openPrivateBlobStore({ ...process.env, CAPTURE_AUTH: "azure-cli" }),
    assertCurrentRevision: async expected => {
      const { stdout: remote } = await execute("gh", ["api", `repos/${process.env.GITHUB_REPOSITORY}/git/ref/heads/main`, "--jq", ".object.sha"],
        { timeout: 60000, maxBuffer: 1024 * 1024, windowsHide: true });
      if (remote.trim() !== expected) throw new Error("Main advanced; publish its image before refreshing. No rollback applied.");
    },
  });
  console.log(result.changed ? "Capture image and portfolio updated. No capture started." : "Capture image and portfolio unchanged; no update needed.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    // Child-process, JSON and Azure errors may contain private configuration.
    console.error("Private capture refresh failed. Inspect the approved job, staged plan and publish run privately; no capture was started.");
    process.exitCode = 1;
  });
}
