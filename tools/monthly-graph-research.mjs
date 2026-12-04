import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { requireGraphContractCache } from "./graph-contract-cache.mjs";
import { buildGraphTelemetry, buildGraphResearchQueue, validateGraphTelemetry, validateGraphResearchQueue } from "./graph-telemetry.mjs";
import { assertNoRefreshLinks, privateRefreshDirectory } from "./portal-refresh-paths.mjs";
import { hydrateResponseBodySidecars } from "./response-body-sidecars.mjs";

async function readCaptureRecords(artifacts) {
  await assertNoRefreshLinks(path.join(artifacts, "api-records.json"));
  await assertNoRefreshLinks(path.join(artifacts, "summary.json"));
  const records = JSON.parse(await readFile(path.join(artifacts, "api-records.json"), "utf8"));
  if (!Array.isArray(records)) throw new Error("Capture API records must be an array.");
  let summary;
  try { summary = JSON.parse(await readFile(path.join(artifacts, "summary.json"), "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  return hydrateResponseBodySidecars(records, artifacts, summary?.responseBodyLimits);
}

export async function writeCaptureGraphResearch(artifacts, contracts) {
  if (!contracts?.contractSnapshot) throw new Error("Capture Graph research requires a verified contract.");
  const apiRecords = await readCaptureRecords(artifacts);
  const telemetry = validateGraphTelemetry(buildGraphTelemetry({ apiRecords, ...contracts }));
  const queue = validateGraphResearchQueue(buildGraphResearchQueue(telemetry));
  await writeFile(path.join(artifacts, "graph-telemetry.json"), `${JSON.stringify(telemetry, null, 2)}\n`);
  await writeFile(path.join(artifacts, "graph-research-queue.json"), `${JSON.stringify(queue, null, 2)}\n`);
  return queue;
}

export async function monthlyGraphResearch({ period, captures, contracts, expectedSpecIds = null }) {
  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/u.test(period ?? "") || !Array.isArray(captures) || !captures.length
    || captures.some(capture => !/^[a-z0-9][a-z0-9-]*$/u.test(capture.specId ?? "") || typeof capture.artifacts !== "string")
    || new Set(captures.map(capture => capture.specId)).size !== captures.length) throw new Error("Invalid monthly Graph capture manifest.");
  if (!contracts?.contractSnapshot) throw new Error("Monthly Graph research requires a verified contract.");
  if (expectedSpecIds && (expectedSpecIds.length !== captures.length
    || expectedSpecIds.some(specId => !captures.some(capture => capture.specId === specId)))) {
    throw new Error("Monthly Graph research requires exactly one capture for every portfolio spec.");
  }
  const operations = new Map(), portals = [];
  for (const capture of captures) {
    await privateRefreshDirectory(capture.artifacts);
    await assertNoRefreshLinks(path.join(capture.artifacts, "discovery-run.json"));
    const run = JSON.parse(await readFile(path.join(capture.artifacts, "discovery-run.json"), "utf8"));
    if (run.brief?.specId !== capture.specId || typeof run.status !== "string" || !run.status) {
      throw new Error("Monthly Graph capture portal binding mismatch.");
    }
    // Reclassify every restored capture against one snapshot, including archives predating telemetry.
    const records = await readCaptureRecords(capture.artifacts);
    const telemetry = validateGraphTelemetry(buildGraphTelemetry({ apiRecords: records, ...contracts }));
    const queue = validateGraphResearchQueue(buildGraphResearchQueue(telemetry));
    portals.push({ specId: capture.specId, runStatus: run.status, graphOperationCount: telemetry.operations.length, undocumentedCount: queue.undocumentedCandidates.length });
    for (const operation of queue.undocumentedCandidates) {
      const key = `${operation.version} ${operation.method} ${operation.path}`;
      if (!operations.has(key)) operations.set(key, { version: operation.version, method: operation.method, path: operation.path, observations: [] });
      operations.get(key).observations.push({ specId: capture.specId, operation });
    }
  }
  return { schemaVersion: 1, period, contractSnapshot: contracts.contractSnapshot, portals,
    undocumentedCandidates: [...operations.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, operation]) => operation) };
}

async function main() {
  const { values } = parseArgs({ options: { manifest: { type: "string" }, "contract-dir": { type: "string" }, output: { type: "string" } } });
  if (!values.manifest || !values.output) throw new Error("Use --manifest <private monthly capture manifest.json> --contract-dir <verified cache> --output <private report.json>.");
  await privateRefreshDirectory(path.dirname(path.resolve(values.manifest)));
  await assertNoRefreshLinks(values.manifest);
  const manifest = JSON.parse(await readFile(values.manifest, "utf8"));
  const contracts = await requireGraphContractCache(values["contract-dir"] ?? process.env.NODOC_GRAPH_CONTRACT_DIR);
  const portfolio = JSON.parse(await readFile(new URL("../infra/azure-capture/monthly-portfolio.json", import.meta.url), "utf8"));
  const result = await monthlyGraphResearch({ ...manifest, contracts, expectedSpecIds: portfolio.entries.map(entry => entry.specId) });
  const output = path.resolve(values.output);
  await privateRefreshDirectory(path.dirname(output), { create: true });
  await assertNoRefreshLinks(output);
  await writeFile(output, `${JSON.stringify(result, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  console.log(`Monthly Graph research written for ${result.portals.length} portals; independent review required.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
