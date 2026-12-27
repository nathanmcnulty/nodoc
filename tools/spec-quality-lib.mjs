import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { load } from "@scalar/openapi-parser";
import { normalizeAutomationEvidence, normalizeBehavior } from "./operation-behavior.mjs";
import { readFiles } from "@scalar/openapi-parser/plugins/read-files";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(__dirname, "..");
const specificationsDir = path.join(repoRoot, "specifications");
const gitHubRepositoryUrl = "https://github.com/nathanmcnulty/nodoc";
const rawGitHubRepositoryUrl =
  "https://raw.githubusercontent.com/nathanmcnulty/nodoc/main";
const httpMethods = new Set([
  "get",
  "put",
  "post",
  "patch",
  "delete",
  "head",
  "options",
  "trace",
]);

function uniqueOrdered(values) {
  if (!Array.isArray(values)) {
    throw new Error("Expected an array of strings.");
  }

  const seen = new Set();
  const ordered = [];

  for (const value of values) {
    if (typeof value !== "string") {
      throw new Error("Expected an array of strings.");
    }

    const normalized = value.trim();
    if (!normalized || seen.has(normalized)) {
      continue;
    }

    seen.add(normalized);
    ordered.push(normalized);
  }

  return ordered;
}

function cloneObject(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function decodePointerToken(token) {
  return token.replaceAll("~1", "/").replaceAll("~0", "~");
}

function getByPointer(root, pointer) {
  if (!pointer || pointer === "#") {
    return root;
  }

  const normalized = pointer.startsWith("#") ? pointer.slice(1) : pointer;
  if (!normalized) {
    return root;
  }

  return normalized.split("/").slice(1).reduce((current, part) => {
    if (current === undefined || current === null) {
      return undefined;
    }

    return current[decodePointerToken(part)];
  }, root);
}

function splitReference(value) {
  const [filePart, fragmentPart] = value.split("#");
  return {
    filePart: filePart || "",
    fragment: fragmentPart ? `#${fragmentPart}` : "#",
  };
}

function isHttpUrl(value) {
  return /^https?:\/\//iu.test(value || "");
}

function resolveReferenceFile(currentFile, refFile) {
  if (!refFile) {
    return currentFile;
  }

  if (isHttpUrl(refFile)) {
    return refFile;
  }

  if (isHttpUrl(currentFile)) {
    return new URL(refFile, currentFile).toString();
  }

  const currentDir =
    currentFile && currentFile.includes("/")
      ? currentFile.slice(0, currentFile.lastIndexOf("/"))
      : ".";

  return path.posix.normalize(path.posix.join(currentDir, refFile));
}

function createSpecificationMap(fileSystem) {
  return new Map(
    fileSystem.filesystem
      .filter((entry) => entry.isEntrypoint || entry.filename)
      .map((entry) => [entry.filename || ".", entry.specification]),
  );
}

function bundleSpecification(fileSystem) {
  const entry =
    fileSystem.filesystem.find((item) => item.isEntrypoint) || fileSystem;
  const specificationMap = createSpecificationMap(fileSystem);
  const cache = new Map();

  function expandNode(node, currentFile, stack = []) {
    if (Array.isArray(node)) {
      return node.map((item) => expandNode(item, currentFile, stack));
    }

    if (!node || typeof node !== "object") {
      return node;
    }

    if (typeof node.$ref === "string") {
      const { filePart, fragment } = splitReference(node.$ref);
      const targetFile = resolveReferenceFile(currentFile, filePart);
      const cacheKey = `${targetFile}|${fragment}`;

      if (stack.includes(cacheKey)) {
        return cloneObject(node);
      }

      if (cache.has(cacheKey)) {
        const siblings = Object.fromEntries(
          Object.entries(node).filter(([key]) => key !== "$ref"),
        );
        return Object.keys(siblings).length > 0
          ? {
              ...cloneObject(cache.get(cacheKey)),
              ...expandNode(siblings, currentFile, stack),
            }
          : cloneObject(cache.get(cacheKey));
      }

      const root = specificationMap.get(targetFile);
      if (!root) {
        throw new Error(
          `Unable to resolve external reference "${node.$ref}" from "${currentFile}"`,
        );
      }

      const target = getByPointer(root, fragment);
      if (typeof target === "undefined") {
        throw new Error(
          `Unable to resolve pointer "${fragment}" in "${targetFile}"`,
        );
      }

      const expanded = expandNode(target, targetFile, [...stack, cacheKey]);
      cache.set(cacheKey, cloneObject(expanded));

      const siblings = Object.fromEntries(
        Object.entries(node).filter(([key]) => key !== "$ref"),
      );
      return Object.keys(siblings).length > 0
        ? { ...cloneObject(expanded), ...expandNode(siblings, currentFile, stack) }
        : cloneObject(expanded);
    }

    return Object.fromEntries(
      Object.entries(node).map(([key, value]) => [
        key,
        expandNode(value, currentFile, stack),
      ]),
    );
  }

  return expandNode(entry.specification, ".");
}

export async function loadBundledSpecification(specPath, { snapshot } = {}) {
  const files = readFiles();
  // The parser uses the same reader for the entrypoint and resolved $ref files.
  const reader = snapshot ? {
    ...files,
    get: filename => snapshot.get(path.resolve(filename))?.toString("utf8"),
  } : files;
  const fileSystem = await load(specPath, { plugins: [reader] });

  return bundleSpecification(fileSystem);
}

function countMatches(text, pattern) {
  return text.match(pattern)?.length ?? 0;
}

function hasExamples(content) {
  return Object.values(content ?? {}).some((mediaType) => {
    if (!mediaType || typeof mediaType !== "object") {
      return false;
    }

    const schema = mediaType.schema && typeof mediaType.schema === "object"
      ? mediaType.schema
      : {};
    return (
      Object.hasOwn(mediaType, "example")
      || Object.hasOwn(mediaType, "examples")
      || Object.hasOwn(schema, "example")
      || Object.hasOwn(schema, "examples")
    );
  });
}

function getServerUrls(servers) {
  return (Array.isArray(servers) ? servers : [])
    .map((server) => server?.url)
    .filter((url) => typeof url === "string" && url.trim());
}

export function getEffectiveServerUrls(specification, pathItem, operation) {
  if (Array.isArray(operation?.servers)) {
    return getServerUrls(operation.servers);
  }
  if (Array.isArray(pathItem?.servers)) {
    return getServerUrls(pathItem.servers);
  }
  return getServerUrls(specification.servers);
}

export function getPreferredServerUrls(specification, pathItem, operation) {
  if (Array.isArray(operation?.servers)) {
    return getServerUrls(operation.servers);
  }
  if (Array.isArray(pathItem?.servers)) {
    return getServerUrls(pathItem.servers);
  }
  return getServerUrls(specification.servers).slice(0, 1);
}

export function getScopeServerUrls(specification) {
  return uniqueOrdered([
    ...getServerUrls(specification.servers),
    ...Object.values(specification.paths ?? {}).flatMap((pathItem) => [
      ...getServerUrls(pathItem?.servers),
      ...Object.entries(pathItem ?? {})
        .filter(([method, operation]) => (
          httpMethods.has(method)
          && operation
          && typeof operation === "object"
        ))
        .flatMap(([, operation]) => getServerUrls(operation.servers)),
    ]),
  ]);
}

function getOperationEntries(specification) {
  return Object.entries(specification.paths ?? {}).flatMap(([pathname, pathItem]) => (
    Object.entries(pathItem ?? {})
      .filter(([method, operation]) => httpMethods.has(method) && operation && typeof operation === "object")
      .map(([method, operation]) => ({
        effectiveServerUrls: getEffectiveServerUrls(specification, pathItem, operation),
        method: method.toUpperCase(),
        operation,
        path: pathname,
      }))
  ));
}

export function normalizeCanonicalPath(pathname) {
  return `/${String(pathname ?? "")
    .replace(/^\/+|\/+$/gu, "")
    .replace(/\/+/gu, "/")
    .replace(/\{\{([^{}]+)\}\}/gu, "{$1}")
    .replace(/:([^/]+)/gu, "{$1}")}`;
}

export function canonicalOperationKey({ method, path: pathname }) {
  return `${String(method).toUpperCase()} ${normalizeCanonicalPath(pathname)}`;
}

function normalizeServerHost(url) {
  const templatedUrl = String(url).replace(/\{[^{}]+\}/gu, "server-variable");
  const parsedUrl = new URL(templatedUrl);
  return parsedUrl.host.toLowerCase();
}

function getPostmanVariableValue(collection, name) {
  const entry = (collection?.variable ?? []).find((candidate) => candidate?.key === name);
  return typeof entry?.value === "string" ? entry.value : undefined;
}

function getPostmanHost(url, collection) {
  const hostSegments = Array.isArray(url?.host) ? url.host : [];
  if (hostSegments.length === 0) {
    return typeof url?.raw === "string" && /^https?:\/\//iu.test(url.raw)
      ? normalizeServerHost(url.raw)
      : null;
  }

  if (hostSegments.length === 1) {
    const variableMatch = /^\{\{([^{}]+)\}\}$/u.exec(hostSegments[0]);
    if (variableMatch) {
      const variableValue = getPostmanVariableValue(collection, variableMatch[1]);
      return variableValue ? normalizeServerHost(variableValue) : null;
    }
  }

  const expandedHost = hostSegments.map((segment) => {
    const variableMatch = /^\{\{([^{}]+)\}\}$/u.exec(String(segment));
    return variableMatch
      ? (getPostmanVariableValue(collection, variableMatch[1]) ?? segment)
      : segment;
  }).join(".");

  return normalizeServerHost(`https://${expandedHost}`);
}

function getPostmanItems(items, output = [], collection) {
  for (const item of items ?? []) {
    if (item?.request) {
      const pathname = Array.isArray(item.request.url?.path)
        ? `/${item.request.url.path.join("/")}`
        : null;
      if (pathname && item.request.method) {
        const entry = {
          key: canonicalOperationKey({ method: item.request.method, path: pathname }),
          method: String(item.request.method).toUpperCase(),
          path: normalizeCanonicalPath(pathname),
        };
        if (collection) {
          entry.host = getPostmanHost(item.request.url, collection);
        }
        output.push(entry);
      }
    }
    getPostmanItems(item?.item, output, collection);
  }
  return output;
}

export function reconcileOpenApiPostman(operations, collection) {
  const openapi = operations.map((entry) => ({
    key: canonicalOperationKey(entry),
    method: entry.method,
    path: normalizeCanonicalPath(entry.path),
    operationId: entry.operationId ?? null,
  }));
  const postman = getPostmanItems(collection?.item);
  const postmanKeys = new Set(postman.map((entry) => entry.key));
  const openapiKeys = new Set(openapi.map((entry) => entry.key));
  const emitted = openapi.filter((entry) => postmanKeys.has(entry.key));
  const unresolved = openapi.filter((entry) => !postmanKeys.has(entry.key));
  const postmanOnly = postman.filter((entry) => !openapiKeys.has(entry.key));

  return {
    schemaVersion: 1,
    openapiOperationCount: openapi.length,
    postmanRequestCount: postman.length,
    emitted,
    intentionallyFiltered: [],
    orphaned: postmanOnly,
    duplicateShadowed: [],
    unresolved,
    counts: {
      emitted: emitted.length,
      intentionallyFiltered: 0,
      orphaned: postmanOnly.length,
      duplicateShadowed: 0,
      unresolved: unresolved.length,
    },
  };
}

export function reconcileOperationSets(openapiOperations, postmanCollection, options = {}) {
  const duplicateShadowed = options.duplicateShadowed ?? [];
  const intentionallyFiltered = options.intentionallyFiltered ?? [];
  const aliases = options.aliases ?? [];
  const base = reconcileOpenApiPostman(openapiOperations, postmanCollection);
  const shadowedKeys = new Set(duplicateShadowed.map((entry) => entry.key));
  const filteredKeys = new Set(intentionallyFiltered.map((entry) => entry.key));
  const aliasKeys = new Set(aliases.map((entry) => entry.key));
  const unresolved = base.unresolved.filter(
    (entry) => !shadowedKeys.has(entry.key) && !filteredKeys.has(entry.key),
  );
  const emitted = base.emitted.filter(
    (entry) => !shadowedKeys.has(entry.key) && !filteredKeys.has(entry.key) && !aliasKeys.has(entry.key),
  );

  return {
    ...base,
    emitted,
    intentionallyFiltered,
    postmanFiltered: base.emitted.filter((entry) => filteredKeys.has(entry.key)),
    duplicateShadowed,
    aliases,
    unresolved,
    counts: {
      emitted: emitted.length,
      intentionallyFiltered: intentionallyFiltered.length,
      orphaned: base.orphaned.length,
      duplicateShadowed: duplicateShadowed.length,
      aliases: aliases.length,
      unresolved: unresolved.length,
    },
  };
}

export function validatePostmanServerRouting(
  operations,
  collection,
  context = "OpenAPI/Postman collection",
) {
  const openapi = operations.map((entry) => ({
    key: canonicalOperationKey(entry),
    method: entry.method,
    path: normalizeCanonicalPath(entry.path),
    operationId: entry.operationId ?? null,
    serverUrls: entry.serverUrls ?? entry.effectiveServerUrls ?? [],
  }));
  const postman = getPostmanItems(collection?.item, [], collection);
  const postmanByKey = new Map(postman.map((entry) => [entry.key, entry]));
  const mismatches = [];

  for (const operation of openapi) {
    if (!Array.isArray(operation.serverUrls) || operation.serverUrls.length === 0) {
      continue;
    }

    const request = postmanByKey.get(operation.key);
    const expectedHosts = operation.serverUrls.map(normalizeServerHost);
    const actualHost = request?.host ?? null;

    if (!request || !expectedHosts.includes(actualHost)) {
      mismatches.push({
        key: operation.key,
        operationId: operation.operationId,
        expectedHosts,
        actualHost,
      });
    }
  }

  if (mismatches.length > 0) {
    const details = mismatches
      .map((entry) => (
        `${entry.key} expected ${entry.expectedHosts.join("|")} but generated ${entry.actualHost ?? "missing"}`
      ))
      .join("; ");
    throw new Error(`${context} has invalid server routing (${details}).`);
  }

  return {
    operationCount: openapi.length,
    requestCount: postman.length,
    validatedOperationCount: openapi.filter((entry) => entry.serverUrls.length > 0).length,
    mismatches: [],
  };
}

function getOperations(specification) {
  return getOperationEntries(specification).map(({ operation }) => operation);
}

export function validateOperationIds(specification, context = "OpenAPI specification") {
  const entries = getOperationEntries(specification);
  const missing = entries
    .filter(({ operation }) => typeof operation.operationId !== "string" || !operation.operationId.trim())
    .map(({ method, path: operationPath }) => `${method} ${operationPath}`);
  const ids = entries
    .map(({ operation }) => operation.operationId)
    .filter((operationId) => typeof operationId === "string" && operationId.trim());
  const duplicateIds = [...new Set(ids.filter((operationId, index) => ids.indexOf(operationId) !== index))]
    .sort((left, right) => left.localeCompare(right));

  if (missing.length === 0 && duplicateIds.length === 0) {
    return { operationCount: entries.length, operationIds: ids.length };
  }

  const details = [];
  if (missing.length > 0) {
    details.push(`missing: ${missing.join(", ")}`);
  }
  if (duplicateIds.length > 0) {
    details.push(`duplicates: ${duplicateIds.join(", ")}`);
  }

  throw new Error(`${context} has invalid operation IDs (${details.join("; ")}).`);
}

function normalizeLiveCaptureMetadata(value, context) {
  if (value === undefined) {
    return null;
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${context} has an invalid x-nodoc-live-capture payload.`);
  }

  if (typeof value.source !== "string") {
    throw new Error(`${context} has an invalid x-nodoc-live-capture.source value.`);
  }

  const source = value.source.trim();
  if (!source) {
    throw new Error(`${context} is missing x-nodoc-live-capture.source.`);
  }

  if (!Array.isArray(value.browsedPages)) {
    throw new Error(`${context} has an invalid x-nodoc-live-capture.browsedPages value.`);
  }

  let browsedPages;
  try {
    browsedPages = uniqueOrdered(value.browsedPages);
  } catch {
    throw new Error(`${context} has an invalid x-nodoc-live-capture.browsedPages value.`);
  }

  if (browsedPages.length === 0) {
    throw new Error(`${context} must include at least one x-nodoc-live-capture.browsedPages entry.`);
  }

  let additionalPageCount = 0;
  if (value.additionalPageCount !== undefined) {
    if (!Number.isInteger(value.additionalPageCount) || value.additionalPageCount < 0) {
      throw new Error(`${context} has an invalid x-nodoc-live-capture.additionalPageCount value.`);
    }

    additionalPageCount = value.additionalPageCount;
  }

  return {
    source,
    browsedPages,
    additionalPageCount,
  };
}

function normalizeOperationContextString(value, context, fieldName) {
  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== "string") {
    throw new Error(`${context} has an invalid ${fieldName} value.`);
  }

  const normalized = value.trim();
  if (!normalized) {
    throw new Error(`${context} is missing ${fieldName}.`);
  }

  return normalized;
}

function normalizeRequiredOperationContextString(value, context, fieldName) {
  const normalized = normalizeOperationContextString(value, context, fieldName);
  if (normalized === undefined) {
    throw new Error(`${context} is missing ${fieldName}.`);
  }

  return normalized;
}

function normalizeOperationContextPath(value, context, fieldName) {
  const normalized = normalizeOperationContextString(value, context, fieldName);
  if (normalized === undefined) {
    return undefined;
  }

  if (!normalized.startsWith("/")) {
    throw new Error(`${context} has an invalid ${fieldName} value.`);
  }

  return normalized;
}

function normalizeOperationContextStringArray(value, context, fieldName) {
  if (value === undefined) {
    return undefined;
  }

  if (!Array.isArray(value)) {
    throw new Error(`${context} has an invalid ${fieldName} value.`);
  }

  let normalized;
  try {
    normalized = uniqueOrdered(value);
  } catch {
    throw new Error(`${context} has an invalid ${fieldName} value.`);
  }

  if (normalized.length === 0) {
    throw new Error(`${context} must include at least one ${fieldName} entry.`);
  }

  return normalized;
}

const authProfileSecretDetectors = [
  {
    label: "JWT-like token",
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/u,
  },
  {
    label: "Bearer token",
    pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/iu,
  },
  {
    label: "cookie or header assignment",
    pattern: /\b(?:sccauth|xsrf-token|x-xsrf-token|rootauthtoken|spaauthcookie|oidcauthcookie|ajaxsessionkey|s\.ajaxsessionkey|s\.sessid|s\.usertenantid|x-portal-routekey|userloginref|estsauth|estsauthpersistent|authorization)\b\s*[:=]\s*["']?[A-Za-z0-9%._~+/=-]{20,}/iu,
  },
];

function findAuthProfileSecretMaterial(value, currentPath = "") {
  if (typeof value === "string") {
    const matchedDetector = authProfileSecretDetectors.find(({ pattern }) => pattern.test(value));
    return matchedDetector
      ? {
          path: currentPath || "value",
          label: matchedDetector.label,
        }
      : null;
  }

  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      const match = findAuthProfileSecretMaterial(item, `${currentPath}[${index}]`);
      if (match) {
        return match;
      }
    }

    return null;
  }

  if (!value || typeof value !== "object") {
    return null;
  }

  for (const [key, nestedValue] of Object.entries(value)) {
    const nextPath = currentPath ? `${currentPath}.${key}` : key;
    const match = findAuthProfileSecretMaterial(nestedValue, nextPath);
    if (match) {
      return match;
    }
  }

  return null;
}

function assertRedactedAuthProfileValue(value, context) {
  const match = findAuthProfileSecretMaterial(value);
  if (!match) {
    return;
  }

  throw new Error(
    `${context} ${match.path} contains secret-looking auth material (${match.label}). Store only normalized cookie names, claim summaries, and header names.`,
  );
}

function normalizeHeaderProfileEntries(value, context, fieldName) {
  if (value === undefined) {
    return [];
  }

  if (!Array.isArray(value)) {
    throw new Error(`${context} has an invalid ${fieldName} value.`);
  }

  const seenNames = new Set();
  return value.map((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`${context} has an invalid ${fieldName}[${index}] value.`);
    }

    const name = normalizeRequiredOperationContextString(
      entry.name,
      `${context} ${fieldName}[${index}]`,
      "name",
    );

    const normalizedName = name.toLowerCase();
    if (seenNames.has(normalizedName)) {
      throw new Error(`${context} includes duplicate ${fieldName} entries for ${name}.`);
    }

    seenNames.add(normalizedName);

    const description = normalizeOperationContextString(
      entry.description,
      `${context} ${fieldName}[${index}]`,
      "description",
    );

    const header = { name };
    if (description !== undefined) {
      header.description = description;
    }

    const headerValue = normalizeOperationContextString(
      entry.value,
      `${context} ${fieldName}[${index}]`,
      "value",
    );
    if (headerValue !== undefined) {
      header.value = headerValue;
    }

    return header;
  });
}

function normalizeHeaderProfiles(value, context) {
  if (value === undefined) {
    return {};
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${context} has an invalid x-nodoc-headerProfiles payload.`);
  }

  return Object.fromEntries(
    Object.entries(value).map(([profileName, profileValue]) => {
      const profileContext = `${context} header profile ${profileName}`;
      if (!profileValue || typeof profileValue !== "object" || Array.isArray(profileValue)) {
        throw new Error(`${profileContext} has an invalid value.`);
      }

      const description = normalizeOperationContextString(
        profileValue.description,
        profileContext,
        "description",
      );
      const notes = normalizeOperationContextStringArray(
        profileValue.notes,
        profileContext,
        "notes",
      );
      const requiredHeaders = normalizeHeaderProfileEntries(
        profileValue.requiredHeaders,
        profileContext,
        "requiredHeaders",
      );
      const observedHeaders = normalizeHeaderProfileEntries(
        profileValue.observedHeaders,
        profileContext,
        "observedHeaders",
      );

      if (requiredHeaders.length === 0 && observedHeaders.length === 0) {
        throw new Error(`${profileContext} must include at least one header entry.`);
      }

      return [
        profileName,
        {
          description,
          ...(notes ? { notes } : {}),
          ...(requiredHeaders.length > 0 ? { requiredHeaders } : {}),
          ...(observedHeaders.length > 0 ? { observedHeaders } : {}),
        },
      ];
    }),
  );
}

