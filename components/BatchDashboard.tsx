"use client";

import { ArrowRightIcon, CheckIcon, DownloadSimpleIcon } from "@phosphor-icons/react/ssr";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { MAX_LEASES } from "@/lib/constants";
import { GRADUATED_PRICING, leasePriceLines, type CatalogLeaseRate } from "@/lib/pricing";

type BatchPayload = {
  batch: {
    status: string;
    fileCount: number;
    successCount: number;
    unitAmount: number;
    pricingVersion: string | null;
    catalogRates: CatalogLeaseRate[] | null;
    maxAmount: number;
    captureAmount: number;
    error: string | null;
    expiresAt: string;
  };
  jobs: Array<{
    id: string;
    filename: string;
    status: string;
    success: boolean;
    failureReason: string | null;
    populatedFields: number | null;
    invalidCitations: string[];
    canDownload: boolean;
  }>;
};

const terminal = new Set([
  "COMPLETE",
  "NOT_CHARGED",
  "PAYMENT_FAILED",
  "AUTH_EXPIRED",
  "CHECKOUT_EXPIRED",
]);

const labels: Record<string, string> = {
  UPLOADED: "Ready for checkout",
  CHECKOUT_OPEN: "Waiting for authorization",
  AUTHORIZED: "Card authorized",
  PROCESSING: "Abstracting leases",
  CAPTURING: "Finalizing payment",
  COMPLETE: "Workbook ready",
  CHECKOUT_EXPIRED: "Checkout expired",
  PAYMENT_FAILED: "Needs attention",
  NOT_CHARGED: "No charge made",
  AUTH_EXPIRED: "Authorization expired",
};

function money(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    cents / 100,
  );
}

