import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { execFileSync } from "node:child_process";
import { loadMonthlyPacket, prepareMonthlyReview } from "./monthly-review.mjs";
import { loadVerifiedRefreshAnalysis, refreshExampleProposable } from "./portal-refresh.mjs";
import { prepareRefreshProposals } from "./portal-refresh-proposals.mjs";
import { privateRefreshDirectory, assertNoRefreshLinks } from "./portal-refresh-paths.mjs";
import { buildSpecRouteInventory } from "./spec-quality-lib.mjs";

const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const reasonKind = { "response-schema-gap": "response-schema", "example-gap": "synthetic-example" };

// Only already-public routes and reasons reach Luna, never archive schemas or values.
export function archiveProposalPacket(packet, drift, analyses) {
  if (drift.schemaVersion !== 1 || drift.month !== packet.month || !Array.isArray(drift.portals)) throw new Error("Drift period mismatch.");
  const bindings = new Map();
  for (const candidate of packet.candidates) {
    const portal = drift.portals.find(row => row.specId === candidate.specId);
    if (!portal || !Array.isArray(portal.added) || !Array.isArray(portal.changed)) continue;
    const key = hash([candidate.specId, candidate.method, candidate.path]);
    if (![...portal.added, ...portal.changed].includes(key)) continue;
    const eligible = [];
    for (const analysis of analyses) for (const entry of analysis.enrichments ?? []) {
      if (entry.specId !== candidate.specId || entry.method !== candidate.method || entry.path !== candidate.path
        || !entry.observedAt?.startsWith(`${packet.month}-`)) continue;
      if (!analysis.captureComplete || !(["schema-missing", "compatible-observed-types"].includes(entry.comparison) || refreshExampleProposable(entry))) continue;
      for (const reason of candidate.kinds) {
        if (!(reason in reasonKind) || (reason === "response-schema-gap" && entry.comparison !== "schema-missing")
          || (reason === "example-gap" && !entry.exampleMissing)) continue;
        const response = `responses/${entry.status}`;
        const media = `${response}/content/${String(entry.mimeType).replaceAll("~", "~0").replaceAll("/", "~1")}`;
        const gaps = reason === "response-schema-gap" ? candidate.schemaGaps : candidate.exampleGaps;
        if (!gaps?.includes(media) && !(reason === "response-schema-gap" && gaps?.includes(`${response}/content-unknown`))) continue;
        eligible.push({ reason, kind: reasonKind[reason], specId: entry.specId, evidenceId: entry.evidenceId, analysis });
      }
    }
    if (eligible.length) bindings.set(candidate.id, eligible);
  }
  const { packetDigest, ...core } = packet;
  const filtered = { ...core, candidates: packet.candidates.filter(candidate => bindings.has(candidate.id))
    .map(candidate => ({ ...candidate, kinds: [...new Set(bindings.get(candidate.id).map(entry => entry.reason))] })) };
  return { packet: { ...filtered, packetDigest: hash(filtered) }, bindings };
}

export async function prepareMonthlyArchiveProposals({ month, sourceRevision, driftPath, analysisPaths, outputDirectory, reviewer = "none" }) {
  if (!["none", "copilot"].includes(reviewer)) throw new Error("Invalid reviewer.");
  if (execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim() !== sourceRevision) throw new Error("Source revision mismatch.");
  const inputPaths = [driftPath, ...analysisPaths];
  for (const filename of inputPaths) {
    await privateRefreshDirectory(path.dirname(path.resolve(filename)));
    await assertNoRefreshLinks(filename);
  }
  const drift = JSON.parse(await readFile(driftPath, "utf8"));
  const analyses = await Promise.all(analysisPaths.map(filename => loadVerifiedRefreshAnalysis(filename)));
  const output = await privateRefreshDirectory(path.resolve(outputDirectory), { create: true,
    readOnlyRoots: [path.dirname(path.resolve(driftPath)), ...analyses.map(analysis => analysis.artifactDirectory)] });
  const eligibleKeys = new Set(drift.portals.flatMap(portal => [...portal.added, ...portal.changed]));
  const candidateFilter = (specId, operation) => eligibleKeys.has(hash([specId, operation.method, operation.path]))
    && analyses.some(analysis => analysis.captureComplete && analysis.enrichments.some(entry =>
      entry.specId === specId && entry.method === operation.method && entry.path === operation.path
      && entry.observedAt?.startsWith(`${month}-`) && (["schema-missing", "compatible-observed-types"].includes(entry.comparison) || refreshExampleProposable(entry))));
  const { packet, bindings } = archiveProposalPacket(await loadMonthlyPacket(month, sourceRevision, { candidateFilter }), drift, analyses);
  const report = await prepareMonthlyReview(packet, { outputDirectory: path.join(output, "review"),
    reviewer, model: "gpt-6-luna" });
  const inventory = await buildSpecRouteInventory();
  const manifests = [];
  for (const [index, analysis] of analyses.entries()) {
    const selections = report.review.selections.flatMap(selection => {
      const binding = bindings.get(selection.candidateId)?.find(entry => entry.reason === selection.reason);
      return binding?.analysis === analysis ? [{ specId: binding.specId, evidenceId: binding.evidenceId, kind: binding.kind }] : [];
    });
    if (!selections.length) continue;
    const manifest = await prepareRefreshProposals({ analysis, selections, inventory,
      outputDir: path.join(output, `proposal-${index}`) });
    manifests.push({ directory: `proposal-${index}`, changeCount: manifest.changes.length });
  }
  const result = { schemaVersion: 1, month, sourceRevision, status: "private-proposals-require-review",
    reviewer: report.review.status, candidateCount: packet.candidates.length, manifests,
    limitations: ["Unknown routes require independent ownership and privacy review before new-operation drafting.",
      "Existing schemas are never overwritten; changed shapes with existing contracts require manual reconciliation.",
      "No source files changed, no PR opened, no model called unless reviewer=copilot was explicitly selected."] };
  await writeFile(path.join(output, "proposals.private.json"), `${JSON.stringify(result, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  return result;
}

async function main() {
  const { values } = parseArgs({ options: {
    input: { type: "string" }, reviewer: { type: "string", default: "none" },
  } });
  if (!values.input) throw new Error("Supply --input with a private JSON configuration.");
  const filename = path.resolve(values.input);
  await privateRefreshDirectory(path.dirname(filename));
  await assertNoRefreshLinks(filename);
  const input = JSON.parse(await readFile(filename, "utf8"));
  // The model opt-in is a CLI decision, not a value supplied by an archive.
  await prepareMonthlyArchiveProposals({ ...input, reviewer: values.reviewer });
  console.log("Prepared private archive-derived proposals; independent privacy/source review is required before a PR.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(() => {
  console.error("Monthly archive proposals failed; inspect private evidence, source bindings and accounting. Nothing published.");
  process.exitCode = 1;
});
