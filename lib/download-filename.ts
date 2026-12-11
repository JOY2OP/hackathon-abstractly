import path from "node:path";
import type { BatchStatus, JobStatus } from "@/lib/schema";

function safeBaseName(filename: string) {
  const base = path.win32.basename(filename).replace(/\.pdf$/i, "");
  return base
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim()
    .slice(0, 240)
    .replace(/[\uD800-\uDBFF]$/, "") || "lease";
}

export function workbookDownloadName(filename: string) {
  return `${safeBaseName(filename)}_abstracted.xlsx`;
}

export function canDownloadLeaseWorkbook(batchStatus: BatchStatus, jobStatus: JobStatus) {
  return (batchStatus === "COMPLETE" && (jobStatus === "SUCCEEDED" || jobStatus === "FAILED")) ||
    (batchStatus === "NOT_CHARGED" && jobStatus === "FAILED");
}

export function attachmentDisposition(filename: string) {
  const asciiFallback = filename
    .replace(/[^\x20-\x7E]/g, "_")
    .replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}
