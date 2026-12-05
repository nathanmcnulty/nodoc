import Layout from "@theme/Layout";
import Heading from "@theme/Heading";
import Link from "@docusaurus/Link";
import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import results from "../generated/monthlyResults.json";
import styles from "./monthly.module.css";

const metric = (value: number | null): string => value === null ? "Not assessed" : value.toLocaleString("en-US");
const statusLabels: Record<string, string> = {
  complete: "Complete",
  partial: "Partial",
  "not-assessed": "Not assessed",
};

type PortalResult = {
  specId: string; status: string; operationsObserved: number; operationsValidated: number;
  new: number | null; changed: number | null; notReobserved: number | null; shapeUnknown: number | null;
  failedSteps: number; selectorsNotFound: number; newFailedSteps: number | null;
  recipeNeedsRepair: boolean; undocumentedGraph: number | null;
};
type MonthlyReport = {
  month: string;
  previousMonth: string | null;
  portals: PortalResult[];
};
const monthlyResults: MonthlyReport[] = results;
const reviewLabel = (row: PortalResult): string =>
  row.recipeNeedsRepair ? "Investigate" : row.status === "not-assessed" ? "Not assessed" : "No signal";

function Metrics({ items }: { items: [string, string][] }): ReactElement {
  return (
    <dl className={styles.metrics}>
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function Monthly(): ReactElement {
  const [selected, setSelected] = useState<{ report: MonthlyReport; row: PortalResult } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (selected && dialog && !dialog.open) dialog.showModal();
  }, [selected]);

  function openDetails(report: MonthlyReport, row: PortalResult, trigger: HTMLButtonElement) {
    triggerRef.current = trigger;
    setSelected({ report, row });
  }

  function closeDetails() {
    setSelected(null);
    triggerRef.current?.focus();
    triggerRef.current = null;
  }

  return (
    <Layout title="Monthly capture results" description="Aggregate, dated portal capture results and recipe drift.">
      <main className={`container margin-vert--lg ${styles.page}`}>
        <Heading as="h1">Monthly capture results</Heading>
        <p>
          See what each portal capture observed and validated. Select a portal for the full breakdown.
          These aggregate results are separate from the <Link to="/coverage">reviewed documentation coverage assessment</Link>.
        </p>
        <details className={styles.readingGuide}>
          <summary>How to read these results</summary>
          <p>Only aggregate counts from offline analysis are published. No response bodies, endpoint paths, tenant identifiers, or account information are included.</p>
          <ul>
            <li>Validated means a successful transport with a complete response-shape fingerprint, or HTTP 204. It does not prove a complete contract, semantic correctness, or minimum permissions.</li>
            <li>New and changed are observations, not approvals. Not reobserved does not mean removed.</li>
            <li>A repair flag asks for investigation, not automatic recipe changes. Undocumented Graph counts are telemetry candidates, not confirmed undocumented APIs.</li>
          </ul>
        </details>
        {monthlyResults.map(report => (
          <section key={report.month} className={styles.report}>
            <Heading as="h2">{report.month}</Heading>
            <p className={styles.muted}>{report.previousMonth
              ? `Compared with ${report.previousMonth}; deltas require complete captures in both months.`
              : "No previous archive was assessed. Changes are unknown, not zero."}</p>
            <div className={styles.tableFrame}>
              <table className={styles.table}>
                <caption className={styles.visuallyHidden}>Per-portal archive results for {report.month}</caption>
                <thead>
                  <tr>
                    <th scope="col">Portal</th>
                    <th scope="col">Operations<span className={styles.columnNote}>Observed / validated</span></th>
                    <th scope="col">Recipe review</th>
                  </tr>
                </thead>
                <tbody>
                  {report.portals.map(row => (
                    <tr key={row.specId}>
                      <th scope="row">
                        <button type="button" className={styles.portalButton} aria-haspopup="dialog"
                          aria-label={`Details for ${row.specId}, ${report.month}`}
                          onClick={event => openDetails(report, row, event.currentTarget)}>
                          {row.specId}<span aria-hidden="true">›</span>
                        </button>
                        <span className={styles.captureStatus}>{statusLabels[row.status] ?? row.status}</span>
                      </th>
                      <td>
                        {row.status === "not-assessed" ? <span className={styles.muted}>Not assessed</span> : (
                          <span className={styles.count}>
                            <strong>{metric(row.operationsObserved)}</strong> / {metric(row.operationsValidated)}
                          </span>
                        )}
                      </td>
                      <td className={row.recipeNeedsRepair ? styles.investigate : styles.muted}>
                        {row.recipeNeedsRepair ? "Flagged" : reviewLabel(row)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
        {!monthlyResults.length && <p>No monthly capture results have been published.</p>}

        <dialog ref={dialogRef} className={styles.dialog} aria-labelledby="monthly-result-title" onClose={closeDetails}>
          {selected && (
            <>
              <header className={styles.dialogHeader}>
                <div>
                  <Heading as="h2" id="monthly-result-title">{selected.row.specId}</Heading>
                  <p className={styles.muted}>{selected.report.month} capture</p>
                </div>
                <form method="dialog">
                  <button type="submit" className={styles.closeButton} aria-label="Close details">Close</button>
                </form>
              </header>

              <Heading as="h3">Capture</Heading>
              <Metrics items={[
                ["Status", statusLabels[selected.row.status] ?? selected.row.status],
                ["Operations observed", metric(selected.row.operationsObserved)],
                ["Operations validated", metric(selected.row.operationsValidated)],
                ["Undocumented Graph candidates", metric(selected.row.undocumentedGraph)],
              ]} />

              <Heading as="h3">{selected.report.previousMonth ? `Change since ${selected.report.previousMonth}` : "Changes since previous capture"}</Heading>
              {!selected.report.previousMonth && <p className={styles.muted}>No previous archive was assessed.</p>}
              <Metrics items={[
                ["New", metric(selected.row.new)],
                ["Changed", metric(selected.row.changed)],
                ["Not reobserved", metric(selected.row.notReobserved)],
                ["Shape unknown", metric(selected.row.shapeUnknown)],
              ]} />

              <Heading as="h3">Recipe health</Heading>
              <Metrics items={[
                ["Recipe review", reviewLabel(selected.row)],
                ["Failed steps", metric(selected.row.failedSteps)],
                ["Missing selectors", metric(selected.row.selectorsNotFound)],
                ["New failures", metric(selected.row.newFailedSteps)],
              ]} />
            </>
          )}
        </dialog>
      </main>
    </Layout>
  );
}
