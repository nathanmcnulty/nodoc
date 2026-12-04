import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildExplorationFrontier, planExploration, validateExplorationFrontier, withExploration } from "../portal-discovery-exploration.mjs";
import { planActionBudget } from "../portal-discovery-action-budget.mjs";

const recipe = { url: "https://portal.example.test/", actions: ["navigate=https://portal.example.test/#/known"] };
const binding = { specId: "example", tenantId: "synthetic-tenant", recipe };
const frontier = (pageStates, extra = {}) => buildExplorationFrontier({ ...binding, pageStates, ...extra });

test("frontier discovers unvisited links, descriptor hrefs and explicit bundle hash routes, never API paths or active routes", () => {
  const value = frontier([{
    url: recipe.url,
    sameOriginLinks: [
      "#/known", "#/unseen-section", "#/reports", "#/create", "#/%64elete", "#/safe?operation=delete",
      "https://elsewhere.test/#/reports", "javascript:alert(1)", "/api/data", "/download", "/reports?token=secret",
    ],
    navigationDescriptors: [{ href: "#/descriptor", enabled: true }, { label: "Settings" }, { href: "#/disabled", enabled: false }],
  }], { bundleCandidates: { navigationRoutes: [{ url: "#/bundle" }, { url: "/#/bundle-two" }], candidates: [
    { candidatePath: "/someEndpoint", discoveryKind: "string-literal" },
    { candidatePath: "#/fetch", discoveryKind: "fetch-call", method: "GET" },
  ] } });
  assert.deepEqual(value.candidates.map(item => item.url.replace(recipe.url, "")), [
    "#/known", "#/unseen-section", "#/reports", "#/descriptor", "#/bundle", "#/bundle-two",
  ]);
  const plan = planExploration(recipe, value);
  assert.deepEqual(plan.selected.map(item => item.url.replace(recipe.url, "")), ["#/unseen-section", "#/reports", "#/descriptor", "#/bundle"]);
  const expanded = withExploration(recipe, plan);
  assert.equal(expanded.actions.length, 5);
  assert.ok(expanded.actions.slice(1).every(action => action.type === "navigate" && action.required === false));
  assert.equal(planActionBudget(expanded).countedActions, 6);
  assert.equal(planExploration({ ...recipe, maxActions: 2 }, value).selected.length, 0, "existing authorization ceilings are not increased");
});

test("monthly exploration accumulates history, excludes attempted routes and distinguishes redirects from newly visited states", () => {
  const previous = frontier([{ url: recipe.url, sameOriginLinks: ["#/a", "#/b", "#/c", "#/d", "#/e"] }]);
  const plan = planExploration(recipe, previous);
  const actionResults = plan.selected.slice(0, 3).map((candidate, index) => ({
    actionIndex: plan.firstActionIndex + index, type: "navigate", value: candidate.url, page: `explore-${index}`,
  }));
  const next = frontier([
    { page: "explore-0", url: `${recipe.url}#/a`, sameOriginLinks: ["#/f"] },
    { page: "explore-1", url: `${recipe.url}#/fallback` },
  ], { previous, plan, actionResults });
  assert.equal(next.exploration.newlyVisitedCount, 1);
  assert.deepEqual(next.exploration.outcomes.map(outcome => [outcome.attempted, outcome.observed]), [[true, true], [true, false], [true, false], [false, false]]);
  assert.deepEqual(planExploration(recipe, next).selected.map(item => item.url.replace(recipe.url, "")), ["#/d", "#/e", "#/f"]);
  assert.ok(next.visitedUrls.includes(recipe.url));
  assert.equal(next.attemptedUrls.length, 3);
  assert.equal(frontier([], { previous: next, plan: planExploration(recipe, next) }).attemptedUrls.length, 3, "an interrupted run preserves earlier history");
  const skipped = frontier([{ page: "baseline", url: `${recipe.url}#/a` }], {
    previous, plan, actionResults: [{ actionIndex: plan.firstActionIndex, type: "navigate", value: `${recipe.url}#/a`,
      result: { skipped: true, reason: "exploration-state-already-observed" } }],
  });
  assert.equal(skipped.exploration.outcomes[0].attempted, false);
  assert.equal(skipped.exploration.newlyVisitedCount, 0);
});

test("frontiers are bound to a tenant, portal, and entry URL", () => {
  const value = frontier([]);
  const expected = { specId: binding.specId, tenantId: binding.tenantId, entryUrl: recipe.url };
  validateExplorationFrontier(value, expected);
  for (const patch of [{ tenantId: "other" }, { specId: "other" }, { entryUrl: "https://elsewhere.test/" }, { candidates: [{}] }]) {
    assert.throws(() => validateExplorationFrontier({ ...value, ...patch }, expected), /approved portal and tenant/);
  }
});

test("driver safety and CDP parsing use the same bounded navigation actions without changing the approved recipe", async t => {
  const { parseArgs } = await import("../cdp-deep-capture.mjs");
  const { inspectRecipeSafety } = await import("../run-portal-discovery.mjs");
  const root = await mkdtemp(path.join(os.tmpdir(), "nodoc-explore-parser-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const recipeFile = path.join(root, "recipe.json"), seedFile = path.join(root, "frontier.json");
  const previous = frontier([{ url: recipe.url, sameOriginLinks: ["#/unseen"] }]);
  const original = JSON.stringify(recipe);
  await writeFile(recipeFile, original);
  await writeFile(seedFile, JSON.stringify(previous));
  const args = await parseArgs(["--recipe", recipeFile, "--portal", "example", "--out", path.join(root, "out"), "--exploration-frontier", seedFile]);
  assert.equal(args.actions.length, 2);
  assert.equal(args.actions[1].value, `${recipe.url}#/unseen`);
  assert.equal(args.actionBudget.countedActions, 3);
  assert.equal((await inspectRecipeSafety(recipeFile, { explorationPlan: planExploration(recipe, previous) })).safe, true);
  assert.equal(await readFile(recipeFile, "utf8"), original);
});
