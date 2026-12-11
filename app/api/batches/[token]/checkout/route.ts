import { NextResponse } from "next/server";
import { accountOwnerId, getCurrentUser } from "@/lib/auth";
import { getBatchByToken, setCheckoutSession } from "@/lib/db";
import { logFailure, logStep } from "@/lib/log";
import { createBatchCheckout } from "@/lib/stripe";

export const runtime = "nodejs";

export async function POST(
  _request: Request,
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Log in to open Checkout." }, { status: 401 });
  const batch = getBatchByToken(token);
  if (!batch || batch.ownerId !== accountOwnerId(user.id)) {
    return NextResponse.json({ error: "Batch not found." }, { status: 404 });
  }
  if (!user.stripeCustomerId) {
    return NextResponse.json({ error: "Sign in again to finish Stripe customer setup." }, { status: 409 });
  }

  if (batch.checkoutUrl && batch.status === "CHECKOUT_OPEN") {
    logStep("checkout.reused", { batchId: batch.id.slice(0, 8) });
    return NextResponse.json({ url: batch.checkoutUrl });
  }
  if (!['UPLOADED', 'CHECKOUT_EXPIRED', 'PAYMENT_FAILED'].includes(batch.status)) {
    return NextResponse.json(
      { error: "This batch has already been authorized or processed." },
      { status: 409 },
    );
  }

  try {
    logStep("checkout.creating", {
      batchId: batch.id.slice(0, 8),
      fileCount: batch.fileCount,
      authorizationCents: batch.maxAmount,
    });
    const session = await createBatchCheckout(batch, user.stripeCustomerId);
    if (!session.url) throw new Error("Stripe did not return a Checkout URL.");
    setCheckoutSession(batch.id, session.id, session.url);
    logStep("checkout.created", {
      batchId: batch.id.slice(0, 8),
      checkoutSessionId: session.id,
    });
    return NextResponse.json({ url: session.url });
  } catch (error) {
    logFailure("checkout.failed", error, { batchId: batch.id.slice(0, 8) });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not create Checkout." },
      { status: 502 },
    );
  }
}