function normalizeNamedValueEntries(value, context, fieldName) {
  if (value === undefined) {
    return [];
  }

  if (!Array.isArray(value)) {
    throw new Error(`${context} has an invalid ${fieldName} value.`);
  }

  const seenNames = new Set();
  return value.map((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`${context} has an invalid ${fieldName}[${index}] value.`);
    }

    const entryContext = `${context} ${fieldName}[${index}]`;
    const name = normalizeRequiredOperationContextString(entry.name, entryContext, "name");
    const normalizedName = name.toLowerCase();
    if (seenNames.has(normalizedName)) {
      throw new Error(`${context} includes duplicate ${fieldName} entries for ${name}.`);
    }

    seenNames.add(normalizedName);

    const description = normalizeOperationContextString(
      entry.description,
      entryContext,
      "description",
    );
    const notes = normalizeOperationContextStringArray(entry.notes, entryContext, "notes");
    const values = normalizeOperationContextStringArray(entry.values, entryContext, "values");

    if (description === undefined && notes === undefined && values === undefined) {
      throw new Error(`${entryContext} must include at least one descriptive field.`);
    }

    return {
      name,
      ...(description !== undefined ? { description } : {}),
      ...(values !== undefined ? { values } : {}),
      ...(notes !== undefined ? { notes } : {}),
    };
  });
}

