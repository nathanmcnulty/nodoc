import Layout from "@theme/Layout";
import Heading from "@theme/Heading";
import Link from "@docusaurus/Link";
import { useState, type ReactElement } from "react";
import { freshness } from "../../reports/feature-review/guide.mjs";
import register from "../../reports/feature-review/tasks.json";
import styles from "./tasks.module.css";

type Claim = { status: "unknown" } | { status: "yes" | "no"; source: string };
type Automation = {
  channel: "API" | "PowerShell" | "CLI" | "SDK" | "unknown";
  delegated: Claim;
  appOnly: Claim;
  preview: Claim;
};

// The offline register check validates the literal values widened by JSON imports.
const tasks = register.tasks as (typeof register.tasks[number] & { automation: Automation })[];
const products = [...new Set(tasks.map(task => task.product))].sort();
const channels = [...new Set(tasks.map(task => task.automation.channel))].sort();
const documented = tasks.filter(task => task.automation.status === "documented").length;
const latestReview = tasks.map(task => task.reviewedOn).sort().at(-1)!;

function Capability({ label, claim }: { label: string; claim: Claim }) {
  return <>
    <dt>{claim.status === "unknown" ? label : <a href={claim.source}>{label}</a>}</dt>
    <dd>{claim.status === "unknown" ? "Unknown" : claim.status === "yes" ? "Yes" : "No"}</dd>
  </>;
}

export default function Tasks(): ReactElement {
  const [query, setQuery] = useState("");
  const [product, setProduct] = useState("");
  const [support, setSupport] = useState("");
  const [channel, setChannel] = useState("");
  const [appOnly, setAppOnly] = useState("");
  const [review, setReview] = useState("");
  const [reference, setReference] = useState(latestReview);
  const asOf = reference || latestReview;
  const filtered = tasks.filter(task => {
    const words = [task.goal, task.actor, task.context, task.product, task.outcome,
      task.automation.interface, task.automation.scope, task.automation.channel].join(" ").toLowerCase();
    return (!product || product === task.product) && (!support || support === task.automation.status)
      && (!channel || channel === task.automation.channel) && (!appOnly || appOnly === task.automation.appOnly.status)
      && (!review || review === freshness(task.reviewedOn, asOf))
      && query.trim().toLowerCase().split(/\s+/u).every(word => words.includes(word));
  });

  return (
    <Layout title="Task catalog" description="Compare documented Microsoft 365 tasks and official automation options.">
      <main className={`container margin-vert--lg ${styles.page}`}>
        <Heading as="h1">Task catalog</Heading>
        <p>Explore a sample of {tasks.length} tasks from Microsoft Learn. {documented} have a cited automation option.
          For the other {tasks.length - documented}, support is unknown. Check the conditions for your organization.
          These descriptions are independent of <Link to="/monthly">monthly capture results</Link>.</p>
        <p><Link to="/changes">Browse Teams release history</Link> · <a href="/features/tasks.json">Download tasks as JSON</a></p>
        <p>Linked labels cite the evidence for each claim. Unknown means unverified.
          Recent reviews are 0–90 days old as of {asOf} (UTC). The reference date defaults to the latest review.</p>
        <div className={styles.filters}>
          <label>Search tasks
            <input type="search" placeholder="Try theme or PowerShell" value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          <label>Product
            <select value={product} onChange={event => setProduct(event.target.value)}>
              <option value="">All products</option>
              {products.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
          <label>Automation
            <select value={support} onChange={event => setSupport(event.target.value)}>
              <option value="">All tasks</option>
              <option value="documented">Documented</option>
              <option value="unknown">Unknown</option>
            </select>
          </label>
          <label>Channel
            <select value={channel} onChange={event => setChannel(event.target.value)}>
              <option value="">All channels</option>
              {channels.map(name => <option key={name} value={name}>{name === "unknown" ? "Unknown" : name}</option>)}
            </select>
          </label>
          <label>App-only
            <select value={appOnly} onChange={event => setAppOnly(event.target.value)}>
              <option value="">All tasks</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
              <option value="unknown">Unknown (unverified)</option>
            </select>
          </label>
          <label>Review freshness
            <select value={review} onChange={event => setReview(event.target.value)}>
              <option value="">All reviews</option>
              <option>Recent</option>
              <option>Older</option>
              <option>After reference date</option>
            </select>
          </label>
          <label>Reference date (UTC)
            <input type="date" value={reference} onChange={event => setReference(event.target.value)} />
          </label>
          <button className="button button--outline button--primary" onClick={() => {
            setProduct(""); setQuery(""); setSupport("");
            setChannel(""); setAppOnly(""); setReview(""); setReference(latestReview);
          }}>Reset</button>
        </div>
        <p role="status">{filtered.length ? `Showing ${filtered.length} of ${tasks.length} tasks` : "No matches. Try resetting the filters."}</p>
        {filtered.map(task => (
          <article id={task.id} key={task.id} className={styles.entry}>
            <div>
              <small>{task.product} · {task.actor}</small>
              <Heading as="h2">{task.goal}</Heading>
              <p>{task.outcome}</p>
              <p><strong>Applies to</strong> · {task.context}</p>
            </div>
            <div>
              {task.automation.status === "documented"
                ? <p><a href={task.automation.source}>{task.automation.interface}</a><br />{task.automation.scope}</p>
                : <p><strong>Automation unknown</strong><br />No official automation option verified for this task.</p>}
              <dl>
                <dt>Channel</dt><dd>{task.automation.channel === "unknown" ? "Unknown" : task.automation.channel}</dd>
                <Capability label="Delegated (work or school)" claim={task.automation.delegated} />
                <Capability label="App-only" claim={task.automation.appOnly} />
                <Capability label="Preview" claim={task.automation.preview} />
              </dl>
              <a href={task.featureSource}>Microsoft Learn guide</a>
              <small>Reviewed <time dateTime={task.reviewedOn}>{task.reviewedOn}</time> · {freshness(task.reviewedOn, asOf)}</small>
            </div>
          </article>
        ))}
      </main>
    </Layout>
  );
}
