import Stripe from "stripe";
import { getBatchById, saveInvoice } from "@/lib/db";
import { logStep } from "@/lib/log";
import { GRADUATED_PRICING, leasePriceLines } from "@/lib/pricing";
import type { BatchRecord } from "@/lib/schema";
import { getStripe } from "@/lib/stripe";

function stripeId<T extends { id: string }>(value: string | T | null) {
  return typeof value === "string" ? value : value?.id;
}

export class InvoiceBillingDetailsMissing extends Error {
  constructor() {
    super("Stripe needs a billing name and address. Add them to the Customer for this payment in Stripe, then check the invoice again.");
  }
}

function hasBillingAddress(address: Stripe.Address | null | undefined) {
  return Boolean(address?.line1?.trim() && address.country);
}

async function completeInvoiceBilling(
  stripe: Stripe,
  invoice: Stripe.Invoice,
  batch: BatchRecord,
  payment: Stripe.PaymentIntent,
  customer: string,
  key: string,
) {
  if (invoice.account_country !== "IN" || invoice.currency === "inr") return;
  const missingName = !invoice.customer_name?.trim();
  const missingAddress = !hasBillingAddress(invoice.customer_address);
  if (!missingName && !missingAddress) return;
  if (!batch.checkoutSessionId) throw new InvoiceBillingDetailsMissing();

  const checkout = await stripe.checkout.sessions.retrieve(batch.checkoutSessionId);
  if (stripeId(checkout.payment_intent) !== payment.id || stripeId(checkout.customer) !== customer) {
    throw new Error("Checkout billing details do not match the payment and Customer.");
  }
  const name = checkout.customer_details?.name?.trim();
  const address = checkout.customer_details?.address;
  if ((missingName && !name) || (missingAddress && !hasBillingAddress(address))) {
    throw new InvoiceBillingDetailsMissing();
  }

  await stripe.customers.update(customer, {
    ...(missingName && { name }),
    ...(missingAddress && address && {
      address: {
        line1: address.line1 ?? undefined,
        line2: address.line2 ?? undefined,
        city: address.city ?? undefined,
        state: address.state ?? undefined,
        postal_code: address.postal_code ?? undefined,
        country: address.country ?? undefined,
      },
    }),
  }, { idempotencyKey: `${key}_billing_details` });
}

async function recordPartialCapture(
  stripe: Stripe,
  invoice: Stripe.Invoice,
  payment: Stripe.PaymentIntent,
  key: string,
) {
  const chargeId = stripeId(payment.latest_charge);
  const charge = chargeId ? await stripe.charges.retrieve(chargeId) : null;
  if (
    !charge ||
    !charge.captured ||
    charge.status !== "succeeded" ||
    charge.currency !== invoice.currency ||
    stripeId(charge.payment_intent) !== payment.id ||
    charge.amount_captured !== invoice.amount_remaining ||
    charge.amount_refunded !== 0 ||
    charge.disputed
  ) {
    throw new Error("The existing Checkout charge could not be verified for invoice settlement.");
  }

  // Attach Payment uses the original PaymentIntent amount, which exceeds this
  // invoice after a partial capture. Record the already collected Checkout charge.
  await stripe.invoices.update(invoice.id, {
    metadata: {
      abstractly_settlement: "checkout_partial_capture",
      payment_intent_id: payment.id,
      charge_id: charge.id,
    },
  }, { idempotencyKey: `${key}_checkout_reference` });
  return stripe.invoices.pay(invoice.id, { paid_out_of_band: true }, {
    idempotencyKey: `${key}_record_existing_payment`,
  });
}

export async function createPaidBatchInvoice(batch: BatchRecord, payment: Stripe.PaymentIntent) {
  const saved = getBatchById(batch.id);
  if (!saved || saved.pricingVersion !== GRADUATED_PRICING || saved.invoiceUrl) return;
  const customer = stripeId(payment.customer);
  if (
    !customer ||
    saved.status !== "COMPLETE" ||
    saved.paymentIntentId !== payment.id ||
    payment.status !== "succeeded" ||
    payment.currency !== "usd" ||
    payment.amount < payment.amount_received ||
    payment.amount_received <= 0 ||
    payment.amount_received !== saved.captureAmount
  ) {
    throw new Error("The captured payment is not eligible for a batch invoice.");
  }

  const stripe = getStripe();
  const key = `abstractly_invoice_${saved.id}`;
  let invoice = saved.invoiceId
    ? await stripe.invoices.retrieve(saved.invoiceId)
    : await stripe.invoices.create({
        customer,
        currency: "usd",
        collection_method: "send_invoice",
        days_until_due: 30,
        auto_advance: false,
        pending_invoice_items_behavior: "exclude",
        description: `Lease abstraction batch ${saved.publicToken.slice(0, 8)}`,
        metadata: { batch_id: saved.id },
      }, { idempotencyKey: key });
  if (invoice.currency !== payment.currency || stripeId(invoice.customer) !== customer ||
      invoice.metadata?.batch_id !== saved.id) {
    throw new Error("Invoice does not match the batch or its Checkout customer.");
  }
  saveInvoice(saved.id, invoice.id);

  if (invoice.status === "draft") {
    const existingLines = new Set(invoice.lines.data.map((line) => line.metadata?.tier));
    for (const tier of leasePriceLines(saved.successCount, saved.catalogRates)) {
      const tierKey = tier.priceId ?? String(tier.unitAmount);
      if (existingLines.has(tierKey)) continue;
      await stripe.invoiceItems.create({
        customer,
        invoice: invoice.id,
        currency: "usd",
        quantity: tier.quantity,
        ...(tier.priceId ? { pricing: { price: tier.priceId } } : {
          unit_amount_decimal: Stripe.Decimal.from(tier.unitAmount),
        }),
        description: `Validated lease abstractions · ${tier.label}`,
        metadata: { tier: tierKey },
        discountable: false,
      }, { idempotencyKey: `${key}_line_${tierKey}` });
    }
    invoice = await stripe.invoices.retrieve(invoice.id);
    if (invoice.total !== payment.amount_received) {
      throw new Error("Draft invoice total does not match the captured payment.");
    }
    await completeInvoiceBilling(stripe, invoice, saved, payment, customer, key);
    invoice = await stripe.invoices.finalizeInvoice(invoice.id, { auto_advance: false }, {
      idempotencyKey: `${key}_finalize_with_billing`,
    });
  }

  if (invoice.total !== payment.amount_received) {
    throw new Error("Invoice total does not match the captured payment.");
  }
  if (invoice.status === "open" && invoice.amount_paid === 0 &&
      invoice.amount_remaining === payment.amount_received) {
    invoice = payment.amount > payment.amount_received
      ? await recordPartialCapture(stripe, invoice, payment, key)
      : await stripe.invoices.attachPayment(invoice.id, { payment_intent: payment.id }, {
          idempotencyKey: `${key}_attach`,
        });
  }
  if (invoice.status !== "paid" || invoice.amount_paid !== saved.captureAmount || !invoice.hosted_invoice_url) {
    throw new Error("Stripe has not confirmed the batch invoice as paid.");
  }

  saveInvoice(saved.id, invoice.id, invoice.hosted_invoice_url);
  logStep("invoice.paid", { batchId: saved.id.slice(0, 8), amountCents: invoice.amount_paid });
}
