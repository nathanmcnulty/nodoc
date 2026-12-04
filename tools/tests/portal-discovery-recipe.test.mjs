import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

test("native whole-URL metadata shape is non-executing and the resolved literal remains strict", () => {
  const recipe = {
    url:'https://portal.example/home',
    nativeEntryUrlShape:'https://portal.example/feature',
    pageTarget:{matchHosts:['portal.example'],matchPathPrefixes:['/feature'],allowedEntryQueryParameters:['tid'],bootstrap:{matchHosts:['portal.example'],matchPathnames:['/home']}},
    inspectionPolicy:{mode:'observe-only'},
    actions:[{type:'navigate',value:'${NativeEntryUrl}',required:true},{type:'capture',value:'native',required:true}],
  };
  const original = JSON.stringify(recipe);
  assert.equal(validateRecipeTargetMetadata(recipe,{metadataOnly:true}).entryUrl,'https://portal.example/feature');
  assert.equal(JSON.stringify(recipe),original);
  assert.throws(()=>validateRecipeTargetMetadata(recipe),/must be resolved/);
  assert.equal(validateRecipeTargetMetadata(prepareRecipeForRun(recipe,['NativeEntryUrl=https://portal.example/feature?tid=private-test'])).entryQueryParameterNames[0],'tid');
  for (const url of ['https://other.example/feature?tid=private-test','https://portal.example/elsewhere?tid=private-test','https://portal.example/feature?code=private-test','https://user:password@portal.example/feature','https://portal.example/feature?tid=private-test#unreviewed']) {
    assert.throws(()=>validateRecipeTargetMetadata(prepareRecipeForRun(recipe,[`NativeEntryUrl=${url}`])));
  }
  for (const shape of ['https://other.example/feature','https://user:password@portal.example/feature','https://portal.example/feature?tid=private-test','https://portal.example/feature#fragment']) {
    assert.throws(()=>validateRecipeTargetMetadata({...recipe,nativeEntryUrlShape:shape},{metadataOnly:true}));
  }
  const legacy = structuredClone(recipe);
  delete legacy.nativeEntryUrlShape;
  legacy.actions[0].value = 'https://portal.example/feature#reviewed-spa';
  assert.equal(validateRecipeTargetMetadata(legacy).entryUrl, legacy.actions[0].value);
});

import {
  getRecipeEntryUrl,
  recipeEntryMatchesPageTarget,
  resolvePageTargetBootstrapCriteria,
  resolvePageTargetCriteria,
  validateRecipeTargetMetadata,
  planRecipeActionBudget,
} from "../portal-discovery-recipe.mjs";
import {
  buildBootstrapPreflightCriteria,
  buildPreflightCriteria,
  expandRecipeVariables,
  prepareRecipeForRun,
  recipeVariables,
  validateSelectedRecipeTarget,
} from "../run-portal-discovery.mjs";
import { repoRoot } from "../spec-quality-lib.mjs";
import { resolveRecipeVariables } from "../recipe-variables.mjs";

test("template bindings reject unknown, duplicate, missing and malformed inputs", () => {
  const source = { url: "https://portal.example/objects/${ObjectId}", variables: { View: "overview" } };
  assert.equal(resolveRecipeVariables(source, ["ObjectId=object-1"]).recipe.url, "https://portal.example/objects/object-1");
  assert.throws(() => resolveRecipeVariables(source), /not provided/);
  assert.throws(() => resolveRecipeVariables(source, ["ObjectId=x", "Unexpected=y"]), /Undeclared/);
  assert.throws(() => resolveRecipeVariables(source, ["ObjectId=x", "ObjectId=y"]), /Duplicate/);
  for (const value of ["", "${View}", "x\nvalue", "../other", "x?redirect=elsewhere", "x#other", "x&extra=y", "%2fother", 'x"],button']) {
    assert.throws(() => resolveRecipeVariables(source, [`ObjectId=${value}`]), undefined, value);
  }
  assert.equal(source.url, "https://portal.example/objects/${ObjectId}");
});

