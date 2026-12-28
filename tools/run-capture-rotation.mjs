import { execFile } from "node:child_process";
import { appendFile } from "node:fs/promises";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { readConfiguredCapture, startPrivateCapture } from "./start-private-capture.mjs";
import { capturePeriod, portfolioStatus, validatePortfolioPlan } from "./private-capture-job.mjs";
import { openPrivateBlobStore, sha256 } from "./private-capture-store.mjs";

const execute = promisify(execFile);
const digestPattern = /^[a-f0-9]{64}$/u;
const perEntryBudgetMs = 66 * 60 * 1000;

function pendingStatus(eventName, period, nowMs) {
  if (eventName !== "schedule") return "manual";
  // private-capture.yml runs at 09:17 UTC on days 1–3. A delayed run can finish in a later month.
  return nowMs >= Date.parse(`${period}-03T09:17:00Z`) ? "incomplete" : "deferred";
}

// Runs portfolio entries one execution at a time until this month's portfolio is fully claimed or the
// budget is spent. The job selects the entry itself; the runner only checks that each execution claimed it.
export async function runCaptureRotation({
  jobId, planDigest, store, budgetMs, now = Date.now, period = capturePeriod(new Date(now())), eventName,
  start = startPrivateCapture, refreshLogin = async () => {}, log = console.log,
}) {
  if (!digestPattern.test(planDigest ?? "")) throw new Error("Supply the configured portfolio plan SHA-256.");
  const bytes = await store.get(`plans/${planDigest}.json`, 1024 * 1024);
  if (!bytes || sha256(bytes) !== planDigest) throw new Error("Private portfolio plan integrity failed.");
  const portfolio = validatePortfolioPlan(JSON.parse(bytes));
  const deadline = now() + budgetMs;
  let failed = 0;
  for (;;) {
    const next = (await portfolioStatus({ portfolio, store, period })).find(entry => !entry.claimed);
    if (!next) break;
    if (deadline - now() < perEntryBudgetMs) {
      log(`Budget exhausted before ${next.id} in the ${period} rotation.`);
      break;
    }
    log(`Starting ${next.id} (${next.runId}).`);
    await refreshLogin();
    try {
      await start({ jobId, planDigest });
    } catch (error) {
      if (error?.code !== "execution-failed") throw error;
      failed += 1;
      log(`${next.id} execution did not succeed; continuing with the next entry.`);
    }
    const after = (await portfolioStatus({ portfolio, store, period })).find(entry => entry.id === next.id);
    if (!after?.claimed) throw new Error(`${next.id} was not claimed by the execution; stopping to avoid a loop.`);
  }
  const entries = await portfolioStatus({ portfolio, store, period });
  const pending = entries.filter(entry => !entry.claimed).length;
  return { period, failed, pending, pendingStatus: pending ? pendingStatus(eventName, period, now()) : null,
    entries: entries.map(({ id, specId, runId, claimed, outcome }) => ({ id, specId, runId, claimed, outcome })) };
}

export function rotationSummary({ period, entries, pending, pendingStatus }) {
  const rows = entries.map(entry => {
    const state = !entry.claimed ? "pending" : entry.outcome ? entry.outcome.status : "interrupted";
    return `| ${entry.id} | ${state} | ${entry.outcome?.reason ?? ""} |`;
  });
  return [`### Private capture rotation ${period}`, "", `Pending: ${pending}${pendingStatus ? ` (${pendingStatus})` : ""}`, "",
    "| Entry | Status | Reason |", "| --- | --- | --- |", ...rows, ""].join("\n");
}

export function rotationExitCode({ entries, period, pending, pendingStatus }, reportError = console.error) {
  const unhealthy = entries.filter(entry => entry.claimed && entry.outcome?.status !== "capture-completed");
  const incomplete = pendingStatus === "incomplete";
  if (unhealthy.length) reportError(`Entries needing private review (blocked or interrupted): ${unhealthy.length}.`);
  if (incomplete) reportError(`Incomplete ${period} rotation at the final scheduled window. Pending: ${pending}.`);
  return unhealthy.length || incomplete ? 1 : 0;
}

// azure/login federated sessions expire after about an hour; mint a fresh GitHub OIDC token per entry.
async function refreshGitHubOidcLogin(env = process.env) {
  if (!env.ACTIONS_ID_TOKEN_REQUEST_URL || !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) return;
  const url = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
  url.searchParams.set("audience", "api://AzureADTokenExchange");
  const response = await fetch(url, { headers: { authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } });
  const token = response.ok ? (await response.json())?.value : null;
  if (!token) throw new Error("GitHub OIDC token request failed.");
  const options = { timeout: 120000, maxBuffer: 1024 * 1024, windowsHide: true };
  await execute("az", ["login", "--service-principal", "--username", env.AZURE_CLIENT_ID, "--tenant", env.AZURE_TENANT_ID,
    "--federated-token", token, "--allow-no-subscriptions", "--output", "none", "--only-show-errors"], options);
  await execute("az", ["account", "set", "--subscription", env.AZURE_SUBSCRIPTION_ID, "--only-show-errors"], options);
}

async function main() {
  const budgetMinutes = Number(process.env.CAPTURE_ROTATION_BUDGET_MINUTES ?? 330);
  if (!Number.isFinite(budgetMinutes) || budgetMinutes < 1) throw new Error("Invalid rotation budget.");
  const { planDigest } = await readConfiguredCapture({ jobId: process.env.CAPTURE_JOB_ID });
  const result = await runCaptureRotation({
    jobId: process.env.CAPTURE_JOB_ID, planDigest, eventName: process.env.GITHUB_EVENT_NAME,
    store: await openPrivateBlobStore({ ...process.env, CAPTURE_AUTH: "azure-cli" }),
    budgetMs: budgetMinutes * 60 * 1000, refreshLogin: refreshGitHubOidcLogin,
  });
  const summary = rotationSummary(result);
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
  const exitCode = rotationExitCode(result);
  if (exitCode) process.exitCode = exitCode;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
