"use client";

import { useState } from "react";

export function InvoiceRetry({ token }: { token: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);

  async function retry() {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/batches/${encodeURIComponent(token)}/invoice`, { method: "POST" });
      const body = await response.json() as { url?: string; error?: string };
      if (!response.ok || !body.url) throw new Error(body.error ?? "Invoice is still pending.");
      setUrl(body.url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load the invoice.");
    } finally {
      setPending(false);
    }
  }

  if (url) return <a className="historyLink" href={url} target="_blank" rel="noreferrer">View paid invoice</a>;
  return (
    <>
      <button type="button" className="textButton" disabled={pending} onClick={retry}>
        {pending ? "Preparing invoice…" : "Check invoice"}
      </button>
      {error && <small role="status" className="invoiceError">{error}</small>}
    </>
  );
}
