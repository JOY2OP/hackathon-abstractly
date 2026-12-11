import { NextResponse } from "next/server";
import { getBatchByToken, getJobsForBatch } from "@/lib/db";
import { canDownloadLeaseWorkbook } from "@/lib/download-filename";
import { ownsBatch } from "@/lib/session";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;
  if (!(await ownsBatch(token))) {
    return NextResponse.json({ error: "Batch not found." }, { status: 404 });
  }
  const batch = getBatchByToken(token);
  if (!batch) return NextResponse.json({ error: "Batch not found." }, { status: 404 });

  const jobs = getJobsForBatch(batch.id).map((job) => ({
    id: job.id,
    filename: job.filename,
    status: job.status,
    success: job.success,
    failureReason: job.failureReason,
    populatedFields: job.validation?.populatedPrimaryFields ?? null,
    invalidCitations: job.validation?.invalidCitations ?? [],
    canDownload: canDownloadLeaseWorkbook(batch.status, job.status),
  }));

  return NextResponse.json({
    batch: {
      status: batch.status,
      fileCount: batch.fileCount,
      successCount: batch.successCount,
      unitAmount: batch.unitAmount,
      pricingVersion: batch.pricingVersion,
      catalogRates: batch.catalogRates,
      maxAmount: batch.maxAmount,
      captureAmount: batch.captureAmount,
      error: batch.error,
      expiresAt: batch.expiresAt,
    },
    jobs,
  });
}

