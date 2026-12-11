import { randomBytes, randomUUID } from "node:crypto";
import { accountOwnerId, getCurrentUser } from "@/lib/auth";
import path from "node:path";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { NextResponse } from "next/server";
import {
  BATCH_TTL_MS,
  MAX_BATCH_BYTES,
  MAX_FILE_BYTES,
  MAX_LEASES,
  UNIT_AMOUNT_CENTS,
} from "@/lib/constants";
import { insertBatch } from "@/lib/db";
import { logFailure, logStep } from "@/lib/log";
import { ensureDataDirectories, UPLOAD_ROOT } from "@/lib/paths";
import { GRADUATED_PRICING, graduatedLeaseTotal } from "@/lib/pricing";
import type { BatchRecord } from "@/lib/schema";
import { getCatalogLeaseRates } from "@/lib/stripe";

export const runtime = "nodejs";

function safeFilename(name: string, index: number) {
  const base = path.basename(name).replace(/[^a-zA-Z0-9._ -]/g, "_").slice(0, 120);
  return `${String(index + 1).padStart(2, "0")}-${base || "lease.pdf"}`;
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Log in to upload leases." }, { status: 401 });

  const formData = await request.formData();
  const files = formData.getAll("leases").filter((item): item is File => item instanceof File);
  logStep("upload.received", {
    fileCount: files.length,
    filenames: files.map((file) => file.name),
    totalMegabytes: Number(
      (files.reduce((sum, file) => sum + file.size, 0) / 1024 / 1024).toFixed(2),
    ),
  });

  if (files.length < 1 || files.length > MAX_LEASES) {
    return NextResponse.json(
      { error: `Upload between 1 and ${MAX_LEASES} PDF leases.` },
      { status: 400 },
    );
  }

  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const invalid = files.find(
    (file) =>
      file.type !== "application/pdf" ||
      !file.name.toLowerCase().endsWith(".pdf") ||
      file.size === 0 ||
      file.size > MAX_FILE_BYTES,
  );
  if (invalid || totalBytes > MAX_BATCH_BYTES) {
    return NextResponse.json(
      {
        error:
          "Every file must be a non-empty PDF no larger than 20 MB, and the batch must be no larger than 250 MB.",
      },
      { status: 400 },
    );
  }

  const catalogRates = await getCatalogLeaseRates().catch((error) => {
    logFailure("pricing.catalog_unavailable", error);
    return null;
  });
  if (!catalogRates) {
    return NextResponse.json({ error: "Stripe pricing is temporarily unavailable." }, { status: 503 });
  }
  const quotedPrices = formData.get("quotedPrices");
  if (quotedPrices && quotedPrices !== catalogRates.map((tier) => tier.priceId).join(",")) {
    return NextResponse.json({ error: "Prices have changed. Refresh the dashboard to see the new rates." }, { status: 409 });
  }

  await ensureDataDirectories();
  const batchId = randomUUID();
  const publicToken = randomBytes(24).toString("base64url");
  const batchDirectory = path.join(UPLOAD_ROOT, batchId);
  await mkdir(batchDirectory, { recursive: true });

  try {
    const jobs = [];
    for (const [index, file] of files.entries()) {
      const bytes = Buffer.from(await file.arrayBuffer());
      if (bytes.subarray(0, 4).toString("ascii") !== "%PDF") {
        throw new Error(`${file.name} is not a valid PDF file.`);
      }
      const filename = safeFilename(file.name, index);
      const storedPath = path.join(batchDirectory, filename);
      await writeFile(storedPath, bytes, { flag: "wx" });
      jobs.push({ id: randomUUID(), batchId, filename: file.name, storedPath });
      logStep("upload.file_saved", {
        batchId: batchId.slice(0, 8),
        fileNumber: index + 1,
        filename: file.name,
        bytes: file.size,
      });
    }

    const now = new Date();
    const batch: BatchRecord = {
      id: batchId,
      publicToken,
      ownerId: accountOwnerId(user.id),
      pricingVersion: GRADUATED_PRICING,
      catalogRates,
      invoiceId: null,
      invoiceUrl: null,
      status: "UPLOADED",
      fileCount: files.length,
      successCount: 0,
      unitAmount: UNIT_AMOUNT_CENTS,
      maxAmount: graduatedLeaseTotal(files.length, catalogRates),
      captureAmount: 0,
      checkoutSessionId: null,
      checkoutUrl: null,
      paymentIntentId: null,
      outputPath: null,
      error: null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + BATCH_TTL_MS).toISOString(),
    };
    insertBatch(batch, jobs);
    logStep("batch.created", {
      batchId: batch.id.slice(0, 8),
      fileCount: batch.fileCount,
      maxAuthorizationCents: batch.maxAmount,
    });

    return NextResponse.json({
      token: publicToken,
      fileCount: files.length,
      unitAmount: UNIT_AMOUNT_CENTS,
      maxAmount: batch.maxAmount,
    });
  } catch (error) {
    logFailure("upload.failed", error, { batchId: batchId.slice(0, 8) });
    await rm(batchDirectory, { recursive: true, force: true });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not save the upload." },
      { status: 400 },
    );
  }
}

