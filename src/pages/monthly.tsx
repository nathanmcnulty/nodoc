import Layout from "@theme/Layout";
import Heading from "@theme/Heading";
import Link from "@docusaurus/Link";
import type { ReactElement } from "react";
import results from "../generated/monthlyResults.json";
import styles from "./monthly.module.css";

type PortalResult = {
  specId: string; status: string; operationsObserved: number; operationsValidated: number;
  new: number | null; changed: number | null; notReobserved: number | null; shapeUnknown: number | null;
  failedSteps: number; selectorsNotFound: number; newFailedSteps: number | null;
  recipeNeedsRepair: boolean; undocumentedGraph: number | null;
};

const statusLabels: Record<string, string> = {
  complete: "Complete",
  partial: "Partial",
  "not-assessed": "Not assessed",
};

const metric = (value: number | null): ReactElement | string => value === null
  ? <><span className={styles.missing} aria-hidden="true" title="Not assessed">—</span><span className={styles.srOnly}>Not assessed</span></>
  : value.toLocaleString("en-US");

const groups = [
  { label: "Capture", columns: [
    { label: "Observed", key: "operationsObserved" },
    { label: "Validated", key: "operationsValidated" },
  ] },
  { label: "Changes", columns: [
    { label: "New", key: "new" },
    { label: "Changed", key: "changed" },
    { label: "Not reobserved", key: "notReobserved" },
    { label: "Shape unknown", key: "shapeUnknown" },
  ] },
  { label: "Recipe health", columns: [
    { label: "Failed steps", key: "failedSteps" },
    { label: "Selectors missing", key: "selectorsNotFound" },
    { label: "New failures", key: "newFailedSteps" },
    { label: "Review", key: "recipeNeedsRepair" },
  ] },
  { label: "Graph", columns: [
    { label: "Candidates", key: "undocumentedGraph" },
  ] },
] as const;

function CellValue({ row, field }: {
  row: PortalResult;
  field: typeof groups[number]["columns"][number]["key"];
}): ReactElement {
  if (field === "recipeNeedsRepair") {
    if (row.status === "not-assessed") return <>{metric(null)}</>;
    return row.recipeNeedsRepair
      ? <strong className={styles.flagged}>Flagged</strong>
      : <span className={styles.missing}>No signal</span>;
  }
  return <>{metric(row.status === "not-assessed" ? null : row[field])}</>;
}

export default function Monthly(): ReactElement {
  return (
    <Layout title="Monthly capture results" description="Aggregate, dated portal capture results and recipe drift.">
      <main className="container margin-vert--lg">
        <Heading as="h1">Monthly capture results</Heading>
        <p className={styles.intro}>
          Compare what each portal capture observed and validated. These aggregate counts are separate
          from the <Link to="/coverage">reviewed documentation coverage assessment</Link>.
          For documented user goals and official automation options, see the <Link to="/tasks">task catalog</Link>.
        </p>
        <details className={styles.readingGuide}>
          <summary>How to read these results</summary>
          <ul>
            <li>Validated means a successful transport with a complete response-shape fingerprint, or HTTP 204. It does not prove a complete contract, semantic correctness, or minimum permissions.</li>
            <li>New and changed are observations, not approvals. Not reobserved does not mean removed.</li>
            <li>A flagged recipe needs investigation. Undocumented Graph candidates are telemetry signals, not confirmed undocumented APIs.</li>
            <li>Only aggregate counts are published. The items behind those counts are not part of the public report.</li>
          </ul>
        </details>
        {results.map(report => (
          <section key={report.month} className={styles.report}>
            <Heading as="h2">{report.month}</Heading>
            <p>
              {report.portals.filter(row => row.status === "complete").length} of {report.portals.length} captures complete
              {" · "}{report.portals.filter(row => row.recipeNeedsRepair).length} flagged for review
              {" · "}{report.portals.filter(row => row.new !== null).length} comparable with the prior month.
              Completion does not establish that every step succeeded.
            </p>
            <p id={`monthly-note-${report.month}`} className={styles.note}>
              {report.previousMonth
                ? `Compared with ${report.previousMonth}; changes require complete captures in both months.`
                : "Baseline only. No previous archive was assessed."}{" "}
              <span>— means not assessed; 0 means none observed.</span>
              <span className={styles.scrollHint}> Scroll to see all columns.</span>
            </p>
            <div className={styles.tableFrame} role="region" aria-label={`Portal results for ${report.month}`} tabIndex={0}>
              <table className={styles.table} aria-describedby={`monthly-note-${report.month}`}>
                <caption className={styles.srOnly}>Per-portal archive results for {report.month}</caption>
                <colgroup span={2} />
                {groups.map(group => <colgroup key={group.label} span={group.columns.length} />)}
                <thead>
                  <tr>
                    <th scope="col" rowSpan={2} className={styles.portal}>Portal</th>
                    <th scope="col" rowSpan={2}>Status</th>
                    {groups.map(group => (
                      <th key={group.label} scope="colgroup" colSpan={group.columns.length} className={styles.groupStart}>
                        {group.label}
                      </th>
                    ))}
                  </tr>
                  <tr>
                    {groups.flatMap(group => group.columns.map(({ key, label }, index) => (
                      <th key={key} scope="col" className={index === 0 ? styles.groupStart : undefined}>{label}</th>
                    )))}
                  </tr>
                </thead>
                <tbody>
                  {report.portals.map(row => (
                    <tr key={row.specId}>
                      <th scope="row" className={styles.portal}>{row.specId}</th>
                      <td>{statusLabels[row.status] ?? row.status}</td>
                      {groups.flatMap(group => group.columns.map(({ key }, index) => (
                        <td key={key} className={`${styles.value} ${index === 0 ? styles.groupStart : ""}`}>
                          <CellValue row={row} field={key} />
                        </td>
                      )))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
        {!results.length && <p>No monthly capture results have been published.</p>}
      </main>
    </Layout>
  );
}
