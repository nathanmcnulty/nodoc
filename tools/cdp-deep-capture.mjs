import { assertSelectedNativeTenant } from './browser-cdp-preflight.mjs';
import { resolveRecipeVariables } from "./recipe-variables.mjs";
import { parseActionSpec, normalizeRecipeAction, validateInspectionActions, navigationDescriptors, createNavigationObservation } from "./portal-discovery-actions.mjs";
import { planExploration, withExploration } from "./portal-discovery-exploration.mjs";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { mineJavascriptBundles } from "./mine-javascript-bundles.mjs";
import {
  activeGetPathPattern,
  activeGetQueryPattern,
  classifyGetProbeUrl,
  sanitizeObservedTransportUrl,
} from "./discovery-safety.mjs";
import { planActionBudget, validateActionBudgetResult } from "./portal-discovery-action-budget.mjs";
import {
  buildTransitionEvidence,
  classifyResponseBodyRetrievalError,
  configureResponseBodyNetwork,
  createResponseBodyQueue,
  createResponseBodySessionPool,
  decodeBoundedCdpBody,
  decodeBoundedCdpBodyResult,
  deriveActionEligibility,
  deriveControlSelectorHints,
  responseBodyLimits,
  responseBodyAdmission,
  resolveResponseBodyLimits,
  maximumResponseBodyBytes,
  shouldRequestResponseBody,
  summarizeActionResults,
} from "./discovery-capture-policy.mjs";
import {
  bodyCaptureWithoutSidecar,
  sanitizeResponseBody,
  writeResponseBodySidecar,
} from "./response-body-sidecars.mjs";
import {
  buildStableEvidenceId,
  captureArtifactSchemaVersion,
  CdpAttributionRegistry,
  normalizeAttributionUrl,
  shouldPreferActiveSessionAttribution,
} from "./cdp-attribution.mjs";
import { collectCdpDomSnapshots } from "./cdp-snapshot-collector.mjs";
import { parseGraphTransportUrl } from "./graph-telemetry.mjs";
import {
  buildAbortOperationReceipt,
  buildReversibleOperationReceipt,
  handlePausedOperationRequest,
  matchesOperationRequest,
  operationStepAtActionIndex,
  summarizeOperationReceipts,
  validateOperationAuthorization,
} from "./portal-discovery-operation-safety.mjs";
import { buildPassiveOperationReceipts } from "./portal-discovery-passive-operations.mjs";

let apiBase = "http://127.0.0.1:9222";
const defaultNavigationTimeoutMs = 15000;
const defaultNetworkIdleMs = 750;
const defaultSeedLinkLimit = 12;
const defaultSeedRouteLimit = 8;
const defaultSettleMs = 8000;
const defaultPostActionSettleMs = 6000;
const defaultEvaluateTimeoutMs = 10000;
const defaultCdpCommandTimeoutMs = 20000;
const defaultFinalizationTimeoutMs = 30000;
const defaultBodyCaptureTimeoutMs = 10000;
const defaultScriptCaptureTimeoutMs = 15000;
let runtimeEvaluateTimeoutMs = defaultEvaluateTimeoutMs;

class CapturePhaseTimeoutError extends Error {
  constructor(phase, timeoutMs, detail = null) {
    super(`Capture phase "${phase}" timed out after ${timeoutMs} ms.`);
    this.name = "CapturePhaseTimeoutError";
    this.phase = phase;
    this.timeoutMs = timeoutMs;
    this.detail = detail;
  }
}

async function withPhaseTimeout(operation, timeoutMs, phase) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(operation),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new CapturePhaseTimeoutError(phase, timeoutMs)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function writeCaptureFailure(args, error) {
  await writeFile(
    path.join(args.outDir, "capture-failure.json"),
    `${JSON.stringify({
      detail: error instanceof Error ? error.message : String(error),
      phase: error?.phase ?? "capture",
      schemaVersion: captureArtifactSchemaVersion,
      timeoutMs: error?.timeoutMs ?? null,
    }, null, 2)}\n`,
    "utf8",
  );
}

function stripBom(value) {
  return typeof value === "string" ? value.replace(/^\uFEFF/u, "") : value;
}

function parseVarSpec(value) {
  const separator = value.indexOf("=");
  if (separator <= 0) {
    throw new Error(`Invalid --var value "${value}". Expected name=value.`);
  }

  return {
    name: value.slice(0, separator).trim(),
    value: value.slice(separator + 1),
  };
}

function ensureArray(value) {
  if (Array.isArray(value)) {
    return value;
  }

  if (value === undefined || value === null) {
    return [];
  }

  return [value];
}

function ensureGlobalFlag(flags = "gu") {
  const uniqueFlags = Array.from(new Set(String(flags || "").split("")));
  if (!uniqueFlags.includes("g")) {
    uniqueFlags.push("g");
  }
  return uniqueFlags.join("");
}

function sha256(value) {
  return createHash("sha256").update(String(value ?? "")).digest("hex");
}

function shapeOf(value, depth = 0, completeness = null) {
  if (depth >= 8) {
    if (completeness) completeness.complete = false;
    return "max-depth";
  }
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    if (value.length > 20 && completeness) completeness.complete = false;
    const shapes = uniqueSorted(value.slice(0, 20).map((item) => JSON.stringify(shapeOf(item, depth + 1, completeness))));
    return { array: shapes.map((item) => JSON.parse(item)) };
  }
  if (typeof value === "object") {
    const result = {};
    let dynamic = false;
    if (Object.keys(value).length > 128 && completeness) completeness.complete = false;
    for (const key of Object.keys(value).sort((left, right) => left.localeCompare(right)).slice(0, 128)) {
      if (key.length > 128
          || /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/iu.test(key)
          || /[\w.+-]+@[\w.-]+\.[a-z]{2,}/iu.test(key)
          || /\.onmicrosoft\.com/iu.test(key)) {
        dynamic = true;
        if (completeness) completeness.complete = false;
        continue;
      }
      result[key] = shapeOf(value[key], depth + 1, completeness);
    }
    if (dynamic) result["{dynamicProperty}"] = "unknown";
    return result;
  }
  return typeof value;
}

function bodyShapeSummary(value) {
  if (value === undefined || value === null || value === "") return null;
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return shapeOf(parsed);
  } catch {
    return { nonJson: typeof value };
  }
}

function bodyShapeComplete(value) {
  if (value === undefined || value === null || value === "") return false;
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    const completeness = { complete: true };
    shapeOf(parsed, 0, completeness);
    return completeness.complete;
  } catch {
    return false;
  }
}

function bodyShapeFingerprint(value) {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return sha256(JSON.stringify(shapeOf(parsed)));
  } catch {
    return sha256(`non-json:${typeof value}`);
  }
}

// PRIVATE variant identity only. Never export these value-derived digests in a
// candidate handoff, public spec or collection. A complete decoded/verified body
// takes precedence over its preview, which may stop before the error envelope.
export function responseErrorSignature(request) {
  const fullBody = typeof request.responseBodyForAnalysis === "string";
  const source = fullBody ? request.responseBodyForAnalysis : request.responseBody ?? request.responseBodySample;
  if (source === undefined || source === null || source === "") return null;
  const httpError = Number(request.status) >= 400;
  const state = fullBody ? "full-body" : `preview:${request.bodyCapture?.state ?? "unknown"}`;
  let text;
  try { text = typeof source === "string" ? source : JSON.stringify(source); } catch { return null; }
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > maximumResponseBodyBytes) return null;
  let body;
  try { body = JSON.parse(text); } catch {
    // Malformed or partial text is opaque evidence, never a semantic-error claim.
    return httpError && text.trim() ? sha256(JSON.stringify([state, "unparsed-http-error", sha256(text)])) : null;
  }
  const populated = value => value != null && value !== false && value !== ""
    && (typeof value !== "object" || Object.keys(value).length > 0);
  const errorRoots = body && typeof body === "object" && !Array.isArray(body)
    ? Object.entries(body).filter(([key, value]) => (/^(?:error|errors|errorMessage)$/iu.test(key) && populated(value))
      || (/^errorData$/iu.test(key) && value && typeof value === "object"
        && Object.entries(value).some(([field, entry]) => /^(?:errorMessage|errorType|exceptionName)$/iu.test(field) && populated(entry)))
      || (/^success$/iu.test(key) && value === false)) : [];
  if (!httpError && !errorRoots.length) return null;
  const values = [];
  let incomplete = false;
  const visit = (value, depth = 0, structuralPath = []) => {
    if (!value || typeof value !== "object") return;
    if (depth > 4) { incomplete = true; return; }
    const keys = Object.keys(value).sort();
    if (keys.length > 128) incomplete = true;
    for (const key of keys.slice(0, 128)) {
      const nested = value[key];
      const fieldPath = [...structuralPath, Array.isArray(value) ? Number(key) : key];
      if (/^(?:code|errorcode|error_code|message|errormessage|error_description|reason|errortype|exceptionname)$/iu.test(key)
          && ["string", "number"].includes(typeof nested)) {
        values.push([fieldPath, typeof nested, sha256(String(nested))]);
      } else if (/^error$/iu.test(key) && typeof nested === "string") {
        values.push([fieldPath, "string", sha256(nested)]);
      } else if (nested && typeof nested === "object") visit(nested, depth + 1, fieldPath);
    }
  };
  // HTTP 200 partial GraphQL errors are identified independently of changing data.
  const errorBody = httpError ? body : Object.fromEntries(errorRoots);
  visit(errorBody);
  const fallback = incomplete || !values.length
    ? sha256(httpError ? text : JSON.stringify(errorBody)) : null;
  return sha256(JSON.stringify([state, values, fallback]));
}

export function requestEvidence(request) {
  const errorSignature = typeof request.responseBodyForAnalysis === "string"
    ? responseErrorSignature(request) : request.responseErrorSignature ?? responseErrorSignature(request);
  const graphQlSelectors = graphQlOperationMetadata(request);
  const hasRequestBody = typeof request.requestBody === "string";
  const requestBodyCaptureState = request.requestBodyCaptureState ?? (hasRequestBody ? "legacy-unknown" : "not-observed");
  // Values distinguish RPC commands without guessing which field is a command.
  // An unverified retained prefix has per-observation identity, not full-body identity.
  const requestBodyVariant = hasRequestBody || requestBodyCaptureState === "unavailable" || requestBodyCaptureState === "size-limit"
    ? { state: requestBodyCaptureState,
      digest: request.requestBodyValueFingerprint ?? (hasRequestBody ? sha256(request.requestBody) : null),
      ...(!request.requestBodyValueFingerprint && requestBodyCaptureState !== "captured" ? { observation: request.evidenceId ?? null } : {}) } : null;
  const requestMediaType = normalizedRequestMediaType(request);
  const requestShapeComplete = request.requestShapeComplete
    ?? (requestBodyCaptureState === "truncated" ? false : bodyShapeComplete(request.requestBody));
  const responseBodyForShape = request.responseBodyForAnalysis ?? request.responseBody ?? request.responseBodySample;
  const responseShapeComplete = request.responseShapeComplete
    ?? (request.bodyCapture?.state === "truncated" || request.responseBodyCapture?.sampleTruncated === true
      ? false : bodyShapeComplete(responseBodyForShape));
  const requestBodyCapture = request.requestBodyCapture ?? {
    state: requestBodyCaptureState === "captured" || requestBodyCaptureState === "truncated"
      ? "captured"
      : requestBodyCaptureState === "unavailable" ? "unavailable"
        : requestBodyCaptureState === "size-limit" ? "size-limit"
          : requestBodyCaptureState === "empty" ? "empty" : "unknown",
    ...(requestBodyCaptureState === "not-observed" ? { reason: "no-post-data-reported" } : {}),
  };
  const responseCaptureState = request.responseBodyCapture?.state ?? request.bodyCapture?.state;
  const responseBodyCapture = request.responseBodyCapture ?? {
    state: responseCaptureState === "complete" || responseCaptureState === "truncated" || responseCaptureState === "captured"
      ? "captured"
      : responseCaptureState === "empty" ? "empty"
        : responseCaptureState === "omitted-size" || responseCaptureState === "size-limit" ? "omitted"
          : responseCaptureState === "decode-failed" || responseCaptureState === "failed" ? "failed"
            : responseCaptureState === "unavailable" ? "unavailable"
              : responseBodyForShape === "" ? "empty"
                : responseBodyForShape === undefined || responseBodyForShape === null ? "unknown" : "captured",
    ...(request.bodyCapture?.state === "truncated" ? { reason: "sample-truncated" } : {}),
  };
  try {
    const parsed = new URL(request.url);
    const queryParameterNames = uniqueSorted(Array.from(parsed.searchParams.keys()));
    const requestShapeFingerprint =
      request.requestShapeFingerprint ?? bodyShapeFingerprint(request.requestBody);
    const responseShapeFingerprint =
      request.responseShapeFingerprint ?? bodyShapeFingerprint(responseBodyForShape);
    return {
      operationFingerprint: sha256(JSON.stringify({ origin: parsed.origin, method: request.method, path: parsed.pathname })),
      requestMediaType,
      requestContentType: requestMediaType,
      requestShapeComplete,
      responseShapeComplete,
      requestBodyCapture,
      responseBodyCapture,
      queryParameterNames,
      requestFingerprint: sha256(JSON.stringify({
        origin: parsed.origin,
        method: request.method,
        path: parsed.pathname,
        queryParameterNames,
        requestShapeFingerprint,
        responseShapeFingerprint,
        status: request.status ?? null,
        mediaType: request.mimeType ?? null,
        requestMediaType,
        requestShapeComplete,
        responseShapeComplete,
        requestBodyCaptureState: requestBodyCapture.state ?? "unknown",
        requestBodyCaptureReason: requestBodyCapture.reason ?? null,
        responseBodyCaptureState: responseBodyCapture.state ?? "unknown",
        responseBodyCaptureReason: responseBodyCapture.reason ?? null,
        graphQlSelectors,
        requestBodyVariant,
        ...(errorSignature ? { errorSignature } : {}),
      })),
      responseErrorSignature: errorSignature,
      requestBodyCaptureState,
      requestShapeFingerprint,
      responseShapeFingerprint,
      requestShapeSummary: request.requestShapeSummary ?? bodyShapeSummary(request.requestBody),
      responseShapeSummary: request.responseShapeSummary ?? bodyShapeSummary(responseBodyForShape),
      requestHeaderNames: uniqueSorted(normalizeHeaderEntries(request.headers).map(([name]) => name)),
      responseHeaderNames: uniqueSorted(normalizeHeaderEntries(request.responseHeaders).map(([name]) => name)),
    };
  } catch {
    return {
      requestMediaType,
      requestContentType: requestMediaType,
      requestShapeComplete,
      responseShapeComplete,
      requestBodyCapture,
      responseBodyCapture,
      queryParameterNames: [],
      requestFingerprint: sha256(JSON.stringify([request.method, request.url, errorSignature, graphQlSelectors, requestBodyVariant])),
      responseErrorSignature: errorSignature,
      requestBodyCaptureState,
      requestShapeFingerprint:
        request.requestShapeFingerprint ?? bodyShapeFingerprint(request.requestBody),
      responseShapeFingerprint:
        request.responseShapeFingerprint ?? bodyShapeFingerprint(responseBodyForShape),
      requestShapeSummary: request.requestShapeSummary ?? bodyShapeSummary(request.requestBody),
      responseShapeSummary: request.responseShapeSummary ?? bodyShapeSummary(responseBodyForShape),
      requestHeaderNames: uniqueSorted(normalizeHeaderEntries(request.headers).map(([name]) => name)),
      responseHeaderNames: uniqueSorted(normalizeHeaderEntries(request.responseHeaders).map(([name]) => name)),
    };
  }
}

function normalizedRequestMediaType(request) {
  const value = request.requestMediaType ?? request.requestContentType
    ?? normalizeHeaderMap(request.headers ?? request.requestHeaders)["content-type"];
  const mediaType = String(value ?? "").split(";", 1)[0].trim().toLowerCase();
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/u.test(mediaType) ? mediaType : null;
}