test("template hosts only vary a DNS label beneath a literal approved suffix", () => {
  const source = { url: "https://${tenant}-admin.sharepoint.com/", pageTarget: { matchHosts: ["${tenant}-admin.sharepoint.com"] } };
  assert.equal(resolveRecipeVariables(source, ["tenant=lab"]).recipe.url, "https://lab-admin.sharepoint.com/");
  for (const tenant of ["evil.example", "evil@example", "evil:443", "evil/other", "a".repeat(63)]) {
    assert.throws(() => resolveRecipeVariables(source, [`tenant=${tenant}`]));
  }
  assert.throws(() => resolveRecipeVariables({ url: "https://${host}/" }, ["host=evil"]), /fixed approved DNS suffix/);
});

test("whole URL bindings preserve approved origins in string and object navigation", () => {
  for (const action of ["navigate=${EntryUrl}", { type: "navigate", value: "${EntryUrl}" }]) {
    const source = { url: "https://portal.example/", actions: [action] };
    assert.ok(resolveRecipeVariables(source, ["EntryUrl=https://portal.example/objects?tid=lab"]).recipe);
    for (const url of ["https://evil.example/", "https://portal.example.evil/", "https://user@portal.example/", "https://portal.example:8443/", "http://portal.example/"]) {
      assert.throws(() => resolveRecipeVariables(source, [`EntryUrl=${url}`]));
    }
  }
});

const inventoryRecipe = {
  url: "https://config.office.com/officeSettings",
  matchHosts: ["config.office.com", "query.inventory.insights.office.net"],
  matchPathPrefixes: ["/inventory"],
  pageTarget: {
    matchHosts: ["config.office.com"],
    matchPathPrefixes: ["/officeSettings/inventory"],
    bootstrap: {
      matchHosts: ["config.office.com"],
      matchPathnames: ["/officeSettings"],
    },
  },
  actions: ["navigate=https://config.office.com/officeSettings/inventory"],
};

test("page-target validation uses the first navigate entry route", () => {
  assert.equal(getRecipeEntryUrl(inventoryRecipe), "https://config.office.com/officeSettings/inventory");
  assert.equal(recipeEntryMatchesPageTarget(inventoryRecipe), true);
});

test("orchestration uses page-target criteria without changing network capture filters", () => {
  assert.deepEqual(buildPreflightCriteria(inventoryRecipe), {
    matchHosts: ["config.office.com"],
    matchPathPrefixes: ["/officeSettings/inventory"],
    urlPattern: undefined,
    titlePattern: undefined,
    expectedTitlePattern: undefined,
    rejectBodyPattern: undefined,
  });
  assert.deepEqual(resolvePageTargetCriteria(inventoryRecipe), {
    matchHosts: ["config.office.com"],
    matchPathPrefixes: ["/officeSettings/inventory"],
  });
  assert.deepEqual(resolvePageTargetBootstrapCriteria(inventoryRecipe), {
    matchHosts: ["config.office.com"],
    matchPathnames: ["/officeSettings"],
  });
  assert.equal(validateRecipeTargetMetadata(inventoryRecipe).entryUrl, "https://config.office.com/officeSettings/inventory");
  assert.deepEqual(buildBootstrapPreflightCriteria(inventoryRecipe), {
    matchHosts: ["config.office.com"],
    matchPathnames: ["/officeSettings"],
    urlPattern: undefined,
    titlePattern: undefined,
    expectedTitlePattern: undefined,
    rejectBodyPattern: undefined,
  });
  assert.deepEqual(
    { matchHosts: inventoryRecipe.matchHosts, matchPathPrefixes: inventoryRecipe.matchPathPrefixes },
    { matchHosts: ["config.office.com", "query.inventory.insights.office.net"], matchPathPrefixes: ["/inventory"] },
  );
});

test("Defender frontier recipes can bootstrap from the redirected authenticated landing route", () => {
  for (const name of [
    "defender-attack-map-enrichment",
    "defender-app-governance-enrichment",
    "defender-sentinel-graph-enrichment",
    "defender-graph-inventory",
  ]) {
    const recipe = JSON.parse(readFileSync(
      path.join(repoRoot, "tools", "capture-recipes", `${name}.json`),
      "utf8",
    ));
    assert.deepEqual(resolvePageTargetBootstrapCriteria(recipe), {
      matchHosts: ["security.microsoft.com"],
      matchPathPrefixes: ["/"],
    });
  }
});

