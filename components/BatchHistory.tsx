import Link from "next/link";
import { InvoiceRetry } from "@/components/InvoiceRetry";
import { GRADUATED_PRICING } from "@/lib/pricing";
import type { BatchRecord } from "@/lib/schema";

type HistoryBatch = BatchRecord & { passed: number; failed: number };

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });

export function OverviewTotals({ batches }: { batches: HistoryBatch[] }) {
  const totals = batches.reduce((sum, batch) => ({
    spent: sum.spent + (batch.status === "COMPLETE" ? batch.captureAmount : 0),
    uploaded: sum.uploaded + batch.fileCount,
    passed: sum.passed + batch.passed,
    failed: sum.failed + batch.failed,
  }), { spent: 0, uploaded: 0, passed: 0, failed: 0 });

  return (
    <dl className="overviewTotals" aria-label="Batch totals from this browser">
      <div className="paymentCard"><dt>Total spent</dt><dd>{money.format(totals.spent / 100)}</dd></div>
      <div className="paymentCard"><dt>PDFs uploaded</dt><dd>{totals.uploaded}</dd></div>
      <div className="paymentCard"><dt>Passed validation</dt><dd>{totals.passed}</dd></div>
      <div className="paymentCard"><dt>Failed validation</dt><dd>{totals.failed}</dd></div>
    </dl>
  );
}

export function BatchHistory({ batches }: { batches: HistoryBatch[] }) {
  if (!batches.length) {
    return <p className="paymentCard">Batches and their invoices will appear here after upload.</p>;
  }

  return (
    <section className="paymentCard batchHistory">
      <div className="historyScroll">
        <table className="historyTable" aria-label="Batch outcomes and invoices">
          <thead>
            <tr>
              <th scope="col">Batch</th><th scope="col">Uploaded</th><th scope="col">Passed</th>
              <th scope="col">Failed</th><th scope="col">Charged</th><th scope="col">Invoice</th>
            </tr>
          </thead>
          <tbody>
            {batches.map((batch) => (
              <tr key={batch.id}>
                <th scope="row">
                  <Link className="historyLink" href={{ pathname: "/", query: { batch: batch.publicToken } }}>
                    {batch.publicToken.slice(0, 8).toUpperCase()}
                  </Link>
                  <small>{date.format(new Date(batch.createdAt))}</small>
                </th>
                <td>{batch.fileCount}</td>
                <td>{batch.passed}</td>
                <td>{batch.failed}</td>
                <td>{batch.status === "COMPLETE" ? money.format(batch.captureAmount / 100)
                  : batch.status === "NOT_CHARGED" ? money.format(0) : "—"}</td>
                <td>
                  {batch.invoiceUrl ? (
                    <a className="historyLink" href={batch.invoiceUrl} target="_blank" rel="noreferrer">View paid invoice</a>
                  ) : batch.status === "COMPLETE" && batch.pricingVersion === GRADUATED_PRICING ? (
                    <InvoiceRetry token={batch.publicToken} />
                  ) : batch.status === "NOT_CHARGED" ? "No charge" : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
