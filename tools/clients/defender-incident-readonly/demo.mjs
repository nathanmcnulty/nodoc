import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  buildAcceptanceEvidence,
  createOfflineReadOnlyClient,
  inspectIncident,
} from "./client.mjs";
import { startSyntheticMockServer } from "./mock-server.mjs";
import { buildSpecInventory, loadBundledSpecification, repoRoot } from "../../spec-quality-lib.mjs";

const clientDirectory = path.dirname(fileURLToPath(import.meta.url));
const examplesPath = path.join(clientDirectory, "synthetic-examples.json");
const examples = JSON.parse(await readFile(examplesPath, "utf8"));
const { values: { catalog } } = parseArgs({ options: { catalog: { type: "string" } } });
const specId = "defender-xdr";

async function loadSource() {
  const inventory = await buildSpecInventory();
  const specEntry = inventory.find((entry) => entry.specId === specId);
  if (!specEntry) throw new Error("The published Defender XDR specification is missing from the inventory.");
  return loadBundledSpecification(path.resolve(repoRoot, specEntry.specPath));
}

async function loadExport(catalogPath) {
  if (!catalogPath || /^(?:[a-z][a-z0-9+.-]*:\/\/|[\\/]{2})/iu.test(catalogPath)) {
    throw new Error("--catalog requires a local file path.");
  }
  const index = JSON.parse(await readFile(catalogPath, "utf8"));
  if (index.schemaVersion !== 1 || !Array.isArray(index.specifications)) throw new Error("Unsupported OpenAPI catalog.");
  const matches = index.specifications.filter(entry => entry.specId === specId);
  if (matches.length !== 1) throw new Error(`Expected exactly one ${specId} catalog entry.`);
  const [entry] = matches;
  // Never follow a URL or a file path supplied by the catalog.
  const bytes = await readFile(path.join(path.dirname(catalogPath), `${specId}.json`));
  if (createHash("sha256").update(bytes).digest("hex") !== entry.sha256 || bytes.length !== entry.bytes) {
    throw new Error(`${specId} bundle SHA-256 or byte length does not match the catalog.`);
  }
  return JSON.parse(bytes.toString("utf8"));
}

const specification = catalog === undefined ? await loadSource() : await loadExport(catalog);
const server = await startSyntheticMockServer({ specification, examples });

try {
  const client = createOfflineReadOnlyClient({ specification, baseUrl: server.baseUrl });
  const result = await inspectIncident(client, "SYNTHETIC-INCIDENT-001");
  const evidence = await buildAcceptanceEvidence(specification, [
    "Incidents.Get",
    "Incidents.GetAssociatedAlerts",
  ]);
  console.log(JSON.stringify({
    replay: "synthetic-only; not live observation evidence",
    result,
    evidence,
  }, null, 2));
} finally {
  await server.close();
}