export function graphQlOperationMetadata(request) {
  try {
    const parsedUrl = new URL(request.url);
    if (!/\/(?:graphql|gql)\/?$/iu.test(parsedUrl.pathname)) return { kind: null, name: null, persistedQuerySha256Hash: null, literalQuerySha256Hash: null };
    if (request.graphQlOperationSelectors) {
      const selectors = request.graphQlOperationSelectors;
      return {
        kind: ["query", "mutation", "subscription"].includes(selectors.kind) ? selectors.kind : null,
        name: typeof selectors.name === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/u.test(selectors.name) ? selectors.name : null,
        persistedQuerySha256Hash: /^[a-f0-9]{64}$/u.test(selectors.persistedQuerySha256Hash) ? selectors.persistedQuerySha256Hash : null,
        literalQuerySha256Hash: /^[a-f0-9]{64}$/u.test(selectors.literalQuerySha256Hash) ? selectors.literalQuerySha256Hash : null,
      };
    }
    if (typeof request.requestBody !== "string") return { kind: null, name: null, persistedQuerySha256Hash: null, literalQuerySha256Hash: null };
    const parsedBody = JSON.parse(request.requestBody);
    const value = String(parsedBody?.operationName ?? "").trim();
    const query = String(parsedBody?.query ?? "").trim();
    const kind = /^(query|mutation|subscription)(?:\s|\{|$)/iu.exec(query)?.[1]?.toLowerCase() ?? null;
    const persistedQuerySha256Hash = String(parsedBody?.extensions?.persistedQuery?.sha256Hash ?? "").trim().toLowerCase();
    return {
      kind,
      name: /^[A-Za-z_][A-Za-z0-9_]{0,127}$/u.test(value) ? value : null,
      persistedQuerySha256Hash: /^[a-f0-9]{64}$/u.test(persistedQuerySha256Hash) ? persistedQuerySha256Hash : null,
      literalQuerySha256Hash: query ? sha256(query) : null,
    };
  } catch {
    return { kind: null, name: null, persistedQuerySha256Hash: null, literalQuerySha256Hash: null };
  }
}

// PRIVATE capture-text identity. A digest of returned postData is not proof that
// CDP supplied every on-wire byte (for example uploaded multipart file bytes).
export function privateRequestBodyEvidence({ url, sanitizedBody, hasPostData = false }) {
  if (typeof sanitizedBody !== "string") return { requestBodyCaptureState: hasPostData ? "unavailable" : "not-observed" };
  if (Buffer.byteLength(sanitizedBody, "utf8") > maximumResponseBodyBytes) return { requestBodyCaptureState: "size-limit" };
  return {
    requestBodyCaptureState: sanitizedBody.length > 5000 ? "truncated" : "captured",
    requestBodyValueFingerprint: sha256(sanitizedBody),
    graphQlOperationSelectors: graphQlOperationMetadata({ url, requestBody: sanitizedBody }),
  };
}

function normalizeHeaderEntries(headers = {}) {
  return Object.entries(headers)
    .map(([name, value]) => [String(name || "").trim().toLowerCase(), value])
    .filter(([name]) => Boolean(name));
}

function normalizeHeaderMap(headers = {}) {
  return Object.fromEntries(normalizeHeaderEntries(headers));
}

function toHeaderValues(value) {
  if (Array.isArray(value)) {
    return value.map((entry) => String(entry || "")).filter(Boolean);
  }

  if (typeof value === "string") {
    return value
      .split(/\r?\n/gu)
      .map((entry) => entry.trim())
      .filter(Boolean);
  }

  if (value === undefined || value === null) {
    return [];
  }

  return [String(value)];
}

function extractCookieNames(value) {
  return Array.from(
    new Set(
      toHeaderValues(value)
        .map((entry) => entry.split(";")[0]?.split("=")[0]?.trim())
        .filter(Boolean),
    ),
  ).sort();
}

function hostnameMatchesPattern(hostname, pattern) {
  const normalizedHostname = String(hostname || "").trim().toLowerCase();
  const normalizedPattern = String(pattern || "").trim().toLowerCase();

  if (!normalizedHostname || !normalizedPattern) {
    return false;
  }

  if (normalizedPattern.startsWith("*.")) {
    const suffix = normalizedPattern.slice(1);
    return normalizedHostname.length > suffix.length && normalizedHostname.endsWith(suffix);
  }

  return normalizedHostname === normalizedPattern;
}

function summarizeHeaderMetadata(headers = {}) {
  const headerKeys = Array.from(new Set(normalizeHeaderEntries(headers).map(([name]) => name))).sort();
  const headerMap = normalizeHeaderMap(headers);
  const cookieNames = extractCookieNames(headerMap.cookie);
  const cookieHeader = toHeaderValues(headerMap.cookie).join("; ");
  const authorizationValue = typeof headerMap.authorization === "string" ? headerMap.authorization.trim() : "";
  const authorizationScheme = authorizationValue ? authorizationValue.split(/\s+/u, 1)[0] : null;
  const yamHeaderNames = headerKeys.filter((name) => name.startsWith("x-yam-"));

  return {
    authSignals: {
      authorizationScheme,
      cookieNames,
      hasAuthorizationHeader: Boolean(authorizationValue),
      hasAuthorizationReceiverHeader: headerKeys.includes("authorization-receiver"),
      hasCookieHeader: Boolean(cookieHeader),
      hasXRequestIdHeader: headerKeys.includes("x-request-id"),
      yamHeaderNames,
    },
    requestHeaderKeys: headerKeys,
    selectedRequestHeaders: {
      "content-type": headerMap["content-type"] ?? null,
      origin: headerMap.origin ?? null,
      referer: headerMap.referer ?? null,
      "x-ecs-etag": headerMap["x-ecs-etag"] ?? null,
      "x-request-id": headerMap["x-request-id"] ?? null,
      "x-yammer-oauthtokenexpiration": headerMap["x-yammer-oauthtokenexpiration"] ?? null,
    },
  };
}

function sanitizeLocationHeader(value) {
  const sensitiveKeys = new Set([
    "access_token",
    "client_info",
    "code",
    "id_token",
    "nonce",
    "refresh_token",
    "session_state",
    "state",
  ]);
  const locationValue = toHeaderValues(value)
    .map((entry) => entry.trim())
    .find(Boolean);

  if (!locationValue) {
    return null;
  }

  try {
    const placeholderOrigin = "https://placeholder.invalid";
    const parsed = new URL(locationValue, placeholderOrigin);

    for (const [key] of parsed.searchParams) {
      if (sensitiveKeys.has(key.toLowerCase())) {
        parsed.searchParams.set(key, "[redacted]");
      }
    }

    if (/^[a-z][a-z0-9+.-]*:/iu.test(locationValue)) {
      return parsed.toString();
    }

    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    const hashIndex = locationValue.indexOf("#");
    const withoutHash = hashIndex === -1 ? locationValue : locationValue.slice(0, hashIndex);
    const hash = hashIndex === -1 ? "" : locationValue.slice(hashIndex);
    const queryIndex = withoutHash.indexOf("?");

    if (queryIndex === -1) {
      return locationValue;
    }

    const prefix = withoutHash.slice(0, queryIndex);
    const params = new URLSearchParams(withoutHash.slice(queryIndex + 1));
    let redacted = false;

    for (const [key] of params) {
      if (sensitiveKeys.has(key.toLowerCase())) {
        params.set(key, "[redacted]");
        redacted = true;
      }
    }

    if (!redacted) {
      return locationValue;
    }

    const query = params.toString();
    return query ? `${prefix}?${query}${hash}` : `${prefix}${hash}`;
  }
}

function summarizeResponseHeaderMetadata(headers = {}) {
  const headerKeys = Array.from(new Set(normalizeHeaderEntries(headers).map(([name]) => name))).sort();
  const headerMap = normalizeHeaderMap(headers);
  const setCookieNames = extractCookieNames(headerMap["set-cookie"]);

  return {
    responseAuthSignals: {
      hasAccessControlAllowCredentialsHeader: headerKeys.includes("access-control-allow-credentials"),
      hasLocationHeader: headerKeys.includes("location"),
      hasSetCookieHeader: setCookieNames.length > 0,
      hasWwwAuthenticateHeader: headerKeys.includes("www-authenticate"),
      hasXRequestIdHeader: headerKeys.includes("x-request-id"),
      setCookieNames,
    },
    responseHeaderKeys: headerKeys,
    selectedResponseHeaders: {
      "content-type": headerMap["content-type"] ?? null,
      location: sanitizeLocationHeader(headerMap.location),
      "www-authenticate": headerMap["www-authenticate"] ?? null,
      "x-request-id": headerMap["x-request-id"] ?? null,
    },
  };
}

function resolveRecipePath(value, recipeDir) {
  if (!value) {
    return null;
  }

  return path.isAbsolute(value) ? value : path.resolve(recipeDir, value);
}

function normalizeSeedRouteGroups(groups = {}) {
  const normalizedGroups = {};

  for (const [groupName, group] of Object.entries(groups)) {
    const routeTemplates = ensureArray(group?.routeTemplates)
      .map((template) => String(template || "").trim())
      .filter(Boolean);
    const idSources = ensureArray(group?.idSources)
      .map((source) => ({
        artifactFile: String(source?.artifactFile || "").trim(),
        captureGroup:
          Number.isInteger(source?.captureGroup) && source.captureGroup >= 0
            ? source.captureGroup
            : 1,
        decode: Boolean(source?.decode),
        flags: ensureGlobalFlag(source?.flags ?? "gu"),
        pageContains: ensureArray(source?.pageContains)
          .map((value) => String(value || "").trim().toLowerCase())
          .filter(Boolean),
        pattern: String(source?.pattern || "").trim(),
      }))
      .filter((source) => source.artifactFile && source.pattern);

    normalizedGroups[groupName] = {
      idSources,
      limit:
        Number.isInteger(group?.limit) && group.limit > 0
          ? group.limit
          : defaultSeedRouteLimit,
      routeTemplates,
    };
  }

  return normalizedGroups;
}

function applyRecipeConfig(args, recipeConfig, recipePath) {
  const recipeDir = path.dirname(recipePath);
  args.responseBodyLimits = resolveResponseBodyLimits(recipeConfig.responseBodyLimits);
  if (recipeConfig.url) {
    args.url = recipeConfig.url;
  }

  if (recipeConfig.portal) {
    args.portal = recipeConfig.portal;
  }

  if (recipeConfig.label) {
    args.label = recipeConfig.label;
  }

  if (recipeConfig.out) {
    args.outDir = resolveRecipePath(recipeConfig.out, recipeDir);
  }

  if (Array.isArray(recipeConfig.matchHosts)) {
    args.matchHosts = [...recipeConfig.matchHosts];
  }

  if (Array.isArray(recipeConfig.matchPathPrefixes)) {
    args.matchPathPrefixes = recipeConfig.matchPathPrefixes.map((item) => normalizePath(item));
  }

  if (recipeConfig.seedArtifacts) {
    args.seedArtifacts = resolveRecipePath(recipeConfig.seedArtifacts, recipeDir);
  }

  if (Array.isArray(recipeConfig.seedPages)) {
    args.seedPages = [...recipeConfig.seedPages];
  }

  if (Array.isArray(recipeConfig.seedLinkContains)) {
    args.seedLinkContains = [...recipeConfig.seedLinkContains];
  }

  if (Number.isFinite(Number(recipeConfig.seedLinkLimit))) {
    args.seedLinkLimit = Number(recipeConfig.seedLinkLimit);
  }

  if (Number.isFinite(Number(recipeConfig.settleMs))) {
    args.settleMs = Number(recipeConfig.settleMs);
  }

  if (Number.isFinite(Number(recipeConfig.postActionSettleMs))) {
    args.postActionSettleMs = Number(recipeConfig.postActionSettleMs);
  }

  if (Number.isFinite(Number(recipeConfig.navigationTimeoutMs))) {
    args.navigationTimeoutMs = Number(recipeConfig.navigationTimeoutMs);
  }

  if (Number.isFinite(Number(recipeConfig.networkIdleMs))) {
    args.networkIdleMs = Number(recipeConfig.networkIdleMs);
  }

  if (Number.isFinite(Number(recipeConfig.evaluateTimeoutMs))) {
    args.evaluateTimeoutMs = Number(recipeConfig.evaluateTimeoutMs);
  }

  for (const key of ["finalizationTimeoutMs", "bodyCaptureTimeoutMs", "scriptCaptureTimeoutMs"]) {
    if (Number.isFinite(Number(recipeConfig[key]))) {
      args[key] = Number(recipeConfig[key]);
    }
  }

  if (recipeConfig.actions) {
    args.actions = ensureArray(recipeConfig.actions).map(normalizeRecipeAction);
  }

  if (recipeConfig.activeOperations) {
    args.activeOperations = ensureArray(recipeConfig.activeOperations);
  }

  if (recipeConfig.captureScripts !== undefined) {
    args.captureScripts = Boolean(recipeConfig.captureScripts);
  }

  if (recipeConfig.frontierControlReadiness !== undefined) {
    args.frontierControlReadiness = recipeConfig.frontierControlReadiness;
  }

  if (recipeConfig.inspectionPolicy !== undefined) {
    args.inspectionPolicy = recipeConfig.inspectionPolicy;
  }

  args.seedRouteGroups = normalizeSeedRouteGroups(recipeConfig.seedRouteGroups);
  args.actionBudget = planActionBudget(recipeConfig, { maxActions: recipeConfig.maxActions });
}

export async function navigateAfterTenantCheck({ variables, getRootUrl, navigateRoot, url }) {
  if (Object.hasOwn(variables, 'TenantId')) assertSelectedNativeTenant(await getRootUrl(), variables.TenantId);
  return navigateRoot(url);
}

export async function parseArgs(argv) {
  const args = {
    activeOperations: [],
    activeOperationPlan: null,
    actions: [],
    captureScripts: true,
    cdpEndpoint: "http://127.0.0.1:9222",
    bundleCacheDir: null,
    evaluateTimeoutMs: defaultEvaluateTimeoutMs,
    finalizationTimeoutMs: defaultFinalizationTimeoutMs,
    frontierControlReadiness: null,
    frontierReadinessOnly: false,
    bodyCaptureTimeoutMs: defaultBodyCaptureTimeoutMs,
    scriptCaptureTimeoutMs: defaultScriptCaptureTimeoutMs,
    label: null,
    inspectionPolicy: null,
    matchHosts: [],
    matchPathPrefixes: [],
    navigationTimeoutMs: defaultNavigationTimeoutMs,
    networkIdleMs: defaultNetworkIdleMs,
    operationApprovalDigest: null,
    operationCeiling: "observe-only",
    outDir: null,
    portal: null,
    postActionSettleMs: defaultPostActionSettleMs,
    recipePath: null,
    responseBodyLimits,
    seedArtifacts: null,
    seedLinkContains: [],
    seedLinkLimit: defaultSeedLinkLimit,
    seedPages: [],
    seedRouteGroups: {},
    settleMs: defaultSettleMs,
    targetId: null,
    url: null,
    variables: {},
    actionBudget: null,
  };

  let recipePath = null;
  const cliVariables = {};
  const addCliVariable = ({name,value}) => {
    if (Object.hasOwn(cliVariables, name)) throw new Error(`Duplicate ${name} bindings are not allowed.`);
    cliVariables[name] = value;
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];

    if (arg === "--recipe" && next) {
      recipePath = path.resolve(next);
      index += 1;
      continue;
    }

    if (arg.startsWith("--recipe=")) {
      recipePath = path.resolve(arg.slice("--recipe=".length));
      continue;
    }

    if (arg === "--var" && next) {
      const { name, value } = parseVarSpec(next);
      addCliVariable({name,value});
      index += 1;
      continue;
    }

    if (arg.startsWith("--var=")) {
      const { name, value } = parseVarSpec(arg.slice("--var=".length));
      addCliVariable({name,value});
      continue;
    }
  }

  args.variables = cliVariables;
  if (recipePath) {
    const recipeSource = JSON.parse(stripBom(await readFile(recipePath, "utf8")));
    const { recipe: expandedRecipe, variables } = resolveRecipeVariables(recipeSource,
      Object.entries(cliVariables).map(([name, value]) => `${name}=${value}`));
    const frontierIndex = argv.indexOf("--exploration-frontier");
    const frontier = frontierIndex < 0 ? null : JSON.parse(await readFile(path.resolve(argv[frontierIndex + 1]), "utf8"));
    applyRecipeConfig(args, frontier ? withExploration(expandedRecipe, planExploration(expandedRecipe, frontier)) : expandedRecipe, recipePath);
    if (frontier) args.explorationActionStartIndex = expandedRecipe.actions?.length ?? 0;
    args.recipePath = recipePath;
    args.variables = variables;
  }

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];

    if (arg === "--recipe" || arg.startsWith("--recipe=")) {
      if (arg === "--recipe") {
        index += 1;
      }
      continue;
    }

    if (arg === "--var" || arg.startsWith("--var=")) {
      if (arg === "--var") {
        index += 1;
      }
      continue;
    }

    if (arg === "--url" && next) {
      args.url = next;
      index += 1;
      continue;
    }

    if (arg.startsWith("--url=")) {
      args.url = arg.slice("--url=".length);
      continue;
    }

    if (arg === "--portal" && next) {
      args.portal = next;
      index += 1;
      continue;
    }

    if (arg.startsWith("--portal=")) {
      args.portal = arg.slice("--portal=".length);
      continue;
    }

    if (arg === "--label" && next) {
      args.label = next;
      index += 1;
      continue;
    }

    if (arg.startsWith("--label=")) {
      args.label = arg.slice("--label=".length);
      continue;
    }

    if (arg === "--target-id" && next) {
      args.targetId = next.trim();
      index += 1;
      continue;
    }

    if (arg.startsWith("--target-id=")) {
      args.targetId = arg.slice("--target-id=".length).trim();
      continue;
    }

    if (arg === "--cdp-endpoint" && next) {
      args.cdpEndpoint = next;
      index += 1;
      continue;
    }

    if (arg.startsWith("--cdp-endpoint=")) {
      args.cdpEndpoint = arg.slice("--cdp-endpoint=".length);
      continue;
    }

    if (arg === "--out" && next) {
      args.outDir = path.resolve(next);
      index += 1;
      continue;
    }

    if (arg === "--bundle-cache-dir" && next) {
      args.bundleCacheDir = path.resolve(next);
      index += 1;
      continue;
    }

    if (arg.startsWith("--out=")) {
      args.outDir = path.resolve(arg.slice("--out=".length));
      continue;
    }

    if (arg === "--match-hosts" && next) {
      args.matchHosts = next.split(",").map((item) => item.trim()).filter(Boolean);
      index += 1;
      continue;
    }

    if (arg.startsWith("--match-hosts=")) {
      args.matchHosts = arg.slice("--match-hosts=".length).split(",").map((item) => item.trim()).filter(Boolean);
      continue;
    }

    if (arg === "--match-path-prefixes" && next) {
      args.matchPathPrefixes = next.split(",").map((item) => normalizePath(item)).filter(Boolean);
      index += 1;
      continue;
    }

    if (arg.startsWith("--match-path-prefixes=")) {
      args.matchPathPrefixes = arg
        .slice("--match-path-prefixes=".length)
        .split(",")
        .map((item) => normalizePath(item))
        .filter(Boolean);
      continue;
    }

    if (arg === "--seed-artifacts" && next) {
      args.seedArtifacts = path.resolve(next);
      index += 1;
      continue;
    }

    if (arg.startsWith("--seed-artifacts=")) {
      args.seedArtifacts = path.resolve(arg.slice("--seed-artifacts=".length));
      continue;
    }

    if (arg === "--seed-page" && next) {
      args.seedPages.push(next);
      index += 1;
      continue;
    }

    if (arg.startsWith("--seed-page=")) {
      args.seedPages.push(arg.slice("--seed-page=".length));
      continue;
    }

    if (arg === "--seed-link-contains" && next) {
      args.seedLinkContains.push(next);
      index += 1;
      continue;
    }

    if (arg.startsWith("--seed-link-contains=")) {
      args.seedLinkContains.push(arg.slice("--seed-link-contains=".length));
      continue;
    }

    if (arg === "--seed-link-limit" && next) {
      args.seedLinkLimit = Number(next);
      index += 1;
      continue;
    }

    if (arg.startsWith("--seed-link-limit=")) {
      args.seedLinkLimit = Number(arg.slice("--seed-link-limit=".length));
      continue;
    }

    if (arg === "--settle-ms" && next) {
      args.settleMs = Number(next);
      index += 1;
      continue;
    }

    if (arg.startsWith("--settle-ms=")) {
      args.settleMs = Number(arg.slice("--settle-ms=".length));
      continue;
    }

    if (arg === "--post-action-settle-ms" && next) {
      args.postActionSettleMs = Number(next);
      index += 1;
      continue;
    }

    if (arg.startsWith("--post-action-settle-ms=")) {
      args.postActionSettleMs = Number(arg.slice("--post-action-settle-ms=".length));
      continue;
    }

    if (arg === "--navigation-timeout-ms" && next) {
      args.navigationTimeoutMs = Number(next);
      index += 1;
      continue;
    }

    if (arg === "--network-idle-ms" && next) {
      args.networkIdleMs = Number(next);
      index += 1;
      continue;
    }

    if (arg.startsWith("--network-idle-ms=")) {
      args.networkIdleMs = Number(arg.slice("--network-idle-ms=".length));
      continue;
    }

    if (arg.startsWith("--navigation-timeout-ms=")) {
      args.navigationTimeoutMs = Number(arg.slice("--navigation-timeout-ms=".length));
      continue;
    }

    if (arg === "--evaluate-timeout-ms" && next) {
      args.evaluateTimeoutMs = Number(next);
      index += 1;
      continue;
    }

    if (arg.startsWith("--evaluate-timeout-ms=")) {
      args.evaluateTimeoutMs = Number(arg.slice("--evaluate-timeout-ms=".length));
      continue;
    }

    for (const key of ["finalizationTimeoutMs", "bodyCaptureTimeoutMs", "scriptCaptureTimeoutMs"]) {
      const option = `--${key.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`)}`;
      if (arg === option && next) {
        args[key] = Number(next);
        index += 1;
        break;
      }
      if (arg.startsWith(`${option}=`)) {
        args[key] = Number(arg.slice(option.length + 1));
        break;
      }
    }

    if (arg === "--action" && next) {
      args.actions.push(parseActionSpec(next));
      index += 1;
      continue;
    }

    if (arg === "--operation-ceiling" && next) {
      args.operationCeiling = next.trim();
      index += 1;
      continue;
    }

    if (arg.startsWith("--operation-ceiling=")) {
      args.operationCeiling = arg.slice("--operation-ceiling=".length).trim();
      continue;
    }

    if (arg === "--operation-approval-digest" && next) {
      args.operationApprovalDigest = next.trim().toLowerCase();
      index += 1;
      continue;
    }

    if (arg.startsWith("--operation-approval-digest=")) {
      args.operationApprovalDigest = arg.slice("--operation-approval-digest=".length).trim().toLowerCase();
      continue;
    }

    if (arg.startsWith("--action=")) {
      args.actions.push(parseActionSpec(arg.slice("--action=".length)));
      continue;
    }

    if (arg === "--frontier-readiness-only") {
      args.frontierReadinessOnly = true;
      continue;
    }
  }

  if (!args.url) {
    throw new Error("Missing required --url argument.");
  }

  if (args.actionBudget?.maxActions !== null && args.actionBudget?.maxActions !== undefined
      && args.actionBudget.countedActions > args.actionBudget.maxActions) {
    throw new Error(`Action budget exceeded before browser interaction: planned ${args.actionBudget.countedActions} browser actions exceeds authorized maximum ${args.actionBudget.maxActions}.`);
  }

  if (!args.portal) {
    throw new Error("Missing required --portal argument.");
  }

  if (!args.outDir && !args.frontierReadinessOnly) {
    throw new Error("Missing required --out argument.");
  }

  if (args.frontierReadinessOnly && !args.frontierControlReadiness) {
    throw new Error("--frontier-readiness-only requires recipe frontierControlReadiness metadata.");
  }

  for (const key of ["evaluateTimeoutMs", "navigationTimeoutMs", "networkIdleMs", "postActionSettleMs", "settleMs"]) {
    if (!Number.isFinite(args[key]) || args[key] <= 0) {
      throw new Error(`Invalid value for ${key}: "${args[key]}".`);
    }
  }

  for (const key of ["finalizationTimeoutMs", "bodyCaptureTimeoutMs", "scriptCaptureTimeoutMs"]) {
    if (!Number.isFinite(args[key]) || args[key] <= 0) {
      throw new Error(`Invalid value for ${key}: "${args[key]}".`);
    }
  }

  if (!Number.isInteger(args.seedLinkLimit) || args.seedLinkLimit <= 0) {
    throw new Error(`Invalid value for seedLinkLimit: "${args.seedLinkLimit}".`);
  }

  if (args.actions.some((action) => ["replay-seeded-links", "replay-seeded-routes"].includes(action.type)) && !args.seedArtifacts) {
    throw new Error("Seeded replay actions require --seed-artifacts <directory>.");
  }

  for (const action of args.actions.filter((entry) => entry.type === "replay-seeded-routes")) {
    if (!args.seedRouteGroups[action.value]) {
      throw new Error(`No seed route group named "${action.value}" was defined in the selected recipe.`);
    }
  }

  args.activeOperationPlan = validateOperationAuthorization({
    activeOperations: args.activeOperations,
    actions: args.actions,
    approvalDigest: args.operationApprovalDigest,
    ceiling: args.operationCeiling,
  });
  if (args.inspectionPolicy?.mode === "observe-only") {
    validateInspectionActions(args.actions, args.inspectionPolicy, args.operationCeiling, args.activeOperationPlan);
  }
  if (args.activeOperationPlan) {
    const allowedHosts = new Set(args.matchHosts.map((value) => String(value).toLowerCase()));
    for (const step of Object.values(args.activeOperationPlan.steps)) {
      const hostname = new URL(step.url).hostname.toLowerCase();
      if (!allowedHosts.has(hostname)) {
        throw new Error(`Active operation host ${JSON.stringify(hostname)} must be listed exactly in matchHosts.`);
      }
    }
  }

  return args;
}

function normalizePath(value) {
  return `/${String(value || "")
    .replace(/^\/+/u, "")
    .replace(/\/+/gu, "/")
    .replace(/\/$/u, "")}`;
}

function matchesPathPrefix(normalizedPath, prefix) {
  return normalizedPath === prefix
    || normalizedPath.startsWith(`${prefix}/`)
    || normalizedPath.startsWith(`${prefix}(`);
}

function shouldMatchRequest(requestUrl, args) {
  if (!requestUrl || typeof requestUrl !== "string") {
    return false;
  }

  if (args.matchHosts.length === 0 && args.matchPathPrefixes.length === 0) {
    return true;
  }

  try {
    const parsed = new URL(requestUrl);
    const hostMatches = args.matchHosts.length === 0
      || args.matchHosts.some((pattern) => hostnameMatchesPattern(parsed.hostname, pattern));
    const pathMatches = args.matchPathPrefixes.length === 0
      || args.matchPathPrefixes.some((prefix) => matchesPathPrefix(parsed.pathname, prefix));
    return hostMatches && pathMatches;
  } catch {
    return false;
  }
}

function truncate(value, maxLength = 5000) {
  if (typeof value !== "string") {
    return value;
  }

  if (value.length <= maxLength) {
    return value;
  }

  return `${value.slice(0, maxLength)}\n...[truncated ${value.length - maxLength} chars]`;
}

function graphBatchRequestMetadata(url, body) {
  try {
    const graph = parseGraphTransportUrl(url);
    if (!graph || graph.path !== "/$batch") return null;
    const parsed = JSON.parse(body);
    return {
      requestParsed: true,
      responseParsed: false,
      requests: (Array.isArray(parsed?.requests) ? parsed.requests : []).slice(0, 50).map((entry) => ({
        idDigest: sha256(entry?.id).slice(0, 24),
        method: String(entry?.method || "GET").toUpperCase(),
        url: String(entry?.url || ""),
        bodyShapeFingerprint: bodyShapeFingerprint(entry?.body ?? null),
        bodyShapeSummary: bodyShapeSummary(entry?.body ?? null),
        headerNames: uniqueSorted(normalizeHeaderEntries(entry?.headers).map(([name]) => name)),
      })),
      responses: [],
    };
  } catch {
    return null;
  }
}

function graphBatchResponseMetadata(existing, body) {
  if (!existing) return null;
  try {
    const parsed = JSON.parse(body);
    return {
      ...existing,
      responseParsed: true,
      responses: (Array.isArray(parsed?.responses) ? parsed.responses : []).slice(0, 50).map((entry) => ({
        idDigest: sha256(entry?.id).slice(0, 24),
        status: Number.isFinite(Number(entry?.status)) ? Number(entry.status) : null,
        mimeType: entry?.headers?.["Content-Type"] ?? entry?.headers?.["content-type"] ?? null,
        bodyShapeFingerprint: bodyShapeFingerprint(entry?.body ?? null),
        bodyShapeSummary: bodyShapeSummary(entry?.body ?? null),
        headerNames: uniqueSorted(normalizeHeaderEntries(entry?.headers).map(([name]) => name)),
      })),
    };
  } catch {
    return { ...existing, responseParsed: false };
  }
}

export function sanitizeCapturedBody(value) {
  return sanitizeResponseBody(value);
}

export function buildRequestEvidenceId({ attribution, method, requestId, requestUrl, startedAt }) {
  return buildStableEvidenceId("request", {
    actionIndex: attribution.actionIndex,
    attempt: attribution.attempt,
    frameId: attribution.frameId,
    loaderId: attribution.loaderId,
    method,
    normalizedUrl: normalizeAttributionUrl(requestUrl),
    pageLabel: attribution.pageLabel,
    requestId,
    sessionId: attribution.sessionId,
    startedAt,
    targetId: attribution.targetId,
  });
}

export async function captureResponseBodyEvidence({
  artifactDir,
  evidenceId,
  payload,
  requestUrl,
  matchHosts = [],
  matchPathPrefixes = [],
  status = null,
  writeSidecar = writeResponseBodySidecar,
  limits = responseBodyLimits,
} = {}) {
  limits = resolveResponseBodyLimits(limits);
  const decoded = decodeBoundedCdpBodyResult(payload, limits.perBodyBytes);
  if (decoded.state !== "complete") {
    return {
      sanitizedBody: null,
      responseBody: null,
      bodyCapture: bodyCaptureWithoutSidecar(decoded.state, decoded.byteLength),
      responseShapeFingerprint: null,
      responseShapeSummary: null,
      ...(decoded.state === "decode-failed" ? { bodyCaptureDiagnostic: "bounded-response-body-decode-failed" } : {}),
    };
  }
  const sanitizedBody = sanitizeCapturedBody(decoded.body);
  if (typeof sanitizedBody !== "string") {
    return {
      sanitizedBody: null,
      responseBody: null,
      bodyCapture: bodyCaptureWithoutSidecar("decode-failed", decoded.byteLength),
      responseShapeFingerprint: null,
      responseShapeSummary: null,
      bodyCaptureDiagnostic: "response-body-sanitization-rejected",
    };
  }
  const scoped = shouldMatchRequest(requestUrl, { matchHosts, matchPathPrefixes });
  const sidecar = scoped
    ? await writeSidecar({ artifactDir, evidenceId, sanitizedBody, limits })
    : { preview: truncate(sanitizedBody), bodyCapture: bodyCaptureWithoutSidecar("truncated", Buffer.byteLength(sanitizedBody, "utf8")) };
  return {
    sanitizedBody,
    responseBody: sidecar.preview,
    bodyCapture: sidecar.bodyCapture,
    responseShapeFingerprint: bodyShapeFingerprint(sanitizedBody),
    responseShapeSummary: bodyShapeSummary(sanitizedBody),
    responseErrorSignature: responseErrorSignature({ status, responseBodyForAnalysis: sanitizedBody }),
    ...(sidecar.bodyCaptureDiagnostic ? { bodyCaptureDiagnostic: sidecar.bodyCaptureDiagnostic }
      : sidecar.bodyCapture.state === "incomplete-write" ? { bodyCaptureDiagnostic: "response-body-sidecar-incomplete" } : {}),
  };
}

export async function captureResponseBodyWithLoader({ loadPayload, ...options } = {}) {
  let payload;
  try {
    payload = await loadPayload();
  } catch (error) {
    return {
      sanitizedBody: null,
      responseBody: null,
      bodyCapture: bodyCaptureWithoutSidecar("decode-failed"),
      responseShapeFingerprint: null,
      responseShapeSummary: null,
      bodyCaptureDiagnostic: classifyResponseBodyRetrievalError(error),
    };
  }
  try {
    return await captureResponseBodyEvidence({ ...options, payload });
  } catch {
    return {
      sanitizedBody: null,
      responseBody: null,
      bodyCapture: bodyCaptureWithoutSidecar("decode-failed"),
      responseShapeFingerprint: null,
      responseShapeSummary: null,
      bodyCaptureDiagnostic: "response-body-capture-failed",
    };
  }
}

function uniqueSorted(values) {
  return Array.from(new Set(values.filter(Boolean))).sort((left, right) => left.localeCompare(right));
}

function mergeArray(existing, next) {
  const combined = [
    ...(Array.isArray(existing) ? existing : []),
    ...(Array.isArray(next) ? next : []),
  ].filter(Boolean);

  if (combined.every((item) => typeof item === "string")) {
    return uniqueSorted(combined);
  }

  const keyed = new Map(combined.map((item) => [JSON.stringify(item), item]));
  return Array.from(keyed.values());
}

async function readJsonArray(filePath) {
  try {
    const content = await readFile(filePath, "utf8");
    const parsed = JSON.parse(content);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    if (error?.code === "ENOENT") {
      return [];
    }

    throw error;
  }
}

async function loadSeedArtifacts(seedArtifactsDir) {
  return {
    actionResults: await readJsonArray(path.join(seedArtifactsDir, "action-results.json")),
    apiRecords: await readJsonArray(path.join(seedArtifactsDir, "api-records.json")),
    pageStates: await readJsonArray(path.join(seedArtifactsDir, "page-states.json")),
    rawRequests: await readJsonArray(path.join(seedArtifactsDir, "raw-requests.json")),
    sessionSnapshots: await readJsonArray(path.join(seedArtifactsDir, "session-snapshots.json")),
  };
}

function getSeedArtifactEntries(seedArtifacts, artifactFile) {
  const normalized = String(artifactFile || "").trim().toLowerCase();
  switch (normalized) {
    case "action-results":
    case "action-results.json":
      return seedArtifacts.actionResults ?? [];
    case "api-records":
    case "api-records.json":
      return seedArtifacts.apiRecords ?? [];
    case "page-states":
    case "page-states.json":
      return seedArtifacts.pageStates ?? [];
    case "raw-requests":
    case "raw-requests.json":
      return seedArtifacts.rawRequests ?? [];
    case "session-snapshots":
    case "session-snapshots.json":
      return seedArtifacts.sessionSnapshots ?? [];
    default:
      return [];
  }
}

function matchesSeedPageFilter(entry, pageContainsFilters) {
  if (pageContainsFilters.length === 0) {
    return true;
  }

  const entryText = [
    entry?.page,
    entry?.pageLabel,
    entry?.sourcePage,
    entry?.title,
    entry?.url,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return pageContainsFilters.some((value) => entryText.includes(value));
}

function extractSeedValues(entries, source) {
  const regex = new RegExp(source.pattern, source.flags);
  const values = [];

  for (const entry of entries) {
    if (!matchesSeedPageFilter(entry, source.pageContains)) {
      continue;
    }

    const serializedEntry = JSON.stringify(entry);
    for (const match of serializedEntry.matchAll(regex)) {
      let value = match[source.captureGroup] ?? match[0];
      if (typeof value !== "string") {
        continue;
      }

      value = value.trim();
      if (!value) {
        continue;
      }

      if (source.decode) {
        try {
          value = decodeURIComponent(value);
        } catch {
          // Leave the original encoded value in place.
        }
      }

      values.push(value);
    }
  }

  return values;
}

function buildSeedRouteUrl(routeTemplate, seedValue, rootOrigin) {
  const interpolatedTemplate = String(routeTemplate)
    .replaceAll("{encoded}", encodeURIComponent(seedValue))
    .replaceAll("{id}", seedValue)
    .replaceAll("{value}", seedValue);
  return resolveMaybeRelativeUrl(interpolatedTemplate, `${rootOrigin}/`);
}

function hasResponseEvidence(item) {
  if (typeof item?.responseBodySample === "string") return true;
  return hasCompleteResponseEvidence(item);
}

function hasCompleteResponseEvidence(item) {
  const descriptor = item?.bodyCapture;
  const evidenceId = item?.evidenceId;
  return descriptor?.state === "complete"
    && typeof evidenceId === "string"
    && /^[a-z0-9][a-z0-9-]{0,127}$/u.test(evidenceId)
    && descriptor.path === `response-body-sidecars/${evidenceId}.body`
    && typeof descriptor.sha256 === "string"
    && /^[a-f0-9]{64}$/u.test(descriptor.sha256)
    && Number.isSafeInteger(descriptor.byteLength)
    && descriptor.byteLength >= 0
    && descriptor.byteLength <= maximumResponseBodyBytes;
}

export function mergeItems(existing, next) {
  const preserveExistingResponse = (hasCompleteResponseEvidence(existing) && !hasCompleteResponseEvidence(next))
    || (hasResponseEvidence(existing) && !hasResponseEvidence(next));
  const selectedResponse = preserveExistingResponse ? existing : next;
  const merged = { ...existing, ...next };

  for (const key of [
    "querySamples",
    "requestBodySamples",
    "observationIds",
    "sameOriginLinks",
    "seenOnPages",
    "sessionSnapshots",
    "scriptUrls",
    "visibleTabs",
    "visibleControls",
  ]) {
    if (Array.isArray(existing[key]) || Array.isArray(next[key])) {
      merged[key] = mergeArray(existing[key], next[key]);
    }
  }

  // Select the response preview, descriptor, and stage diagnostic as one
  // evidence-bound unit. A newer record without a preview must not orphan a
  // prior complete preview, while a newer preview must clear stale diagnostics.
  for (const key of [
    "attribution",
    "bodyCapture",
    "bodyCaptureDiagnostic",
    "evidenceId",
    "graphBatch",
    "mimeType",
    "observedAt",
    "responseBodySample",
    "responseBodyCapture",
    "responseShapeComplete",
    "responseErrorSignature",
    "responseShapeFingerprint",
    "responseShapeSummary",
    "requestBodyCapture",
    "requestShapeComplete",
    "requestMediaType",
    "status",
    "url",
  ]) {
    if (Object.hasOwn(selectedResponse, key)) merged[key] = selectedResponse[key];
    else delete merged[key];
  }

  if ("responseBodySample" in existing || "responseBodySample" in next) {
    const samples = [existing, next].flatMap((item) => item.responseBodySamples
      ?? (item.responseBodySample === null || item.responseBodySample === undefined ? [] : [{
        body: item.responseBodySample,
        responseShapeSummary: item.responseShapeSummary ?? null,
        responseShapeComplete: item.responseShapeComplete ?? false,
        responseErrorSignature: item.responseErrorSignature ?? null,
        observationIds: item.observationIds ?? [],
      }]));
    const distinct = new Map();
    for (const sample of samples) {
      const key = JSON.stringify([sample.body, sample.responseShapeSummary, sample.responseShapeComplete, sample.responseErrorSignature]);
      const previous = distinct.get(key);
      distinct.set(key, { ...sample, observationIds: mergeArray(previous?.observationIds, sample.observationIds) });
    }
    const ordered = [...distinct.entries()].sort(([left], [right]) => left.localeCompare(right));
    merged.responseBodySamples = ordered.slice(0, 8).map(([, sample]) => sample);
    merged.responseBodySamplesTruncated = Boolean(existing.responseBodySamplesTruncated
      || next.responseBodySamplesTruncated || ordered.length > 8);
    merged.sampleLimit = 8;
  }

  return merged;
}

async function writeMergedArray(filePath, items, keyBuilder) {
  const existing = await readJsonArray(filePath);
  const merged = new Map(existing.map((item) => [keyBuilder(item), item]));

  for (const item of items) {
    const key = keyBuilder(item);
    if (merged.has(key)) {
      merged.set(key, mergeItems(merged.get(key), item));
    } else {
      merged.set(key, item);
    }
  }

  const ordered = Array.from(merged.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, value]) => value);
  await writeFile(filePath, `${JSON.stringify(ordered, null, 2)}\n`, "utf8");
}

async function createTarget() {
  const response = await fetch(`${apiBase}/json/new?about:blank`, {
    method: "PUT",
  });

  if (!response.ok) {
    throw new Error(`Failed to create CDP target: ${response.status} ${response.statusText}`);
  }

  return response.json();
}

async function listTargets() {
  const response = await fetch(`${apiBase}/json/list`);
  if (!response.ok) {
    throw new Error(`Failed to list CDP targets: ${response.status} ${response.statusText}`);
  }

  return response.json();
}

async function resolveTarget(args) {
  if (!args.targetId) {
    return {
      ...(await createTarget()),
      closeWhenDone: true,
      reusedExistingTarget: false,
    };
  }

  const targets = await listTargets();
  const target = targets.find((entry) => entry.id === args.targetId);
  if (!target) {
    throw new Error(`No existing CDP target found for --target-id ${JSON.stringify(args.targetId)}.`);
  }

  if (!target.webSocketDebuggerUrl) {
    throw new Error(`CDP target ${JSON.stringify(args.targetId)} does not expose a websocket debugger URL.`);
  }

  return {
    ...target,
    closeWhenDone: false,
    reusedExistingTarget: true,
  };
}

async function closeTarget(targetId) {
  try {
    const response = await fetch(`${apiBase}/json/close/${targetId}`);
    return response.ok;
  } catch {
    // Best effort only.
    return false;
  }
}

class CdpClient {
  constructor(wsUrl) {
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.socket = new WebSocket(wsUrl);
    this.socketClosed = false;
    this.closing = false;
    this.closeDetails = null;
  }

  rejectPending(error) {
    for (const { reject, timeout } of this.pending.values()) {
      clearTimeout(timeout);
      reject(error);
    }

    this.pending.clear();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const handleOpen = () => {
        cleanup();
        resolve();
      };
      const handleError = (event) => {
        cleanup();
        reject(event?.error ?? new Error("Failed to open CDP WebSocket."));
      };
      const handleClose = () => {
        cleanup();
        reject(new Error("CDP WebSocket closed before it opened."));
      };
      const cleanup = () => {
        this.socket.removeEventListener("open", handleOpen);
        this.socket.removeEventListener("error", handleError);
        this.socket.removeEventListener("close", handleClose);
      };

      this.socket.addEventListener("open", handleOpen, { once: true });
      this.socket.addEventListener("error", handleError, { once: true });
      this.socket.addEventListener("close", handleClose, { once: true });
    });

    this.socket.addEventListener("close", (event) => {
      this.socketClosed = true;
      this.closeDetails = {
        code: event.code ?? null,
        reason: event.reason ?? null,
      };
      if (!this.closing) {
        console.error(
          `CDP WebSocket closed unexpectedly (code ${this.closeDetails.code ?? "unknown"}${this.closeDetails.reason ? `: ${this.closeDetails.reason}` : ""}; pending=${this.pending.size}; nextId=${this.nextId}; pendingMethods=${JSON.stringify(Array.from(this.pending.values()).map(({ method, sessionId }) => ({ method, sessionId }))) }).`,
        );
      }
      this.rejectPending(new Error(
        `CDP WebSocket closed (code ${this.closeDetails.code ?? "unknown"}${this.closeDetails.reason ? `: ${this.closeDetails.reason}` : ""}).`,
      ));
    }, { once: true });

    this.socket.addEventListener("message", (raw) => {
      const message = JSON.parse(String(raw.data));
      if (typeof message.id === "number") {
        const key = `${message.sessionId ?? ""}:${message.id}`;
        const entry = this.pending.get(key);
        if (!entry) {
          return;
        }

        this.pending.delete(key);
        clearTimeout(entry.timeout);
        if (message.error) {
          const error = new Error(message.error.message);
          error.code = message.error.code;
          entry.reject(error);
          return;
        }

        entry.resolve(message.result);
        return;
      }

      const callbacks = this.listeners.get(message.method) ?? [];
      for (const callback of callbacks) {
        callback(message.params ?? {}, {
          sessionId: message.sessionId ?? null,
        });
      }
    });
  }

  on(method, callback) {
    const callbacks = this.listeners.get(method) ?? [];
    callbacks.push(callback);
    this.listeners.set(method, callbacks);
  }

  async send(method, params = {}, sessionId = null) {
    if (this.socketClosed || this.socket.readyState !== WebSocket.OPEN) {
      const detail = this.closeDetails
        ? ` (code ${this.closeDetails.code ?? "unknown"}${this.closeDetails.reason ? `: ${this.closeDetails.reason}` : ""})`
        : "";
      throw new Error(`CDP WebSocket is not open${detail}.`);
    }

    const id = ++this.nextId;
    const payload = JSON.stringify({
      id,
      method,
      params,
      ...(sessionId ? { sessionId } : {}),
    });

    const key = `${sessionId ?? ""}:${id}`;
    const response = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (!this.pending.delete(key)) {
          return;
        }
        reject(new Error(
          `CDP command ${method} timed out after ${defaultCdpCommandTimeoutMs} ms` +
          `${sessionId ? ` in session ${sessionId}` : ""}.`,
        ));
      }, defaultCdpCommandTimeoutMs);
      this.pending.set(key, { method, reject, resolve, sessionId, timeout });
    });

    this.socket.send(payload);
    return response;
  }

  async close() {
    if (this.socket.readyState === WebSocket.CLOSED) {
      this.socketClosed = true;
      return;
    }

    await new Promise((resolve) => {
      this.socket.addEventListener("close", resolve, { once: true });
      if (this.socket.readyState !== WebSocket.CLOSING) {
        this.closing = true;
        this.socket.close();
      }
    });

    this.socketClosed = true;
  }
}

function requestKey(requestId, sessionId = null) {
  return `${sessionId ?? ""}:${requestId}`;
}

function requestFamily(request) {
  try {
    const parsed = new URL(request.url);
    return `${String(request.method || "GET").toUpperCase()} ${parsed.pathname}`;
  } catch {
    return `${String(request.method || "GET").toUpperCase()} ${String(request.url || "")}`;
  }
}

export function isDomCapableTarget(sessionId, targetInfo) {
  if (sessionId === null) {
    return true;
  }

  // Detached sessions stay registered for attribution but never answer commands;
  // querying them costs a full CDP timeout on every checkpoint.
  return targetInfo?.attached !== false && ["iframe", "page"].includes(targetInfo?.targetType ?? "");
}

async function evaluateJson(client, expression, sessionId = null, timeoutMs = runtimeEvaluateTimeoutMs) {
  const result = await Promise.race([
    client.send("Runtime.evaluate", {
      awaitPromise: true,
      expression,
      returnByValue: true,
    }, sessionId),
    delay(timeoutMs).then(() => {
      throw new Error(`Timed out after ${timeoutMs}ms`);
    }),
  ]);

  return result?.result?.value ?? null;
}

function buildDomSnapshotExpression() {
  return `(() => {
    const normalizeText = (value) => String(value || "").replace(/\\s+/g, " ").trim();
    const visible = (element) => {
      if (!(element instanceof Element)) return false;
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.visibility !== "hidden"
        && style.display !== "none"
        && rect.width > 0
        && rect.height > 0;
    };

    const toAbsoluteUrl = (value) => {
      try {
        return new URL(value, location.href).toString();
      } catch {
        return null;
      }
    };

    const controls = Array.from(
      document.querySelectorAll("a[href], button, [role='button'], [role='tab'], [aria-controls], [aria-label], [data-automation-id]")
    )
      .filter((element) => visible(element))
      .map((element) => ({
        ariaLabel: normalizeText(element.getAttribute("aria-label")),
        enabled: !element.matches(":disabled") && element.getAttribute("aria-disabled") !== "true",
        visible: true,
        automationId: normalizeText(element.getAttribute("data-automation-id")),
        href: element.getAttribute("href"),
        role: element.getAttribute("role"),
        tag: element.tagName.toLowerCase(),
        text: normalizeText(element.textContent),
      }))
      .filter((item) => item.text || item.ariaLabel || item.automationId || item.href)
      .slice(0, 300);

    const sameOriginLinks = controls
      .filter((item) => item.href)
      .map((item) => {
        const absoluteUrl = toAbsoluteUrl(item.href);
        return {
          text: item.text,
          url: absoluteUrl,
        };
      })
      .filter((item) => item.url && new URL(item.url).origin === location.origin)
      .slice(0, 300);

    const visibleTabs = controls
      .filter((item) => item.role === "tab" || item.tag === "button" || item.ariaLabel || item.text)
      .map((item) => item.text || item.ariaLabel || item.automationId)
      .filter(Boolean)
      .slice(0, 300);

    return {
      bodyText: normalizeText(document.body?.innerText || "").slice(0, 12000),
      controls,
      readyState: document.readyState,
      sameOriginLinks,
      title: document.title,
      url: location.href,
      visibleTabs,
    };
  })()`;
}

function buildClickExpression(action, { requireUnique = false } = {}) {
  const encodedMode = JSON.stringify(action.type);
  const encodedValue = JSON.stringify(String(action.value || ""));
  const encodedRequireUnique = JSON.stringify(requireUnique);
  return `(() => {
    const mode = ${encodedMode};
    const rawValue = ${encodedValue};
    const requireUnique = ${encodedRequireUnique};
    const normalizeText = (value) => String(value || "").replace(/\\s+/g, " ").trim();
    const normalizedNeedle = normalizeText(rawValue);
    const lowerNeedle = normalizedNeedle.toLowerCase();
    const visible = (element) => {
      if (!(element instanceof Element)) return false;
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.visibility !== "hidden"
        && style.display !== "none"
        && rect.width > 0
        && rect.height > 0;
    };

    const toAbsoluteUrl = (value) => {
      try {
        return new URL(value, location.href).toString();
      } catch {
        return null;
      }
    };

    const candidates = Array.from(
      document.querySelectorAll("a[href], button, [role='button'], [role='tab'], [aria-controls], [aria-label], [data-automation-id]")
    )
      .filter((element) => visible(element))
      .map((element) => ({
        absoluteHref: toAbsoluteUrl(element.getAttribute("href")),
        ariaLabel: normalizeText(element.getAttribute("aria-label")),
        automationId: normalizeText(element.getAttribute("data-automation-id")),
        element,
        href: element.getAttribute("href"),
        role: element.getAttribute("role"),
        tag: element.tagName.toLowerCase(),
        text: normalizeText(element.textContent),
      }))
      .filter((candidate) => (
        candidate.text
        || candidate.ariaLabel
        || candidate.automationId
      ))
      .filter((candidate) => [candidate.text, candidate.ariaLabel, candidate.automationId]
        .filter(Boolean)
        .every((value) => value.length <= 200))
      .slice(0, 300);

    const matches = candidates.filter((candidate) => {
      if (mode === "click-href") {
        return candidate.href === rawValue || candidate.absoluteHref === rawValue;
      }

      if (mode === "click-automation-id") {
        return candidate.automationId === normalizedNeedle;
      }

      const haystacks = [candidate.text, candidate.ariaLabel, candidate.automationId]
        .map((item) => item.toLowerCase())
        .filter(Boolean);
      if (mode === "click-contains") {
        return haystacks.some((item) => item.includes(lowerNeedle));
      }

      return haystacks.some((item) => item === lowerNeedle);
    });

    if (matches.length === 0) {
      return { clicked: false, matchCount: 0 };
    }

    if (requireUnique && matches.length !== 1) {
      return { clicked: false, matchCount: matches.length, uniqueControlRequired: true };
    }

    matches.sort((left, right) => {
      const leftScore = (left.role === "tab" ? 3 : 0) + (left.tag === "a" ? 2 : 0) + (left.tag === "button" ? 1 : 0);
      const rightScore = (right.role === "tab" ? 3 : 0) + (right.tag === "a" ? 2 : 0) + (right.tag === "button" ? 1 : 0);
      return rightScore - leftScore;
    });

    const match = matches[0];
    match.element.scrollIntoView({ block: "center", inline: "center" });
    if (typeof match.element.click === "function") {
      match.element.click();
    } else {
      match.element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));
    }

    return {
      absoluteHref: match.absoluteHref,
      ariaLabel: match.ariaLabel,
      automationId: match.automationId,
      clicked: true,
      matchCount: matches.length,
      href: match.href,
      role: match.role,
      tag: match.tag,
      text: match.text,
    };
  })()`;
}

function buildProbeExpression(value) {
  const encodedValue = JSON.stringify(String(value || ""));
  const encodedPathPattern = JSON.stringify(activeGetPathPattern.source);
  const encodedQueryPattern = JSON.stringify(activeGetQueryPattern.source);
  return `(async () => {
    const url = new URL(${encodedValue}, location.href).toString();
    const target = new URL(url);
    const riskyRoute = new RegExp(${encodedPathPattern}, "iu");
    const riskyQuery = new RegExp(${encodedQueryPattern}, "iu");
    let canonicalPath = target.pathname;
    let canonicalFragment = target.hash;
    try {
      for (let pass = 0; pass < 3 && canonicalPath.includes("%"); pass += 1) {
        canonicalPath = decodeURIComponent(canonicalPath);
      }
      for (let pass = 0; pass < 3 && canonicalFragment.includes("%"); pass += 1) {
        canonicalFragment = decodeURIComponent(canonicalFragment);
      }
    } catch {
      return {
        error: "The route contains unsafe URL encoding.",
        ok: false,
        rejected: true,
        status: null,
        url,
      };
    }
    if (
      !["http:", "https:"].includes(target.protocol)
      || target.origin !== location.origin
      || target.username
      || target.password
    ) {
      return {
        error: "Only same-origin HTTP(S) probes are permitted.",
        ok: false,
        rejected: true,
        status: null,
        url,
      };
    }
    let riskyQueryValue = false;
    try {
      riskyQueryValue = Array.from(target.searchParams).some(([key, rawValue]) => {
        let queryKey = key;
        let queryValue = rawValue;
        for (let pass = 0; pass < 3 && queryKey.includes("%"); pass += 1) {
          queryKey = decodeURIComponent(queryKey);
        }
        for (let pass = 0; pass < 3 && queryValue.includes("%"); pass += 1) {
          queryValue = decodeURIComponent(queryValue);
        }
        return ["action", "command", "operation"].includes(queryKey.toLowerCase())
          && riskyRoute.test("/" + queryValue);
      });
    } catch {
      riskyQueryValue = true;
    }
    if (
      riskyRoute.test(canonicalPath)
      || riskyRoute.test(canonicalFragment.replace(/^#/, "/"))
      || riskyQuery.test(target.search)
      || riskyQuery.test(canonicalFragment)
      || riskyQueryValue
    ) {
      return {
        error: "The route matches the active-GET deny rules.",
        ok: false,
        rejected: true,
        status: null,
        url,
      };
    }
    try {
      const response = await fetch(url, {
        credentials: "include",
        headers: { accept: "application/json, text/plain, */*" },
        method: "GET",
        redirect: "manual",
      });
      const body = await response.text();
      return {
        body: body.slice(0, 5000),
        contentType: response.headers.get("content-type"),
        ok: response.ok,
        redirected: response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400),
        status: response.status,
        statusText: response.statusText,
        url: response.url || url,
      };
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : String(error),
        ok: false,
        status: null,
        url,
      };
    }
  })()`;
}

export function toApiRecord(request, portalName) {
  try {
    const parsed = new URL(request.url);
    const querySample = parsed.search ? parsed.search : null;
    return {
      schemaVersion: captureArtifactSchemaVersion,
      ...requestEvidence(request),
      observationIds: request.evidenceId ? [request.evidenceId] : [],
      abortedBeforeSend: request.abortedBeforeSend === true,
      attribution: request.attribution,
      confidence: "confirmed-traffic",
      matchesCurrentSpec: request.matchesCurrentSpec === true,
      method: request.method,
      mimeType: request.mimeType ?? null,
      path: parsed.pathname,
      portalName,
      querySamples: querySample ? [querySample] : [],
      requestBodySamples: request.requestBody ? [request.requestBody] : [],
      responseBodySample: request.responseBody ?? request.responseBodySample ?? null,
      evidenceId: request.evidenceId,
      bodyCapture: request.bodyCapture ?? bodyCaptureWithoutSidecar("truncated"),
      ...(request.bodyCaptureDiagnostic ? { bodyCaptureDiagnostic: request.bodyCaptureDiagnostic } : {}),
      graphBatch: request.graphBatch ?? null,
      graphQlOperationKind: graphQlOperationMetadata(request).kind,
      graphQlOperationName: graphQlOperationMetadata(request).name,
      graphQlPersistedQuerySha256Hash: graphQlOperationMetadata(request).persistedQuerySha256Hash,
      graphQlLiteralQuerySha256Hash: graphQlOperationMetadata(request).literalQuerySha256Hash,
      observedAt: request.observedAt ?? null,
      seenOnPages: [request.pageLabel],
      status: request.status ?? null,
      url: request.url,
    };
  } catch {
    return {
      schemaVersion: captureArtifactSchemaVersion,
      ...requestEvidence(request),
      observationIds: request.evidenceId ? [request.evidenceId] : [],
      abortedBeforeSend: request.abortedBeforeSend === true,
      attribution: request.attribution,
      confidence: "confirmed-traffic",
      matchesCurrentSpec: request.matchesCurrentSpec === true,
      method: request.method,
      mimeType: request.mimeType ?? null,
      path: request.url,
      portalName,
      querySamples: [],
      requestBodySamples: request.requestBody ? [request.requestBody] : [],
      responseBodySample: request.responseBody ?? request.responseBodySample ?? null,
      evidenceId: request.evidenceId,
      bodyCapture: request.bodyCapture ?? bodyCaptureWithoutSidecar("truncated"),
      ...(request.bodyCaptureDiagnostic ? { bodyCaptureDiagnostic: request.bodyCaptureDiagnostic } : {}),
      graphBatch: request.graphBatch ?? null,
      graphQlOperationKind: graphQlOperationMetadata(request).kind,
      graphQlOperationName: graphQlOperationMetadata(request).name,
      graphQlPersistedQuerySha256Hash: graphQlOperationMetadata(request).persistedQuerySha256Hash,
      graphQlLiteralQuerySha256Hash: graphQlOperationMetadata(request).literalQuerySha256Hash,
      observedAt: request.observedAt ?? null,
      seenOnPages: [request.pageLabel],
      status: request.status ?? null,
      url: request.url,
    };
  }
}

function buildActionLabel(action, index) {
  const value = String(action.value || "").replace(/\s+/gu, " ").trim();
  const compactValue = value.length > 80 ? `${value.slice(0, 77)}...` : value;
  return `${String(index + 1).padStart(2, "0")}-${action.type}-${compactValue || "step"}`
    .replace(/[<>:"/\\|?*]+/gu, "-")
    .replace(/\s+/gu, "-");
}

function stateFingerprintFromSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object") {
    return null;
  }

  return sha256(JSON.stringify({
    controls: snapshot.controls ?? [],
    links: snapshot.sameOriginLinks ?? [],
    tabs: snapshot.visibleTabs ?? [],
    title: snapshot.title ?? null,
    url: snapshot.url ?? null,
  }));
}

function resolveMaybeRelativeUrl(value, baseUrl) {
  try {
    return new URL(value, baseUrl).toString();
  } catch {
    return value;
  }
}

function isAbsoluteUrl(value) {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

function slugify(value) {
  const normalized = String(value || "")
    .replace(/^https?:\/\/[^/]+/iu, "")
    .replace(/^[#/]+/u, "")
    .replace(/[?&=#]+/gu, "-")
    .replace(/[^A-Za-z0-9._-]+/gu, "-")
    .replace(/-+/gu, "-")
    .replace(/^-|-$/gu, "");

  return (normalized || "seeded-link").slice(0, 60);
}

export function bundleFilename(scriptUrl, contentHash) {
  let basename = "bundle";
  try {
    basename = path.posix.basename(new URL(scriptUrl).pathname) || basename;
  } catch {
    basename = path.basename(String(scriptUrl || "")) || basename;
  }
  // Archive keys must start alphanumeric, so names like "_app.js" or "~vendor.js" lose their prefix.
  const safeBasename = basename
    .replace(/\.(?:m?js)$/iu, "")
    .replace(/[^A-Za-z0-9._-]+/gu, "-")
    .replace(/^[^A-Za-z0-9]+/u, "")
    .slice(0, 80) || "bundle";
  return `${safeBasename}-${contentHash.slice(0, 12)}.js`;
}

function sourceMapUrlForScript(source, scriptUrl) {
  const matches = Array.from(
    String(source || "").matchAll(/(?:\/\/[#@]|\/\*[#@])\s*sourceMappingURL=([^\s*]+)/gu),
  );
  const sourceMapReference = matches.at(-1)?.[1];
  if (!sourceMapReference || sourceMapReference.startsWith("data:")) {
    return null;
  }
  try {
    return new URL(sourceMapReference, scriptUrl).toString();
  } catch {
    return sourceMapReference;
  }
}

function collectSeededLinkCandidates(seedPageStates, rootOrigin, args, action, limit = args.seedLinkLimit) {
  const explicitPageFilters = args.seedPages.map((value) => String(value).trim().toLowerCase()).filter(Boolean);
  const sourcePageSelector = String(action.value || "all").trim().toLowerCase();
  const linkContainsFilters = args.seedLinkContains.map((value) => String(value).trim().toLowerCase()).filter(Boolean);
  const excludedLinks = new Set([
    `${rootOrigin.toLowerCase()}/#`,
    `${rootOrigin.toLowerCase()}/#home`,
  ]);
  const seenLinks = new Set();
  const candidates = [];

  for (const pageState of seedPageStates) {
    const pageLabel = String(pageState?.page || "");
    const pageLabelLower = pageLabel.toLowerCase();
    if (explicitPageFilters.length > 0 && !explicitPageFilters.some((value) => pageLabelLower.includes(value))) {
      continue;
    }

    if (sourcePageSelector && sourcePageSelector !== "all" && !pageLabelLower.includes(sourcePageSelector)) {
      continue;
    }

    for (const link of pageState?.sameOriginLinks ?? []) {
      try {
        const resolvedUrl = typeof link === "string" ? link : link?.url;
        if (!resolvedUrl) {
          continue;
        }

        const parsed = new URL(resolvedUrl);
        const normalizedUrl = parsed.toString();
        const normalizedUrlLower = normalizedUrl.toLowerCase();
        if (
          parsed.origin !== rootOrigin
          || excludedLinks.has(normalizedUrlLower)
          || !classifyGetProbeUrl(normalizedUrl, rootOrigin).allowed
        ) {
          continue;
        }

        if (linkContainsFilters.length > 0 && !linkContainsFilters.some((value) => normalizedUrlLower.includes(value))) {
          continue;
        }

        if (seenLinks.has(normalizedUrl)) {
          continue;
        }

        seenLinks.add(normalizedUrl);
        candidates.push({
          sourcePage: pageLabel,
          url: normalizedUrl,
        });
      } catch {
        // Ignore malformed seed links.
      }
    }
  }

  return candidates.slice(0, limit);
}