export function BatchDashboard({ token }: { token: string }) {
  const [data, setData] = useState<BatchPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const lastSnapshot = useRef<string | null>(null);

  const load = useCallback(async () => {
    const response = await fetch(`/api/batches/${token}`, { cache: "no-store" });
    const body = (await response.json()) as BatchPayload & { error?: string };
    if (!response.ok) throw new Error(body.error ?? "Could not load the batch.");
    setData(body);
    const snapshot = `${body.batch.status}:${body.jobs.map((job) => job.status).join(",")}`;
    if (lastSnapshot.current !== snapshot) {
      lastSnapshot.current = snapshot;
      console.info("[Abstractly] Batch progress updated", {
        batch: token.slice(0, 8),
        status: body.batch.status,
        jobs: body.jobs.map((job) => ({ filename: job.filename, status: job.status })),
      });
    }
    return body;
  }, [token]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      let next: BatchPayload | null = null;
      try {
        next = await load();
        if (!active) return;
      } catch (caught) {
        if (active) setError(caught instanceof Error ? caught.message : "Could not load batch.");
      }
      if (active && (!next || !terminal.has(next.batch.status))) {
        const delay = next ? (document.hidden ? 10_000 : 4_000) : 8_000;
        timer = setTimeout(() => {
          void poll();
        }, delay);
      }
    };
    void poll();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [load]);

  async function retryCheckout() {
    setCheckoutBusy(true);
    setError(null);
    console.info("[Abstractly] Requesting Stripe Checkout", { batch: token.slice(0, 8) });
    try {
      const response = await fetch(`/api/batches/${token}/checkout`, { method: "POST" });
      const body = (await response.json()) as { url?: string; error?: string };
      if (!response.ok || !body.url) throw new Error(body.error ?? "Could not open Checkout.");
      console.info("[Abstractly] Redirecting to Stripe Checkout", { batch: token.slice(0, 8) });
      window.location.assign(body.url);
    } catch (caught) {
      console.error("[Abstractly] Could not open Stripe Checkout", caught);
      setError(caught instanceof Error ? caught.message : "Could not open Checkout.");
      setCheckoutBusy(false);
    }
  }

  if (!data) {
    return (
      <div className="statusLoading">
        <span className="spinner spinnerDark" /> Loading your batch…
      </div>
    );
  }

  const completed = data.jobs.filter((job) => ["SUCCEEDED", "FAILED"].includes(job.status)).length;
  const progress = data.batch.fileCount ? (completed / data.batch.fileCount) * 100 : 0;
  const needsCheckout = ["UPLOADED", "CHECKOUT_OPEN", "CHECKOUT_EXPIRED", "PAYMENT_FAILED"].includes(
    data.batch.status,
  );

  return (
    <div className="batchGrid">
      <section className="statusCard">
        <div className="statusTopline">
          <span className={`statusBadge status-${data.batch.status.toLowerCase()}`}>
            {terminal.has(data.batch.status) ? "●" : <span className="miniSpinner" />}
            {labels[data.batch.status] ?? data.batch.status}
          </span>
          <span className="batchRef">Batch {token.slice(0, 8)}</span>
        </div>

        <h2>
          {data.batch.status === "COMPLETE"
            ? data.batch.fileCount === 1 ? "Your workbook is ready." : "Your workbooks are ready."
            : data.batch.status === "NOT_CHARGED"
              ? "No leases passed validation."
              : needsCheckout
                ? "Authorize the batch to begin."
                : "We’re reading every clause."}
        </h2>
        <p className="statusLead">
          {data.batch.status === "COMPLETE"
            ? `${data.batch.successCount} of ${data.batch.fileCount} leases passed. We captured ${money(data.batch.captureAmount)}. Download each file below.`
            : data.batch.status === "NOT_CHARGED"
              ? "The authorization was cancelled and your card was not charged. Review the file-level reasons below."
              : needsCheckout
                ? `Authorize up to ${money(data.batch.maxAmount)}. Your final charge is based on leases that pass validation.`
                : `Processing ${data.batch.fileCount} leases in a controlled five-file queue.`}
        </p>

        {!needsCheckout && !terminal.has(data.batch.status) && (
          <div className="progressBlock">
            <div className="progressMeta">
              <span>{completed} of {data.batch.fileCount} processed</span>
              <span>{Math.round(progress)}%</span>
            </div>
            <div className="progressTrack"><span style={{ width: `${progress}%` }} /></div>
          </div>
        )}

        {error && <div className="errorBanner">{error}</div>}
        {data.batch.error && <div className="errorBanner">{data.batch.error}</div>}

        {needsCheckout && (
          <button className="primaryButton compactButton" onClick={retryCheckout} disabled={checkoutBusy}>
            {checkoutBusy ? "Opening secure checkout…" : (
              <>Authorize up to {money(data.batch.maxAmount)} <ArrowRightIcon size={16} aria-hidden="true" /></>
            )}
          </button>
        )}
        {data.batch.status === "COMPLETE" && (
          <div className="batchActions">
            <Link href="/?view=invoices" className="historyLink" prefetch={false}>View invoices</Link>
          </div>
        )}
      </section>

      <aside className="paymentCard">
        <span className="sideLabel">Outcome pricing</span>
        <div className="paymentAmount">
          <strong>{money(data.batch.captureAmount)}</strong>
          <span>final capture</span>
        </div>
        <dl>
          <div><dt>Uploaded</dt><dd>{data.batch.fileCount}</dd></div>
          <div><dt>Successful</dt><dd>{data.batch.successCount}</dd></div>
          {data.batch.pricingVersion === GRADUATED_PRICING ? (
            leasePriceLines(MAX_LEASES, data.batch.catalogRates).map((tier) => (
              <div key={tier.label}><dt>{tier.label}</dt><dd>{money(tier.unitAmount)} each</dd></div>
            ))
          ) : (
            <div><dt>Unit price</dt><dd>{money(data.batch.unitAmount)}</dd></div>
          )}
          <div><dt>Max authorization</dt><dd>{money(data.batch.maxAmount)}</dd></div>
        </dl>
        <p><CheckIcon size={14} weight="bold" aria-hidden="true" /> Stripe releases the unused authorization after the one final capture.</p>
      </aside>

      <section className="resultsCard">
        <div className="resultsHeader">
          <div>
            <span className="sideLabel">File-level QC</span>
            <h2>Validation register</h2>
          </div>
          <span>{data.jobs.length} files</span>
        </div>
        <div className="resultsTable">
          {data.jobs.map((job, index) => (
            <div className="resultRow" key={job.id}>
              <span className="resultIndex">{String(index + 1).padStart(2, "0")}</span>
              <span className="resultFile">
                <strong>{job.filename}</strong>
                <small>
                  {job.status === "QUEUED"
                    ? "Waiting"
                    : job.status === "PROCESSING"
                      ? "Extracting terms and citations"
                      : job.success
                        ? `${job.populatedFields} core fields verified`
                        : job.failureReason ?? "Did not pass validation"}
                </small>
              </span>
              <div className="resultActions">
                <span className={`resultState ${job.success ? "resultSuccess" : `result-${job.status.toLowerCase()}`}`}>
                  {job.status === "SUCCEEDED" ? "Passed" : job.status === "FAILED" ? "Failed" : job.status}
                </span>
                {job.canDownload && (
                  <a
                    className="historyLink"
                    href={`/api/batches/${encodeURIComponent(token)}/download?job=${encodeURIComponent(job.id)}`}
                    aria-label={`${job.success ? "Download Excel" : "Download validation report"} for ${job.filename}`}
                  >
                    {job.success ? "Download Excel" : "Download validation report"}
                    {" "}<DownloadSimpleIcon className="downloadIcon" size={15} aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

