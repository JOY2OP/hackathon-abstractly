import path from "node:path";
import { mkdir } from "node:fs/promises";
import { extractLeaseFromPdf } from "@/lib/openai";
import { parsePdf } from "@/lib/pdf";
import { validateLease } from "@/lib/validation";
import { createLeaseWorkbook } from "@/lib/workbook";
import { OUTPUT_ROOT, ensureDataDirectories, leaseWorkbookPath } from "@/lib/paths";
import { PROCESSING_CONCURRENCY } from "@/lib/constants";
import { batchLeaseTotal } from "@/lib/pricing";
import {
  claimBatchForProcessing,
  completeJob,
  getBatchById,
  getJobsForBatch,
  markJobProcessing,
  setBatchTotals,
  setBatchStatus,
} from "@/lib/db";
import { getStripe } from "@/lib/stripe";
import { logFailure, logStep } from "@/lib/log";

const globalForProcessor = globalThis as unknown as { runningBatches?: Set<string> };
const runningBatches = globalForProcessor.runningBatches ?? new Set<string>();
if (process.env.NODE_ENV !== "production") globalForProcessor.runningBatches = runningBatches;

function safeError(error: unknown) {
  if (error instanceof Error) return error.message.slice(0, 500);
  return "Unknown processing error.";
}

async function processJob(jobId: string, filename: string, storedPath: string) {
  markJobProcessing(jobId);
  logStep("lease.processing_started", { jobId: jobId.slice(0, 8), filename });
  try {
    const pdf = await parsePdf(storedPath);
    if (pdf.pages.length === 0) throw new Error("PDF contains no readable pages.");
    logStep("lease.pdf_parsed", {
      jobId: jobId.slice(0, 8),
      filename,
      pageCount: pdf.pages.length,
    });
    logStep("lease.ai_extraction_started", { jobId: jobId.slice(0, 8), filename });
    const extracted = await extractLeaseFromPdf(filename, pdf.buffer);
    logStep("lease.ai_extraction_completed", {
      jobId: jobId.slice(0, 8),
      filename,
      isCommercialLease: extracted.isCommercialLease,
    });
    const validation = validateLease(extracted, pdf.pages);
    completeJob(jobId, {
      success: validation.passed,
      failureReason: validation.passed ? null : validation.reasons.join(" "),
      pageCount: pdf.pages.length,
      extracted,
      validation,
    });
    logStep("lease.validation_completed", {
      jobId: jobId.slice(0, 8),
      filename,
      chargeable: validation.passed,
      populatedFields: validation.populatedPrimaryFields,
      invalidCitationCount: validation.invalidCitations.length,
      missingMandatoryFields: validation.missingMandatoryFields,
    });
  } catch (error) {
    logFailure("lease.processing_failed", error, {
      jobId: jobId.slice(0, 8),
      filename,
    });
    completeJob(jobId, {
      success: false,
      failureReason: safeError(error),
      pageCount: null,
      extracted: null,
      validation: null,
    });
  }
}

async function processWithConcurrency(
  jobs: Array<{ id: string; filename: string; storedPath: string }>,
) {
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(PROCESSING_CONCURRENCY, jobs.length) },
    async () => {
      while (cursor < jobs.length) {
        const job = jobs[cursor++];
        await processJob(job.id, job.filename, job.storedPath);
      }
    },
  );
  await Promise.all(workers);
}

async function processBatch(batchId: string) {
  if (runningBatches.has(batchId)) {
    logStep("batch.processing_already_running", { batchId: batchId.slice(0, 8) });
    return;
  }
  if (!claimBatchForProcessing(batchId)) {
    logStep("batch.processing_not_claimed", { batchId: batchId.slice(0, 8) });
    return;
  }
  runningBatches.add(batchId);
  logStep("batch.processing_started", { batchId: batchId.slice(0, 8) });

  try {
    await ensureDataDirectories();
    const initialBatch = getBatchById(batchId);
    if (!initialBatch?.paymentIntentId) {
      throw new Error("The batch has no authorized PaymentIntent.");
    }

    const queuedJobs = getJobsForBatch(batchId).filter((job) => job.status === "QUEUED");
    logStep("batch.queue_started", {
      batchId: batchId.slice(0, 8),
      queuedJobs: queuedJobs.length,
      concurrency: Math.min(PROCESSING_CONCURRENCY, queuedJobs.length),
    });
    await processWithConcurrency(queuedJobs);

    const jobs = getJobsForBatch(batchId);
    const successCount = jobs.filter((job) => job.success).length;
    const captureAmount = batchLeaseTotal(successCount, initialBatch);
    logStep("workbook.generation_started", {
      batchId: batchId.slice(0, 8),
      successfulLeases: successCount,
      totalLeases: jobs.length,
    });
    await mkdir(path.join(OUTPUT_ROOT, batchId), { recursive: true });
    for (const job of jobs) {
      await createLeaseWorkbook(job).xlsx.writeFile(leaseWorkbookPath(batchId, job.id));
    }
    setBatchTotals(batchId, successCount, captureAmount);
    logStep("workbook.generated", {
      batchId: batchId.slice(0, 8),
      successfulLeases: successCount,
      workbookCount: jobs.length,
    });

    if (successCount === 0) {
      logStep("payment.authorization_canceling", { batchId: batchId.slice(0, 8) });
      await getStripe().paymentIntents.cancel(
        initialBatch.paymentIntentId,
        { cancellation_reason: "abandoned" },
        { idempotencyKey: `abstractly_cancel_${batchId}` },
      );
      setBatchStatus(batchId, "NOT_CHARGED");
      logStep("payment.not_charged", { batchId: batchId.slice(0, 8) });
      return;
    }

    setBatchStatus(batchId, "CAPTURING");
    logStep("payment.capture_started", {
      batchId: batchId.slice(0, 8),
      successfulLeases: successCount,
      captureAmountCents: captureAmount,
    });
    const captured = await getStripe().paymentIntents.capture(
      initialBatch.paymentIntentId,
      { amount_to_capture: captureAmount },
      { idempotencyKey: `abstractly_capture_${batchId}_${captureAmount}` },
    );
    logStep("payment.capture_submitted", {
      batchId: batchId.slice(0, 8),
      paymentStatus: captured.status,
      amountReceivedCents: captured.amount_received,
    });
  } catch (error) {
    logFailure("batch.processing_failed", error, { batchId: batchId.slice(0, 8) });
    setBatchStatus(batchId, "PAYMENT_FAILED", safeError(error));
  } finally {
    runningBatches.delete(batchId);
    logStep("batch.processor_released", { batchId: batchId.slice(0, 8) });
  }
}

export function startBatchProcessing(batchId: string) {
  logStep("batch.processing_scheduled", { batchId: batchId.slice(0, 8) });
  setImmediate(() => void processBatch(batchId));
}

