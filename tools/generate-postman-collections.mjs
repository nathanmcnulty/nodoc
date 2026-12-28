import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  getPreferredServerUrls,
  validatePostmanServerRouting,
} from "./spec-quality-lib.mjs";
import { operationContract } from "./operation-contract.mjs";
import recorderEvidence from "./nodoc-recorder/evidence.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const outputDir = path.join(repoRoot, "postman", "collections");
// Invoke pinned JavaScript entrypoints directly. npm exec and .cmd wrappers
// introduce a shell on Windows, where repository/TEMP paths are not commands.
const redoclyCli = path.join(repoRoot, "node_modules/@redocly/cli/bin/cli.js");
const postmanCli = path.join(repoRoot, "node_modules/openapi-to-postmanv2/bin/openapi2postmanv2.js");

const collectionDefinitions = [
  {
    name: "Defender XDR",
    spec: "specifications/nodoc-defender-xdr/specification/openapi.yml",
    output: "postman/collections/defender.collection.json",
  },
  {
    name: "Defender XDR (MTO)",
    spec: "specifications/nodoc-defender-mto/specification/openapi.yml",
    output: "postman/collections/defender-mto.collection.json",
  },
  {
    name: "Microsoft Graph Research",
    spec: "specifications/nodoc-graph-research/specification/openapi.yml",
    output: "postman/collections/graph-research.collection.json",
  },
  {
    name: "M365 Admin",
    spec: "specifications/nodoc-m365-admin/specification/openapi.yml",
    output: "postman/collections/m365-admin.collection.json",
  },
  {
    name: "Exchange",
    spec: "specifications/nodoc-exchange-beta/specification/openapi.yml",
    output: "postman/collections/exchange-beta.collection.json",
  },
  {
    name: "SharePoint",
    spec: "specifications/nodoc-sharepoint-admin/specification/openapi.yml",
    output: "postman/collections/sharepoint-admin.collection.json",
  },
  {
    name: "Teams",
    spec: "specifications/nodoc-teams/specification/openapi.yml",
    output: "postman/collections/teams.collection.json",
  },
  {
    name: "Viva Engage",
    spec: "specifications/nodoc-viva-engage/specification/openapi.yml",
    output: "postman/collections/viva-engage.collection.json",
  },
  {
    name: "M365 Apps Config",
    spec: "specifications/nodoc-m365-apps-config/specification/openapi.yml",
    output: "postman/collections/m365-apps-config.collection.json",
  },
  {
    name: "M365 Apps Services",
    spec: "specifications/nodoc-m365-apps-services/specification/openapi.yml",
    output: "postman/collections/m365-apps-services.collection.json",
  },
  {
    name: "M365 Apps Inventory",
    spec: "specifications/nodoc-m365-apps-inventory/specification/openapi.yml",
    output: "postman/collections/m365-apps-inventory.collection.json",
  },
  {
    name: "Intune Autopatch",
    spec: "specifications/nodoc-intune-autopatch/specification/openapi.yml",
    output: "postman/collections/intune-autopatch.collection.json",
  },
  {
    name: "Intune Portal",
    spec: "specifications/nodoc-intune-portal/specification/openapi.yml",
    output: "postman/collections/intune-portal.collection.json",
  },
  {
    name: "Power Platform",
    spec: "specifications/nodoc-power-platform/specification/openapi.yml",
    output: "postman/collections/power-platform.collection.json",
  },
  {
    name: "Purview",
    spec: "specifications/nodoc-purview/specification/openapi.yml",
    output: "postman/collections/purview.collection.json",
  },
  {
    name: "Purview Portal",
    spec: "specifications/nodoc-purview-portal/specification/openapi.yml",
    output: "postman/collections/purview-portal.collection.json",
  },
  {
    name: "Security Copilot",
    spec: "specifications/nodoc-security-copilot/specification/openapi.yml",
    output: "postman/collections/security-copilot.collection.json",
    hostRouting: true,
  },
  {
    name: "Entra IAM",
    spec: "specifications/nodoc-ibiza-iam/specification/openapi.yml",
    output: "postman/collections/entra-iam.collection.json",
  },
  {
    name: "Entra PIM",
    spec: "specifications/nodoc-entra-pim/specification/openapi.yml",
    output: "postman/collections/entra-pim.collection.json",
  },
  {
    name: "Entra IGA",
    spec: "specifications/nodoc-entra-iga/specification/openapi.yml",
    output: "postman/collections/entra-iga.collection.json",
  },
  {
    name: "Entra IDGov",
    spec: "specifications/nodoc-entra-idgov/specification/openapi.yml",
    output: "postman/collections/entra-idgov.collection.json",
  },
  {
    name: "Entra B2C",
    spec: "specifications/nodoc-entra-b2c/specification/openapi.yml",
    output: "postman/collections/entra-b2c.collection.json",
  },
];