test("CLI variables are expanded before recipe-gated target preflight", () => {
  const sourceRecipe = {
    url: "https://${tenant}-admin.sharepoint.com/_layouts/15/online/AdminHome.aspx#/home",
    pageTarget: {
      matchHosts: ["${tenant}-admin.sharepoint.com"],
      matchPathPrefixes: ["/_layouts/15/online/AdminHome.aspx"],
    },
  };
  const recipe = expandRecipeVariables(
    sourceRecipe,
    recipeVariables(sourceRecipe, ["tenant=examplefixture"]),
  );
  assert.deepEqual(buildPreflightCriteria(recipe), {
    matchHosts: ["examplefixture-admin.sharepoint.com"],
    matchPathPrefixes: ["/_layouts/15/online/AdminHome.aspx"],
    urlPattern: undefined,
    titlePattern: undefined,
    expectedTitlePattern: undefined,
    rejectBodyPattern: undefined,
  });
  assert.equal(recipe.url, "https://examplefixture-admin.sharepoint.com/_layouts/15/online/AdminHome.aspx#/home");
});

test("the same expanded recipe is used by capture analysis", () => {
  const recipe = prepareRecipeForRun({
    url: "https://${tenant}-admin.sharepoint.com/",
    actions: ["navigate=https://${tenant}-admin.sharepoint.com/#/contentSecurityPolicy"],
  }, ["tenant=examplefixture"]);
  assert.equal(recipe.url, "https://examplefixture-admin.sharepoint.com/");
  assert.deepEqual(recipe.actions, [
    "navigate=https://examplefixture-admin.sharepoint.com/#/contentSecurityPolicy",
  ]);
});

test("page-target validation fails for an entry route outside its criteria", () => {
  assert.equal(
    recipeEntryMatchesPageTarget({
      ...inventoryRecipe,
      actions: ["navigate=https://config.office.com/officeSettings/health"],
    }),
    false,
  );
});

test("legacy recipes continue to use top-level target criteria", () => {
  const recipe = {
    matchHosts: ["config.office.com"],
    matchPathPrefixes: ["/officeSettings/inventory"],
    actions: ["navigate=https://config.office.com/officeSettings/inventory"],
  };
  assert.deepEqual(resolvePageTargetCriteria(recipe), {
    matchHosts: ["config.office.com"],
    matchPathPrefixes: ["/officeSettings/inventory"],
  });
});

test("explicit page-target criteria fail closed when malformed or empty", () => {
  assert.throws(
    () => resolvePageTargetCriteria({ pageTarget: { matchHosts: [], matchPathPrefixes: ["/inventory"] } }),
    /pageTarget\.matchHosts/,
  );
  assert.throws(
    () => resolvePageTargetCriteria({ pageTarget: { matchHosts: ["config.office.com"], matchPathPrefixes: [null] } }),
    /pageTarget\.matchPathPrefixes must contain non-empty strings/,
  );
  assert.throws(
    () => resolvePageTargetBootstrapCriteria({
      pageTarget: {
        matchHosts: ["config.office.com"],
        matchPathPrefixes: ["/officeSettings/inventory"],
        bootstrap: { matchHosts: ["other.office.com"], matchPathnames: ["/officeSettings"] },
      },
    }),
    /pageTarget\.bootstrap\.matchHosts must be a subset/,
  );
  assert.throws(
    () => resolvePageTargetBootstrapCriteria({
      pageTarget: {
        matchHosts: ["config.office.com"],
        matchPathPrefixes: ["/officeSettings/inventory"],
        bootstrap: { matchHosts: ["config.office.com"], matchPathnames: ["officeSettings"] },
      },
    }),
    /clean absolute pathnames/,
  );
  assert.throws(
    () => validateRecipeTargetMetadata({
      ...inventoryRecipe,
      actions: ["navigate=https://config.office.com/officeSettings/inventory?operation=delete"],
    }),
    /allowedEntryQueryParameters/,
  );
});

