import Layout from "@theme/Layout";
import Heading from "@theme/Heading";
import Link from "@docusaurus/Link";
import { useState, type ReactElement } from "react";
import register from "../../reports/feature-review/tasks.json";
import styles from "./tasks.module.css";

const { tasks } = register;
const products = [...new Set(tasks.map(task => task.product))].sort();
const documented = tasks.filter(task => task.automation.status === "documented").length;

export default function Tasks(): ReactElement {
  const [query, setQuery] = useState("");
  const [product, setProduct] = useState("");
  const [support, setSupport] = useState("");
  const filtered = tasks.filter(task => {
    const words = [task.goal, task.actor, task.context, task.product, task.outcome,
      task.automation.interface, task.automation.scope].join(" ").toLowerCase();
    return (!product || product === task.product) && (!support || support === task.automation.status)
      && query.trim().toLowerCase().split(/\s+/u).every(word => words.includes(word));
  });

  return (
    <Layout title="Task catalog" description="Compare documented Microsoft 365 tasks and official automation options.">
      <main className={`container margin-vert--lg ${styles.page}`}>
        <Heading as="h1">Task catalog</Heading>
        <p>Explore a sample of {tasks.length} tasks from Microsoft Learn. {documented} have a cited automation option.
          For the other {tasks.length - documented}, support is unknown. Check the conditions for your organization.
          These descriptions are independent of <Link to="/monthly">monthly capture results</Link>.</p>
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
          <button className="button button--outline button--primary" onClick={() => {
            setProduct(""); setQuery(""); setSupport("");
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
              <a href={task.featureSource}>Microsoft Learn guide</a>
              <small>Reviewed <time dateTime={task.reviewedOn}>{task.reviewedOn}</time></small>
            </div>
          </article>
        ))}
      </main>
    </Layout>
  );
}