function normalizeCollectionSelector(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/gu, "");
}

export function parseCollectionOptions(argv = [], environmentSelectors = "") {
  const check = argv.includes("--check");
  const unknownOptions = argv.filter((value) => value.startsWith("-") && value !== "--check");
  if (unknownOptions.length) throw new Error(`Unknown options: ${unknownOptions.join(", ")}`);
  const selectors = [
    ...argv.filter((value) => value !== "--check"),
    ...environmentSelectors
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  ];

  const requested = new Set(selectors.map(normalizeCollectionSelector));
  const unmatched = [...requested].filter((selector) => !collectionDefinitions.some((definition) => getDefinitionSelectors(definition).includes(selector)));
  if (unmatched.length) throw new Error(`No collections matched: ${unmatched.join(", ")}`);
  const definitions = requested.size === 0 ? collectionDefinitions : collectionDefinitions.filter((definition) => getDefinitionSelectors(definition).some((selector) => requested.has(selector)));
  return { check, definitions };
}

function getDefinitionSelectors(definition) {
  return [
    definition.name,
    path.basename(definition.output, ".json"),
    definition.spec,
  ].map(normalizeCollectionSelector);
}

export function assertCollectionParity(committedBytes, generatedBytes, label = "Postman collection") {
  if (committedBytes == null || !Buffer.from(committedBytes).equals(Buffer.from(generatedBytes))) {
    throw new Error(`${label} differs from generated output. Run npm run generate:postman and review the collection changes.`);
  }
  return true;
}

export function runPostmanTool(entrypoint, args, { cwd = repoRoot, stdio = "inherit" } = {}) {
  const result = spawnSync(process.execPath, [entrypoint, ...args], {
    cwd,
    stdio,
    shell: false,
  });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    throw new Error(`Postman tool failed with exit code ${result.status ?? "unknown"}`);
  }
  return result;
}