function collectSeededRouteCandidates(seedArtifacts, rootOrigin, args, action) {
  const groupName = String(action.value || "").trim();
  const seedRouteGroup = args.seedRouteGroups[groupName];
  if (!seedRouteGroup) {
    return [];
  }

  const candidates = [];
  const seenUrls = new Set();

  for (const source of seedRouteGroup.idSources) {
    const entries = getSeedArtifactEntries(seedArtifacts, source.artifactFile);
    const seedValues = extractSeedValues(entries, source);

    for (const seedValue of seedValues) {
      for (const routeTemplate of seedRouteGroup.routeTemplates) {
        try {
          const url = buildSeedRouteUrl(routeTemplate, seedValue, rootOrigin);
          const parsed = new URL(url);
          if (parsed.origin !== rootOrigin) {
            continue;
          }

          const normalizedUrl = parsed.toString();
          if (
            seenUrls.has(normalizedUrl)
            || !classifyGetProbeUrl(normalizedUrl, rootOrigin).allowed
          ) {
            continue;
          }

          seenUrls.add(normalizedUrl);
          candidates.push({
            seedValue,
            sourceArtifact: source.artifactFile,
            url: normalizedUrl,
          });

          if (candidates.length >= seedRouteGroup.limit) {
            return candidates;
          }
        } catch {
          // Ignore malformed seeded route candidates.
        }
      }
    }
  }

  return candidates;
}

