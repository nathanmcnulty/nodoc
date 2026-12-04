import Layout from "@theme/Layout";
import Heading from "@theme/Heading";
import Link from "@docusaurus/Link";
import type { ReactElement } from "react";
import results from "../generated/monthlyResults.json";
import styles from "./coverage.module.css";

const metric = (value: number | null): string => value === null ? "Not assessed" : value.toLocaleString("en-US");
type MonthlyReport = {
  month: string;
  previousMonth: string | null;
  portals: {
    specId: string; status: string; operationsObserved: number; operationsValidated: number;
    new: number | null; changed: number | null; notReobserved: number | null; shapeUnknown: number | null;
    failedSteps: number; selectorsNotFound: number; newFailedSteps: number | null;
    recipeNeedsRepair: boolean; undocumentedGraph: number | null;
  }[];
};
const monthlyResults: MonthlyReport[] = results;

export default function Monthly(): ReactElement {
  return (
    <Layout title="Monthly capture results" description="Aggregate, dated portal capture results and recipe drift.">
      <main className="container margin-vert--lg">
        <Heading as="h1">Monthly capture results</Heading>
        <p>
          Offline analysis of private archives. Only aggregate counts are published; no response bodies,
          endpoint paths, tenant identifiers or account information. These results are separate from
          the <Link to="/coverage">reviewed documentation coverage assessment</Link>.
        </p>
        <p>
          Validated means a successful transport with a complete response-shape fingerprint, or HTTP 204;
          it does not prove a complete contract, semantic correctness or minimum permissions.
          New and changed are observations, not approvals. Not reobserved does not mean removed.
          A repair flag asks for investigation, not automatic recipe changes.
          Undocumented Graph counts are telemetry candidates, not confirmed undocumented APIs.
        </p>
        {monthlyResults.map(report => (
          <section key={report.month} className="margin-bottom--lg">
            <Heading as="h2">{report.month}</Heading>
            <p>{report.previousMonth
              ? `Compared with ${report.previousMonth}; deltas require complete captures in both months.`
              : "No previous-period archive was assessed. New, changed and not-reobserved counts are unknown, not zero."}</p>
            <div className={styles.tableWrapper}>
              <table className={styles.coverageTable}>
                <caption>Per-portal archive results for {report.month}</caption>
                <thead>
                  <tr>{["Portal", "Status", "Observed", "Validated", "New", "Changed", "Not reobserved",
                    "Shape unknown", "Failed steps", "Selectors missing", "New failures", "Recipe review", "Undocumented Graph"]
                    .map(label => <th scope="col" key={label}>{label}</th>)}</tr>
                </thead>
                <tbody>
                  {report.portals.map(row => (
                    <tr key={row.specId}>
                      <th scope="row">{row.specId}</th>
                      <td>{row.status}</td>
                      {[row.operationsObserved, row.operationsValidated, row.new, row.changed,
                        row.notReobserved, row.shapeUnknown, row.failedSteps, row.selectorsNotFound,
                        row.newFailedSteps].map((value, index) => <td key={index}>{metric(value)}</td>)}
                      <td>{row.recipeNeedsRepair ? "Investigate" : row.status === "not-assessed" ? "Not assessed" : "No signal"}</td>
                      <td>{metric(row.undocumentedGraph)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
        {!monthlyResults.length && <p>No monthly capture results have been published.</p>}
      </main>
    </Layout>
  );
}