function normalizePath(pathValue) {
  return `/${pathValue.replace(/^\/+/u, "").replace(/\/+/gu, "/")}`;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function pathTemplateToRegex(pathTemplate) {
  return new RegExp(
    `^${escapeRegex(normalizePath(pathTemplate)).replace(/\\\{[^}]+\\\}/gu, "[^/]+")}$`,
    "u",
  );
}

function buildOperationIndex(openapi) {
  return Object.entries(openapi.paths ?? {}).flatMap(([pathname, pathItem]) => (
    Object.entries(pathItem ?? {})
      .filter(([method]) => ["get", "put", "post", "patch", "delete", "head", "options", "trace"].includes(method))
      .map(([method, operation]) => ({
        method: method.toUpperCase(),
        pathRegex: pathTemplateToRegex(pathname),
        path: pathname,
        operationId: operation.operationId ?? null,
        responses: operation.responses ?? {},
        evidence: compactObservationLedger(operation["x-nodoc-observations"]),
        evidenceOmittedCount: Math.max(0, (operation["x-nodoc-observations"]?.length ?? 0) - 128),
        serverUrls: getPreferredServerUrls(openapi, pathItem, operation),
        serverOverride: Array.isArray(pathItem?.servers) || Array.isArray(operation?.servers),
      }))
  ));
}

function compactObservationLedger(observations) {
  if (!Array.isArray(observations)) return [];
  const reference = value => typeof value === "string" && /^[\w.-]{1,128}$/u.test(value) ? value : null;
  const body = value => ({
    ...recorderEvidence.normalizeCaptureMetadata(value),
    shape: operationContract({ responses: { 200: { content: { "application/json": { schema: value?.schema } } } } }).responses[0].shape,
  });
  const media = evidence => {
    const valid = typeof evidence?.value === "string" && evidence.value.length <= 256 && /^[\w.+-]+\/[\w.+-]+$/u.test(evidence.value);
    const observed = valid && evidence?.state === "observed";
    return {
      value: valid ? evidence.value.toLowerCase() : "application/octet-stream",
      state: observed ? "observed" : "unknown",
      ...(!observed ? { reason: ["missing-content-type", "invalid-content-type"].includes(evidence?.reason) ? evidence.reason : evidence === undefined ? "missing-content-type" : "invalid-content-type" } : {}),
    };
  };
  return observations.slice(0, 128).map(observation => ({
    observationId: reference(observation.observationId),
    variantId: reference(observation.variantId),
    status: /^[1-5]\d\d$/u.test(String(observation.statusCode)) ? Number(observation.statusCode) : null,
    requestMediaType: media(observation.requestMediaType),
    responseMediaType: media(observation.responseMediaType),
    requestBody: body(observation.requestBody),
    responseBody: body(observation.responseBody),
  })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

function getCollectionPath(request) {
  const requestPath = request?.url?.path;

  if (!Array.isArray(requestPath) || requestPath.length === 0) {
    return null;
  }

  return normalizePath(requestPath.join("/"));
}

function getResponseContentType(response) {
  const contentTypeHeader = response?.header?.find(
    (header) => header.key?.toLowerCase() === "content-type",
  );

  return contentTypeHeader?.value?.split(";")[0]?.trim().toLowerCase() ?? null;
}

function selectMediaTypeExample(mediaType) {
  if (!mediaType || typeof mediaType !== "object") {
    return undefined;
  }

  if (Object.hasOwn(mediaType, "example")) {
    return { value: mediaType.example };
  }

  for (const [name, example] of Object.entries(mediaType.examples ?? {})) {
    if (example && typeof example === "object" && Object.hasOwn(example, "value")) {
      return {
        value: example.value,
        synthetic: name === "syntheticRefresh" || /^\s*synthetic\b/iu.test(example.summary ?? ""),
      };
    }
  }

  if (mediaType.schema && Object.hasOwn(mediaType.schema, "example")) {
    return { value: mediaType.schema.example };
  }

  return undefined;
}

export function getMediaTypeExample(mediaType) {
  return selectMediaTypeExample(mediaType)?.value;
}

function formatExampleBody(exampleValue, contentType) {
  if (exampleValue === undefined) {
    return undefined;
  }

  if (contentType === "application/json") {
    if (exampleValue !== null && typeof exampleValue === "object") {
      return JSON.stringify(exampleValue, null, 2);
    }

    return JSON.stringify(exampleValue);
  }

  return String(exampleValue);
}

function visitItems(items, callback, ancestors = []) {
  for (const item of items ?? []) {
    callback(item, ancestors);

    if (item.item) {
      visitItems(item.item, callback, [...ancestors, String(item.name ?? "")]);
    }
  }
}

function normalizeItemName(name) {
  return String(name ?? "").trim();
}

function getItemSignature(item) {
  const method = item.request?.method?.toUpperCase();
  const pathname = getCollectionPath(item.request);

  if (!method || !pathname) {
    return null;
  }

  return `${method} ${pathname}`;
}

function getItemKey(ancestors, item) {
  const signature = getItemSignature(item);

  if (signature) {
    return `request:${signature}`;
  }

  const lineage = [...ancestors, normalizeItemName(item.name)].join(" > ");
  return `folder:${lineage}`;
}

function syntheticResponseName(response) {
  const prefix = "Synthetic example — ";
  const name = response.name ?? "";
  if (name.startsWith(prefix)) return name;
  // The converter may describe a captured response even when the values are invented.
  const description = !name || /\b(?:observed|captured)\b/iu.test(name) ? `HTTP ${response.code}` : name;
  return prefix + description;
}

function getResponseKey(itemKey, itemRequest, response, name = response.name) {
  const request = response.originalRequest ?? itemRequest;
  const method = request?.method?.toUpperCase() ?? "";
  const pathname = getCollectionPath(request) ?? "";

  return `${itemKey} :: ${response.code ?? ""} :: ${name ?? ""} :: ${method} ${pathname}`;
}

function buildExistingCollectionIndex(collection) {
  const items = new Map();
  const responses = new Map();

  visitItems(collection.item, (item, ancestors) => {
    items.set(getItemKey(ancestors, item), item);

    for (const response of item.response ?? []) {
      const key = getResponseKey(getItemKey(ancestors, item), item.request, response);
      if (responses.has(key)) throw new Error(`Ambiguous Postman response: ${key}`);
      responses.set(key, response);
    }
  });

  return {
    postmanId: collection.info?._postman_id,
    items,
    responses,
  };
}

function mergeNamedExamples(currentEntries, previousEntries) {
  if (!Array.isArray(currentEntries)) {
    return currentEntries;
  }

  const previousByKey = new Map(
    (previousEntries ?? []).map((entry) => [entry.key, entry]),
  );

  return currentEntries.map((entry) => {
    const previousEntry = previousByKey.get(entry.key);

    if (!previousEntry || previousEntry.value === undefined) {
      return entry;
    }

    return {
      ...entry,
      value: previousEntry.value,
    };
  });
}

function haveSameEntryKeys(currentEntries, previousEntries) {
  const currentKeys = (currentEntries ?? []).map((entry) => entry.key);
  const previousKeys = (previousEntries ?? []).map((entry) => entry.key);

  return currentKeys.length === previousKeys.length
    && currentKeys.every((key, index) => key === previousKeys[index]);
}

function mergeUrlExamples(currentUrl, previousUrl) {
  if (!currentUrl || !previousUrl) {
    return currentUrl;
  }

  const mergedUrl = {
    ...currentUrl,
  };

  if (Array.isArray(currentUrl.query)) {
    mergedUrl.query = mergeNamedExamples(currentUrl.query, previousUrl.query);
  }

  if (Array.isArray(currentUrl.variable)) {
    mergedUrl.variable = mergeNamedExamples(currentUrl.variable, previousUrl.variable);
  }

  if (
    typeof previousUrl.raw === "string"
    && haveSameEntryKeys(currentUrl.query, previousUrl.query)
    && haveSameEntryKeys(currentUrl.variable, previousUrl.variable)
  ) {
    mergedUrl.raw = previousUrl.raw;
  }

  return mergedUrl;
}

export function mergeRequestExamples(currentRequest, previousRequest) {
  if (!currentRequest || !previousRequest) {
    return currentRequest;
  }

  const mergedRequest = {
    ...currentRequest,
  };

  if (currentRequest.url && previousRequest.url) {
    mergedRequest.url = mergeUrlExamples(currentRequest.url, previousRequest.url);
  }

  if (Array.isArray(currentRequest.header)) {
    mergedRequest.header = mergeNamedExamples(currentRequest.header, previousRequest.header);
  }

  if (
    currentRequest.body?.mode === "raw"
    && previousRequest.body?.mode === "raw"
    && typeof previousRequest.body.raw === "string"
  ) {
    mergedRequest.body = {
      ...currentRequest.body,
      raw: previousRequest.body.raw,
    };
  }

  if (
    currentRequest.body?.mode === "formdata"
    && previousRequest.body?.mode === "formdata"
    && Array.isArray(currentRequest.body.formdata)
  ) {
    mergedRequest.body = {
      ...currentRequest.body,
      formdata: mergeNamedExamples(currentRequest.body.formdata, previousRequest.body.formdata),
    };
  }

  return mergedRequest;
}

export function mergeCollectionVariables(currentVariables, previousVariables) {
  return mergeNamedExamples(currentVariables, previousVariables);
}

function normalizePostmanUrl(url) {
  if (!url || typeof url !== "object") {
    return url;
  }

  const normalizedUrl = {
    ...url,
  };
  const variableName = typeof normalizedUrl.port === "string" ? normalizedUrl.port : null;
  const urlVariables = Array.isArray(normalizedUrl.variable) ? normalizedUrl.variable : [];
  const variableEntry = variableName
    ? urlVariables.find((entry) => entry?.key === variableName)
    : null;

  if (variableEntry && (!Array.isArray(normalizedUrl.host) || normalizedUrl.host.length === 0)) {
    normalizedUrl.host = [`{{${variableName}}}`];
    delete normalizedUrl.port;

    const protocol = normalizedUrl.protocol ?? "https";
    const pathSegments = Array.isArray(normalizedUrl.path) ? normalizedUrl.path : [];
    const queryEntries = Array.isArray(normalizedUrl.query)
      ? normalizedUrl.query.filter((entry) => entry?.key)
      : [];
    const query = queryEntries.length === 0
      ? ""
      : `?${queryEntries.map((entry) => `${entry.key}=${entry.value ?? ""}`).join("&")}`;

    normalizedUrl.raw = `${protocol}://{{${variableName}}}/${pathSegments.join("/")}${query}`;
  }

  return normalizedUrl;
}

function getOperationForRequest(operations, request, { matchOrigin = false } = {}) {
  const method = request?.method?.toUpperCase();
  const pathname = getCollectionPath(request);

  if (!method || !pathname) {
    return undefined;
  }

  const candidates = operations.filter(operation => operation.method === method && operation.pathRegex.test(pathname));
  const templatePath = pathname.replace(/(?:^|\/):([^/]+)/gu, "/{$1}");
  const specificity = operation => operation.path.replace(/\{[^}]+\}/gu, "").length;
  const exact = operation => operation.path === pathname || operation.path === templatePath;
  candidates.sort((a, b) => Number(exact(b)) - Number(exact(a)) || specificity(b) - specificity(a));
  const operation = candidates[0];
  if (!operation) return undefined;
  if (candidates[1] && candidates[1].path !== operation.path && !exact(operation) && specificity(candidates[1]) === specificity(operation)) return undefined;
  if (matchOrigin) {
    const raw = request.url?.raw;
    const origin = typeof raw === "string" && !raw.includes("{") && /^https?:\/\//u.test(raw) ? new URL(raw).origin : null;
    if (origin && !operation.serverUrls.some(server => {
      try {
        const pattern = escapeRegex(new URL(server).origin).replace(/\\\{[^}]+\\\}/gu, "[^.]+");
        return new RegExp(`^${pattern}$`, "u").test(origin);
      } catch { return false; }
    })) return undefined;
  }
  return operation;
}

function applyServerOverride(url, serverUrl) {
  if (!url || typeof serverUrl !== "string") {
    return url;
  }

  const match = /^(https?):\/\/([^/]+)(\/.*)?$/u.exec(serverUrl);
  if (!match) {
    throw new Error(`Unsupported Postman server URL: ${serverUrl}`);
  }

  const authority = match[2];
  const portMatch = /:(\d+)$/u.exec(authority);
  const hostname = portMatch ? authority.slice(0, -portMatch[0].length) : authority;
  const host = hostname.split(".").map((segment) => segment.replace(
    /\{([^{}]+)\}/gu,
    "{{$1}}",
  ));
  const normalizedUrl = {
    ...url,
    protocol: match[1],
    host,
  };

  if (portMatch) {
    normalizedUrl.port = portMatch[1];
  } else {
    delete normalizedUrl.port;
  }

  if (typeof url.raw === "string") {
    const pathAndQuery = /^https?:\/\/[^/]+(.*)$/u.exec(url.raw)?.[1] ?? "";
    normalizedUrl.raw = `${match[1]}://${authority}${pathAndQuery}`;
  }

  return normalizedUrl;
}

function applyOperationServer(request, operation) {
  if (!operation?.serverOverride || !operation.serverUrls?.[0] || !request?.url) {
    return request;
  }

  return {
    ...request,
    url: applyServerOverride(request.url, operation.serverUrls[0]),
  };
}

function getSpecExample(operations, itemRequest, response) {
  const request = response.originalRequest ?? itemRequest;
  const operation = getOperationForRequest(operations, request, { matchOrigin: true });

  if (!operation) {
    return undefined;
  }

  const specResponse = operation.responses[String(response.code)] ?? operation.responses.default;
  const contentType = getResponseContentType(response);
  const mediaTypes = specResponse?.content ?? {};
  const mediaTypeKey = Object.keys(mediaTypes).find(
    (candidate) => candidate.toLowerCase() === contentType,
  ) ?? (Object.keys(mediaTypes).length === 1 ? Object.keys(mediaTypes)[0] : null);

  if (!mediaTypeKey) {
    return undefined;
  }

  const example = selectMediaTypeExample(mediaTypes[mediaTypeKey]);
  if (!example) return undefined;
  return {
    body: formatExampleBody(example.value, mediaTypeKey.toLowerCase()),
    synthetic: example.synthetic,
  };
}

// Preserve stable Postman metadata from the checked-in collection and normalize line endings.
export function stabilizeCollection(
  openapiPath,
  collectionPath,
  previousCollection,
  { hostRouting = false } = {},
) {
  const openapi = JSON.parse(readFileSync(openapiPath, "utf8"));
  const collection = JSON.parse(readFileSync(collectionPath, "utf8"));
  const operations = buildOperationIndex(openapi);
  const previousIndex = previousCollection ? buildExistingCollectionIndex(previousCollection) : null;
  const responseKeys = new Set();

  if (previousIndex?.postmanId) {
    collection.info._postman_id = previousIndex.postmanId;
  }

  if (previousCollection?.variable && Array.isArray(collection.variable)) {
    collection.variable = mergeCollectionVariables(collection.variable, previousCollection.variable);
  }

  visitItems(collection.item, (item, ancestors) => {
    const itemKey = getItemKey(ancestors, item);
    const previousItem = previousIndex?.items.get(itemKey);

    if (previousItem?.id) {
      item.id = previousItem.id;
    }

    if (item.request?.url) {
      item.request.url = normalizePostmanUrl(item.request.url);
    }

    if (previousItem?.request && item.request) {
      item.request = mergeRequestExamples(item.request, previousItem.request);
    }

    if (hostRouting) {
      item.request = applyOperationServer(
        item.request,
        getOperationForRequest(operations, item.request),
      );
    }

    const evidenceOperation = getOperationForRequest(operations, item.request, { matchOrigin: true });
    const operationEvidence = evidenceOperation?.evidence;
    if (operationEvidence?.length) {
      item["x-nodoc-evidence"] = { observations: operationEvidence, omittedObservationCount: evidenceOperation.evidenceOmittedCount, observedOnly: true };
    }

    for (const response of item.response ?? []) {
      // Match either spelling so adding or removing the qualifier preserves identity.
      const key = getResponseKey(itemKey, item.request, response);
      const syntheticName = syntheticResponseName(response);
      const qualifiedKey = getResponseKey(itemKey, item.request, response, syntheticName);
      const legacy = previousIndex?.responses.get(key);
      const qualified = previousIndex?.responses.get(qualifiedKey);
      if ((legacy && qualified && legacy !== qualified) || responseKeys.has(key) || responseKeys.has(qualifiedKey)) {
        throw new Error(`Ambiguous Postman response: ${key}`);
      }
      responseKeys.add(key);
      responseKeys.add(qualifiedKey);
      const previousResponse = legacy ?? qualified;

      if (previousResponse?.id) {
        response.id = previousResponse.id;
      }

      if (response.originalRequest?.url) {
        response.originalRequest.url = normalizePostmanUrl(response.originalRequest.url);
      }

      if (previousResponse?.originalRequest && response.originalRequest) {
        response.originalRequest = mergeRequestExamples(
          response.originalRequest,
          previousResponse.originalRequest,
        );
      }

      if (hostRouting) {
        response.originalRequest = applyOperationServer(
          response.originalRequest,
          getOperationForRequest(operations, response.originalRequest),
        );
      }

      const example = getSpecExample(operations, item.request, response);

      if (example?.body !== undefined) {
        response.body = example.body;
        if (example.synthetic) response.name = syntheticName;
        continue;
      }

      if (previousResponse && previousResponse.body !== undefined) {
        response.body = previousResponse.body;
        if (qualified) response.name = syntheticName;
      }
    }
  });

  if (hostRouting) {
    validatePostmanServerRouting(operations, collection, openapi.info?.title ?? "OpenAPI/Postman collection");
  }

  writeFileSync(collectionPath, `${JSON.stringify(collection, null, 4)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
const options = parseCollectionOptions(process.argv.slice(2), process.env.NODOC_COLLECTIONS ?? "");
if (!options.check) mkdirSync(outputDir, { recursive: true });

const tempDir = mkdtempSync(path.join(os.tmpdir(), "nodoc-postman-"));

try {
  for (const definition of options.definitions) {
    const collectionPath = path.join(repoRoot, definition.output);
    const previousBytes = existsSync(collectionPath) ? readFileSync(collectionPath) : null;
    const previousCollection = previousBytes ? JSON.parse(previousBytes.toString("utf8")) : null;
    const generatedPath = options.check ? path.join(tempDir, path.basename(definition.output)) : collectionPath;
    const bundledJsonPath = path.join(
      tempDir,
      `${path.basename(definition.output, ".json")}.bundled.json`,
    );

    console.log(`\n==> Generating ${definition.name}`);

    runPostmanTool(redoclyCli, [
      "bundle",
      definition.spec,
      "--ext",
      "json",
      "-o",
      bundledJsonPath,
    ]);

    runPostmanTool(postmanCli, [
      "-s",
      bundledJsonPath,
      "-o",
      generatedPath,
      "-p",
      "-c",
      "postman_to_openapi.json",
    ]);

    stabilizeCollection(
      bundledJsonPath,
      generatedPath,
      previousCollection,
      { hostRouting: definition.hostRouting },
    );
    if (options.check) {
      assertCollectionParity(previousBytes, readFileSync(generatedPath), definition.output);
      console.log(`Verified ${definition.name} collection parity`);
    }
  }
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
}
