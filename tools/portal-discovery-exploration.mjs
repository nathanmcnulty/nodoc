import { classifyGetProbeUrl } from "./discovery-safety.mjs";
import { normalizeRecipeAction } from "./portal-discovery-actions.mjs";
import { recipeEntryMatchesPageTarget } from "./portal-discovery-recipe.mjs";

export const monthlyExploreLimit = 4;
const activeRoute = /(?:^|[\s/_.?&#=-])(?:apply|approve|assign|confirm|consent|create|delete|disable|download|enable|execute|export|generate|grant|import|install|invite|invoke|launch|logout|new|publish|register|remove|reset|revoke|run|save|signout|start|submit|sync|trigger|update|upload)(?:$|[\s/_.?&#=-])/iu;

function navigationUrl(value, base) {
  if (typeof value !== "string" || value.length > 2048) return null;
  const classification = classifyGetProbeUrl(value, base);
  if (!classification.allowed) return null;
  const url = new URL(classification.url);
  let decoded = url.href;
  try {
    for (let pass = 0; pass < 3; pass++) decoded = decodeURIComponent(decoded);
  } catch { return null; }
  if (url.protocol !== "https:" || url.search || /[?=&]/u.test(url.hash)
    || /[{}<>\\]|%[a-f0-9]{2}/iu.test(decoded) || activeRoute.test(decoded)
    || /(?:^|\/)(?:api|apiproxy|fd|graphql|oauth2|authorize|token)(?:\/|$)/iu.test(url.pathname)
    || /\.(?:json|js|css|map|xml|zip|csv|pdf)$/iu.test(url.pathname)) return null;
  return url.href;
}

export function validateExplorationFrontier(frontier, { specId, tenantId, entryUrl }) {
  if (!frontier || frontier.schemaVersion !== 1 || frontier.specId !== specId
    || frontier.tenantId !== tenantId || frontier.entryUrl !== entryUrl
    || !Array.isArray(frontier.visitedUrls) || !Array.isArray(frontier.attemptedUrls)
    || !Array.isArray(frontier.candidates)
    || frontier.visitedUrls.some(url => typeof url !== "string")
    || frontier.attemptedUrls.some(url => typeof url !== "string")
    || frontier.candidates.some(candidate => typeof candidate?.url !== "string")) {
    throw new Error("Exploration frontier does not match the approved portal and tenant.");
  }
  return frontier;
}

export function planExploration(recipe, frontier) {
  if (!frontier) return { selected: [], firstActionIndex: recipe.actions?.length ?? 0 };
  if (frontier.entryUrl !== recipe.url) throw new Error("Exploration entry URL mismatch.");
  const visited = new Set([...frontier.visitedUrls, ...frontier.attemptedUrls]);
  visited.add(new URL(recipe.url).href);
  for (const raw of recipe.actions ?? []) {
    const action = normalizeRecipeAction(raw);
    if (action.type === "navigate" || action.type === "click-href") {
      const url = navigationUrl(action.value, recipe.url);
      if (url) visited.add(url);
    }
  }
  const room = recipe.maxActions == null ? monthlyExploreLimit
    : Math.max(0, recipe.maxActions - (recipe.actions?.length ?? 0) - 1);
  const limit = Math.min(monthlyExploreLimit, room);
  const selected = [];
  for (const candidate of frontier.candidates) {
    if (selected.length >= limit) break;
    const url = navigationUrl(candidate.url, recipe.url);
    if (!url || !recipeEntryMatchesPageTarget(recipe, url) || visited.has(url)) continue;
    visited.add(url);
    selected.push({ url, source: candidate.source });
  }
  return { selected, firstActionIndex: recipe.actions?.length ?? 0 };
}

export function withExploration(recipe, plan) {
  return { ...recipe, actions: [...(recipe.actions ?? []), ...plan.selected.map(({ url }) => ({
    type: "navigate", scope: "root", value: url, required: false, optional: true,
  }))] };
}

export function buildExplorationFrontier({ specId, tenantId, recipe, previous = null, pageStates = [], bundleCandidates = {}, actionResults = [], plan = planExploration(recipe, previous) }) {
  const visited = new Set(previous?.visitedUrls ?? []);
  const attempted = new Set(previous?.attemptedUrls ?? []);
  const previousCandidates = new Set((previous?.candidates ?? []).map(candidate => candidate.url));
  const candidates = new Map();
  const add = (value, source) => {
    const url = navigationUrl(value, recipe.url);
    if (url && recipeEntryMatchesPageTarget(recipe, url) && !candidates.has(url)) candidates.set(url, { url, source });
  };
  for (const candidate of previous?.candidates ?? []) add(candidate.url, candidate.source);
  for (const state of pageStates) {
    const url = navigationUrl(state.url, recipe.url);
    if (url) visited.add(url);
    for (const link of state.sameOriginLinks ?? []) add(typeof link === "string" ? link : link?.url, "same-origin-link");
    for (const descriptor of state.navigationDescriptors ?? []) {
      if (descriptor.enabled !== false) add(descriptor.href, "navigation-descriptor");
    }
  }
  // Untyped bundle strings are not proof of UI routes: only explicit hash routes are navigable.
  for (const route of bundleCandidates.navigationRoutes ?? []) {
    if (/^(?:https:\/\/[^/]+)?\/?#\//u.test(route.url ?? "")) add(route.url, "bundle-hash-route");
  }
  const outcomes = plan.selected.map((candidate, index) => {
    const result = actionResults.find(action => action.actionIndex === plan.firstActionIndex + index && action.type === "navigate" && action.value === candidate.url && !action.result?.skipped);
    if (result) attempted.add(candidate.url);
    const observed = Boolean(result) && pageStates.some(state => state.page === result.page && navigationUrl(state.url, recipe.url) === candidate.url);
    return { ...candidate, attempted: Boolean(result), observed, newlyVisited: observed && !previous?.visitedUrls.includes(candidate.url) };
  });
  return {
    schemaVersion: 1, specId, tenantId, entryUrl: recipe.url,
    visitedUrls: [...visited].sort(), attemptedUrls: [...attempted].sort(),
    candidates: [...candidates.values()].filter(candidate => !visited.has(candidate.url) && !attempted.has(candidate.url)),
    exploration: {
      limit: monthlyExploreLimit, outcomes,
      newlyVisitedCount: outcomes.filter(outcome => outcome.newlyVisited).length,
      newlyDiscoveredCandidateCount: [...candidates.keys()].filter(url => !previousCandidates.has(url) && !visited.has(url)).length,
    },
  };
}
