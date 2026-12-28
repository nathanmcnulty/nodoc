import Heading from "@theme/Heading";
import Layout from "@theme/Layout";
import Link from "@docusaurus/Link";
import { useState, type ReactElement } from "react";
import study from "../../reports/feature-review/releases.json";
import updates from "../../reports/feature-review/updates.json";
import { edition, newestFirst, sources } from "../../reports/feature-review/guide.mjs";
import styles from "./tasks.module.css";

const entries: (typeof study[number] & { version?: string })[] = [...study, ...updates].sort(newestFirst);
const months = [...new Set(entries.map(entry => entry.date.slice(0, 7)))];
const labels: Record<string, string> = {
  product: "Product", automation: "Automation", breaking: "Breaking", maintenance: "Maintenance",
};

export default function Changes(): ReactElement {
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("");
  const [channel, setChannel] = useState("");
  const words = search.toLowerCase().trim().split(/\s+/u);
  const filtered = entries.filter(row => (!kind || row.kind === kind) && (!channel || channel === edition(row))
    && words.every(word => [row.date, row.topic, row.summary, row.version]
      .join(" ").toLowerCase().includes(word)));

  return <Layout title="Teams release history" description="Review dated Teams announcements and changes to Teams PowerShell.">
    <main className={`container margin-vert--lg ${styles.page}`}>
      <Heading as="h1">Teams release history</Heading>
      <p>Explore announcements in the <a href={sources.teams}>Teams</a> and <a href={sources.powershell}>Teams PowerShell</a> release notes.
        Dates follow Microsoft’s publication dates. Rollout and licensing can vary. NoDoc groups notices by topic and labels their impact.</p>
      <p>Reviewed 28 December 2026. December is partial. No PowerShell entries were listed for June or December.
        Preview and general availability (GA) can cover the same topic.</p>
      <p><Link to="/tasks">Find a documented task</Link> · <a href="/features/changes.json">Download JSON</a> · <a href="/features/changes.xml">RSS feed</a></p>
      <div className={styles.filters}>
        <label>Search notices
          <input type="search" value={search} placeholder="Topic, date or version" onChange={e => setSearch(e.target.value)} />
        </label>
        <label>Release
          <select value={channel} onChange={e => setChannel(e.target.value)}>
            <option value="">All releases</option>
            <option>Teams</option>
            <option value="Preview">PowerShell preview</option>
            <option value="GA">PowerShell GA</option>
          </select>
        </label>
        <label>Impact
          <select value={kind} onChange={e => setKind(e.target.value)}>
            <option value="">All impacts</option>
            {Object.entries(labels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <button className="button button--outline button--primary" onClick={() => {
          setKind(""); setChannel(""); setSearch("");
        }}>Reset</button>
      </div>
      <p role="status">{filtered.length} notices · {new Set(filtered.map(row => row.topic)).size} distinct topics</p>
      {months.map(month => {
        const rows = filtered.filter(row => row.date.startsWith(month));
        return rows.length > 0 && <section key={month}>
          <Heading as="h2">{month}</Heading>
          <ul className={styles.notices}>
            {rows.map(row => <li key={row.id} id={row.id}>
              <a href={`#${row.id}`}>{row.date}</a> · {labels[row.kind]} · {row.version
                ? <a href={sources.powershell}>PowerShell {row.version} ({edition(row)})</a>
                : <a href={sources.teams}>Teams</a>}
              <p>{row.summary}</p>
            </li>)}
          </ul>
        </section>;
      })}
    </main>
  </Layout>;
}
