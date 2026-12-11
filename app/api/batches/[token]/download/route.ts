import { readFile } from "node:fs/promises";
import { NextResponse } from "next/server";
import { getBatchByToken, getJobForBatch, getJobsForBatch } from "@/lib/db";
import {
  attachmentDisposition,
  canDownloadLeaseWorkbook,
  workbookDownloadName,
} from "@/lib/download-filename";
import { logStep } from "@/lib/log";
import { leaseWorkbookPath } from "@/lib/paths";
import { ownsBatch } from "@/lib/session";
import { createLeaseWorkbook } from "@/lib/workbook";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;
  if (!(await ownsBatch(token))) {
    return NextResponse.json({ error: "Batch not found." }, { status: 404 });
  }
  const batch = getBatchByToken(token);
  if (!batch) return NextResponse.json({ error: "Batch not found." }, { status: 404 });

  const jobId = new URL(request.url).searchParams.get("job");
  if (!jobId && batch.fileCount !== 1) {
    return NextResponse.json({ error: "Choose a PDF to download its workbook." }, { status: 400 });
  }
  const job = jobId ? getJobForBatch(batch.id, jobId) : getJobsForBatch(batch.id)[0];
  if (!job) return NextResponse.json({ error: "PDF not found." }, { status: 404 });
  if (!canDownloadLeaseWorkbook(batch.status, job.status)) {
    return NextResponse.json({ error: "The workbook is not ready." }, { status: 409 });
  }

  const downloadName = workbookDownloadName(job.filename);
  let file;
  try {
    file = await readFile(leaseWorkbookPath(batch.id, job.id));
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
    // Older batches can be re-exported from their saved extraction results.
    file = new Uint8Array(await createLeaseWorkbook(job).xlsx.writeBuffer());
  }
  logStep("workbook.downloaded", {
    batchId: batch.id.slice(0, 8),
    filename: downloadName,
  });
  return new NextResponse(file, {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": attachmentDisposition(downloadName),
      "Cache-Control": "no-store",
    },
  });
}

