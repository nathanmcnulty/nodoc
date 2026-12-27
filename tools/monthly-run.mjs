import { readFile } from "node:fs/promises";
import path from "node:path";
import { assertNoRefreshLinks } from "./portal-refresh-paths.mjs";

function validStart(value, month) {
  if (typeof value !== "string" || value.slice(0, 7) !== month
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u.test(value)) return false;
  // Round-trip UTC dates because Date.parse normalizes some invalid days and 24:00.
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19);
}

export async function readMonthlyRun(directory, specId, month, { allowMissing = false } = {}) {
  const filename = await assertNoRefreshLinks(path.join(directory, "discovery-run.json"));
  let run;
  try {
    run = JSON.parse(await readFile(filename, "utf8"));
  } catch (error) {
    if (allowMissing && error.code === "ENOENT") return null;
    // JSON parser diagnostics can include fragments of private run metadata.
    if (error instanceof SyntaxError) throw new Error("Invalid monthly run metadata.");
    throw error;
  }
  if (typeof run?.brief?.specId !== "string" || !run.brief.specId || run.brief.specId !== specId) {
    throw new Error("Monthly capture portal binding mismatch.");
  }
  if (!validStart(run.startedAt, month)) throw new Error("Archive period mismatch.");
  return run;
}
