import { operationPreviewRoute } from "../src/utils/operation-preview-route.mjs";
import { authoredGaps } from "./portal-refresh-inventory.mjs";

const escape = (value) => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);

function localRef(document, value) {
  const seen = new Set();
  while (typeof value === "object" && value?.$ref) {
    const ref = value.$ref;
    if (typeof ref !== "string" || !ref.startsWith("#/") || seen.has(ref) || seen.size >= 24) return undefined;
    seen.add(ref);
    try {
      value = document;
      for (const part of decodeURIComponent(ref.slice(2)).split("/")) {
        const key = part.replace(/~1/g, "/").replace(/~0/g, "~");
        if (typeof value !== "object" || !value || !Object.hasOwn(value, key)) return undefined;
        value = value[key];
      }
    } catch {
      return undefined;
    }
  }
  return value && typeof value === "object" ? value : undefined;
}

const paragraph = (text) => text ? `<p>${escape(text)}</p>` : "";
const safeUrl = url => {
  if (!/^\/(?![\\/])/.test(url)) throw Error("Preview requires an internal URL");
  return escape(url);
};
function documentedServers(servers) {
  if (!Array.isArray(servers)) return "";
  const urls = [...new Set(servers.map(server => server?.url)
    .filter(url => typeof url === "string" && url.trim()))];
  if (!urls.length) return "";
  if (urls.length === 1) return `<p><strong>Server:</strong> <code>${escape(urls[0])}</code></p>`;
  return `<p><strong>Servers:</strong></p><ul>${urls.map(url => `<li><code>${escape(url)}</code></li>`).join("")}</ul>`;
}

function gapLocation(pointer) {
  if (pointer === "responses") return "No responses documented";
  const parts = pointer.split("/");
  const location = parts[0] === "requestBody" ? "Request body" : `Response ${escape(parts[1])}`;
  if (parts[0] === "responses" && parts[2] === "content-unknown") return `${location} (content unknown)`;
  const media = parts.at(-1).replaceAll("~1", "/").replaceAll("~0", "~");
  return `${location} <code>${escape(media)}</code>`;
}

function gapSummary(operation) {
  // Inspect the same authored media as the index, before resolving references for display.
  const { schema, examples } = authoredGaps(operation);
  if (!schema.length && !examples.length) return "";
  const items = (label, pointers) => pointers.map(pointer =>
    `<li><strong>${label} gap</strong> — ${gapLocation(pointer)}</li>`).join("");
  return `<h2>Authored gaps</h2><ul>${items("Schema", schema)}${items("Example", examples)}</ul>`;
}

function mediaTypes(document, content = {}) {
  return Object.entries(content ?? {}).map(([type, data]) => {
    const schema = localRef(document, data?.schema);
    const json = schema === undefined ? null : JSON.stringify(schema, null, 2);
    const limit = 4000;
    const excerpt = json === null
      ? "<p>No schema documented or the reference is unavailable.</p>"
      : `<pre><code>${escape(json.slice(0, limit))}</code></pre>${json.length > limit ? "<p>Schema excerpt. See the full reference for the rest.</p>" : ""}`;
    return `<details><summary>${escape(type)}</summary>${excerpt}</details>`;
  }).join("");
}

const styles = `
:root{color-scheme:light dark;--bg:#f7fafc;--panel:#fff;--text:#172139;--sub:#49566c;--line:#cbd5e1;--accent:#075a60}
@media(prefers-color-scheme:dark){:root{--bg:#101827;--panel:#172337;--text:#f1f5f9;--sub:#c6d1e2;--line:#566782;--accent:#99e6d8}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:1rem/1.55 system-ui,sans-serif}
.wrap{width:min(100% - 2rem,58rem);margin:auto}header{background:var(--panel);border-bottom:1px solid var(--line)}
nav,.links{display:flex;align-items:center;flex-wrap:wrap;gap:.5rem 1.35rem}nav a,.links a,summary{padding:.65rem 0}
a{color:var(--accent);text-underline-offset:.16em}a:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
.brand{font-weight:750;font-size:1.18rem}main{padding:1.5rem 0 3rem}h1,h2,h3,p{overflow-wrap:anywhere}
h1{margin:.25rem 0;line-height:1.15;font-size:clamp(1.65rem,6vw,2.65rem)}h2{font-size:1.25rem;margin-top:1.75rem}
p{margin:.45rem 0}.kicker,small{color:var(--sub)}.path{background:var(--panel);border:1px solid var(--line);padding:.75rem;border-radius:.45rem}
.link-primary{font-weight:700}code,pre{white-space:pre-wrap;overflow-wrap:anywhere}pre,article{background:var(--panel);border:1px solid var(--line);border-radius:.4rem;padding:.65rem .85rem;margin:.5rem 0}
article h3{margin:.15rem 0}ul{padding-left:1.4rem}li{margin:.55rem 0}summary{cursor:pointer;color:var(--accent);font-weight:650}
`;