function normalizeAuthProfilePrincipalContext(value, context) {
  if (value === undefined) {
    return undefined;
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${context} has an invalid principalContext value.`);
  }

  const principalContext = `${context} principalContext`;
  const label = normalizeRequiredOperationContextString(value.label, principalContext, "label");
  const privilegeLevel = normalizeRequiredOperationContextString(
    value.privilegeLevel,
    principalContext,
    "privilegeLevel",
  );
  const validPrivilegeLevels = new Set([
    "maximum-observed",
    "representative",
    "least-privilege",
    "unknown",
  ]);

  if (!validPrivilegeLevels.has(privilegeLevel)) {
    throw new Error(`${principalContext} has an invalid privilegeLevel value.`);
  }

  const notes = normalizeOperationContextStringArray(value.notes, principalContext, "notes");
  return {
    label,
    privilegeLevel,
    ...(notes !== undefined ? { notes } : {}),
  };
}

function normalizeAuthProfileCookies(value, context) {
  if (value === undefined) {
    return [];
  }

  if (!Array.isArray(value)) {
    throw new Error(`${context} has an invalid cookies value.`);
  }

  const seenNames = new Set();
  return value.map((cookie, index) => {
    if (!cookie || typeof cookie !== "object" || Array.isArray(cookie)) {
      throw new Error(`${context} has an invalid cookies[${index}] value.`);
    }

    const cookieContext = `${context} cookies[${index}]`;
    const name = normalizeRequiredOperationContextString(cookie.name, cookieContext, "name");
    const normalizedName = name.toLowerCase();
    if (seenNames.has(normalizedName)) {
      throw new Error(`${context} includes duplicate cookies entries for ${name}.`);
    }

    seenNames.add(normalizedName);

    const description = normalizeOperationContextString(cookie.description, cookieContext, "description");
    const notes = normalizeOperationContextStringArray(cookie.notes, cookieContext, "notes");
    const attributes = normalizeNamedValueEntries(cookie.attributes, cookieContext, "attributes");

    if (description === undefined && notes === undefined && attributes.length === 0) {
      throw new Error(`${cookieContext} must include a description, notes, or attributes.`);
    }

    return {
      name,
      ...(description !== undefined ? { description } : {}),
      ...(attributes.length > 0 ? { attributes } : {}),
      ...(notes !== undefined ? { notes } : {}),
    };
  });
}

function normalizeAuthProfileTokens(value, context) {
  if (value === undefined) {
    return [];
  }

  if (!Array.isArray(value)) {
    throw new Error(`${context} has an invalid tokens value.`);
  }

  const validTokenTypes = new Set(["jwt", "opaque", "unknown"]);
  const validCarriers = new Set([
    "authorization-header",
    "cookie",
    "response-body",
    "query",
    "request-body",
    "portal-memory",
    "unknown",
  ]);
  const seenNames = new Set();

  return value.map((token, index) => {
    if (!token || typeof token !== "object" || Array.isArray(token)) {
      throw new Error(`${context} has an invalid tokens[${index}] value.`);
    }

    const tokenContext = `${context} tokens[${index}]`;
    const name = normalizeRequiredOperationContextString(token.name, tokenContext, "name");
    const normalizedName = name.toLowerCase();
    if (seenNames.has(normalizedName)) {
      throw new Error(`${context} includes duplicate tokens entries for ${name}.`);
    }

    seenNames.add(normalizedName);

    const description = normalizeOperationContextString(token.description, tokenContext, "description");
    const tokenType = normalizeOperationContextString(token.tokenType, tokenContext, "tokenType");
    if (tokenType !== undefined && !validTokenTypes.has(tokenType)) {
      throw new Error(`${tokenContext} has an invalid tokenType value.`);
    }

    const carrier = normalizeOperationContextString(token.carrier, tokenContext, "carrier");
    if (carrier !== undefined && !validCarriers.has(carrier)) {
      throw new Error(`${tokenContext} has an invalid carrier value.`);
    }

    const issuer = normalizeOperationContextString(token.issuer, tokenContext, "issuer");
    const audiences = normalizeOperationContextStringArray(token.audiences, tokenContext, "audiences");
    const scopes = normalizeOperationContextStringArray(token.scopes, tokenContext, "scopes");
    const roles = normalizeOperationContextStringArray(token.roles, tokenContext, "roles");
    const claims = normalizeNamedValueEntries(token.claims, tokenContext, "claims");
    const notes = normalizeOperationContextStringArray(token.notes, tokenContext, "notes");

    if (
      description === undefined
      && tokenType === undefined
      && carrier === undefined
      && issuer === undefined
      && audiences === undefined
      && scopes === undefined
      && roles === undefined
      && claims.length === 0
      && notes === undefined
    ) {
      throw new Error(`${tokenContext} must include at least one token detail.`);
    }

    return {
      name,
      ...(description !== undefined ? { description } : {}),
      ...(tokenType !== undefined ? { tokenType } : {}),
      ...(carrier !== undefined ? { carrier } : {}),
      ...(issuer !== undefined ? { issuer } : {}),
      ...(audiences !== undefined ? { audiences } : {}),
      ...(scopes !== undefined ? { scopes } : {}),
      ...(roles !== undefined ? { roles } : {}),
      ...(claims.length > 0 ? { claims } : {}),
      ...(notes !== undefined ? { notes } : {}),
    };
  });
}

function normalizeAuthProfileFlows(value, context, fieldName) {
  if (value === undefined) {
    return [];
  }

  if (!Array.isArray(value)) {
    throw new Error(`${context} has an invalid ${fieldName} value.`);
  }

  const seenNames = new Set();
  return value.map((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`${context} has an invalid ${fieldName}[${index}] value.`);
    }

    const entryContext = `${context} ${fieldName}[${index}]`;
    const name = normalizeRequiredOperationContextString(entry.name, entryContext, "name");
    const normalizedName = name.toLowerCase();
    if (seenNames.has(normalizedName)) {
      throw new Error(`${context} includes duplicate ${fieldName} entries for ${name}.`);
    }

    seenNames.add(normalizedName);

    const description = normalizeOperationContextString(entry.description, entryContext, "description");
    const sourcePath = normalizeOperationContextPath(entry.sourcePath, entryContext, "sourcePath");
    const targetResources = normalizeOperationContextStringArray(
      entry.targetResources,
      entryContext,
      "targetResources",
    );
    const notes = normalizeOperationContextStringArray(entry.notes, entryContext, "notes");

    if (
      description === undefined
      && sourcePath === undefined
      && targetResources === undefined
      && notes === undefined
    ) {
      throw new Error(`${entryContext} must include at least one descriptive field.`);
    }

    return {
      name,
      ...(description !== undefined ? { description } : {}),
      ...(sourcePath !== undefined ? { sourcePath } : {}),
      ...(targetResources !== undefined ? { targetResources } : {}),
      ...(notes !== undefined ? { notes } : {}),
    };
  });
}

function normalizeAuthProfileSignals(value, context) {
  if (value === undefined) {
    return [];
  }

  if (!Array.isArray(value)) {
    throw new Error(`${context} has an invalid permissionSignals value.`);
  }

  const seenNames = new Set();
  return value.map((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`${context} has an invalid permissionSignals[${index}] value.`);
    }

    const entryContext = `${context} permissionSignals[${index}]`;
    const name = normalizeRequiredOperationContextString(entry.name, entryContext, "name");
    const normalizedName = name.toLowerCase();
    if (seenNames.has(normalizedName)) {
      throw new Error(`${context} includes duplicate permissionSignals entries for ${name}.`);
    }

    seenNames.add(normalizedName);

    const description = normalizeOperationContextString(entry.description, entryContext, "description");
    const sourcePath = normalizeOperationContextPath(entry.sourcePath, entryContext, "sourcePath");
    const notes = normalizeOperationContextStringArray(entry.notes, entryContext, "notes");

    if (sourcePath === undefined) {
      throw new Error(`${entryContext} is missing sourcePath.`);
    }

    return {
      name,
      ...(description !== undefined ? { description } : {}),
      sourcePath,
      ...(notes !== undefined ? { notes } : {}),
    };
  });
}

function normalizeAuthProfiles(value, context) {
  if (value === undefined) {
    return {};
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${context} has an invalid x-nodoc-authProfiles payload.`);
  }

  return Object.fromEntries(
    Object.entries(value).map(([profileName, profileValue]) => {
      const profileContext = `${context} auth profile ${profileName}`;
      if (!profileValue || typeof profileValue !== "object" || Array.isArray(profileValue)) {
        throw new Error(`${profileContext} has an invalid value.`);
      }

      const description = normalizeOperationContextString(
        profileValue.description,
        profileContext,
        "description",
      );
      const notes = normalizeOperationContextStringArray(profileValue.notes, profileContext, "notes");
      const principalContext = normalizeAuthProfilePrincipalContext(profileValue.principalContext, profileContext);
      const cookies = normalizeAuthProfileCookies(profileValue.cookies, profileContext);
      const tokens = normalizeAuthProfileTokens(profileValue.tokens, profileContext);
      const brokerFlows = normalizeAuthProfileFlows(profileValue.brokerFlows, profileContext, "brokerFlows");
      const permissionSignals = normalizeAuthProfileSignals(profileValue.permissionSignals, profileContext);

      if (
        principalContext === undefined
        && cookies.length === 0
        && tokens.length === 0
        && brokerFlows.length === 0
        && permissionSignals.length === 0
      ) {
        throw new Error(`${profileContext} must include at least one structured auth detail.`);
      }

      const normalizedProfile = {
        ...(description !== undefined ? { description } : {}),
        ...(notes !== undefined ? { notes } : {}),
        ...(principalContext !== undefined ? { principalContext } : {}),
        ...(cookies.length > 0 ? { cookies } : {}),
        ...(tokens.length > 0 ? { tokens } : {}),
        ...(brokerFlows.length > 0 ? { brokerFlows } : {}),
        ...(permissionSignals.length > 0 ? { permissionSignals } : {}),
      };

      assertRedactedAuthProfileValue(normalizedProfile, profileContext);

      return [profileName, normalizedProfile];
    }),
  );
}

