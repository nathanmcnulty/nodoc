import { access, readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { buildFeatureArtifacts } from "./feature-artifacts.mjs";
import { repoRoot } from "./spec-quality-lib.mjs";
import { buildSearchDataFiles } from "./operation-search-data.mjs";
import { operationPreviewRoute } from "../src/utils/operation-preview-route.mjs";
import { collectionsTreeUrl } from "../src/data/collection-definitions.mjs";
import { checkoutRevision } from "../plugins/nodoc-site-artifacts/revision.js";
import { validate as validateTasks, matchesTask } from "../reports/feature-review/check.mjs";
import {
  assertOperationIndexShape, assertReleaseManifest, buildReleaseManifest, operationIndexPath,
  releaseManifestPath, sha256,
} from "./site-artifacts.mjs";

const buildDir = path.resolve(repoRoot, process.argv[2] ?? "build");
const failures = [];
const fail = message => failures.push(message);

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function readBuildFile(relativePath) {
  return readFile(path.join(buildDir, ...relativePath.split("/")), "utf8");
}

async function routeHtmlExists(route) {
  const segments = route.split("/").filter(Boolean);
  if (!segments.length) return exists(path.join(buildDir, "index.html"));
  return await exists(path.join(buildDir, ...segments.slice(0, -1), `${segments.at(-1)}.html`))
    || await exists(path.join(buildDir, ...segments, "index.html"));
}

const committed = JSON.parse(await readFile(operationIndexPath, "utf8"));
assertOperationIndexShape(committed);

const catalog = JSON.parse(await readBuildFile("openapi/index.json"));
const site = catalog.site.replace(/\/+$/u, "");
if (catalog.specifications.length !== committed.specs.length) fail(`Catalog lists ${catalog.specifications.length} specifications; the operation index lists ${committed.specs.length}.`);

const revision = checkoutRevision(repoRoot);
const manifest = buildReleaseManifest({ catalog, revision });
assertReleaseManifest(await readBuildFile(releaseManifestPath).catch(() => null), manifest);

for (const entry of catalog.specifications) {
  const indexed = committed.specs.find(spec => spec.specId === entry.specId);
  if (!indexed) {
    fail(`Catalog specification ${entry.specId} is missing from the operation index.`);
    continue;
  }
  if (entry.page !== `${site}${indexed.route}`) fail(`${entry.specId} page ${entry.page} does not match route ${indexed.route}.`);
  if (!await routeHtmlExists(indexed.route)) fail(`${entry.specId} route ${indexed.route} has no built page.`);
  const downloadPath = `openapi/${entry.specId}.json`;
  if (entry.openapi !== `${site}/${downloadPath}`) fail(`Unexpected download URL for ${entry.specId}.`);
  let bytes;
  try {
    bytes = await readFile(path.join(buildDir, downloadPath));
  } catch {
    fail(`${entry.specId} download ${downloadPath} is missing.`);
    continue;
  }
  if (sha256(bytes) !== entry.sha256) fail(`${entry.specId} download digest does not match the catalog.`);
  if (bytes.length !== entry.bytes) fail(`${entry.specId} download size does not match the catalog.`);
  const text = bytes.toString("utf8");
  const document = JSON.parse(text);
  const operationCount = Object.values(document.paths ?? {}).reduce((sum, pathItem) => sum
    + ["get", "put", "post", "patch", "delete", "head", "options", "trace"].filter(method => pathItem?.[method]).length, 0);
  if (operationCount !== entry.operationCount || operationCount !== indexed.operationCount) fail(`${entry.specId} download has ${operationCount} operations; the catalog lists ${entry.operationCount}.`);
  if (/"\$ref"\s*:\s*"(?!#)/u.test(text)) fail(`${entry.specId} download contains an external reference.`);
}

const published = JSON.parse(await readBuildFile("operations.json"));
const stripped = published.operations.map(({ href, ...operation }) => operation);
if (JSON.stringify(stripped) !== JSON.stringify(committed.operations)) fail("Published operations.json differs from src/generated/operationIndex.json; run npm run generate:site-data.");
for (const operation of published.operations) {
  const page = catalog.specifications.find(entry => entry.specId === operation.specId)?.page;
  const expected = operation.anchor ? `${page}#${operation.anchor}` : page;
  if (operation.href !== expected) {
    fail(`${operation.method} ${operation.path} has href ${operation.href}; expected ${expected}.`);
    break;
  }
}

const previews = new Set();
for (const operation of committed.operations) {
  const route = operationPreviewRoute(operation);
  if (!route) {
    fail(`Invalid specification ID for static operation page: ${operation.specId}.`);
    continue;
  }
  const file = route.slice(1) + ".html";
  if (previews.has(file)) fail(`Duplicate preview route: ${route}.`);
  previews.add(file);
  if (!await exists(path.join(buildDir, file))) {
    fail(`Missing static operation preview: ${route}.`);
    continue;
  }
  const html = await readBuildFile(file);
  if (/<(?:script|iframe|link)\b/i.test(html)) fail(`Preview requires external or executable resources: ${route}.`);
  if (Buffer.byteLength(html, "utf8") > 64 * 1024) fail(`Preview exceeds 64 KiB: ${route}.`);
}
if (previews.size) {
  const emitted = await readdir(path.join(buildDir, "operation"), { recursive: true, withFileTypes: true }).catch(() => []);
  const files = emitted.filter(entry => entry.isFile());
  if (files.length !== previews.size) fail(`Expected ${previews.size} static operation preview files; found ${files.length}.`);
}

const home = await readBuildFile("index.html");
const register = JSON.parse(await readFile(path.join(repoRoot, "reports/feature-review/tasks.json"), "utf8"));
validateTasks(register);
const taskPage = await readBuildFile("tasks.html").catch(() => readBuildFile("tasks/index.html"));
const features = buildFeatureArtifacts("https://nodoc.nathanmcnulty.com");
for (const [file, expected] of features) {
  if (await readBuildFile(file) !== expected) fail("Stale feature artifact " + file);
}
const changePage = await readBuildFile("changes.html").catch(() => readBuildFile("changes/index.html"));
if (!taskPage.includes('href="/changes"') || !taskPage.includes('href="/features/tasks.json"')
  || !changePage.includes('href="/features/changes.json"') || !changePage.includes('href="/features/changes.xml"')) {
  fail("Missing task or release navigation.");
}
const notices = [...changePage.matchAll(/<li id="([a-z0-9-]+)">(.*?)<\/li>/gsu)];
const changes = JSON.parse(features.get("features/changes.json"));
if (notices.length !== changes.length) fail("Wrong release notice count.");
for (const [index, row] of changes.entries()) {
  const [, id, html = ""] = notices[index] ?? [];
  const summary = row.summary.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#x27;");
  if (id !== row.id || !html.includes(`href="${row.citation}"`) || !html.includes(`<p>${summary}</p>`)
    || !html.includes(`href="#${row.id}">${row.date}</a>`) || (row.version && !html.includes(row.version))) {
    fail("Incorrect release notice " + row.id);
  }
}
const articles = [...taskPage.matchAll(/<article\b[^>]*\sid="([^"]+)"[^>]*>([\s\S]*?)<\/article>/gu)];
if (!home.includes('href="/tasks"') || articles.length !== register.tasks.length) fail("Task catalog navigation or count mismatch.");
const reference = register.tasks.map(task => task.reviewedOn).sort().at(-1);
const filters = taskPage.replaceAll("<!-- -->", "");
const selects = new Map([...filters.matchAll(/<label>([^<]+)<select>(.*?)<\/select>/gsu)]
  .map(([, label, options]) => [label, options]));
const channels = [...new Set(register.tasks.map(task => task.automation.channel))].sort();
const channelOptions = channels.map(name =>
  `<option value="${name}">${name === "unknown" ? "Unknown" : name}</option>`).join("");
if (!filters.includes(`Recent reviews are 0–90 days old as of ${reference} (UTC).`)
  || !filters.includes(`<label>Reference date (UTC)<input type="date" value="${reference}"`)
  || !selects.get("Channel")?.endsWith(channelOptions)
  || !selects.get("App-only")?.endsWith('<option value="yes">Yes</option><option value="no">No</option>'
    + '<option value="unknown">Unknown (unverified)</option>')
  || !selects.get("Review freshness")?.endsWith("<option>Recent</option><option>Older</option><option>After reference date</option>")) {
  fail("Missing or stale task filters or review policy.");
}
for (const task of register.tasks) {
  const body = articles.find(([, id]) => id === task.id)?.[2] ?? "";
  if (!matchesTask(task, body, reference)) {
    fail(`Task ${task.id} has missing or stale text, citations, review freshness or capabilities.`);
  }
}
const gettingStarted = await readBuildFile("getting-started.html").catch(() => readBuildFile("getting-started/index.html"));
for (const [page, html] of [["Homepage", home], ["Getting started", gettingStarted]]) {
  const links = new Set([...html.matchAll(/href="([^"]+)"/gu)].map(match => match[1]));
  if (!links.has(collectionsTreeUrl(revision))) fail(`${page} is missing the collections directory link.`);
  for (const [id, { source, collection }] of Object.entries(manifest.specifications)) {
    if (!links.has(source.url) || !links.has(collection.url)) fail(`${page} is missing release links for ${id}.`);
  }
}
for (const spec of committed.specs) {
  if (!home.includes(`href="/operations?spec=${spec.specId}"`)) {
    fail(`Homepage is missing the operations shortcut for ${spec.specId}.`);
  }
  if (!home.includes(`href="${spec.route}"`)) {
    fail(`Homepage is missing the full reference shortcut for ${spec.specId}.`);
  }
}

const coverage = await readBuildFile("coverage.html").catch(() => readBuildFile("coverage/index.html"));
for (const [file, expected] of buildSearchDataFiles(committed)) {
  const actual = await readBuildFile(file).catch(() => null);
  if (actual !== expected) fail(`Missing or stale operation search data: ${file}.`);
  const { scope, operations } = JSON.parse(expected);
  for (const gap of ["schema", "example"]) {
    const query = scope ? `spec=${scope}&amp;gap=${gap}` : `gap=${gap}`;
    const count = operations.filter(operation => operation[`${gap}Gap`]).length.toLocaleString("en-US");
    if (!coverage.includes(`href="/operations?${query}">${count}</a>`)) {
      fail(`Coverage must link ${count} current ${gap} gaps to the ${scope || "global"} operation search.`);
    }
  }
}

const llms = await readBuildFile("llms.txt");
for (const entry of catalog.specifications) {
  if (!llms.includes(`](${entry.page})`)) fail(`llms.txt does not link ${entry.specId}.`);
}
for (const route of ["/operations", "/coverage"]) {
  if (!await routeHtmlExists(route)) fail(`Built site is missing ${route}.`);
}
if (!await exists(path.join(buildDir, "_headers"))) fail("Built site is missing _headers for artifact CORS and asset caching.");
else {
  const headers = (await readBuildFile("_headers")).replace(/\r\n/gu, "\n");
  for (const route of ["/openapi/*", "/operations.json", "/llms.txt"]) {
    if (!`\n${headers}\n`.includes(`\n${route}\n  Access-Control-Allow-Origin: *\n`)) fail(`Missing CORS rule for ${route}.`);
  }
  // The Cloudflare rules apply to every asset in these directories, so fail
  // the build if a non-fingerprinted file gets added to either directory.
  for (const extension of ["js", "css"]) {
    const directory = `assets/${extension}`;
    const cacheRule = `/${directory}/*\n  Cache-Control: public, max-age=31536000, immutable`;
    if (!headers.includes(cacheRule)) fail(`Built site is missing immutable cache rule for ${directory}.`);
    const fingerprinted = new RegExp(`^.+\\.[a-f0-9]{8}\\.${extension}(?:\\.map|\\.LICENSE\\.txt)?$`, "u");
    const entries = await readdir(path.join(buildDir, directory), { withFileTypes: true });
    if (!entries.length) fail(`No built assets in ${directory}.`);
    for (const entry of entries) {
      if (!entry.isFile() || !fingerprinted.test(entry.name)) fail(`Cannot cache a non-fingerprinted asset as immutable: ${directory}/${entry.name}.`);
    }
  }
}

if (failures.length) {
  console.error(failures.map(message => `- ${message}`).join("\n"));
  process.exit(1);
}
console.log(`Validated ${catalog.specifications.length} OpenAPI downloads and release entries, ${published.operations.length} indexed operations, ${previews.size} static operation previews, and llms.txt in ${path.relative(repoRoot, buildDir) || "."}.`);
