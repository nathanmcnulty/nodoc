import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { validateRecipeTargetMetadata } from "./portal-discovery-recipe.mjs";
import { resolveRecipeVariables, validateVariableBindings } from "./recipe-variables.mjs";
import { validatePortfolioPlan } from "./private-capture-job.mjs";
import { repoRoot } from "./spec-quality-lib.mjs";

const execute = promisify(execFile);
const defaultList = "infra/azure-capture/monthly-portfolio.json";

export function entryTimeoutSeconds(actionCount) {
  return Math.min(2700, Math.max(600, actionCount * 25 + 300));
}

// Recipe digests come from the committed git blob (LF), which is what the published image contains.
export async function buildPortfolioPlan({ list, revision, tenantId, readBlob, variablesByEntry = {} }) {
  if (!variablesByEntry || typeof variablesByEntry !== "object" || Array.isArray(variablesByEntry)
      || Object.keys(variablesByEntry).some(id => !list.entries?.some(entry => entry.id === id))) {
    throw new Error("Portfolio variables must be keyed by declared entry IDs.");
  }
  const entries = [];
  for (const item of list.entries ?? []) {
    const bytes = await readBlob(item.recipe);
    const text = bytes.toString("utf8").replace(/^\uFEFF/u, "");
    if (item.variables !== undefined) validateVariableBindings(item.variables);
    if (Object.hasOwn(variablesByEntry, item.id)) validateVariableBindings(variablesByEntry[item.id]);
    const variables = item.variables === undefined && !Object.hasOwn(variablesByEntry, item.id)
      ? undefined : { ...item.variables, ...variablesByEntry[item.id] };
    const { recipe, variables: resolvedVariables } = resolveRecipeVariables(JSON.parse(text), Object.entries(variables ?? {}).map(([name, value]) => `${name}=${value}`));
    if (resolvedVariables.TenantId !== undefined && resolvedVariables.TenantId.toLowerCase() !== tenantId.toLowerCase()) {
      throw new Error("Recipe TenantId must match the portfolio tenant.");
    }
    validateRecipeTargetMetadata(recipe);
    if (!Array.isArray(recipe.actions)) throw new Error(`${item.recipe} has no actions.`);
    entries.push({
      id: item.id, specId: item.specId, recipe: item.recipe,
      recipeSha256: createHash("sha256").update(bytes).digest("hex"),
      ...(variables === undefined ? {} : { variables }),
      timeoutSeconds: entryTimeoutSeconds(recipe.actions.length),
    });
  }
  return validatePortfolioPlan({
    schemaVersion: 2, portfolioId: list.portfolioId, sourceRevision: revision, tenantId, targetId: "job-local", entries,
  });
}

async function git(...args) {
  return (await execute("git", args, { cwd: repoRoot, encoding: "buffer", maxBuffer: 64 * 1024 * 1024, windowsHide: true })).stdout;
}

export async function buildCommittedPortfolio({ revision = "HEAD", tenantId, listPath = defaultList, variablesByEntry = {} }) {
  revision = (await git("rev-parse", "--verify", `${revision}^{commit}`)).toString("utf8").trim();
  const readBlob = file => git("cat-file", "blob", `${revision}:${file}`);
  const list = JSON.parse((await readBlob(listPath)).toString("utf8"));
  return buildPortfolioPlan({ list, revision, tenantId, readBlob, variablesByEntry });
}

async function main() {
  const { values } = parseArgs({ options: {
    list: { type: "string", default: defaultList }, revision: { type: "string", default: "HEAD" },
    tenant: { type: "string" }, out: { type: "string" },
    variables: { type: "string" },
  } });
  if (!values.tenant || !values.out) throw new Error("Supply --tenant <id> and --out <file>.");
  const variablesByEntry = values.variables ? JSON.parse(await readFile(values.variables, "utf8")) : {};
  const plan = await buildCommittedPortfolio({ revision: values.revision, tenantId: values.tenant, listPath: values.list, variablesByEntry });
  await writeFile(values.out, `${JSON.stringify(plan, null, 2)}\n`);
  console.log(`Wrote ${plan.entries.length} entries for ${plan.sourceRevision}; stage with private-capture-job.mjs --stage --plan ${values.out}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
