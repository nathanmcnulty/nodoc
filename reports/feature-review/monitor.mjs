// Compare dated sections of two public Learn documents. No document text is published.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sources } from "./guide.mjs";

const months = "January February March April May June July August September October November December".split(" ");
function monthOf(name, year) {
  const index = months.indexOf(name);
  if (index < 0) throw new Error("Unknown release month");
  return year + "-" + String(index + 1).padStart(2, "0");
}

export function sections(source, markdown) {
  const lines = markdown.replaceAll("\r\n", "\n").split("\n");
  if (!Object.hasOwn(sources, source) || !lines.includes("canonicalUrl: " + sources[source])) {
    throw new Error("Unexpected Learn document");
  }
  const entries = {};
  function add(key, notes) {
    if (key < "2026-06") return;
    if (!notes.length || Object.hasOwn(entries, key)) throw new Error("Empty or duplicate section " + key);
    const normalized = notes.map(note => note.trim().replaceAll(/\s+/gu, " ")).sort();
    entries[key] = { count: notes.length, sha256: createHash("sha256").update(JSON.stringify(normalized)).digest("hex") };
  }

  if (source === "teams") {
    let date;
    let bullets = [];
    for (const line of lines) {
      if (line.startsWith("## ")) {
        if (date) add(date, bullets);
        const match = /^## ([A-Za-z]+) (\d{1,2}), (\d{4})$/u.exec(line.trim());
        if (!match) throw new Error("Unexpected Teams release heading");
        date = monthOf(match[1], match[3]) + "-" + match[2].padStart(2, "0");
        if (new Date(date).toISOString().slice(0, 10) !== date) throw new Error("Invalid Teams date");
        if (date < "2026-06") { date = undefined; break; }
        bullets = [];
      } else if (date && line.trim()) {
        if (line.startsWith("- ")) bullets.push(line.slice(2));
        else if (bullets.length) bullets[bullets.length - 1] += " " + line.trim();
        else throw new Error("Unexpected Teams release text");
      }
    }
    if (date) add(date, bullets);
  } else {
    const header = lines.indexOf("| Date | Version | Updates |");
    if (header < 0) throw new Error("Missing PowerShell release table");
    for (const line of lines.slice(header + 1)) {
      if (!line.trim() || line.startsWith("| ---")) continue;
      const match = /^\| ([A-Za-z]+) (\d{4}) \| \[(\d+\.\d+\.\d+(?:-preview)?)\]\([^)]+\) \| - (.+) \|$/iu.exec(line.trim());
      if (!match) throw new Error("Unexpected PowerShell release row");
      const month = monthOf(match[1], match[2]);
      if (month < "2026-06") break;
      add(month + "/" + match[3].toLowerCase(), match[4].split(/<br\s*\/?>(?:\s*-\s*)?/iu));
    }
  }
  if (!Object.keys(entries).length) throw new Error("Missing release sections");
  return entries;
}

export function compareSections(previous, current) {
  return [...new Set([...Object.keys(previous), ...Object.keys(current)])].sort().flatMap(key => {
    if (!Object.hasOwn(current, key)) return [{ key, reason: "missing-section" }];
    if (!Object.hasOwn(previous, key)) return [{ key, reason: "new-section" }];
    if (previous[key].sha256 !== current[key].sha256 || previous[key].count !== current[key].count) {
      return [{ key, reason: "edited-section" }];
    }
    return [];
  });
}

export async function assess(previous, read) {
  const results = {};
  for (const source of Object.keys(sources)) {
    try {
      const current = sections(source, await read(source));
      const changes = compareSections(previous[source], current);
      results[source] = { status: changes.length ? "review" : "unchanged", changes, current };
    } catch {
      results[source] = { status: "unassessed", changes: null };
    }
  }
  return results;
}

async function download(source) {
  const response = await fetch(sources[source] + "?accept=text/markdown", {
    headers: { Accept: "text/markdown" }, redirect: "error", signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Learn request failed");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 2_000_000) throw new Error("Document too large");
    chunks.push(chunk);
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !["--check", "--snapshot"].includes(args[0])) {
    throw new Error("Choose --check or --snapshot to read the two public Learn documents.");
  }
  const baseline = JSON.parse(readFileSync(new URL("sections.json", import.meta.url)));
  const results = await assess(baseline, download);
  const incomplete = Object.values(results).some(row => row.status === "unassessed");
  if (incomplete) process.exitCode = 1;
  const missing = Object.values(results).some(row => row.changes?.some(change => change.reason === "missing-section"));
  if (args[0] === "--snapshot" && (incomplete || missing)) {
    throw new Error("Incomplete assessment or missing sections, no snapshot produced");
  }
  const output = Object.fromEntries(Object.entries(results).map(([source, { status, changes, current }]) =>
    [source, args[0] === "--snapshot" ? current : { status, changes }]));
  console.log(JSON.stringify(output, null, 2));
}
