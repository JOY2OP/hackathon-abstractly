"use client";

import { ArrowRightIcon, CheckIcon, UploadSimpleIcon } from "@phosphor-icons/react/ssr";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { MAX_LEASES } from "@/lib/constants";
import { graduatedLeaseTotal, leasePriceLines, type CatalogLeaseRate } from "@/lib/pricing";

function money(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    cents / 100,
  );
}

export function UploadPanel({ catalogRates }: { catalogRates: CatalogLeaseRate[] }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function acceptFiles(incoming: File[]) {
    setError(null);
    const pdfs = incoming.filter(
      (file) => file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf"),
    );
    const unique = [...files, ...pdfs].filter(
      (file, index, list) =>
        list.findIndex(
          (candidate) =>
            candidate.name === file.name &&
            candidate.size === file.size &&
            candidate.lastModified === file.lastModified,
        ) === index,
    );
    if (unique.length > MAX_LEASES) {
      setError(`A batch can contain up to ${MAX_LEASES} leases.`);
    }
    setFiles(unique.slice(0, MAX_LEASES));
  }

  async function submit() {
    if (!files.length || busy) return;
    setBusy(true);
    setError(null);
    console.info("[Abstractly] Upload started", {
      fileCount: files.length,
      filenames: files.map((file) => file.name),
      totalMegabytes: Number(
        (files.reduce((total, file) => total + file.size, 0) / 1024 / 1024).toFixed(2),
      ),
    });
    try {
      const formData = new FormData();
      files.forEach((file) => formData.append("leases", file));
      formData.set("quotedPrices", catalogRates.map((tier) => tier.priceId).join(","));
      const upload = await fetch("/api/batches", { method: "POST", body: formData });
      const uploadBody = (await upload.json()) as { token?: string; error?: string };
      if (!upload.ok || !uploadBody.token) throw new Error(uploadBody.error ?? "Upload failed.");
      console.info("[Abstractly] Upload saved; requesting Stripe Checkout", {
        batch: uploadBody.token.slice(0, 8),
      });

      const checkout = await fetch(`/api/batches/${uploadBody.token}/checkout`, {
        method: "POST",
      });
      const checkoutBody = (await checkout.json()) as { url?: string; error?: string };
      if (!checkout.ok || !checkoutBody.url) {
        console.warn("[Abstractly] Checkout was not opened; showing batch recovery page", {
          batch: uploadBody.token.slice(0, 8),
          message: checkoutBody.error,
        });
        router.push(`/?batch=${encodeURIComponent(uploadBody.token)}`);
        return;
      }
      console.info("[Abstractly] Redirecting to Stripe Checkout", {
        batch: uploadBody.token.slice(0, 8),
      });
      window.location.assign(checkoutBody.url);
    } catch (caught) {
      console.error("[Abstractly] Upload flow failed", caught);
      setError(caught instanceof Error ? caught.message : "Something went wrong.");
      setBusy(false);
    }
  }

  const maxAmount = graduatedLeaseTotal(files.length, catalogRates);

  return (
    <section className="uploadCard" id="upload">
      <h2 className="uploadHeading">Start a new batch</h2>
      <div
        className={`dropzone ${dragging ? "dropzoneActive" : ""}`}
        onDragEnter={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={(event) => {
          event.preventDefault();
          setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          acceptFiles(Array.from(event.dataTransfer.files));
        }}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(event) => event.key === "Enter" && inputRef.current?.click()}
      >
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          hidden
          onChange={(event) => acceptFiles(Array.from(event.target.files ?? []))}
        />
        <span className="uploadIcon" aria-hidden="true">
          <UploadSimpleIcon size={25} />
        </span>
        <strong>{files.length ? "Add more lease PDFs" : "Drop your lease PDFs here"}</strong>
        <span>or click to browse • up to 50 files • 20 MB each</span>
      </div>

      {files.length > 0 && (
        <div className="selectionSummary">
          <div>
            <span className="summaryNumber">{files.length}</span>
            <span className="summaryLabel">lease{files.length === 1 ? "" : "s"} selected</span>
          </div>
          <button className="textButton" type="button" onClick={() => setFiles([])}>
            Clear all
          </button>
        </div>
      )}

      {files.length > 0 && (
        <div className="filePreview" aria-label="Selected files">
          {files.slice(0, 4).map((file) => (
            <div className="fileRow" key={`${file.name}-${file.lastModified}`}>
              <span className="pdfBadge">PDF</span>
              <span className="fileName">{file.name}</span>
              <span className="fileSize">{(file.size / 1024 / 1024).toFixed(1)} MB</span>
            </div>
          ))}
          {files.length > 4 && <div className="moreFiles">+ {files.length - 4} more files</div>}
        </div>
      )}

      <div className="priceStrip">
        <div>
          <span>Maximum card authorization</span>
          <strong>{money(maxAmount)}</strong>
        </div>
        {files.length > 0 && (
          <div className="priceFormula">
            {leasePriceLines(files.length, catalogRates).map((tier) => `${tier.quantity} × ${money(tier.unitAmount)}`).join(" + ")}
          </div>
        )}
      </div>

      {error && <div className="errorBanner">{error}</div>}

      <button className="primaryButton" disabled={!files.length || busy} onClick={submit}>
        {busy ? (
          <><span className="spinner" /> Preparing secure checkout…</>
        ) : (
          <>Authorize up to {money(maxAmount)} <ArrowRightIcon size={16} aria-hidden="true" /></>
        )}
      </button>
      <p className="chargePromise">
        <CheckIcon size={13} weight="bold" aria-hidden="true" /> Only validated leases are charged.
        {" "}{leasePriceLines(MAX_LEASES, catalogRates).map((tier) => `${tier.label}: ${money(tier.unitAmount)} each`).join(" · ")}.
      </p>
    </section>
  );
}