export function renderOperationPreview(document, entry, { title, home, search, full, download }) {
  const pathItem = localRef(document, document.paths?.[entry.path]);
  const operation = localRef(document, pathItem?.[entry.method.toLowerCase()]);
  if (!operation) throw Error(`Missing preview operation: ${entry.method} ${entry.path}`);
  const name = operation.summary || entry.path;
  const parameters = new Map();
  let missingParameter = false;
  // Operation-level definitions replace path-level parameters only for the same name and location.
  for (const candidate of [...(pathItem.parameters ?? []), ...(operation.parameters ?? [])]) {
    const param = localRef(document, candidate);
    if (!param) { missingParameter = true; continue; }
    parameters.set(JSON.stringify([param.name, param.in]), param);
  }
  const parameterList = parameters.size ? `<ul>${[...parameters.values()].map(param =>
    `<li><strong>${escape(param.name)}</strong> <small>(${escape(param.in)}${param.required ? ", required" : ""})</small>${paragraph(param.description)}</li>`).join("")}</ul>` : "";
  const body = localRef(document, operation.requestBody);
  const responses = Object.entries(operation.responses ?? {}).map(([status, raw]) => {
    const response = localRef(document, raw);
    return `<article><h3>${escape(status)}</h3>${response
      ? (paragraph(response.description) || "<p>No description documented.</p>") + mediaTypes(document, response.content)
      : "<p>Response reference unavailable.</p>"}</article>`;
  }).join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escape(name)} · nodoc</title>
<style>${styles}</style>
</head>
<body>
<header><nav class="wrap" aria-label="Nodoc"><a class="brand" href="${safeUrl(home)}">nodoc</a><a href="${safeUrl(search)}">Operations</a></nav></header>
<main class="wrap">
<p class="kicker">${escape(title)} · Operation</p>
<h1>${escape(name)}</h1>
<p class="path"><code>${escape(entry.method)} ${escape(entry.path)}</code></p>
${documentedServers(operation.servers ?? pathItem.servers ?? document.servers)}
<div class="links"><a class="link-primary" href="${safeUrl(full)}">Open full reference</a><a href="${safeUrl(download)}">Download OpenAPI</a></div>
<p class="kicker">Community documentation for an undocumented interface. This page shows authored contract details; it does not run requests.</p>
${operation.deprecated === true ? "<p><strong>Deprecated operation</strong></p>" : ""}
${paragraph(operation.description)}
${gapSummary(operation)}
<h2>Parameters</h2>
${parameterList || (missingParameter ? "" : "<p>No parameters documented.</p>")}
${missingParameter ? "<p>Some parameter references are unavailable.</p>" : ""}
${operation.requestBody ? `<h2>Request body</h2>${body ? paragraph(body.description) + mediaTypes(document, body.content) : "<p>Request body reference unavailable.</p>"}` : ""}
<h2>Responses</h2>${responses || "<p>No responses documented.</p>"}
</main>
</body>
</html>
`;
}

export function buildOperationPreviewFiles({ specifications, operationIndex, baseUrl = "/" }) {
  const files = new Map();
  const docs = new Map(specifications.map(({ specId, specification }) => [specId, specification]));
  const specs = new Map(operationIndex.specs.map(spec => [spec.specId, spec]));
  const base = baseUrl.replace(/\/+$/u, "");
  for (const operation of operationIndex.operations) {
    const url = operationPreviewRoute(operation);
    if (!url) throw Error(`Invalid operation preview specification ID: ${operation.specId}`);
    const file = url.slice(1) + ".html";
    if (files.has(file)) throw Error(`Duplicate operation preview URL: ${url}`);
    const spec = specs.get(operation.specId);
    if (!spec || !docs.has(operation.specId)) throw Error(`Missing preview specification: ${operation.specId}`);
    files.set(file, renderOperationPreview(docs.get(operation.specId), operation, {
      title: spec.title,
      home: `${base}/`,
      search: `${base}/operations?spec=${operation.specId}`,
      full: `${base}${spec.route}${operation.anchor ? `#${operation.anchor}` : ""}`,
      download: `${base}/openapi/${operation.specId}.json`,
    }));
  }
  return files;
}
