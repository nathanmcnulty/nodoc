import { readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { assertPublicMonthlyResults } from "./monthly-capture-results.mjs";
import { buildSpecRouteInventory } from "./spec-quality-lib.mjs";

export async function loadMonthlyResults() {
  const directory = new URL("../reports/capture-monthly/", import.meta.url);
  const ids = new Set((await buildSpecRouteInventory()).map(spec => spec.specId));
  const reports = [];
  for (const name of (await readdir(directory)).filter(name => /^\d{4}-\d{2}\.json$/u.test(name)).sort().reverse()) {
    const report = assertPublicMonthlyResults(JSON.parse(await readFile(new URL(name, directory), "utf8")), ids);
    if (`${report.month}.json` !== name) throw new Error("Monthly filename mismatch.");
    reports.push(report);
  }
  return reports;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const reports = await loadMonthlyResults();
  await writeFile(new URL("../src/generated/monthlyResults.json", import.meta.url), `${JSON.stringify(reports, null, 2)}\n`);
  console.log(`Generated ${reports.length} aggregate monthly results.`);
}
