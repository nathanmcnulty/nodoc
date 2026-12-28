import { readFileSync } from "node:fs";
import { validate } from "../reports/feature-review/check.mjs";
import { validateReleases } from "../reports/feature-review/history.mjs";
import { newestFirst, sources } from "../reports/feature-review/guide.mjs";

const read = file => JSON.parse(readFileSync(new URL("../reports/feature-review/" + file, import.meta.url)));
const json = value => JSON.stringify(value, null, 2) + "\n";
const escape = value => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function buildFeatureArtifacts(siteUrl, tasks = read("tasks.json"),
  rows = [...read("releases.json"), ...read("updates.json")]) {
  validate(tasks);
  const releases = validateReleases(rows, { study: false }).slice().sort(newestFirst);
  const changes = releases.map(row => ({ ...row, citation: sources[row.source] }));
  const page = new URL("/changes", siteUrl).href;
  // A month-only source cannot support a precise RSS pubDate.
  const items = changes.map(row => {
    const link = escape(page + "#" + row.id);
    const origin = row.source === "teams" ? "Teams" : "PowerShell " + row.version;
    return `<item><title>${row.date} · ${origin} · ${row.kind} · ${row.topic}</title>`
      + `<guid>${link}</guid><link>${link}</link><description>${escape(row.summary)}</description></item>`;
  });
  const feed = '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel>\n'
    + `<title>NoDoc Teams release history</title><link>${escape(page)}</link>\n`
    + "<description>Reviewed announcements from Teams and Teams PowerShell.</description>\n"
    + items.join("\n") + "\n</channel></rss>\n";
  return new Map([
    ["features/tasks.json", json(tasks)],
    ["features/changes.json", json(changes)],
    ["features/changes.xml", feed],
  ]);
}
