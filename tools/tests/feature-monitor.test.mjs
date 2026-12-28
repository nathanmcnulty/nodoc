import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { assess, compareSections, sections } from "../../reports/feature-review/monitor.mjs";
import { sources } from "../../reports/feature-review/guide.mjs";
import { buildFeatureArtifacts } from "../feature-artifacts.mjs";

const fixture = file => JSON.parse(readFileSync(new URL("../../reports/feature-review/" + file, import.meta.url)));
const teams = `canonicalUrl: ${sources.teams}
## August 02, 2026
- First notice.
- Second notice.
Note
Requires a license.
## July 01, 2026
- Earlier notice.
`;
const powershell = `canonicalUrl: ${sources.powershell}
| Date | Version | Updates |
| --- | --- | --- |
| July 2026 | [2.0.0](link) | - Added a field.<br>- Added [Set|Get] actions. |
| June 2026 | [1.9.1-Preview](link) | - Added a field. |
`;

test("release fingerprints ignore whitespace, bullet order and front matter, but include qualifications", () => {
  const before = sections("teams", teams);
  const after = sections("teams", "updated_at: today\n" + teams.replace("First", " First ").replaceAll("\n", "\r\n"));
  assert.deepEqual(compareSections(before, after), []);
  assert.deepEqual(compareSections(before, sections("teams", teams.replace("a license", "two licenses"))),
    [{ key: "2026-08-02", reason: "edited-section" }]);
  const ps = sections("powershell", powershell);
  assert.equal(ps["2026-07/2.0.0"].count, 2);
  assert.equal(ps["2026-06/1.9.1-preview"].count, 1);
  assert.deepEqual(ps, sections("powershell", powershell.replace("Added a field.<br>- Added [Set|Get] actions.",
    "Added [Set|Get] actions.<br/>- Added a field.")));
});

test("missing sections stay distinct from new and edited sections, failed reads remain unassessed", async () => {
  const previous = { teams: sections("teams", teams), powershell: sections("powershell", powershell) };
  const current = teams.replace("July 01", "July 03");
  const result = await assess(previous, async source => {
    if (source === "teams") return current;
    throw Error("internal diagnostic");
  });
  assert.deepEqual(result.teams.changes, [
    { key: "2026-07-01", reason: "missing-section" }, { key: "2026-07-03", reason: "new-section" },
  ]);
  assert.deepEqual(result.powershell, { status: "unassessed", changes: null });
  const retry = await assess(previous, source => ({ teams, powershell })[source]);
  assert.equal(retry.teams.status, "unchanged");
  assert.equal(retry.powershell.status, "unchanged");
  for (const bad of ["", powershell, teams + teams, teams.replace("August 02", "February 31"),
    teams.replace("August 02", "???"), teams.split("##")[0]]) assert.throws(() => sections("teams", bad));
  assert.throws(() => sections("powershell", powershell.replace("2.0.0", "new")));
});

test("published notices reconcile with the source sections and share unique anchors with the feed", () => {
  const baseline = fixture("sections.json");
  const files = buildFeatureArtifacts("https://example.org");
  const rows = JSON.parse(files.get("features/changes.json"));
  const rss = files.get("features/changes.xml");
  assert.deepEqual(JSON.parse(files.get("features/tasks.json")), fixture("tasks.json"));
  const counts = { teams: {}, powershell: {} };
  for (const row of rows) {
    const key = row.version ? row.date + "/" + row.version : row.date;
    counts[row.source][key] = (counts[row.source][key] ?? 0) + 1;
    assert.equal(row.citation, sources[row.source]);
    assert.ok(rss.includes(`<guid>https://example.org/changes#${row.id}</guid>`));
  }
  assert.equal(rss.split("<item>").length - 1, rows.length);
  assert.ok(!rss.includes("pubDate"));
  for (const source of Object.keys(sources)) {
    assert.deepEqual(Object.keys(counts[source]).sort(), Object.keys(baseline[source]).sort());
    for (const [key, { count, sha256 }] of Object.entries(baseline[source])) {
      assert.equal(counts[source][key], count, key);
      assert.match(sha256, /^[a-f0-9]{64}$/u);
    }
  }
});

test("release exports escape XML and reject additional data before rendering", () => {
  const row = { ...fixture("updates.json")[0], summary: "New <value> & label" };
  const build = change => buildFeatureArtifacts("https://example.org", fixture("tasks.json"), [{ ...row, ...change }]);
  assert.ok(build({}).get("features/changes.xml").includes("New &lt;value&gt; &amp; label"));
  for (const invalid of [{ raw: "extra" }, { id: "#bad" }, { date: "2026-13-01" }, { summary: "a\u0000b" }]) {
    assert.throws(() => build(invalid));
  }
});