test("parameterized feature routes may allow an exact non-secret entry query key set", () => {
  const recipe = {
    url: "https://security.microsoft.com",
    pageTarget: {
      matchHosts: ["security.microsoft.com"],
      matchPathPrefixes: ["/user"],
      allowedEntryQueryParameters: ["aad", "tab", "tid"],
      bootstrap: { matchHosts: ["security.microsoft.com"], matchPathnames: ["/"] },
    },
    actions: ["navigate=https://security.microsoft.com/user?aad=${aad}&tab=huntingGraph&tid=${tenantId}"],
  };
  const result = validateRecipeTargetMetadata(recipe);
  assert.deepEqual(result.entryQueryParameterNames, ["aad", "tab", "tid"]);
  assert.throws(
    () => validateRecipeTargetMetadata({
      ...recipe,
      pageTarget: { ...recipe.pageTarget, allowedEntryQueryParameters: ["aad", "token", "tab", "tid"] },
    }),
    /credential-like/,
  );
  assert.throws(
    () => validateRecipeTargetMetadata({
      ...recipe,
      pageTarget: { ...recipe.pageTarget, allowedEntryQueryParameters: ["aad", "tab"] },
    }),
    /not listed/,
  );
});

test("same-origin SPA fragments require explicit page-target metadata", () => {
  const legacyHashRecipe = {
    url: "https://entra.microsoft.com/#blade/Microsoft_AAD_ERM/DashboardBlade",
    matchHosts: ["entra.microsoft.com"],
    matchPathPrefixes: ["/api"],
    actions: [],
  };
  assert.throws(
    () => validateRecipeTargetMetadata(legacyHashRecipe),
    /fragments require an explicit pageTarget/,
  );
  assert.equal(
    validateRecipeTargetMetadata({
      ...legacyHashRecipe,
      pageTarget: {
        matchHosts: ["entra.microsoft.com"],
        matchPathPrefixes: ["/"],
        bootstrap: { matchHosts: ["entra.microsoft.com"], matchPathnames: ["/"] },
      },
    }).entryUrl,
    legacyHashRecipe.url,
  );
});

test("relative same-origin entry routes are normalized before target validation", () => {
  const recipe = {
    url: "https://engage.cloud.microsoft/main/admin",
    pageTarget: {
      matchHosts: ["engage.cloud.microsoft"],
      matchPathPrefixes: ["/main/admin/segmentation"],
      bootstrap: { matchHosts: ["engage.cloud.microsoft"], matchPathnames: ["/main/admin"] },
    },
    actions: ["navigate=/main/admin/segmentation"],
  };
  assert.equal(
    validateRecipeTargetMetadata(recipe).entryUrl,
    "https://engage.cloud.microsoft/main/admin/segmentation",
  );
});

test("selected invalid recipe metadata becomes a structured pre-browser blocker", () => {
  assert.throws(
    () => validateSelectedRecipeTarget({
      url: "https://config.office.com/officeSettings",
      matchHosts: ["config.office.com"],
      matchPathPrefixes: ["/api"],
      actions: ["navigate=https://config.office.com/officeSettings/policy"],
    }),
    (error) => error.code === "recipe-target-invalid"
      && /pageTarget/.test(error.message)
      && /before allocating browser or ledger work/.test(error.blocker.remediation),
  );
});

test("action budget counts the mandatory orchestration seed", () => {
  const recipe = { actions: Array.from({ length: 32 }, () => "capture=test"), maxActions: 33 };
  assert.equal(planRecipeActionBudget(recipe).countedActions, 33);
  assert.throws(
    () => planRecipeActionBudget({ ...recipe, actions: [...recipe.actions, "capture=overflow"] }),
    (error) => error.code === "action-budget-exceeded"
      && error.blocker.categories.recipeActions === 33
      && error.blocker.categories.mandatoryOrchestrationActions === 1,
  );
});
