import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { execFileSync } from "node:child_process";
import { loadMonthlyPacket, prepareMonthlyReview } from "./monthly-review.mjs";
import { loadVerifiedRefreshAnalysis, refreshAnalysisDigest, refreshCaptureId, refreshExampleProposable } from "./portal-refresh.mjs";
import { prepareRefreshProposals } from "./portal-refresh-proposals.mjs";
import { privateRefreshDirectory, assertNoRefreshLinks } from "./portal-refresh-paths.mjs";
import { buildSpecRouteInventory } from "./spec-quality-lib.mjs";

const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const reasonKind = { "response-schema-gap": "response-schema", "example-gap": "synthetic-example" };

class ArchiveReconciliationError extends Error {}

function ambiguous() {
  throw new ArchiveReconciliationError("Ambiguous archive evidence requires manual reconciliation.");
}

function archiveResolver(month, drift, analyses) {
  if (drift.schemaVersion !== 1 || drift.month !== month || !Array.isArray(drift.portals)) throw new Error("Drift period mismatch.");
  const portals = new Map();
  for (const { specId, inputDigest, added, changed } of drift.portals) {
    if (portals.has(specId)) ambiguous();
    if (!Array.isArray(added) || !Array.isArray(changed)) throw new Error("Invalid archive drift.");
    const keys = new Set([...added, ...changed]);
    if (keys.size && (typeof inputDigest !== "string" || !/^[a-f0-9]{64}$/u.test(inputDigest))) {
      throw new ArchiveReconciliationError("Unbound archive drift. Regenerate private drift from the original captures.");
    }
    const matches = keys.size ? analyses.filter(analysis => analysis.specId === specId && analysis.captureComplete === true
      && analysis.inputDigest === inputDigest && analysis.captureId === refreshCaptureId(inputDigest)) : [];
    if (matches.length > 1 && new Set(matches.map(refreshAnalysisDigest)).size !== 1) ambiguous();
    portals.set(specId, { keys, analysis: matches[0] });
  }

  return ({ specId, method, path, schemaGaps, exampleGaps, kinds }) => {
    const portal = portals.get(specId);
    if (!portal?.analysis || !portal.keys.has(hash([specId, method, path]))) return [];
    const { analysis } = portal;
    const enrichments = analysis.enrichments ?? [];
    const eligible = [];
    for (const reason of kinds) {
      if (!Object.hasOwn(reasonKind, reason)) continue;
      const schema = reason === "response-schema-gap";
      const gaps = schema ? schemaGaps : exampleGaps;
      const matches = enrichments.filter(entry => {
        if (entry.specId !== specId || entry.method !== method || entry.path !== path
          || entry.captureId !== analysis.captureId || typeof entry.observedAt !== "string" || !entry.observedAt.startsWith(`${month}-`)) return false;
        if (schema ? entry.comparison !== "schema-missing" : !refreshExampleProposable(entry)) return false;
        const response = `responses/${entry.status}`;
        const media = `${response}/content/${String(entry.mimeType).replaceAll("~", "~0").replaceAll("/", "~1")}`;
        return gaps?.includes(media) || (schema && gaps?.includes(`${response}/content-unknown`));
      });
      if (!matches.length) continue;
      if (matches.length !== 1) ambiguous();
      const { evidenceId } = matches[0];
      // The proposal engine resolves by spec and evidence ID across the entire analysis.
      if (!evidenceId || enrichments.filter(entry => entry.specId === specId && entry.evidenceId === evidenceId).length !== 1) ambiguous();
      eligible.push({ reason, kind: reasonKind[reason], specId, evidenceId, analysis });
    }
    return eligible;
  };
}

// Apply the same gap and evidence checks before the one-operation-per-spec cap.
export function archiveCandidateFilter(month, drift, analyses) {
  const resolve = archiveResolver(month, drift, analyses);
  return (specId, operation) => resolve({ specId, method: operation.method, path: operation.path,
    schemaGaps: operation.schema.gapLocations, exampleGaps: operation.examples.gapLocations, kinds: Object.keys(reasonKind) }).length > 0;
}

// Only already-public routes and reasons reach Luna, never archive schemas or values.
export function archiveProposalPacket(packet, drift, analyses) {
  const resolve = archiveResolver(packet.month, drift, analyses);
  const bindings = new Map();
  for (const candidate of packet.candidates) {
    const eligible = resolve(candidate);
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
  const candidateFilter = archiveCandidateFilter(month, drift, analyses);
  const { packet, bindings } = archiveProposalPacket(await loadMonthlyPacket(month, sourceRevision, { candidateFilter }), drift, analyses);
  const output = await privateRefreshDirectory(path.resolve(outputDirectory), { create: true,
    readOnlyRoots: [path.dirname(path.resolve(driftPath)), ...analyses.map(analysis => analysis.artifactDirectory)] });
  const report = await prepareMonthlyReview(packet, { outputDirectory: path.join(output, "review"),
    reviewer, model: "gpt-6-luna" });
  const inventory = await buildSpecRouteInventory();
  const manifests = [];
  for (const [index, selection] of report.review.selections.entries()) {
    // The packet contains at most one operation per spec and one binding per reason.
    const selected = bindings.get(selection.candidateId).filter(entry => entry.reason === selection.reason);
    if (selected.length !== 1) ambiguous();
    const [{ analysis, specId, evidenceId, kind }] = selected;
    const selections = [{ specId, evidenceId, kind }];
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

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => {
  console.error(error instanceof ArchiveReconciliationError ? error.message
    : "Monthly archive proposals failed. Inspect private evidence, source bindings and accounting. Nothing published.");
  process.exitCode = 1;
});
