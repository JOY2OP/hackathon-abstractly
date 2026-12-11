import { NextResponse } from "next/server";
import { getBatchByToken } from "@/lib/db";
import { createPaidBatchInvoice, InvoiceBillingDetailsMissing } from "@/lib/invoicing";
import { logFailure } from "@/lib/log";
import { GRADUATED_PRICING } from "@/lib/pricing";
import { ownsBatch } from "@/lib/session";
import { getStripe } from "@/lib/stripe";

export const runtime = "nodejs";

export async function POST(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const batch = await ownsBatch(token) ? getBatchByToken(token) : null;
  if (!batch) return NextResponse.json({ error: "Batch not found." }, { status: 404 });
  if (batch.status !== "COMPLETE" || batch.pricingVersion !== GRADUATED_PRICING || !batch.paymentIntentId) {
    return NextResponse.json({ error: "No captured payment to invoice." }, { status: 409 });
  }
  if (batch.invoiceUrl) return NextResponse.json({ url: batch.invoiceUrl });

  try {
    const payment = await getStripe().paymentIntents.retrieve(batch.paymentIntentId);
    await createPaidBatchInvoice(batch, payment);
    return NextResponse.json({ url: getBatchByToken(token)?.invoiceUrl });
  } catch (error) {
    if (error instanceof InvoiceBillingDetailsMissing) {
      return NextResponse.json({ error: error.message }, { status: 422 });
    }
    logFailure("invoice.retry_failed", error, { batchId: batch.id.slice(0, 8) });
    return NextResponse.json({ error: "Stripe could not prepare the invoice yet." }, { status: 502 });
  }
}