async function main() {
  const args = await parseArgs(process.argv.slice(2));
  apiBase = args.cdpEndpoint.replace(/\/$/u, "");
  runtimeEvaluateTimeoutMs = args.evaluateTimeoutMs;
  const seedArtifacts = args.seedArtifacts
    ? await loadSeedArtifacts(args.seedArtifacts)
    : {
        actionResults: [],
        apiRecords: [],
        pageStates: [],
        rawRequests: [],
        sessionSnapshots: [],
      };
  if (!args.frontierReadinessOnly) {
    await mkdir(args.outDir, { recursive: true });
  }

  const target = await resolveTarget(args);
  const client = new CdpClient(target.webSocketDebuggerUrl);
  const requestMap = new Map();
  const scriptRequestMap = new Map();
  const scriptBodies = new Map();
  const inFlightRequests = new Set();
  const pendingBodyCaptures = new Set();
  const queueResponseBody = createResponseBodyQueue(args.responseBodyLimits);
  const capturedRequests = [];
  const pageStates = [];
  const sessionSnapshots = [];
  const scriptPages = [];
  const scriptRecords = [];
  const probeResults = [];
  const probeOutcomes = new Map();
  const probeAssociations = new Map();
  const passiveTransports = [];
  const actionResults = [];
  const operationReceipts = [];
  const operationInterceptionEvents = new Map();
  const actionStartedAt = new Map([[-1, Date.now()]]);
  const boundedNetworkSessions = new Set();
  const networkSessionPool = createResponseBodySessionPool(args.responseBodyLimits);
  const detachedNetworkSessions = new Set();
  const responseBodyNetwork = [];
  const configuredSessions = new Set();
  const fetchEnabledSessions = new Set();
  const fetchAbortedNetworkRequests = new Set();
  const pendingFetchHandlers = new Set();
  const pendingTargetSetups = new Set();
  let activeAbortContext = null;
  let stopForUnresolvedMutation = false;
  let skipRollback = false;
  let summaryWritten = false;
  let currentActionIndex = -1;
  let currentContext = {
    actionIndex: currentActionIndex,
    attempt: 0,
    checkpoint: args.label ?? "seed-00",
    pageLabel: args.label ?? "seed-00",
    pageUrl: args.url,
  };
  const attributionRegistry = new CdpAttributionRegistry(target, currentContext);
  const sessions = attributionRegistry.sessions;
  let currentLoadResolver = null;
  let currentWithinDocumentEvents = null;
  let lastNetworkActivityAt = Date.now();

  async function persistOperationReceipts() {
    if (!args.outDir || args.frontierReadinessOnly) return;
    await writeFile(
      path.join(args.outDir, "mutation-events.json"),
      `${JSON.stringify({
        schemaVersion: 1,
        authorization: {
          ceiling: args.operationCeiling,
          approvalDigest: args.operationApprovalDigest,
        },
        receipts: operationReceipts,
        summary: summarizeOperationReceipts(operationReceipts),
      }, null, 2)}\n`,
      "utf8",
    );
  }

  async function replaceOperationReceipt(receipt) {
    const existingIndex = operationReceipts.findIndex(
      (entry) => entry.operationId === receipt.operationId,
    );
    if (existingIndex >= 0) operationReceipts.splice(existingIndex, 1, receipt);
    else operationReceipts.push(receipt);
    await persistOperationReceipts();
    return receipt;
  }

  function interceptionAccounting(context, overrides = {}) {
    return {
      approvedRequestCount: context?.approvedRequestCount ?? 0,
      documentInvalidated: false,
      duplicateApprovedRequestCount: context?.duplicateApprovedRequestCount ?? 0,
      matchedRequestCount: context?.matchedRequestCount ?? 0,
      matchedSessionId: context?.matchedSessionId ?? null,
      matchedTargetId: context?.matchedTargetId ?? null,
      boundSessionId: context?.boundSessionId ?? null,
      boundTargetId: context?.boundTargetId ?? null,
      setupFailureCount: context?.setupFailures?.length ?? 0,
      targetTerminated: false,
      unexpectedActiveRequestCount: context?.unexpectedActiveRequestCount ?? 0,
      uniqueControl: context?.uniqueControl === true,
      ...overrides,
    };
  }

  async function persistReversibleInterceptionContext(context, overrides = {}) {
    operationInterceptionEvents.set(
      context.stepName,
      interceptionAccounting(context, overrides),
    );
    const receipt = buildReversibleOperationReceipt(
      args.activeOperationPlan,
      capturedRequests,
      {
        completedAt: new Date().toISOString(),
        interception: Object.fromEntries(operationInterceptionEvents),
      },
    );
    await replaceOperationReceipt(receipt);
    return receipt;
  }

  async function enableFetchForSession(sessionId = null) {
    const key = sessionId ?? "root";
    if (fetchEnabledSessions.has(key)) return;
    await client.send("Fetch.enable", {
      patterns: [{ requestStage: "Request", urlPattern: "*" }],
    }, sessionId);
    fetchEnabledSessions.add(key);
  }

  async function beginAbortInterception(plan, stepName = "invoke") {
    if (activeAbortContext) {
      throw new Error("Only one active-operation interception may be active at a time.");
    }
    let resolveEvent;
    const eventPromise = new Promise((resolve) => {
      resolveEvent = resolve;
    });
    activeAbortContext = {
      event: null,
      eventPromise,
      approvedRequestCount: 0,
      containmentOnly: false,
      duplicateApprovedRequestCount: 0,
      matchedRequestCount: 0,
      matchedSessionId: null,
      matchedTargetId: null,
      setupFailures: [],
      plan,
      resolveEvent,
      stepName,
      uniqueControl: false,
      unexpectedActiveRequestCount: 0,
    };
    try {
      const sessionIds = Array.from(configuredSessions, (key) => key === "root" ? null : key);
      for (const sessionId of sessionIds) await enableFetchForSession(sessionId);
    } catch (error) {
      for (const key of Array.from(fetchEnabledSessions)) {
        try {
          await client.send("Fetch.disable", {}, key === "root" ? null : key);
        } catch {
          // Closing the CDP client remains the final fail-closed cleanup.
        }
        fetchEnabledSessions.delete(key);
      }
      activeAbortContext = null;
      throw new Error(`mutation-interception-unavailable: ${error.message}`);
    }
    return activeAbortContext;
  }

  async function endAbortInterception({ disable = true } = {}) {
    if (!disable && activeAbortContext) {
      // Flip the live context before draining handlers. A handler that resumes
      // from durable-intent persistence must observe containment and fail closed.
      activeAbortContext.containmentOnly = true;
    }
    if (pendingFetchHandlers.size > 0) {
      await Promise.allSettled(Array.from(pendingFetchHandlers));
    }
    if (disable) {
      const sessionKeys = Array.from(fetchEnabledSessions);
      for (const key of sessionKeys) {
        try {
          await client.send("Fetch.disable", {}, key === "root" ? null : key);
        } catch {
          // The receipt still fails closed unless the exact abort was acknowledged.
        } finally {
          fetchEnabledSessions.delete(key);
        }
      }
    }
    const context = activeAbortContext;
    if (disable) activeAbortContext = null;
    return context;
  }

  function setCaptureContext(pageLabel, actionIndex = currentActionIndex, pageUrl = null, attempt = 0) {
    currentContext = {
      actionIndex,
      attempt,
      checkpoint: pageLabel,
      pageLabel,
      pageUrl: pageUrl ?? currentContext.pageUrl ?? null,
    };
    attributionRegistry.setRootContext(currentContext);
    attributionRegistry.setActiveSessionContexts(currentContext);
  }

  function resolveEventAttribution(eventName, sessionId, params = {}) {
    return attributionRegistry.resolve({
      documentURL: params.documentURL,
      frameId: params.frameId,
      loaderId: params.loaderId,
      preferSessionContext: shouldPreferActiveSessionAttribution(eventName),
      sessionId,
      targetUrl: sessions.get(sessionId)?.targetUrl ?? null,
    });
  }

  async function configureSession(sessionId = null) {
    const key = sessionId ?? "root";
    if (configuredSessions.has(key)) {
      return;
    }

    const sessionLimits = networkSessionPool.reserve(key);
    if (!sessionLimits) {
      responseBodyNetwork.push({ sessionId, durable: false, diagnostic: "cdp-response-body-session-budget-exhausted" });
    } else {
      try {
        const capability = await configureResponseBodyNetwork((method, params) => client.send(method, params, sessionId), sessionLimits);
        if (!detachedNetworkSessions.has(key)) {
          responseBodyNetwork.push({ sessionId, ...capability });
          boundedNetworkSessions.add(key);
        }
      } catch {
        networkSessionPool.release(key);
        responseBodyNetwork.push({ sessionId, durable: false, diagnostic: "cdp-response-body-network-unavailable" });
      }
    }

    for (const [method, params] of [
      ["Runtime.enable", {}],
      ["Network.setCacheDisabled", { cacheDisabled: true }],
      ["Page.enable", {}],
      ["DOM.enable", {}],
      // Edge sleeping tabs and occlusion can freeze a reused owner tab; frozen SPAs ignore route changes.
      ["Page.setWebLifecycleState", { state: "active" }],
      ["Emulation.setFocusEmulationEnabled", { enabled: true }],
    ]) {
      try {
        await client.send(method, params, sessionId);
      } catch {
        // Best effort only.
      }
    }

    if (activeAbortContext) {
      await enableFetchForSession(sessionId);
    }
    configuredSessions.add(key);
  }

  client.on("Fetch.requestPaused", (params, metadata) => {
    const context = activeAbortContext;
    const sessionId = metadata.sessionId ?? null;
    const requestSessionId = sessionId ?? "root";
    const sanitizedRequestBody = sanitizeCapturedBody(params.request?.postData ?? null);
    const request = {
      attribution: resolveEventAttribution("Fetch.requestPaused", sessionId, params),
      evidenceId: buildStableEvidenceId("mutation", {
        actionIndex: currentActionIndex,
        method: params.request?.method,
        normalizedUrl: normalizeAttributionUrl(params.request?.url),
        operationId: context?.plan?.operationId ?? null,
        sessionId,
      }),
      headers: params.request?.headers ?? {},
      method: params.request?.method ?? null,
      requestBody: truncate(sanitizedRequestBody),
      ...privateRequestBodyEvidence({ url: params.request?.url, sanitizedBody: sanitizedRequestBody, hasPostData: params.request?.hasPostData }),
      requestShapeFingerprint: bodyShapeFingerprint(params.request?.postData ?? null),
      responseBody: null,
      sessionId: requestSessionId,
      status: null,
      targetId: sessions.get(sessionId)?.targetId ?? null,
      url: params.request?.url ?? null,
    };
    const handler = (async () => {
      if (!context) {
        await client.send("Fetch.continueRequest", { requestId: params.requestId }, sessionId);
        return;
      }
      const isFirstApprovedReversibleRequest = context.plan.mode === "reversible-scalar"
        && context.containmentOnly !== true
        && context.approvedRequestCount === 0
        && matchesOperationRequest(
          context.plan.steps[context.stepName],
          request,
          {
            boundSessionId: context.boundSessionId,
            boundTargetId: context.boundTargetId,
          },
        );
      if (isFirstApprovedReversibleRequest) {
        // Persist an unresolved intent before acknowledging Fetch.continueRequest.
        // If the process exits after the acknowledgement, the ledger still blocks.
        await persistReversibleInterceptionContext(context);
      }
      const outcome = await handlePausedOperationRequest({
        approvedRequestCount: context.approvedRequestCount,
        boundSessionId: context.boundSessionId,
        boundTargetId: context.boundTargetId,
        containmentOnly: context.containmentOnly === true,
        plan: context.plan,
        request,
        requestId: params.requestId,
        send: (method, commandParams) => client.send(method, commandParams, sessionId),
        stepName: context.stepName,
      });
      if (outcome.action === "continued-read") return;
      const exactMatch = [
        "continued-approved-operation",
        "failed-approved-operation",
        "failed-duplicate-approved-operation",
      ].includes(outcome.action);
      if (exactMatch) context.matchedRequestCount += 1;
      if (exactMatch) {
        context.matchedSessionId = request.sessionId;
        context.matchedTargetId = request.targetId;
      }
      if (outcome.action === "continued-approved-operation") {
        context.approvedRequestCount += 1;
      } else if (outcome.action === "failed-duplicate-approved-operation") {
        context.duplicateApprovedRequestCount += 1;
      } else if (!exactMatch) {
        context.unexpectedActiveRequestCount += 1;
      }
      if (outcome.failRequestAcknowledged && params.networkId) {
        const networkKey = requestKey(params.networkId, sessionId);
        fetchAbortedNetworkRequests.add(networkKey);
        const pendingRecord = requestMap.get(networkKey);
        if (pendingRecord) pendingRecord.abortedBeforeSend = true;
      }
      const event = {
        action: outcome.action,
        approvedRequestCount: context.approvedRequestCount,
        duplicateApprovedRequestCount: context.duplicateApprovedRequestCount,
        failRequestAcknowledged: outcome.failRequestAcknowledged,
        failure: exactMatch ? null : "unexpected-active-request-failed-closed",
        fetchRequestId: params.requestId,
        matchedRequestCount: context.matchedRequestCount,
        matchedSessionId: context.matchedSessionId,
        matchedTargetId: context.matchedTargetId,
        networkId: params.networkId ?? null,
        request,
        unexpectedActiveRequestCount: context.unexpectedActiveRequestCount,
      };
      if (exactMatch || !context.event) context.event = event;
      context.event.approvedRequestCount = context.approvedRequestCount;
      context.event.duplicateApprovedRequestCount = context.duplicateApprovedRequestCount;
      context.event.matchedRequestCount = context.matchedRequestCount;
      context.event.matchedSessionId = context.matchedSessionId;
      context.event.matchedTargetId = context.matchedTargetId;
      context.event.unexpectedActiveRequestCount = context.unexpectedActiveRequestCount;
      if (context.plan.mode === "reversible-scalar") {
        await persistReversibleInterceptionContext(context);
      }
      context.resolveEvent(context.event);
    })().catch(async (error) => {
      let failRequestAcknowledged = false;
      try {
        await client.send("Fetch.failRequest", {
          errorReason: "Aborted",
          requestId: params.requestId,
        }, sessionId);
        failRequestAcknowledged = true;
      } catch {
        failRequestAcknowledged = false;
      }
      if (context) {
        context.event = {
          failRequestAcknowledged,
          failure: error instanceof Error ? error.message : String(error),
          fetchRequestId: params.requestId,
          matchedRequestCount: context.matchedRequestCount,
          networkId: params.networkId ?? null,
          request,
          unexpectedActiveRequestCount: context.unexpectedActiveRequestCount,
        };
        context.resolveEvent(context.event);
      }
    }).finally(() => pendingFetchHandlers.delete(handler));
    pendingFetchHandlers.add(handler);
  });

  client.on("Page.navigatedWithinDocument", (params, metadata) => {
    currentWithinDocumentEvents?.recordEvent(params, metadata);
  });

  client.on("Page.loadEventFired", (_params, metadata) => {
    if (metadata.sessionId) {
      return;
    }

    currentLoadResolver?.();
  });

  client.on("Target.attachedToTarget", (params, metadata) => {
    const childSessionId = params.sessionId ?? null;
    if (!childSessionId || childSessionId === metadata.sessionId) {
      return;
    }

    attributionRegistry.registerSession(
      childSessionId,
      params.targetInfo ?? {},
      metadata.sessionId ?? null,
    );

    const setup = (async () => {
      try {
        await configureSession(childSessionId);
        await client.send("Runtime.runIfWaitingForDebugger", {}, childSessionId);
      } catch (error) {
        if (activeAbortContext) {
          activeAbortContext.setupFailures.push({
            detail: error instanceof Error ? error.message : String(error),
            sessionId: childSessionId,
          });
          activeAbortContext.event = activeAbortContext.event ?? {
            failRequestAcknowledged: false,
            failure: "child-target-interception-setup-failed",
            fetchRequestId: null,
            matchedRequestCount: activeAbortContext.matchedRequestCount,
            networkId: null,
            request: null,
            unexpectedActiveRequestCount: activeAbortContext.unexpectedActiveRequestCount,
          };
          activeAbortContext.resolveEvent(activeAbortContext.event);
        }
      }
    })();
    pendingTargetSetups.add(setup);
    setup.finally(() => pendingTargetSetups.delete(setup));
  });

  client.on("Target.detachedFromTarget", (params, metadata) => {
    const detachedSessionId = params.sessionId ?? null;
    if (detachedSessionId) {
      attributionRegistry.markDetached(detachedSessionId);
      detachedNetworkSessions.add(detachedSessionId);
      boundedNetworkSessions.delete(detachedSessionId);
      networkSessionPool.release(detachedSessionId);
    }
  });

  client.on("Target.targetInfoChanged", (params, metadata) => {
    attributionRegistry.updateTarget(metadata.sessionId ?? null, params.targetInfo ?? {});
  });

  client.on("Page.frameAttached", (params, metadata) => {
    attributionRegistry.recordFrameAttached(
      metadata.sessionId ?? null,
      params.frameId,
      params.parentFrameId,
    );
  });

  client.on("Page.frameNavigated", (params, metadata) => {
    attributionRegistry.recordFrameNavigated(metadata.sessionId ?? null, params.frame);
  });

  client.on("Page.frameDetached", (params, metadata) => {
    const sessionId = metadata.sessionId ?? null;
    const entry = sessions.get(sessionId);
    if (entry?.frameId === params.frameId) {
      entry.frameId = null;
      entry.frameUrl = null;
    }
  });

  client.on("Network.requestWillBeSent", (params, metadata) => {
    const resourceType = params.type ?? params.initiator?.type ?? "";
    const requestUrl = params.request?.url;
    const sessionId = metadata.sessionId ?? null;
    const key = requestKey(params.requestId, sessionId);
    const abortedBeforeSend = fetchAbortedNetworkRequests.has(key);
    const attribution = resolveEventAttribution("Network.requestWillBeSent", sessionId, params);
    const probeId = requestUrl
      ? probeAssociations.get(`${sessionId ?? "root"}:${normalizeAttributionUrl(requestUrl)}`) ?? null
      : null;

    if (requestUrl && !["EventSource", "WebSocket"].includes(resourceType)) {
      inFlightRequests.add(key);
      lastNetworkActivityAt = Date.now();
    }

    if (resourceType === "Script" && requestUrl) {
      scriptRecords.push({
        attribution,
        page: attribution.pageLabel,
        sessionId,
        url: requestUrl,
      });
      scriptRequestMap.set(key, {
        attribution,
        mimeType: null,
        page: attribution.pageLabel,
        sessionId,
        status: null,
        url: requestUrl,
      });
    }

    if (["EventSource", "Ping"].includes(resourceType) && requestUrl) {
      const sanitizedUrl = sanitizeObservedTransportUrl(requestUrl);
      if (!sanitizedUrl) {
        return;
      }
      passiveTransports.push({
        attribution,
        method: params.request?.method ?? "GET",
        page: attribution.pageLabel,
        schemaVersion: captureArtifactSchemaVersion,
        transport: resourceType === "Ping" ? "beacon" : "event-source",
        url: sanitizedUrl,
      });
    }

    if (!["Fetch", "XHR"].includes(resourceType) || !requestUrl) {
      return;
    }

    const sanitizedRequestBody = sanitizeCapturedBody(params.request.postData ?? null);
    requestMap.set(key, {
      attribution,
      abortedBeforeSend,
      evidenceId: buildRequestEvidenceId({
        attribution,
        method: params.request.method,
        requestId: params.requestId,
        requestUrl,
        startedAt: params.timestamp,
      }),
      headers: params.request.headers ?? {},
      method: params.request.method,
      observedAt: Number.isFinite(Number(params.wallTime)) ? new Date(Number(params.wallTime) * 1000).toISOString() : null,
      pageLabel: attribution.pageLabel,
      probeId,
      requestBody: truncate(sanitizedRequestBody),
      ...privateRequestBodyEvidence({ url: requestUrl, sanitizedBody: sanitizedRequestBody, hasPostData: params.request.hasPostData }),
      graphBatch: graphBatchRequestMetadata(requestUrl, sanitizedRequestBody),
      requestShapeFingerprint: bodyShapeFingerprint(sanitizedRequestBody),
      requestShapeSummary: bodyShapeSummary(sanitizedRequestBody),
      resourceType,
      sessionId,
      startedAt: params.timestamp,
      url: requestUrl,
    });
  });

  client.on("Network.responseReceived", (params, metadata) => {
    const key = requestKey(params.requestId, metadata.sessionId);
    const scriptRecord = scriptRequestMap.get(key);
    if (scriptRecord) {
      scriptRecord.mimeType = params.response?.mimeType ?? null;
      scriptRecord.status = params.response?.status ?? null;
    }

    const record = requestMap.get(key);
    if (record) {
      record.mimeType = params.response?.mimeType ?? null;
      record.responseHeaders = params.response?.headers ?? {};
      record.status = params.response?.status ?? null;
    }
  });

  client.on("Network.webSocketCreated", (params, metadata) => {
    const attribution = resolveEventAttribution("Network.webSocketCreated", metadata.sessionId ?? null, params);
    const sanitizedUrl = sanitizeObservedTransportUrl(params.url);
    if (!sanitizedUrl) {
      return;
    }
    passiveTransports.push({
      attribution,
      method: "GET",
      page: attribution.pageLabel,
      schemaVersion: captureArtifactSchemaVersion,
      transport: "websocket",
      url: sanitizedUrl,
    });
  });

  client.on("Network.webTransportCreated", (params, metadata) => {
    const attribution = resolveEventAttribution("Network.webTransportCreated", metadata.sessionId ?? null, params);
    const sanitizedUrl = sanitizeObservedTransportUrl(params.url);
    if (!sanitizedUrl) {
      return;
    }
    passiveTransports.push({
      attribution,
      method: "CONNECT",
      page: attribution.pageLabel,
      schemaVersion: captureArtifactSchemaVersion,
      transport: "webtransport",
      url: sanitizedUrl,
    });
  });

  client.on("Network.loadingFailed", (params, metadata) => {
    const key = requestKey(params.requestId, metadata.sessionId);
    inFlightRequests.delete(key);
    lastNetworkActivityAt = Date.now();
    scriptRequestMap.delete(key);
    const record = requestMap.get(key);
    if (!record) {
      return;
    }

    record.failureText = params.errorText ?? "loading failed";
    record.bodyCapture = bodyCaptureWithoutSidecar("truncated");
    capturedRequests.push(record);
    requestMap.delete(key);
  });

  client.on("Network.loadingFinished", (params, metadata) => {
    const key = requestKey(params.requestId, metadata.sessionId);
    const record = requestMap.get(key);
    const admission = responseBodyAdmission(params.encodedDataLength, boundedNetworkSessions.has(metadata.sessionId ?? "root"), args.responseBodyLimits.perBodyBytes);
    const captureResponseBody = async (loadPayload) => {
      scriptRequestMap.delete(key);

      if (record) {
        if (admission) {
          record.responseBody = null;
          record.bodyCapture = bodyCaptureWithoutSidecar(admission.state, params.encodedDataLength);
          record.bodyCaptureDiagnostic = admission.diagnostic;
        } else {
          try {
            const captured = await captureResponseBodyWithLoader({
              artifactDir: args.outDir,
              evidenceId: record.evidenceId,
              requestUrl: record.url,
              matchHosts: args.matchHosts,
              matchPathPrefixes: args.matchPathPrefixes,
              limits: args.responseBodyLimits,
              status: record.status,
              loadPayload,
            });
            record.graphBatch = graphBatchResponseMetadata(record.graphBatch, captured.sanitizedBody);
            record.responseBody = captured.responseBody;
            record.bodyCapture = captured.bodyCapture;
            record.bodyCaptureDiagnostic = captured.bodyCaptureDiagnostic ?? null;
            record.responseShapeFingerprint = captured.responseShapeFingerprint;
            record.responseShapeSummary = captured.responseShapeSummary;
            record.responseErrorSignature = captured.responseErrorSignature ?? null;
          } catch {
            record.responseBody = null;
            record.bodyCapture = bodyCaptureWithoutSidecar("decode-failed");
            record.bodyCaptureDiagnostic = "response-body-capture-failed";
          }
        }

        capturedRequests.push(record);
        if (requestMap.get(key) === record) requestMap.delete(key);
      }
    };
    const eligible = record && !admission;
    const queued = eligible ? queueResponseBody(
      () => client.send("Network.getResponseBody", { requestId: params.requestId }, metadata.sessionId),
      captureResponseBody,
    ) : null;
    // Budget exhaustion retains metadata, never a misleading complete body.
    const work = queued ?? captureResponseBody(async () => {
      const error = new Error("Response body queue budget exhausted.");
      error.code = "RESPONSE_BODY_BUDGET";
      throw error;
    });
    const bodyCapture = work.finally(() => {
      inFlightRequests.delete(key);
      lastNetworkActivityAt = Date.now();
      pendingBodyCaptures.delete(bodyCapture);
    });
    pendingBodyCaptures.add(bodyCapture);
    void bodyCapture.catch(() => {});
  });

  async function waitForNetworkIdle(maxWaitMs) {
    const startedAt = Date.now();
    await delay(Math.min(200, args.networkIdleMs));
    while (Date.now() - startedAt < maxWaitMs) {
      const idleForMs = Date.now() - lastNetworkActivityAt;
      if (
        inFlightRequests.size === 0
        && pendingBodyCaptures.size === 0
        && idleForMs >= args.networkIdleMs
      ) {
        return {
          idleForMs,
          settled: true,
          waitedMs: Date.now() - startedAt,
        };
      }
      await delay(Math.min(100, args.networkIdleMs));
    }
    return {
      inFlightRequestCount: inFlightRequests.size,
      pendingBodyCaptureCount: pendingBodyCaptures.size,
      settled: false,
      waitedMs: Date.now() - startedAt,
    };
  }

  async function getRootUrl() {
    return evaluateJson(client, "location.href");
  }

  async function getRootStateFingerprint() {
    try {
      return stateFingerprintFromSnapshot(
        await evaluateJson(client, buildDomSnapshotExpression()),
      );
    } catch {
      return null;
    }
  }

  async function collectSnapshots() {
    return collectCdpDomSnapshots({
      sessionEntries: sessions.entries(),
      isDomCapableTarget,
      evaluateSnapshot: (sessionId) => evaluateJson(
        client,
        buildDomSnapshotExpression(),
        sessionId,
      ),
      schemaVersion: captureArtifactSchemaVersion,
    });
  }

  function safeInventoryUrl(value) {
    try {
      const parsed = new URL(value);
      return `${parsed.origin}${parsed.pathname}`;
    } catch {
      return null;
    }
  }

  function assessFrontierControlReadiness(snapshots) {
    const configuredIndexes = args.frontierControlReadiness?.actionIndexes;
    const actionIndexes = Array.isArray(configuredIndexes)
      ? configuredIndexes.map(Number)
      : [];
    const controls = actionIndexes.map((actionIndex) => {
      const action = args.actions[actionIndex];
      if (!Number.isInteger(actionIndex) || !action || !String(action.type).startsWith("click")) {
        return {
          actionIndex,
          candidateCount: null,
          reason: "readiness-action-invalid",
          status: "ambiguous",
          targetFrameInventory: [],
        };
      }
      const eligibility = deriveActionEligibility(action, snapshots);
      const candidateCount = eligibility?.candidateCount;
      return {
        actionIndex,
        candidateCount,
        candidateHints: deriveControlSelectorHints(action, snapshots),
        reason: candidateCount === 1
          ? "unique-visible-control-present"
          : candidateCount === 0
            ? "control-absent-not-applicable"
            : Number.isInteger(candidateCount)
              ? "multiple-visible-controls"
              : "control-inventory-unavailable",
        scope: action.scope,
        status: candidateCount === 1
          ? "present"
          : candidateCount === 0
            ? "absent-not-applicable"
            : "ambiguous",
        type: action.type,
        targetFrameInventory: (eligibility?.targetFrameInventory ?? []).map((entry) => ({
          candidateCount: entry.candidateCount,
          controlCount: entry.controlCount,
          sessionKind: entry.sessionId === "root" ? "root" : "child",
          targetType: entry.targetType,
          targetUrl: safeInventoryUrl(entry.targetUrl),
        })),
        value: action.value,
      };
    });
    return {
      schemaVersion: captureArtifactSchemaVersion,
      status: controls.length > 0 && controls.every((entry) => entry.status === "present")
        ? "ready"
        : "frontier-control-unavailable",
      controls,
    };
  }

  async function waitForFrontierControlReadiness() {
    const configuredTimeoutMs = Number(args.frontierControlReadiness?.timeoutMs);
    const timeoutMs = Number.isFinite(configuredTimeoutMs) && configuredTimeoutMs > 0
      ? configuredTimeoutMs
      : args.evaluateTimeoutMs;
    const startedAt = Date.now();
    let assessment = null;
    do {
      const snapshots = await collectSnapshots();
      assessment = assessFrontierControlReadiness(snapshots);
      if (assessment.status === "ready") {
        return { ...assessment, waitedMs: Date.now() - startedAt };
      }
      await delay(Math.min(250, Math.max(1, timeoutMs - (Date.now() - startedAt))));
    } while (Date.now() - startedAt < timeoutMs);
    return { ...assessment, waitedMs: Date.now() - startedAt };
  }

  let latestBundleSummary = {
    bundleCount: 0,
    candidateCount: 0,
    graphqlOperationCount: 0,
    parseFailureCount: 0,
    analyzedBytes: 0,
    candidateFamilies: [],
  };
  const checkpointRequestFamilies = new Set();
  const checkpointCandidateFamilies = new Set();

  async function writeBundleArtifacts() {
    if (!args.captureScripts) {
      await writeFile(
        path.join(args.outDir, "bundle-downloads.json"),
        `${JSON.stringify([], null, 2)}\n`,
        "utf8",
      );
      await writeFile(
        path.join(args.outDir, "bundle-candidates.json"),
        `${JSON.stringify({
          bundleCount: 0,
          candidates: [],
          graphqlOperations: [],
          parseFailures: [],
        }, null, 2)}\n`,
        "utf8",
      );
      latestBundleSummary = {
        bundleCount: 0,
        candidateCount: 0,
        graphqlOperationCount: 0,
        parseFailureCount: 0,
        analyzedBytes: 0,
        candidateFamilies: [],
      };
      return;
    }

    const bundleDir = path.join(args.outDir, "bundles");
    await mkdir(bundleDir, { recursive: true });
    const downloads = [];
    const bundleFiles = [];

    for (const script of scriptBodies.values()) {
      const contentHash = sha256(script.source);
      const filename = bundleFilename(script.url, contentHash);
      const absolutePath = path.join(bundleDir, filename);
      await writeFile(absolutePath, script.source, "utf8");
      bundleFiles.push(absolutePath);
      downloads.push({
        byteLength: Buffer.byteLength(script.source, "utf8"),
        contentHash,
        localPath: path.relative(args.outDir, absolutePath).replaceAll("\\", "/"),
        mimeType: script.mimeType,
        page: script.page,
        schemaVersion: captureArtifactSchemaVersion,
        targetId: script.attribution?.targetId ?? null,
        sessionId: script.sessionId ?? null,
        sourceMapUrl: sourceMapUrlForScript(script.source, script.url),
        status: script.status,
        url: script.url,
      });
    }

    await writeFile(
      path.join(args.outDir, "bundle-downloads.json"),
      `${JSON.stringify(downloads, null, 2)}\n`,
      "utf8",
    );

    const bundleCandidates = await mineJavascriptBundles({
      bundleFiles,
      cacheDir: args.bundleCacheDir,
      prefixes: uniqueSorted([
        ...args.matchPathPrefixes,
        "/_api/",
        "/admin/",
        "/api/",
        "/apiproxy/",
        "/beta/",
      ]),
    });
    await writeFile(
      path.join(args.outDir, "bundle-candidates.json"),
      `${JSON.stringify(bundleCandidates, null, 2)}\n`,
      "utf8",
    );
    latestBundleSummary = {
      analyzedBytes: downloads.reduce((total, entry) => total + (entry.byteLength ?? 0), 0),
      bundleCount: bundleCandidates.bundleCount,
      candidateCount: bundleCandidates.candidates.length,
      navigationRouteCount: bundleCandidates.navigationRoutes.length,
      candidateFamilies: uniqueSorted(bundleCandidates.candidates.map((candidate) => `${candidate.hostname ?? "NO_HOST"} ${candidate.method ?? "ANY"} ${candidate.candidatePath}`)),
      graphqlOperationCount: bundleCandidates.graphqlOperations.length,
      parseFailureCount: bundleCandidates.parseFailures.length,
      cache: bundleCandidates.cache,
    };
  }

  async function flushArtifacts({ timeoutMs = args.finalizationTimeoutMs, phase = "artifact-flush" } = {}) {
    return withPhaseTimeout(async () => {
      await withPhaseTimeout(
        () => Promise.allSettled(Array.from(pendingBodyCaptures)),
        Math.min(timeoutMs, args.bodyCaptureTimeoutMs),
        "body-capture",
      );
      const filteredRequests = capturedRequests
        .filter((request) => request.url && request.method)
        .map((request) => ({
          ...request,
          matchesCurrentSpec: shouldMatchRequest(request.url, args),
        }));
      const apiRecords = filteredRequests
        .filter((request) => !request.probeId)
        .map((request) => toApiRecord(request, args.portal));
      const rawRequests = filteredRequests.map((request) => ({
        schemaVersion: captureArtifactSchemaVersion,
        attribution: request.attribution,
        evidenceId: request.evidenceId,
        ...requestEvidence(request),
        ...summarizeHeaderMetadata(request.headers ?? {}),
        ...summarizeResponseHeaderMetadata(request.responseHeaders ?? {}),
        failureText: request.failureText ?? null,
        matchesCurrentSpec: request.matchesCurrentSpec,
        method: request.method,
        mimeType: request.mimeType ?? null,
        pageLabel: request.pageLabel,
        probeId: request.probeId ?? null,
        probeOutcome: request.probeId ? probeOutcomes.get(request.probeId) ?? null : null,
        requestBody: request.requestBody ?? null,
        graphBatch: request.graphBatch ?? null,
        graphQlOperationKind: graphQlOperationMetadata(request).kind,
        graphQlOperationName: graphQlOperationMetadata(request).name,
        graphQlPersistedQuerySha256Hash: graphQlOperationMetadata(request).persistedQuerySha256Hash,
        graphQlLiteralQuerySha256Hash: graphQlOperationMetadata(request).literalQuerySha256Hash,
        observedAt: request.observedAt ?? null,
        responseBody: request.responseBody ?? null,
        bodyCapture: request.bodyCapture ?? bodyCaptureWithoutSidecar("truncated"),
        ...(request.bodyCaptureDiagnostic ? { bodyCaptureDiagnostic: request.bodyCaptureDiagnostic } : {}),
        status: request.status ?? null,
        url: request.url,
        abortedBeforeSend: request.abortedBeforeSend === true,
      }));

      try {
        await withPhaseTimeout(
          writeBundleArtifacts,
          Math.min(timeoutMs, args.scriptCaptureTimeoutMs),
          "script-capture",
        );
      } catch (error) {
        if (!(error instanceof CapturePhaseTimeoutError) || error.phase !== "script-capture") throw error;
        latestBundleSummary = {
          ...latestBundleSummary,
          captureStatus: "timed-out",
          timeoutMs: error.timeoutMs,
        };
        await writeFile(
          path.join(args.outDir, "bundle-capture-failure.json"),
          `${JSON.stringify({
            schemaVersion: captureArtifactSchemaVersion,
            phase: error.phase,
            status: "timed-out",
            timeoutMs: error.timeoutMs,
            impact: "bundle-analysis-incomplete-network-evidence-preserved",
          }, null, 2)}\n`,
          "utf8",
        );
      }
      await writeMergedArray(
        path.join(args.outDir, "api-records.json"),
        apiRecords,
        (item) => `${item.method} ${item.path} ${item.requestFingerprint}`,
      );
      await writeMergedArray(
        path.join(args.outDir, "page-states.json"),
        pageStates,
        (item) => item.page,
      );
      await writeMergedArray(
        path.join(args.outDir, "session-snapshots.json"),
        sessionSnapshots,
        (item) => item.page,
      );
      await writeMergedArray(
        path.join(args.outDir, "script-urls.json"),
        scriptPages,
        (item) => item.page,
      );
      await writeMergedArray(
        path.join(args.outDir, "action-results.json"),
        actionResults,
        (item) => item.page,
      );
      await writeMergedArray(
        path.join(args.outDir, "raw-requests.json"),
        rawRequests,
        (item) => item.evidenceId ?? `${item.requestFingerprint} ${item.pageLabel}`,
      );
      await writeMergedArray(
        path.join(args.outDir, "probe-results.json"),
        probeResults,
        (item) => item.probeId ?? `${item.method} ${item.url} ${item.page}`,
      );
      await writeMergedArray(
        path.join(args.outDir, "stream-records.json"),
        passiveTransports,
        (item) => `${item.transport} ${item.url} ${item.page} ${item.attribution?.sessionId ?? "root"}`,
      );
      await writeFile(
        path.join(args.outDir, "passive-operation-receipts.json"),
        `${JSON.stringify(buildPassiveOperationReceipts({
          actionResults,
          operationReceipts,
          requests: capturedRequests,
        }), null, 2)}\n`,
        "utf8",
      );
    }, timeoutMs, phase);
  }

  async function capturePageScriptBodies(pageLabel) {
    for (const [sessionId, targetInfo] of sessions.entries()) {
      if (!isDomCapableTarget(sessionId, targetInfo)) {
        continue;
      }

      let resourceTree;
      try {
        resourceTree = await client.send("Page.getResourceTree", {}, sessionId);
      } catch {
        continue;
      }

      const frames = [];
      const visitFrame = (frameTree) => {
        if (!frameTree?.frame?.id) {
          return;
        }
        frames.push(frameTree);
        for (const childFrame of frameTree.childFrames ?? []) {
          visitFrame(childFrame);
        }
      };
      visitFrame(resourceTree.frameTree);

      for (const frameTree of frames) {
        for (const resource of frameTree.resources ?? []) {
          if (
            resource.type !== "Script"
            || !resource.url
            || !shouldRequestResponseBody(resource.contentSize, args.responseBodyLimits.perBodyBytes)
          ) {
            continue;
          }
          const scriptRecord = [...scriptRecords]
            .reverse()
            .find((record) =>
              record.page === pageLabel
              && record.sessionId === sessionId
              && record.url === resource.url);
          if (!scriptRecord || scriptBodies.has(resource.url)) {
            continue;
          }
          try {
            const content = await client.send("Page.getResourceContent", {
              frameId: frameTree.frame.id,
              url: resource.url,
            }, sessionId);
            const source = decodeBoundedCdpBody(content, args.responseBodyLimits.perBodyBytes);
            if (source) {
              scriptBodies.set(resource.url, {
                ...scriptRecord,
                mimeType: resource.mimeType ?? scriptRecord.mimeType,
                source,
                status: scriptRecord.status ?? 200,
              });
            }
          } catch {
            // Some cross-origin or browser-managed scripts do not expose resource content.
          }
        }
      }
    }
  }

  async function captureCheckpoint(pageLabel) {
    const checkpointStartedAt = actionStartedAt.get(currentActionIndex) ?? Date.now();
    await delay(1000);
    const snapshots = await collectSnapshots();
    const rootSnapshot = snapshots.find((snapshot) => snapshot.sessionId === "root" && !snapshot.error) ?? snapshots[0] ?? {};
    setCaptureContext(pageLabel, currentActionIndex, rootSnapshot.url ?? null);
    const requestInventory = capturedRequests
      .filter((request) => request.pageLabel === pageLabel && !request.probeId)
      .map((request) => ({
        matchesCurrentSpec: shouldMatchRequest(request.url, args),
        attribution: request.attribution,
        abortedBeforeSend: request.abortedBeforeSend === true,
        method: request.method,
        path: new URL(request.url).pathname,
        sessionId: request.sessionId ?? null,
        status: request.status,
        targetId: request.attribution?.targetId ?? null,
        targetType: request.attribution?.targetType ?? null,
        url: request.url,
      }));
    const combinedLinks = uniqueSorted(
      snapshots.flatMap((snapshot) => (snapshot.sameOriginLinks ?? []).map((item) => item.url)),
    );
    const combinedTabs = uniqueSorted(
      snapshots.flatMap((snapshot) => snapshot.visibleTabs ?? []),
    );
    const combinedControls = uniqueSorted(
      snapshots.flatMap((snapshot) => (snapshot.controls ?? []).map((item) => item.text || item.ariaLabel || item.automationId || item.href)),
    );
    const combinedScriptUrls = uniqueSorted(
      scriptRecords
        .filter((record) => record.page === pageLabel)
        .map((record) => record.url),
    );
    const stateFingerprint = stateFingerprintFromSnapshot({
      controls: combinedControls,
      sameOriginLinks: combinedLinks,
      title: rootSnapshot.title ?? null,
      url: rootSnapshot.url ?? null,
      visibleTabs: combinedTabs,
    });

    pageStates.push({
      schemaVersion: captureArtifactSchemaVersion,
      page: pageLabel,
      readyState: rootSnapshot.readyState ?? null,
      requestInventory,
      sameOriginLinks: combinedLinks,
      scriptUrls: combinedScriptUrls,
      stateFingerprint,
      title: rootSnapshot.title ?? null,
      url: rootSnapshot.url ?? null,
      visibleControls: combinedControls,
      visibleTabs: combinedTabs,
      navigationDescriptors: navigationDescriptors(snapshots),
    });
    sessionSnapshots.push({
      schemaVersion: captureArtifactSchemaVersion,
      checkpoint: currentContext,
      page: pageLabel,
      targets: attributionRegistry.snapshot(),
      sessionSnapshots: snapshots,
      url: rootSnapshot.url ?? null,
    });
    scriptPages.push({
      schemaVersion: captureArtifactSchemaVersion,
      page: pageLabel,
      scriptUrls: combinedScriptUrls,
      url: rootSnapshot.url ?? null,
    });

    if (args.captureScripts) {
      await capturePageScriptBodies(pageLabel);
    }
    await flushArtifacts();
    const requestFamilies = capturedRequests
      .filter((request) => request.pageLabel === pageLabel && !request.probeId)
      .map(requestFamily);
    const newRequestFamilies = uniqueSorted(requestFamilies.filter((family) => !checkpointRequestFamilies.has(family)));
    requestFamilies.forEach((family) => checkpointRequestFamilies.add(family));
    const newCandidateFamilies = latestBundleSummary.candidateFamilies
      .filter((family) => !checkpointCandidateFamilies.has(family));
    latestBundleSummary.candidateFamilies.forEach((family) => checkpointCandidateFamilies.add(family));
    const cacheHits = latestBundleSummary.cache?.cacheHits ?? {};
    const checkpointMetrics = {
      schemaVersion: captureArtifactSchemaVersion,
      bundleAnalysis: {
        analyzedBytes: latestBundleSummary.analyzedBytes ?? null,
        cacheHits: {
          memory: cacheHits.memory ?? null,
          persistent: cacheHits.persistent ?? null,
        },
      },
      countedActions: currentActionIndex >= 0 ? 1 : 0,
      elapsedMs: Date.now() - checkpointStartedAt,
      estimatedCostProxy: {
        kind: "non-financial-cardinality",
        scope: "checkpoint-bundle-analysis-invocation",
        value: (currentActionIndex >= 0 ? 1 : 0) + (latestBundleSummary.cache?.analyzerExecutions ?? 0),
      },
      newCandidateFamilies,
      newCandidateFamilyCount: newCandidateFamilies.length,
      newRequestFamilies,
      newRequestFamilyCount: newRequestFamilies.length,
      qualifyingNoveltySignals: null,
      yieldPerAction: null,
      yieldPerMinute: null,
    };
    const actionResult = actionResults.findLast((entry) => entry.page === pageLabel);
    if (actionResult) actionResult.checkpointMetrics = checkpointMetrics;
    return {
      checkpointMetrics,
      pageState: pageStates.at(-1),
      snapshots,
    };
  }

  async function navigateRoot(targetUrl) {
    const resolvedUrl = isAbsoluteUrl(targetUrl)
      ? String(targetUrl)
      : resolveMaybeRelativeUrl(targetUrl, await getRootUrl());
    const frameTree = await Promise.race([
      client.send("Page.getFrameTree").catch(() => null),
      delay(Math.min(args.navigationTimeoutMs, 1000)).then(() => null),
    ]);
    const navigationObservation = createNavigationObservation(frameTree?.frameTree?.frame?.id ?? null);
    currentWithinDocumentEvents = navigationObservation;
    try {
    const navigationPromise = new Promise((resolve) => {
      const timeout = setTimeout(() => {
        currentLoadResolver = null;
        resolve(false);
      }, args.navigationTimeoutMs);

      currentLoadResolver = () => {
        clearTimeout(timeout);
        currentLoadResolver = null;
        resolve(true);
      };
    });

    const navigateResponse = await Promise.race([
      client.send("Page.navigate", { url: resolvedUrl })
        .then((response) => { navigationObservation.recordResponse(response); return response; })
        .catch(() => { navigationObservation.recordResponse(null); return null; }),
      delay(Math.min(args.navigationTimeoutMs, 5000)).then(() => null),
    ]);

    if (!navigateResponse) {
      await evaluateJson(client, `location.href = ${JSON.stringify(resolvedUrl)}`);
    }

    const didLoad = await navigationPromise;
    let settleResult = await waitForNetworkIdle(args.settleMs);

    let currentUrl = await getRootUrl();
    if (currentUrl !== resolvedUrl) {
      const currentOrigin = new URL(currentUrl).origin;
      const targetOrigin = new URL(resolvedUrl).origin;
      if (currentOrigin === targetOrigin) {
        await evaluateJson(client, `location.href = ${JSON.stringify(resolvedUrl)}`);
        settleResult = await waitForNetworkIdle(args.settleMs);
        currentUrl = await getRootUrl();
      }
    }

    return {
      didLoad,
      ...navigationObservation.snapshot(),
      resolvedUrl,
      settleResult,
      url: currentUrl,
    };
    } finally {
      currentWithinDocumentEvents = null;
    }
  }

  async function reloadRoot() {
    const resolvedUrl = await getRootUrl();
    const navigationPromise = new Promise((resolve) => {
      const timeout = setTimeout(() => {
        currentLoadResolver = null;
        resolve(false);
      }, args.navigationTimeoutMs);

      currentLoadResolver = () => {
        clearTimeout(timeout);
        currentLoadResolver = null;
        resolve(true);
      };
    });

    const reloadIssued = await Promise.race([
      client.send("Page.reload", { ignoreCache: false }).then(() => true).catch(() => false),
      delay(Math.min(args.navigationTimeoutMs, 5000)).then(() => false),
    ]);
    if (!reloadIssued) {
      await evaluateJson(client, "location.reload()");
    }

    const didLoad = await navigationPromise;
    const settleResult = await waitForNetworkIdle(args.settleMs);
    return {
      didLoad,
      resolvedUrl,
      settleResult,
      url: await getRootUrl(),
    };
  }

  function getOrderedSessions(scope) {
    const entries = Array.from(sessions.entries());
    return entries
      .filter(([sessionId, targetInfo]) => {
        if (!isDomCapableTarget(sessionId, targetInfo)) {
          return false;
        }

        if (scope === "root") {
          return sessionId === null;
        }

        if (scope === "iframe") {
          return targetInfo?.targetType === "iframe";
        }

        return true;
      })
      .sort((left, right) => {
        const [leftSessionId, leftInfo] = left;
        const [rightSessionId, rightInfo] = right;
        const leftRank = leftSessionId === null ? 0 : leftInfo?.targetType === "iframe" ? 1 : 2;
        const rightRank = rightSessionId === null ? 0 : rightInfo?.targetType === "iframe" ? 1 : 2;
        return leftRank - rightRank;
      });
  }

  async function runClickAction(
    action,
    preActionSnapshots = null,
    { requireUnique = false, requiredTargetUrl = null } = {},
  ) {
    if (requireUnique && pendingTargetSetups.size > 0) {
      await Promise.allSettled(Array.from(pendingTargetSetups));
    }
    const beforeUrl = await getRootUrl();
    const beforeStateFingerprint = await getRootStateFingerprint();
    const beforeTargetIds = new Set(sessions.keys());
    const beforeSnapshots = requireUnique
      ? await collectSnapshots()
      : preActionSnapshots ?? await collectSnapshots();
    const eligibleSnapshots = requiredTargetUrl
      ? beforeSnapshots.filter((snapshot) => {
          try {
            return new URL(snapshot.targetUrl ?? snapshot.url).toString() === requiredTargetUrl;
          } catch {
            return false;
          }
        })
      : beforeSnapshots;
    const eligibility = deriveActionEligibility(action, eligibleSnapshots);
    if (requireUnique && eligibility?.candidateCount !== 1) {
      return {
        afterUrl: beforeUrl,
        beforeUrl,
        clicked: false,
        eligibility,
        matchCount: eligibility?.candidateCount ?? null,
        uniqueControlRequired: true,
      };
    }
    const boundInventory = requireUnique
      ? eligibility.targetFrameInventory.find((entry) => entry.candidateCount === 1)
      : null;
    if (requireUnique && activeAbortContext && boundInventory) {
      activeAbortContext.boundSessionId = boundInventory.sessionId;
      activeAbortContext.boundTargetId = boundInventory.targetId;
    }
    const orderedSessions = getOrderedSessions(action.scope).filter(([, targetInfo]) => {
      if (!requiredTargetUrl) return true;
      try {
        return new URL(targetInfo?.targetUrl).toString() === requiredTargetUrl;
      } catch {
        return false;
      }
    }).filter(([sessionId, targetInfo]) => {
      if (!boundInventory) return true;
      const normalizedSessionId = sessionId ?? "root";
      return normalizedSessionId === boundInventory.sessionId
        && (boundInventory.targetId == null || targetInfo?.targetId === boundInventory.targetId);
    });
    for (const [sessionId, targetInfo] of orderedSessions) {
      if (requireUnique && activeAbortContext?.setupFailures.length > 0) {
        return {
          afterUrl: beforeUrl,
          beforeUrl,
          clicked: false,
          eligibility,
          failure: "operation-interception-setup-failed",
          matchCount: eligibility.candidateCount,
          uniqueControlRequired: true,
        };
      }
      try {
        attributionRegistry.setSessionContext(sessionId, currentContext);
        const result = await evaluateJson(client, buildClickExpression(action, { requireUnique }), sessionId);
        if (!result?.clicked) {
          continue;
        }

        const settleResult = await waitForNetworkIdle(args.postActionSettleMs);
        const afterUrl = await getRootUrl();
        const afterStateFingerprint = await getRootStateFingerprint();
        return {
          ...result,
          afterStateFingerprint,
          afterUrl,
          beforeUrl,
          beforeStateFingerprint,
          eligibility,
          sessionId: sessionId ?? "root",
          settleResult,
          stateTransition: Boolean(
            beforeStateFingerprint
            && afterStateFingerprint
            && beforeStateFingerprint !== afterStateFingerprint,
          ),
          targetTransition: Array.from(sessions.keys()).some(
            (targetId) => !beforeTargetIds.has(targetId),
          ),
          targetTitle: targetInfo?.targetTitle ?? null,
          targetId: targetInfo?.targetId ?? null,
          targetType: targetInfo?.targetType ?? "page",
          targetUrl: targetInfo?.targetUrl ?? null,
        };
      } catch (error) {
        if (requireUnique) {
          return {
            afterUrl: beforeUrl,
            beforeUrl,
            clicked: false,
            eligibility,
            failure: "bound-operation-target-evaluation-failed",
            failureDetail: error instanceof Error ? error.message : String(error),
            matchCount: eligibility.candidateCount,
            targetId: targetInfo?.targetId ?? null,
            sessionId: sessionId ?? "root",
            uniqueControlRequired: true,
          };
        }
        // Non-active discovery may try the next matching session.
      }
    }

    return {
      afterUrl: beforeUrl,
      beforeUrl,
      clicked: false,
      eligibility,
    };
  }

  async function runAbortOperationAction(action, preActionSnapshots) {
    const plan = args.activeOperationPlan;
    let context;
    try {
      context = await beginAbortInterception(plan);
    } catch (error) {
      const receipt = buildAbortOperationReceipt(plan, {
        failRequestAcknowledged: false,
        matchedRequestCount: 0,
        request: null,
        setupFailureCount: 1,
        unexpectedActiveRequestCount: 0,
        uniqueControl: false,
      }, { completedAt: new Date().toISOString() });
      await replaceOperationReceipt(receipt);
      throw error;
    }
    let clickResult;
    let event = null;
    let documentInvalidated = false;
    let targetTerminated = false;
    let currentlyProven = false;
    try {
      clickResult = await runClickAction(action, preActionSnapshots, {
        requireUnique: true,
        requiredTargetUrl: plan.steps.invoke.targetUrl,
      });
      context.uniqueControl = clickResult?.clicked === true
        && clickResult?.eligibility?.candidateCount === 1
        && clickResult?.matchCount === 1;
      if (clickResult?.clicked) {
        event = await Promise.race([
          context.eventPromise,
          delay(args.postActionSettleMs).then(() => null),
        ]);
      }
    } finally {
      currentlyProven = context.event?.failRequestAcknowledged === true
        && context.matchedRequestCount === 1
        && context.unexpectedActiveRequestCount === 0
        && context.setupFailures.length === 0;
      if (clickResult?.clicked && !currentlyProven) {
        // Enter containment before navigation or close can yield to a late Fetch event.
        context.containmentOnly = true;
        try {
          await client.send("Page.navigate", { url: "about:blank" });
          await delay(Math.min(args.networkIdleMs, 1000));
          documentInvalidated = true;
        } catch {
          documentInvalidated = false;
        }
        try {
          const result = await client.send("Target.closeTarget", { targetId: target.id });
          targetTerminated = result?.success === true;
        } catch {
          targetTerminated = false;
        }
        if (!targetTerminated) targetTerminated = await closeTarget(target.id);
      }
      const completedContext = await endAbortInterception({
        disable: currentlyProven || targetTerminated || !clickResult?.clicked,
      });
      event = event ?? completedContext?.event ?? null;
    }
    const receipt = buildAbortOperationReceipt(plan, {
      ...(event ?? {}),
      boundSessionId: context.boundSessionId ?? null,
      boundTargetId: context.boundTargetId ?? null,
      matchedRequestCount: context.matchedRequestCount,
      matchedSessionId: context.matchedSessionId,
      matchedTargetId: context.matchedTargetId,
      setupFailureCount: context.setupFailures.length,
      uniqueControl: context.uniqueControl,
      unexpectedActiveRequestCount: context.unexpectedActiveRequestCount,
    }, { completedAt: new Date().toISOString() });
    receipt.accounting.documentInvalidated = documentInvalidated;
    receipt.accounting.boundSessionId = context.boundSessionId ?? null;
    receipt.accounting.boundTargetId = context.boundTargetId ?? null;
    receipt.accounting.targetTerminated = targetTerminated;
    receipt.accounting.interceptionHeldOnContainmentFailure = clickResult?.clicked === true
      && !currentlyProven
      && !targetTerminated;
    await replaceOperationReceipt(receipt);
    return {
      ...clickResult,
      operation: {
        operationId: receipt.operationId,
        executionState: receipt.executionState,
        unresolvedReason: receipt.unresolvedReason,
      },
    };
  }

  async function runReversibleMutationAction(action, preActionSnapshots, operationStep) {
    const plan = args.activeOperationPlan;
    let context;
    try {
      context = await beginAbortInterception(plan, operationStep.name);
    } catch (error) {
      const failedContext = {
        approvedRequestCount: 0,
        duplicateApprovedRequestCount: 0,
        matchedRequestCount: 0,
        setupFailures: [{ detail: error instanceof Error ? error.message : String(error) }],
        stepName: operationStep.name,
        unexpectedActiveRequestCount: 0,
        uniqueControl: false,
      };
      await persistReversibleInterceptionContext(failedContext);
      throw error;
    }
    let clickResult;
    let documentInvalidated = false;
    let targetTerminated = false;
    try {
      clickResult = await runClickAction(action, preActionSnapshots, {
        requireUnique: true,
        requiredTargetUrl: operationStep.targetUrl,
      });
      context.uniqueControl = clickResult?.clicked === true
        && clickResult?.eligibility?.candidateCount === 1
        && clickResult?.matchCount === 1;
      if (clickResult?.clicked) {
        await Promise.race([
          context.eventPromise,
          delay(args.postActionSettleMs),
        ]);
      }
    } finally {
      if (clickResult?.clicked && context.approvedRequestCount === 0) {
        // Enter containment before navigation, close, or pending-handler drain.
        context.containmentOnly = true;
        try {
          await client.send("Page.navigate", { url: "about:blank" });
          await delay(Math.min(args.networkIdleMs, 1000));
          documentInvalidated = true;
        } catch {
          documentInvalidated = false;
        }
        try {
          const result = await client.send("Target.closeTarget", { targetId: target.id });
          targetTerminated = result?.success === true;
        } catch {
          targetTerminated = false;
        }
        if (!targetTerminated) targetTerminated = await closeTarget(target.id);
      }
      await endAbortInterception({
        disable: context.approvedRequestCount > 0
          || targetTerminated
          || !clickResult?.clicked,
      });
    }
    const interception = interceptionAccounting(context, {
      documentInvalidated,
      interceptionHeldOnContainmentFailure: clickResult?.clicked === true
        && context.approvedRequestCount === 0
        && !targetTerminated,
      targetTerminated,
    });
    operationInterceptionEvents.set(operationStep.name, interception);
    return { ...clickResult, operationInterception: interception };
  }

  async function refreshReversibleOperationReceipt() {
    const receipt = buildReversibleOperationReceipt(
      args.activeOperationPlan,
      capturedRequests,
      {
        completedAt: new Date().toISOString(),
        interception: Object.fromEntries(operationInterceptionEvents),
      },
    );
    await replaceOperationReceipt(receipt);
    return receipt;
  }

  async function runSeededReplayAction(action, basePageLabel) {
    if (seedArtifacts.pageStates.length === 0) {
      return {
        replayedCount: 0,
        seedArtifacts: args.seedArtifacts,
        sourcePages: [],
      };
    }

    const rootOrigin = new URL(await getRootUrl()).origin;
    const seededLinks = collectSeededLinkCandidates(seedArtifacts.pageStates, rootOrigin, args, action);
    const replayed = [];

    for (const [linkIndex, seededLink] of seededLinks.entries()) {
      const linkPageLabel = `${basePageLabel}-${String(linkIndex + 1).padStart(2, "0")}-${slugify(seededLink.url)}`;
      setCaptureContext(linkPageLabel);
      const navigationResult = await navigateRoot(seededLink.url);
      actionResults.push({
        actionIndex: currentActionIndex,
        page: linkPageLabel,
        result: {
          ...navigationResult,
          sourcePage: seededLink.sourcePage,
        },
        scope: action.scope,
        sourcePage: seededLink.sourcePage,
        type: action.type,
        value: seededLink.url,
      });
      replayed.push({
        page: linkPageLabel,
        sourcePage: seededLink.sourcePage,
        url: seededLink.url,
      });
      await captureCheckpoint(linkPageLabel);
    }

    setCaptureContext(basePageLabel);

    return {
      replayedCount: replayed.length,
      seedArtifacts: args.seedArtifacts,
      sourcePages: uniqueSorted(replayed.map((item) => item.sourcePage)),
      urls: replayed.map((item) => item.url),
    };
  }

  async function runSeededRouteReplayAction(action, basePageLabel) {
    const rootOrigin = new URL(await getRootUrl()).origin;
    const seededRoutes = collectSeededRouteCandidates(seedArtifacts, rootOrigin, args, action);
    const replayed = [];

    for (const [routeIndex, seededRoute] of seededRoutes.entries()) {
      const routePageLabel = `${basePageLabel}-${String(routeIndex + 1).padStart(2, "0")}-${slugify(seededRoute.url)}`;
      setCaptureContext(routePageLabel);
      const navigationResult = await navigateRoot(seededRoute.url);
      actionResults.push({
        actionIndex: currentActionIndex,
        page: routePageLabel,
        result: {
          ...navigationResult,
          seedValue: seededRoute.seedValue,
          sourceArtifact: seededRoute.sourceArtifact,
        },
        scope: action.scope,
        sourceArtifact: seededRoute.sourceArtifact,
        type: action.type,
        value: seededRoute.url,
      });
      replayed.push(seededRoute);
      await captureCheckpoint(routePageLabel);
    }

    setCaptureContext(basePageLabel);

    return {
      replayedCount: replayed.length,
      seedArtifacts: args.seedArtifacts,
      sourceArtifacts: uniqueSorted(replayed.map((item) => item.sourceArtifact)),
      seedValues: uniqueSorted(replayed.map((item) => item.seedValue)),
      urls: replayed.map((item) => item.url),
    };
  }

  async function runCurrentLinkCrawlAction(action, basePageLabel) {
    const rootOrigin = new URL(await getRootUrl()).origin;
    const linkFilters = String(action.value || "")
      .split(",")
      .map((value) => value.trim())
      .filter((value) => value && value.toLowerCase() !== "all");
    const crawlArgs = {
      ...args,
      seedLinkContains: linkFilters.length > 0 ? linkFilters : args.seedLinkContains,
      seedPages: [],
    };
    const visitedUrls = new Set(
      pageStates.map((pageState) => pageState.url).filter(Boolean),
    );
    const visitedStates = new Set(
      pageStates.map((pageState) => pageState.stateFingerprint).filter(Boolean),
    );
    const queuedUrls = new Set();
    const queue = [];
    const replayed = [];

    function enqueueFrom(states) {
      const candidates = collectSeededLinkCandidates(
        states,
        rootOrigin,
        crawlArgs,
        { ...action, value: "all" },
        Number.MAX_SAFE_INTEGER,
      );
      for (const candidate of candidates) {
        if (
          visitedUrls.has(candidate.url)
          || queuedUrls.has(candidate.url)
          || /(?:log-?out|sign-?out|logoff)/iu.test(candidate.url)
        ) {
          continue;
        }
        queuedUrls.add(candidate.url);
        queue.push(candidate);
      }
    }

    enqueueFrom(pageStates);
    while (queue.length > 0 && replayed.length < args.seedLinkLimit) {
      const candidate = queue.shift();
      queuedUrls.delete(candidate.url);
      visitedUrls.add(candidate.url);
      const pageLabel = `${basePageLabel}-${String(replayed.length + 1).padStart(2, "0")}-${slugify(candidate.url)}`;
      setCaptureContext(pageLabel);
      const navigationResult = await navigateRoot(candidate.url);
      await captureCheckpoint(pageLabel);
      const currentState = pageStates.at(-1);
      const repeatedState = currentState?.stateFingerprint
        ? visitedStates.has(currentState.stateFingerprint)
        : false;
      if (currentState?.stateFingerprint) {
        visitedStates.add(currentState.stateFingerprint);
      }
      replayed.push({
        page: pageLabel,
        repeatedState,
        sourcePage: candidate.sourcePage,
        url: candidate.url,
      });
      actionResults.push({
        actionIndex: currentActionIndex,
        page: pageLabel,
        result: {
          ...navigationResult,
          repeatedState,
          sourcePage: candidate.sourcePage,
        },
        scope: action.scope,
        sourcePage: candidate.sourcePage,
        type: action.type,
        value: candidate.url,
      });
      if (!repeatedState) {
        enqueueFrom([currentState]);
      }
    }

    setCaptureContext(basePageLabel);
    return {
      replayedCount: replayed.length,
      repeatedStateCount: replayed.filter((item) => item.repeatedState).length,
      urls: replayed.map((item) => item.url),
    };
  }

  async function runProbeGetAction(action, pageLabel, actionIndex) {
    const evaluationFailures = [];
    for (const [attempt, [sessionId, targetInfo]] of getOrderedSessions(action.scope).entries()) {
      try {
        attributionRegistry.setSessionContext(sessionId, currentContext);
        const probeUrl = await evaluateJson(
          client,
          `new URL(${JSON.stringify(String(action.value || ""))}, location.href).toString()`,
          sessionId,
        );
        const attribution = attributionRegistry.resolve({
          sessionId,
          targetUrl: targetInfo?.targetUrl ?? null,
        });
        const probeId = buildStableEvidenceId("probe", {
          actionIndex,
          attempt,
          frameId: attribution.frameId,
          normalizedUrl: normalizeAttributionUrl(probeUrl),
          pageLabel,
          sessionId: attribution.sessionId,
          targetId: attribution.targetId,
        });
        probeAssociations.set(
          `${sessionId ?? "root"}:${normalizeAttributionUrl(probeUrl)}`,
          probeId,
        );
        const result = await evaluateJson(
          client,
          buildProbeExpression(action.value),
          sessionId,
          Math.max(runtimeEvaluateTimeoutMs, args.navigationTimeoutMs),
        );
        if (!result?.url) {
          probeOutcomes.set(probeId, "probe-failed");
          continue;
        }
        const sanitizedResult = {
          ...result,
          body: truncate(sanitizeCapturedBody(result.body ?? null)),
        };
        const outcome = result.rejected
          ? "rejected"
          : result.redirected
            ? "redirect-blocked"
            : result.ok
              ? "confirmed"
              : result.status === 401 || result.status === 403
                ? "auth-blocked"
                : result.status === 404
                  ? "not-found"
                  : result.error
                    ? "probe-failed"
                    : "http-error";
        probeOutcomes.set(probeId, outcome);
        const parsed = new URL(result.url);
        probeResults.push({
          attribution,
          probeId,
          schemaVersion: captureArtifactSchemaVersion,
          method: "GET",
          outcome,
          page: pageLabel,
          path: parsed.pathname,
          querySamples: parsed.search ? [parsed.search] : [],
          responseBodySample: sanitizedResult.body,
          status: result.status,
          url: result.url,
        });
        return {
          ...sanitizedResult,
          outcome,
          sessionId: sessionId ?? "root",
          targetTitle: targetInfo?.targetTitle ?? null,
          targetType: targetInfo?.targetType ?? "page",
        };
      } catch (error) {
        evaluationFailures.push({
          failure: "probe-evaluation-failed",
          failureDetail: error instanceof Error ? error.message : String(error),
          sessionId: sessionId ?? "root",
          targetId: targetInfo?.targetId ?? null,
          targetType: targetInfo?.targetType ?? "page",
        });
        // Try another DOM-capable target.
      }
    }
    return {
      evaluationFailures,
      outcome: "probe-failed",
      url: action.value,
    };
  }

  await client.connect();
  await configureSession();
  await client.send("Target.setAutoAttach", {
    autoAttach: true,
    flatten: true,
    waitForDebuggerOnStart: true,
  });

  if (args.frontierReadinessOnly) {
    try {
      const readiness = await waitForFrontierControlReadiness();
      console.log(JSON.stringify(readiness));
    } finally {
      await client.close();
    }
    return;
  }

  try {
    setCaptureContext(args.label ?? "seed-00", -1, args.url);
    const initialNavigation = await navigateAfterTenantCheck({ variables: args.variables, getRootUrl, navigateRoot, url: args.url });
    actionResults.push({
      actionIndex: -1,
      allowCanonicalRedirect: true,
      page: currentContext.pageLabel,
      required: true,
      result: initialNavigation,
      type: "navigate",
      value: args.url,
    });
    await captureCheckpoint(currentContext.pageLabel);

    for (const [index, action] of args.actions.entries()) {
      if (stopForUnresolvedMutation) break;
      const pageLabel = buildActionLabel(action, index);
      currentActionIndex = index;
      actionStartedAt.set(index, Date.now());
      setCaptureContext(pageLabel);
      const operationStep = operationStepAtActionIndex(args.activeOperationPlan, index);

      if (
        args.activeOperationPlan?.mode === "reversible-scalar"
        && operationStep?.name === "rollback"
        && skipRollback
      ) {
        actionResults.push({
          actionIndex: index,
          page: pageLabel,
          required: action.required,
          result: { skipped: true, reason: "post-state-equals-pre-state" },
          scope: action.scope,
          type: action.type,
          value: action.value,
        });
        continue;
      }

      if (action.type === "wait-ms") {
        await delay(Number(action.value));
        actionResults.push({
          actionIndex: index,
          page: pageLabel,
          required: action.required,
          result: { waitedMs: Number(action.value) },
          scope: action.scope,
          type: action.type,
          value: action.value,
        });
        await captureCheckpoint(pageLabel);
        continue;
      }

      if (action.type === "capture") {
        actionResults.push({
          actionIndex: index,
          page: pageLabel,
          required: action.required,
          result: { capturedOnly: true },
          scope: action.scope,
          type: action.type,
          value: action.value,
        });
        await captureCheckpoint(pageLabel);
        continue;
      }

      if (action.type === "navigate") {
        const requestedUrl = isAbsoluteUrl(action.value) ? String(action.value) : resolveMaybeRelativeUrl(action.value, await getRootUrl());
        if (Number.isInteger(args.explorationActionStartIndex) && index >= args.explorationActionStartIndex
          && pageStates.some(state => state.url === requestedUrl)) {
          actionResults.push({
            actionIndex: index, page: pageLabel, required: false, type: action.type, value: action.value,
            result: { skipped: true, reason: "exploration-state-already-observed" },
          });
          continue;
        }
        // Navigating to the already-loaded URL is a no-op in hash-routed SPAs, so reload to make the action observable.
        const navigationResult = requestedUrl === await getRootUrl()
          ? { ...(await reloadRoot()), reloadedCurrentUrl: true }
          : await navigateRoot(action.value);
        actionResults.push({
          actionIndex: index,
          ...(action.allowCanonicalRedirect ? { allowCanonicalRedirect: true } : {}),
          page: pageLabel,
          required: action.required,
          result: navigationResult,
          scope: action.scope,
          type: action.type,
          value: action.value,
        });
        await captureCheckpoint(pageLabel);
        continue;
      }

      if (action.type === "reload") {
        const reloadResult = await reloadRoot();
        actionResults.push({
          actionIndex: index,
          page: pageLabel,
          required: action.required,
          result: reloadResult,
          scope: action.scope,
          type: action.type,
          value: action.value,
        });
        await captureCheckpoint(pageLabel);
        continue;
      }

      if (action.type === "probe-get") {
        const probeResult = await runProbeGetAction(action, pageLabel, index);
        actionResults.push({
          actionIndex: index,
          page: pageLabel,
          required: action.required,
          result: probeResult,
          scope: action.scope,
          type: action.type,
          value: action.value,
        });
        await waitForNetworkIdle(args.postActionSettleMs);
        await captureCheckpoint(pageLabel);
        if (args.activeOperationPlan?.mode === "reversible-scalar" && operationStep) {
          const receipt = await refreshReversibleOperationReceipt();
          if (operationStep.name === "preState") {
            const beforeValue = receipt.scalar.beforeValue;
            const validBefore = args.activeOperationPlan.scalar.type === "boolean"
              ? typeof beforeValue === "boolean"
              : Number.isSafeInteger(beforeValue);
            const preEvidence = receipt.evidence.preState;
            const validPreResponse = Number.isInteger(preEvidence?.status)
              && preEvidence.status >= 200
              && preEvidence.status < 300
              && Boolean(preEvidence.responseHeaders?.etag);
            if (!validBefore || !validPreResponse) stopForUnresolvedMutation = true;
          }
          if (operationStep.name === "postState") {
            if (receipt.unresolvedReason === "no-change-final-state-pending") {
              skipRollback = true;
            } else if (receipt.unresolvedReason !== "rollback-request-not-observed") {
              stopForUnresolvedMutation = true;
            }
          }
          if (
            operationStep.name === "finalState"
            && receipt.executionState === "unresolved-change"
          ) {
            stopForUnresolvedMutation = true;
          }
        }
        continue;
      }

      if (action.type === "crawl-links") {
        const crawlResult = await runCurrentLinkCrawlAction(action, pageLabel);
        actionResults.push({
          actionIndex: index,
          page: pageLabel,
          required: action.required,
          result: crawlResult,
          scope: action.scope,
          type: action.type,
          value: action.value,
        });
        await flushArtifacts();
        continue;
      }

      if (action.type === "replay-seeded-links") {
        const replayResult = await runSeededReplayAction(action, pageLabel);
        actionResults.push({
          actionIndex: index,
          page: pageLabel,
          required: action.required,
          result: replayResult,
          scope: action.scope,
          type: action.type,
          value: action.value,
        });
        await flushArtifacts();
        continue;
      }

      if (action.type === "replay-seeded-routes") {
        const replayResult = await runSeededRouteReplayAction(action, pageLabel);
        actionResults.push({
          actionIndex: index,
          page: pageLabel,
          required: action.required,
          result: replayResult,
          scope: action.scope,
          type: action.type,
          value: action.value,
        });
        await flushArtifacts();
        continue;
      }

      const beforeSnapshots = await collectSnapshots();
      const beforePageState = pageStates.at(-1);
      const beforeUrl = await getRootUrl();
      const beforeRequestFamilies = new Set(capturedRequests.map(requestFamily));
      const clickResult = args.activeOperationPlan?.mode === "abort-only" && operationStep?.name === "invoke"
        ? await runAbortOperationAction(action, beforeSnapshots)
        : args.activeOperationPlan?.mode === "reversible-scalar"
          && ["apply", "rollback"].includes(operationStep?.name)
          ? await runReversibleMutationAction(action, beforeSnapshots, operationStep)
          : await runClickAction(action, beforeSnapshots, {
            requireUnique: args.activeOperationPlan?.mode === "reversible-scalar"
              && ["apply", "rollback"].includes(operationStep?.name),
            requiredTargetUrl: args.activeOperationPlan?.mode === "reversible-scalar"
              ? operationStep?.targetUrl ?? null
              : null,
          });
      const actionResult = {
        actionIndex: index,
        highValue: action.highValue === true,
        page: pageLabel,
        required: action.required,
        result: clickResult,
        scope: action.scope,
        type: action.type,
        value: action.value,
      };
      actionResults.push(actionResult);
      if (args.activeOperationPlan?.mode === "reversible-scalar" && operationStep) {
        const receipt = await refreshReversibleOperationReceipt();
        actionResult.result.operation = {
          operationId: receipt.operationId,
          executionState: receipt.executionState,
          unresolvedReason: receipt.unresolvedReason,
        };
        if (operationStep.name === "apply" && !receipt.accounting.applySent) {
          stopForUnresolvedMutation = true;
        }
      }
      const checkpoint = await captureCheckpoint(pageLabel);
      const afterRequestFamilies = new Set(capturedRequests.map(requestFamily));
      actionResult.result.transitionEvidence = buildTransitionEvidence({
        afterPageState: checkpoint?.pageState,
        afterSnapshots: checkpoint?.snapshots,
        afterUrl: clickResult.afterUrl ?? await getRootUrl(),
        beforePageState,
        beforeSnapshots,
        beforeUrl,
        newRequestFamilies: Array.from(afterRequestFamilies)
          .filter((family) => !beforeRequestFamilies.has(family))
          .sort(),
      });
      if (
        args.activeOperationPlan?.mode === "abort-only"
        && operationStep?.name === "invoke"
        && clickResult.operation?.executionState === "unresolved-change"
      ) {
        stopForUnresolvedMutation = true;
      }
    }

    await waitForNetworkIdle(args.postActionSettleMs);
    await flushArtifacts();
    if (args.activeOperationPlan?.mode === "reversible-scalar") {
      await refreshReversibleOperationReceipt();
    }
    const filteredRequests = capturedRequests.filter((request) => shouldMatchRequest(request.url, args));
    const scopedHosts = uniqueSorted(filteredRequests.map((request) => {
      try {
        return new URL(request.url).hostname;
      } catch {
        return null;
      }
    }));
    const actionValidation = summarizeActionResults(actionResults, {
      includeInteractionHealth: true,
    });
    const actionBudget = validateActionBudgetResult(actionResults, args.actionBudget);
    const summary = {
      schemaVersion: captureArtifactSchemaVersion,
      responseBodyLimits: args.responseBodyLimits,
      responseBodyNetwork,
      actionValidation,
      actions: actionResults.length,
      actionBudget,
      bundleDiscovery: latestBundleSummary,
      capturedApiRequests: capturedRequests.length,
      finalUrl: await getRootUrl(),
      interactionHealth: actionValidation.interactionHealth,
      inspectionPolicy: args.inspectionPolicy?.mode ?? null,
      mutationSummary: summarizeOperationReceipts(operationReceipts),
      outDir: args.outDir,
      pageCount: pageStates.length,
      passiveTransportCount: passiveTransports.length,
      passiveOperationSummary: buildPassiveOperationReceipts({
        actionResults,
        operationReceipts,
        requests: capturedRequests,
      }).summary,
      portal: args.portal,
      recipePath: args.recipePath,
      reusedExistingTarget: Boolean(target.reusedExistingTarget),
      scopedHosts,
      scopedRequestCount: filteredRequests.length,
      seedArtifacts: args.seedArtifacts,
      startUrl: args.url,
      targetId: target.id ?? args.targetId ?? null,
    };

    await writeFile(
      path.join(args.outDir, "summary.json"),
      `${JSON.stringify(summary, null, 2)}\n`,
      "utf8",
    );
    summaryWritten = true;
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    if (
      !args.frontierReadinessOnly
      && args.activeOperationPlan?.mode === "reversible-scalar"
      && !summaryWritten
    ) {
      try {
        await waitForNetworkIdle(Math.min(args.postActionSettleMs, 5000));
        await refreshReversibleOperationReceipt();
      } catch {
        // Preserve any earlier incremental receipt; missing terminal evidence stays unresolved.
      }
    }
    await client.close();
    if (target.closeWhenDone) {
      await closeTarget(target.id);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(async (error) => {
  try {
    const argv = process.argv.slice(2);
    const outIndex = argv.findIndex((arg) => arg === "--out");
    const outputPath = argv.find((arg) => arg.startsWith("--out="))?.slice("--out=".length)
      ?? (outIndex >= 0 ? argv[outIndex + 1] : null);
    if (outputPath) {
      await writeCaptureFailure({ outDir: path.resolve(outputPath) }, error);
    }
  } catch (metadataError) {
    console.error("Failed to write capture failure metadata:", metadataError);
  }
  console.error(error);
  process.exitCode = 1;
});
