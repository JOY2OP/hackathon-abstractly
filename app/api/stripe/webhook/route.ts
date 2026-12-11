import Stripe from "stripe";
import { NextResponse } from "next/server";
import {
  attachPaymentIntent,
  beginStripeEvent,
  completeStripeEvent,
  getBatchById,
  getBatchByPaymentIntent,
  markAuthorized,
  releaseStripeEvent,
  setBatchStatus,
} from "@/lib/db";
import { getServerEnv } from "@/lib/env";
import { createPaidBatchInvoice } from "@/lib/invoicing";
import { logFailure, logStep } from "@/lib/log";
import { startBatchProcessing } from "@/lib/processor";
import { getStripe } from "@/lib/stripe";

export const runtime = "nodejs";

function objectId(value: string | Stripe.PaymentIntent | null) {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

async function authorizeAndStart(paymentIntentId: string, batchId?: string) {
  const paymentIntent = await getStripe().paymentIntents.retrieve(paymentIntentId);
  const resolvedBatchId = batchId ?? paymentIntent.metadata.batch_id;
  if (!resolvedBatchId) return;
  const batch = getBatchById(resolvedBatchId);
  if (!batch) return;
  if (paymentIntent.amount !== batch.maxAmount || paymentIntent.currency !== "usd") {
    throw new Error("Authorized amount or currency mismatch.");
  }
  if (paymentIntent.status !== "requires_capture") {
    logStep("payment.authorization_not_ready", {
      batchId: batch.id.slice(0, 8),
      paymentStatus: paymentIntent.status,
    });
    return;
  }
  attachPaymentIntent(batch.id, paymentIntent.id);
  markAuthorized(batch.id, paymentIntent.id);
  logStep("payment.authorized", {
    batchId: batch.id.slice(0, 8),
    authorizedAmountCents: paymentIntent.amount,
  });
  startBatchProcessing(batch.id);
}

async function handleEvent(event: Stripe.Event) {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const snapshot = event.data.object as Stripe.Checkout.Session;
      const session = await getStripe().checkout.sessions.retrieve(snapshot.id);
      const paymentIntentId = objectId(session.payment_intent);
      const batchId = session.client_reference_id ?? session.metadata?.batch_id;
      if (paymentIntentId && batchId) await authorizeAndStart(paymentIntentId, batchId);
      break;
    }
    case "checkout.session.async_payment_failed":
    case "checkout.session.expired": {
      const session = event.data.object as Stripe.Checkout.Session;
      const batchId = session.client_reference_id ?? session.metadata?.batch_id;
      if (batchId) {
        setBatchStatus(
          batchId,
          event.type === "checkout.session.expired" ? "CHECKOUT_EXPIRED" : "PAYMENT_FAILED",
        );
        logStep("checkout.closed_without_payment", {
          batchId: batchId.slice(0, 8),
          eventType: event.type,
        });
      }
      break;
    }
    case "payment_intent.amount_capturable_updated": {
      const paymentIntent = event.data.object as Stripe.PaymentIntent;
      await authorizeAndStart(paymentIntent.id);
      break;
    }
    case "payment_intent.succeeded": {
      const snapshot = event.data.object as Stripe.PaymentIntent;
      const paymentIntent = await getStripe().paymentIntents.retrieve(snapshot.id);
      const batch = getBatchByPaymentIntent(paymentIntent.id);
      if (!batch) break;
      if (paymentIntent.status !== "succeeded" || paymentIntent.currency !== "usd" ||
          batch.captureAmount <= 0 || paymentIntent.amount_received !== batch.captureAmount) {
        throw new Error("Captured amount does not match the validated success count.");
      }
      setBatchStatus(batch.id, "COMPLETE");
      logStep("batch.completed", {
        batchId: batch.id.slice(0, 8),
        capturedAmountCents: paymentIntent.amount_received,
      });
      await createPaidBatchInvoice(batch, paymentIntent);
      break;
    }
    case "payment_intent.canceled": {
      const paymentIntent = event.data.object as Stripe.PaymentIntent;
      const batch = getBatchByPaymentIntent(paymentIntent.id);
      if (batch) {
        setBatchStatus(batch.id, batch.successCount === 0 ? "NOT_CHARGED" : "AUTH_EXPIRED");
        logStep("payment.canceled", {
          batchId: batch.id.slice(0, 8),
          finalStatus: batch.successCount === 0 ? "NOT_CHARGED" : "AUTH_EXPIRED",
        });
      }
      break;
    }
    case "payment_intent.payment_failed": {
      const paymentIntent = event.data.object as Stripe.PaymentIntent;
      const batch = getBatchByPaymentIntent(paymentIntent.id);
      if (batch) {
        setBatchStatus(batch.id, "PAYMENT_FAILED", "Stripe payment failed.");
        logStep("payment.failed", { batchId: batch.id.slice(0, 8) });
      }
      break;
    }
    default:
      break;
  }
}

export async function POST(request: Request) {
  const payload = await request.text();
  const signature = request.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Missing signature." }, { status: 400 });

  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(
      payload,
      signature,
      getServerEnv().STRIPE_WEBHOOK_SECRET,
    );
  } catch {
    logStep("webhook.signature_rejected");
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }

  logStep("webhook.received", { eventId: event.id, eventType: event.type });
  if (!beginStripeEvent(event.id, event.type)) {
    logStep("webhook.duplicate_ignored", { eventId: event.id, eventType: event.type });
    return NextResponse.json({ received: true });
  }
  try {
    await handleEvent(event);
    completeStripeEvent(event.id);
    logStep("webhook.completed", { eventId: event.id, eventType: event.type });
    return NextResponse.json({ received: true });
  } catch (error) {
    releaseStripeEvent(event.id);
    logFailure("webhook.processing_failed", error, {
      eventId: event.id,
      eventType: event.type,
    });
    return NextResponse.json({ error: "Webhook processing failed." }, { status: 500 });
  }
}