function normalizeOperationContext(
  value,
  context,
  headerProfileNames = new Set(),
  authProfileNames = new Set(),
) {
  if (value === undefined) {
    return null;
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${context} has an invalid x-nodoc-operation-context payload.`);
  }

  const normalized = {};
  const surface = normalizeOperationContextString(value.surface, context, "surface");
  if (surface !== undefined) {
    normalized.surface = surface;
  }

  const workflows = normalizeOperationContextStringArray(value.workflows, context, "workflows");
  if (workflows !== undefined) {
    normalized.workflows = workflows;
  }

  const permissions = normalizeOperationContextStringArray(value.permissions, context, "permissions");
  if (permissions !== undefined) {
    normalized.permissions = permissions;
  }

  const troubleshooting = normalizeOperationContextStringArray(
    value.troubleshooting,
    context,
    "troubleshooting",
  );
  if (troubleshooting !== undefined) {
    normalized.troubleshooting = troubleshooting;
  }

  if (value.pagination !== undefined) {
    if (!value.pagination || typeof value.pagination !== "object" || Array.isArray(value.pagination)) {
      throw new Error(`${context} has an invalid pagination value.`);
    }
    const paginationContext = `${context} pagination`;
    const style = normalizeOperationContextString(value.pagination.style, paginationContext, "style");
    const validStyles = new Set(["none", "offset", "cursor", "link", "odata", "custom"]);
    if (!validStyles.has(style)) {
      throw new Error(`${paginationContext} has an invalid style value.`);
    }
    const requestParameters = normalizeOperationContextStringArray(
      value.pagination.requestParameters,
      paginationContext,
      "requestParameters",
    );
    const responseFields = normalizeOperationContextStringArray(
      value.pagination.responseFields,
      paginationContext,
      "responseFields",
    );
    const notes = normalizeOperationContextStringArray(value.pagination.notes, paginationContext, "notes");
    normalized.pagination = {
      style,
      ...(requestParameters !== undefined ? { requestParameters } : {}),
      ...(responseFields !== undefined ? { responseFields } : {}),
      ...(notes !== undefined ? { notes } : {}),
    };
  }

  const headerProfile = normalizeOperationContextString(
    value.headerProfile,
    context,
    "headerProfile",
  );
  if (headerProfile !== undefined) {
    if (headerProfileNames.size > 0 && !headerProfileNames.has(headerProfile)) {
      throw new Error(`${context} references unknown header profile ${headerProfile}.`);
    }

    normalized.headerProfile = headerProfile;
  }

  const authProfile = normalizeOperationContextString(
    value.authProfile,
    context,
    "authProfile",
  );
  if (authProfile !== undefined) {
    if (authProfileNames.size > 0 && !authProfileNames.has(authProfile)) {
      throw new Error(`${context} references unknown auth profile ${authProfile}.`);
    }

    normalized.authProfile = authProfile;
  }

  const canonicalPath = normalizeOperationContextPath(
    value.canonicalPath,
    context,
    "canonicalPath",
  );
  if (canonicalPath !== undefined) {
    normalized.canonicalPath = canonicalPath;
  }

  const pathAliases = normalizeOperationContextStringArray(value.pathAliases, context, "pathAliases");
  if (pathAliases !== undefined) {
    for (const alias of pathAliases) {
      if (!alias.startsWith("/")) {
        throw new Error(`${context} has an invalid pathAliases value.`);
      }
    }

    normalized.pathAliases = pathAliases;
  }

  if (value.requestShapes !== undefined) {
    if (!Array.isArray(value.requestShapes)) {
      throw new Error(`${context} has an invalid requestShapes value.`);
    }

    normalized.requestShapes = value.requestShapes.map((shape, index) => {
      if (!shape || typeof shape !== "object" || Array.isArray(shape)) {
        throw new Error(`${context} has an invalid requestShapes[${index}] value.`);
      }

      const shapeContext = `${context} requestShapes[${index}]`;
      const name = normalizeOperationContextString(shape.name, shapeContext, "name");
      const notes = normalizeOperationContextString(shape.notes, shapeContext, "notes");
      const contentType = normalizeOperationContextString(
        shape.contentType,
        shapeContext,
        "contentType",
      );
      const bodyKind = normalizeOperationContextString(shape.bodyKind, shapeContext, "bodyKind");
      const requiredParameters = normalizeOperationContextStringArray(
        shape.requiredParameters,
        shapeContext,
        "requiredParameters",
      );

      return {
        name,
        ...(contentType !== undefined ? { contentType } : {}),
        ...(bodyKind !== undefined ? { bodyKind } : {}),
        ...(requiredParameters !== undefined ? { requiredParameters } : {}),
        ...(notes !== undefined ? { notes } : {}),
      };
    });
  }

  if (value.variants !== undefined) {
    if (!Array.isArray(value.variants)) {
      throw new Error(`${context} has an invalid variants value.`);
    }

    const validVariantLocations = new Set(["query", "body", "header", "path"]);
    normalized.variants = value.variants.map((variant, index) => {
      if (!variant || typeof variant !== "object" || Array.isArray(variant)) {
        throw new Error(`${context} has an invalid variants[${index}] value.`);
      }

      const variantContext = `${context} variants[${index}]`;
      const selector = normalizeOperationContextString(variant.selector, variantContext, "selector");
      const notes = normalizeOperationContextString(variant.notes, variantContext, "notes");
      const knownValues = normalizeOperationContextStringArray(
        variant.knownValues,
        variantContext,
        "knownValues",
      );
      const location = normalizeOperationContextString(
        variant.location,
        variantContext,
        "location",
      );

      if (location !== undefined && !validVariantLocations.has(location)) {
        throw new Error(`${variantContext} has an invalid location value.`);
      }

      return {
        selector,
        ...(location !== undefined ? { location } : {}),
        ...(knownValues !== undefined ? { knownValues } : {}),
        ...(notes !== undefined ? { notes } : {}),
      };
    });
  }

  if (value.availability !== undefined) {
    if (!value.availability || typeof value.availability !== "object" || Array.isArray(value.availability)) {
      throw new Error(`${context} has an invalid availability value.`);
    }

    const availabilityContext = `${context} availability`;
    const level = normalizeOperationContextString(
      value.availability.level,
      availabilityContext,
      "level",
    );
    const validAvailabilityLevels = new Set([
      "global",
      "user-context",
      "tenant-conditional",
      "permission-conditional",
      "feature-gated",
      "preview",
      "request-dependent",
    ]);

    if (!validAvailabilityLevels.has(level)) {
      throw new Error(`${availabilityContext} has an invalid level value.`);
    }

    const notes = normalizeOperationContextStringArray(
      value.availability.notes,
      availabilityContext,
      "notes",
    );

    normalized.availability = {
      level,
      ...(notes !== undefined ? { notes } : {}),
    };
  }

  if (value.provenance !== undefined) {
    if (!Array.isArray(value.provenance)) {
      throw new Error(`${context} has an invalid provenance value.`);
    }

    const validConfidenceLevels = new Set(["high", "medium", "low"]);
    normalized.provenance = value.provenance.map((entry, index) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        throw new Error(`${context} has an invalid provenance[${index}] value.`);
      }

      const provenanceContext = `${context} provenance[${index}]`;
      const source = normalizeOperationContextString(entry.source, provenanceContext, "source");
      const confidence = normalizeOperationContextString(
        entry.confidence,
        provenanceContext,
        "confidence",
      );

      if (!validConfidenceLevels.has(confidence)) {
        throw new Error(`${provenanceContext} has an invalid confidence value.`);
      }

      const notes = normalizeOperationContextStringArray(entry.notes, provenanceContext, "notes");
      const artifactSha256 = normalizeOperationContextString(entry.artifactSha256, provenanceContext, "artifactSha256");
      const reviewDigest = normalizeOperationContextString(entry.reviewDigest, provenanceContext, "reviewDigest");
      const evidenceId = normalizeOperationContextString(entry.evidenceId, provenanceContext, "evidenceId");
      const evidenceBindings = [artifactSha256, reviewDigest, evidenceId].filter(Boolean);
      if (evidenceBindings.length > 0 && (evidenceBindings.length !== 3 || !/^[a-f0-9]{64}$/u.test(artifactSha256) || !/^[a-f0-9]{64}$/u.test(reviewDigest))) {
        throw new Error(`${provenanceContext} immutable observation provenance requires evidenceId plus SHA-256 artifactSha256 and reviewDigest.`);
      }
      return {
        source,
        confidence,
        ...(artifactSha256 !== undefined ? { artifactSha256 } : {}),
        ...(reviewDigest !== undefined ? { reviewDigest } : {}),
        ...(evidenceId !== undefined ? { evidenceId } : {}),
        ...(notes !== undefined ? { notes } : {}),
      };
    });
  }

  if (value.behavior !== undefined) normalized.behavior = normalizeBehavior(value.behavior, `${context} behavior`);
  if (value.automationEvidence !== undefined) normalized.automationEvidence = normalizeAutomationEvidence(value.automationEvidence, `${context} automationEvidence`);
  const secret = findAuthProfileSecretMaterial({ behavior: normalized.behavior, automationEvidence: normalized.automationEvidence });
  if (secret) throw new Error(`${context} contains secret material at ${secret.path}.`);

  if (Object.keys(normalized).length === 0) {
    throw new Error(`${context} must include at least one x-nodoc-operation-context field.`);
  }

  return normalized;
}

function getNormalizedHeaderProfiles(specification, title) {
  return normalizeHeaderProfiles(
    specification["x-nodoc-headerProfiles"],
    `${title} specification`,
  );
}

function getNormalizedAuthProfiles(specification, title) {
  return normalizeAuthProfiles(
    specification["x-nodoc-authProfiles"],
    `${title} specification`,
  );
}

export function getNormalizedOperationContextRecords(specification, title) {
  const headerProfiles = getNormalizedHeaderProfiles(specification, title);
  const authProfiles = getNormalizedAuthProfiles(specification, title);
  const headerProfileNames = new Set(Object.keys(headerProfiles));
  const authProfileNames = new Set(Object.keys(authProfiles));

  return {
    headerProfiles,
    authProfiles,
    operations: getOperationEntries(specification)
      .map(({ method, operation, path: operationPath }) => {
        const operationContext = normalizeOperationContext(
          operation["x-nodoc-operation-context"],
          `${title} ${method} ${operationPath}`,
          headerProfileNames,
          authProfileNames,
        );

        if (!operationContext) {
          return null;
        }

        return {
          method,
          path: operationPath,
          operation,
          operationContext,
        };
      })
      .filter(Boolean),
  };
}

function getPathPrefixes(specification) {
  return Array.from(new Set(
    Object.keys(specification.paths ?? {})
      .filter((pathKey) => typeof pathKey === "string" && pathKey.startsWith("/"))
      .map((pathKey) => {
        const [firstSegment] = pathKey.slice(1).split("/");
        return firstSegment ? `/${firstSegment}/` : "/";
      }),
  )).sort((left, right) => left.localeCompare(right));
}

export function getDocumentationMaturity(quality) {
  if (
    quality.navigationStandardized
    && quality.metadataComplete
    && quality.placeholderCount <= 5
    && quality.successResponseExampleCount >= 3
  ) {
    return {
      label: "Advanced",
      tone: "success",
      description: "Low placeholder debt with multiple response examples.",
    };
  }

  if (
    quality.navigationStandardized
    && quality.metadataComplete
    && quality.placeholderCount <= 50
    && quality.successResponseExampleCount >= 1
  ) {
    return {
      label: "Growing",
      tone: "warning",
      description: "Solid structure with examples, but still meaningful debt to reduce.",
    };
  }

  return {
    label: "Foundational",
    tone: "neutral",
    description: "Usable structure is in place, but examples or placeholder cleanup still lag.",
  };
}

function buildQualityRecord(specRelativePath, bundledSpecification, rawText) {
  const operations = getOperations(bundledSpecification);
  const {
    headerProfiles,
    operations: operationContextRecords,
  } = getNormalizedOperationContextRecords(
    bundledSpecification,
    bundledSpecification.info?.title ?? specRelativePath,
  );
  const tags = bundledSpecification.tags ?? [];
  const tagGroups = bundledSpecification["x-tagGroups"] ?? [];
  const groupedTags = tagGroups.flatMap((group) => group.tags ?? []);
  const ungroupedTagCount = tags.filter((tag) => !groupedTags.includes(tag.name)).length;
  const duplicateGroupedTagCount = Array.from(new Set(
    groupedTags.filter((tag, index) => groupedTags.indexOf(tag) !== index),
  )).length;
  const singleTagGroupCount = tagGroups.filter((group) => (group.tags ?? []).length === 1).length;
  const mirroredTagGroups =
    tags.length > 1
    && tagGroups.length === tags.length
    && singleTagGroupCount === tagGroups.length;
  const hostLikeTagGroupCount = tagGroups.filter((group) => (
    typeof group.name === "string" && (group.name.includes(".") || group.name.includes("/"))
  )).length;
  const requestExampleCount = operations.filter((operation) => (
    hasExamples(operation.requestBody?.content)
  )).length;
  const successResponseExampleCount = operations.filter((operation) => (
    Object.entries(operation.responses ?? {}).some(([status, response]) => {
      if (!String(status).startsWith("2") && status !== "default") {
        return false;
      }

      return response && typeof response === "object" && hasExamples(response.content);
    })
  )).length;
  const placeholderCount =
    countMatches(rawText, /pending/giu)
    + countMatches(rawText, /Unknown body/gu)
    + countMatches(rawText, /Unknown API response/gu)
    + countMatches(rawText, /Unknown API request/gu);
  const evidenceMentionCount =
    countMatches(rawText, /discovered/giu)
    + countMatches(rawText, /capture/giu)
    + countMatches(rawText, /traffic/giu)
    + countMatches(rawText, /bundle/giu)
    + countMatches(rawText, /probe/giu);

  const quality = {
    title: bundledSpecification.info?.title ?? specRelativePath,
    specPath: specRelativePath.replaceAll("\\", "/"),
    specSourceUrl: `${gitHubRepositoryUrl}/tree/main/${specRelativePath.replaceAll("\\", "/").replace(/\/openapi\.yml$/u, "")}`,
    specDownloadUrl: `${rawGitHubRepositoryUrl}/${specRelativePath.replaceAll("\\", "/")}`,
    operationCount: operations.length,
    tagCount: tags.length,
    tagGroupCount: tagGroups.length,
    ungroupedTagCount,
    duplicateGroupedTagCount,
    singleTagGroupCount,
    hostLikeTagGroupCount,
    navigationStandardized:
      tagGroups.length > 0
      && ungroupedTagCount === 0
      && duplicateGroupedTagCount === 0
      && hostLikeTagGroupCount === 0
      && !mirroredTagGroups,
    displayNameTagCount: tags.filter((tag) => Boolean(tag["x-displayName"])).length,
    metadataComplete: Boolean(
      bundledSpecification.info?.contact
      && bundledSpecification.info?.license
      && bundledSpecification.externalDocs
      && (bundledSpecification.servers ?? []).every(
        (server) => !server || typeof server !== "object" || Boolean(server.description),
      ),
    ),
    contactDefined: Boolean(bundledSpecification.info?.contact),
    licenseDefined: Boolean(bundledSpecification.info?.license),
    externalDocsDefined: Boolean(bundledSpecification.externalDocs),
    allServersDescribed: (bundledSpecification.servers ?? []).every(
      (server) => !server || typeof server !== "object" || Boolean(server.description),
    ),
    placeholderCount,
    blankDescriptionCount: countMatches(rawText, /description:\s*\n/gu),
    publicLiveCaptureDescriptionCount: operations.filter(
      (operation) => (
        typeof operation?.description === "string"
        && /^Live-captured from the authenticated/iu.test(operation.description.trim())
      ),
    ).length,
    headerProfileCount: Object.keys(headerProfiles).length,
    operationContextCount: operationContextRecords.length,
    requestExampleCount,
    successResponseExampleCount,
    evidenceMentionCount,
  };

  return {
    ...quality,
    maturity: getDocumentationMaturity(quality),
  };
}

export async function buildSpecQuality() {
  const entries = await readdir(specificationsDir, { withFileTypes: true });
  const qualityByTitle = {};

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }

    const specRelativePath = path
      .join("specifications", entry.name, "specification", "openapi.yml");
    const specPath = path.join(repoRoot, specRelativePath);
    const specificationDir = path.dirname(specPath);
    const bundledSpecification = await loadBundledSpecification(specPath);
    const moduleEntries = await readdir(specificationDir, { withFileTypes: true });
    const rawTextParts = await Promise.all(
      moduleEntries
        .filter((moduleEntry) => moduleEntry.isFile() && moduleEntry.name.endsWith(".yml"))
        .map((moduleEntry) => readFile(path.join(specificationDir, moduleEntry.name), "utf8")),
    );
    const quality = buildQualityRecord(specRelativePath, bundledSpecification, rawTextParts.join("\n"));
    qualityByTitle[quality.title] = quality;
  }

  return qualityByTitle;
}

export async function buildSpecInventory() {
  const entries = await readdir(specificationsDir, { withFileTypes: true });
  const inventory = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }

    const specRelativePath = path
      .join("specifications", entry.name, "specification", "openapi.yml");
    const specPath = path.join(repoRoot, specRelativePath);
    const bundledSpecification = await loadBundledSpecification(specPath);

    inventory.push({
      title: bundledSpecification.info?.title ?? entry.name,
      specId: entry.name.replace(/^nodoc-/u, ""),
      specPath: specRelativePath.replaceAll("\\", "/"),
      serverUrls: (bundledSpecification.servers ?? [])
        .map((server) => server?.url)
        .filter((url) => typeof url === "string"),
      pathPrefixes: getPathPrefixes(bundledSpecification),
      operationCount: getOperations(bundledSpecification).length,
      tagNames: (bundledSpecification.tags ?? [])
        .map((tag) => tag?.name)
        .filter((name) => typeof name === "string"),
      nodocRoute:
        typeof bundledSpecification.info?.["x-nodoc-route"] === "string"
          ? bundledSpecification.info["x-nodoc-route"]
          : null,
      nodocCategory:
        typeof bundledSpecification.info?.["x-nodoc-category"] === "string"
          ? bundledSpecification.info["x-nodoc-category"]
          : null,
    });
  }

  return inventory.sort((left, right) => left.title.localeCompare(right.title));
}

export async function buildSpecRouteInventory({ specificationsRoot = specificationsDir, snapshot } = {}) {
  const { operationContract } = await import("./operation-contract.mjs");
  const entries = await readdir(specificationsRoot, { withFileTypes: true });
  const inventory = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }

    const specRelativePath = path
      .join("specifications", entry.name, "specification", "openapi.yml");
    const specPath = path.join(specificationsRoot, entry.name, "specification", "openapi.yml");
    const bundledSpecification = await loadBundledSpecification(specPath, { snapshot });
    const title = bundledSpecification.info?.title ?? entry.name;
    const {
      headerProfiles,
      operations: operationContextRecords,
    } = getNormalizedOperationContextRecords(bundledSpecification, title);
    const operationContextByKey = new Map(
      operationContextRecords.map((record) => [
        `${record.method} ${record.path}`,
        record.operationContext,
      ]),
    );

    inventory.push({
      title,
      specId: entry.name.replace(/^nodoc-/u, ""),
      specPath: specRelativePath.replaceAll("\\", "/"),
      nodocRoute:
        typeof bundledSpecification.info?.["x-nodoc-route"] === "string"
          ? bundledSpecification.info["x-nodoc-route"]
          : null,
      nodocCategory:
        typeof bundledSpecification.info?.["x-nodoc-category"] === "string"
          ? bundledSpecification.info["x-nodoc-category"]
          : null,
      serverUrls: (bundledSpecification.servers ?? [])
        .map((server) => server?.url)
        .filter((url) => typeof url === "string"),
      scopeServerUrls: getScopeServerUrls(bundledSpecification),
      pathPrefixes: getPathPrefixes(bundledSpecification),
      operations: getOperationEntries(bundledSpecification).map((entry) => ({
        serverUrls: entry.effectiveServerUrls,
        contract: operationContract(entry.operation),
        method: entry.method,
        path: entry.path,
        operationId:
          typeof entry.operation.operationId === "string"
            ? entry.operation.operationId
            : null,
        summary:
          typeof entry.operation.summary === "string"
            ? entry.operation.summary
            : null,
        operationContext:
          operationContextByKey.get(`${entry.method} ${entry.path}`) ?? null,
      })),
      headerProfiles,
    });
  }

  return inventory.sort((left, right) => left.title.localeCompare(right.title));
}

export async function buildOperationLiveCaptureLedger() {
  const entries = await readdir(specificationsDir, { withFileTypes: true });
  const ledger = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }

    const specRelativePath = path
      .join("specifications", entry.name, "specification", "openapi.yml");
    const specPath = path.join(repoRoot, specRelativePath);
    const bundledSpecification = await loadBundledSpecification(specPath);
    const title = bundledSpecification.info?.title ?? entry.name;
    const operations = getOperationEntries(bundledSpecification)
      .map(({ method, operation, path: operationPath }) => {
        const liveCapture = normalizeLiveCaptureMetadata(
          operation["x-nodoc-live-capture"],
          `${title} ${method} ${operationPath}`,
        );

        if (!liveCapture) {
          return null;
        }

        return {
          operationId:
            typeof operation.operationId === "string" ? operation.operationId : null,
          summary:
            typeof operation.summary === "string" ? operation.summary : null,
          method,
          path: operationPath,
          ...liveCapture,
          pageCount: liveCapture.browsedPages.length + liveCapture.additionalPageCount,
        };
      })
      .filter(Boolean);

    if (operations.length === 0) {
      continue;
    }

    ledger.push({
      title,
      specId: entry.name.replace(/^nodoc-/u, ""),
      specPath: specRelativePath.replaceAll("\\", "/"),
      nodocRoute:
        typeof bundledSpecification.info?.["x-nodoc-route"] === "string"
          ? bundledSpecification.info["x-nodoc-route"]
          : null,
      nodocCategory:
        typeof bundledSpecification.info?.["x-nodoc-category"] === "string"
          ? bundledSpecification.info["x-nodoc-category"]
          : null,
      operations,
    });
  }

  return ledger.sort((left, right) => left.title.localeCompare(right.title));
}

export async function buildOperationContextLedger() {
  const entries = await readdir(specificationsDir, { withFileTypes: true });
  const ledger = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }

    const specRelativePath = path
      .join("specifications", entry.name, "specification", "openapi.yml");
    const specPath = path.join(repoRoot, specRelativePath);
    const bundledSpecification = await loadBundledSpecification(specPath);
    const title = bundledSpecification.info?.title ?? entry.name;
    const {
      headerProfiles,
      authProfiles,
      operations: contextOperations,
    } = getNormalizedOperationContextRecords(bundledSpecification, title);
    const contextByKey = new Map(contextOperations.map((entry) => [`${entry.method} ${entry.path}`, entry.operationContext]));
    const operationEntries = getOperationEntries(bundledSpecification);
    // This generator reads checked-in annotations only. It has no trusted artifact/review
    // resolver, so annotation digests may be displayed but cannot elevate any field to
    // observed. A future resolver must verify the artifact, accepted review, and exact
    // field category before passing an observed result into the workbook.
    const status = (present) => present ? "partial" : "unknown";
    const operationRows = operationEntries.map(({ method, operation, path: operationPath, effectiveServerUrls }) => {
      const operationContext = contextByKey.get(`${method} ${operationPath}`) ?? null;
      const requestMedia = Object.values(operation.requestBody?.content ?? {});
      const hasRequestExample = requestMedia.some((media) => media?.example !== undefined || Object.keys(media?.examples ?? {}).length > 0 || media?.schema?.example !== undefined);
      const errorResponses = Object.entries(operation.responses ?? {}).filter(([code]) => /^[45]\d\d$/u.test(code));
      const authProfile = operationContext?.authProfile ? authProfiles[operationContext.authProfile] : null;
      const headerProfile = operationContext?.headerProfile ? headerProfiles[operationContext.headerProfile] : null;
      const provenance = operationContext?.provenance ?? [];
      const liveCapture = normalizeLiveCaptureMetadata(operation["x-nodoc-live-capture"], `${title} ${method} ${operationPath}`);
      const paginationPresent = Boolean(operationContext?.pagination) || [...(operation.parameters ?? [])].some((parameter) => parameter?.in === "query" && /^(?:\$?top|\$?skip|cursor|continuation|limit|offset|page)/iu.test(String(parameter.name ?? "")));
      const fields = {
        workflow: status((operationContext?.workflows?.length ?? 0) > 0),
        authHeaders: status(Boolean(operationContext?.headerProfile || operationContext?.authProfile || headerProfile || authProfile)),
        audience: status(Boolean(authProfile?.tokens?.some((token) => token?.audience || token?.resource))),
        prerequisites: status(Boolean((operationContext?.permissions?.length ?? 0) || operationContext?.availability || (operationContext?.troubleshooting?.length ?? 0))),
        requestExamples: status(hasRequestExample || (operationContext?.requestShapes?.length ?? 0) > 0),
        errors: status(errorResponses.length > 0),
        pagination: status(paginationPresent),
      };
      const strengths = [
        ...provenance.map((entry) => ({ source: entry.source, strength: "partial", reason: "checked-in-annotation-not-cross-validated-by-a-trusted-artifact-and-review-resolver", evidenceId: entry.evidenceId ?? null, artifactSha256: entry.artifactSha256 ?? null, reviewDigest: entry.reviewDigest ?? null })),
        ...(liveCapture ? [{ source: "x-nodoc-live-capture", strength: "partial", reason: "checked-in-metadata-without-verified-immutable-artifact-binding" }] : []),
      ];
      const nonUnknown = Object.values(fields).filter((value) => value !== "unknown");
      return {
        operationId: typeof operation.operationId === "string" ? operation.operationId : null,
        summary: typeof operation.summary === "string" ? operation.summary : null,
        method,
        path: operationPath,
        effectiveServerUrls,
        category: typeof operation["x-nodoc-category"] === "string" ? operation["x-nodoc-category"] : bundledSpecification.info?.["x-nodoc-category"] ?? null,
        operationContext,
        contextCompleteness: { overall: nonUnknown.length === 0 ? "unknown" : nonUnknown.length === Object.keys(fields).length && nonUnknown.every((value) => value === "observed") ? "observed" : "partial", ...fields },
        evidenceStrength: strengths.length > 0 ? strengths : [{ source: "none", strength: "unknown" }],
        usage: {
          status: nonUnknown.length > 0 || liveCapture ? "partial" : "unknown",
          workflow: { status: fields.workflow, values: operationContext?.workflows ?? [] },
          authHeaders: { status: fields.authHeaders, headerProfile: operationContext?.headerProfile ?? null, authProfile: operationContext?.authProfile ?? null },
          audience: { status: fields.audience, values: (authProfile?.tokens ?? []).flatMap((token) => [token?.audience, token?.resource].filter(Boolean)) },
          prerequisites: { status: fields.prerequisites, permissions: operationContext?.permissions ?? [], availability: operationContext?.availability ?? null },
          requestExamples: { status: fields.requestExamples },
          errors: { status: fields.errors, responseStatuses: errorResponses.map(([code]) => code) },
          pagination: { status: fields.pagination, value: operationContext?.pagination ?? null },
          leastPrivilege: { status: "unknown", reason: "not-inferred-from-observed-portal-traffic-or-operation-names" },
        },
      };
    });

    ledger.push({
      title,
      specId: entry.name.replace(/^nodoc-/u, ""),
      specPath: specRelativePath.replaceAll("\\", "/"),
      nodocRoute:
        typeof bundledSpecification.info?.["x-nodoc-route"] === "string"
          ? bundledSpecification.info["x-nodoc-route"]
          : null,
      nodocCategory:
        typeof bundledSpecification.info?.["x-nodoc-category"] === "string"
          ? bundledSpecification.info["x-nodoc-category"]
          : null,
      headerProfiles,
      ...(Object.keys(authProfiles).length > 0 ? { authProfiles } : {}),
      operationCount: operationRows.length,
      contextOperationCount: operationRows.filter((operation) => operation.operationContext).length,
      missingContextOperationCount: operationRows.filter((operation) => !operation.operationContext).length,
      operations: operationRows,
    });
  }
  const specifications = ledger.sort((left, right) => left.title.localeCompare(right.title));
  return {
    schemaVersion: 2,
    summary: {
      specificationCount: specifications.length,
      operationCount: specifications.reduce((sum, spec) => sum + spec.operationCount, 0),
      contextOperationCount: specifications.reduce((sum, spec) => sum + spec.contextOperationCount, 0),
      missingContextOperationCount: specifications.reduce((sum, spec) => sum + spec.missingContextOperationCount, 0),
    },
    specifications,
  };
}
