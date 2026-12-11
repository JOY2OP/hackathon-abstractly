import { createHash } from "node:crypto";
import Stripe from "stripe";
import { getAppUrl, getServerEnv } from "@/lib/env";
import { GRADUATED_PRICING, LEASE_TIERS, leasePriceLines, type CatalogLeaseRate } from "@/lib/pricing";
import type { BatchRecord } from "@/lib/schema";

let client: Stripe | undefined;

export function getStripe() {
  if (!client) {
    const secretKey = getServerEnv().STRIPE_SECRET_KEY;
    if (!/^(sk|rk)_test_/.test(secretKey)) {
      throw new Error(
        "STRIPE_SECRET_KEY must be a server-side Stripe sandbox key beginning with sk_test_ or rk_test_.",
      );
    }

    client = new Stripe(secretKey, {
      apiVersion: "2026-11-18.endive",
      maxNetworkRetries: 2,
      timeout: 20_000,
    });
  }
  return client;
}

let catalogCache: { rates: CatalogLeaseRate[]; expires: number } | undefined;

export async function getCatalogLeaseRates(): Promise<CatalogLeaseRate[]> {
  if (catalogCache && catalogCache.expires > Date.now()) return catalogCache.rates;

  const { data } = await getStripe().prices.list({
    active: true,
    lookup_keys: LEASE_TIERS.map(({ lookupKey }) => lookupKey),
    limit: LEASE_TIERS.length,
  });
  const rates = LEASE_TIERS.map(({ lookupKey }) => {
    const price = data.find((item) => item.lookup_key === lookupKey);
    if (!price || price.type !== "one_time" || price.billing_scheme !== "per_unit" ||
        price.currency !== "usd" || !price.unit_amount || price.livemode) {
      throw new Error(`Missing or invalid sandbox catalog price for ${lookupKey}.`);
    }
    return { priceId: price.id, unitAmount: price.unit_amount };
  });
  catalogCache = { rates, expires: Date.now() + 30_000 };
  return rates;
}

export async function createStripeCustomer(user: { id: string; email: string }) {
  return getStripe().customers.create({
    email: user.email,
    metadata: { abstractly_user_id: user.id },
  }, { idempotencyKey: `abstractly_customer_${user.id}` });
}

export async function createBatchCheckout(batch: BatchRecord, customerId: string) {
  const appUrl = getAppUrl().replace(/\/$/, "");
  const attempt = batch.checkoutSessionId ?? "initial";
  const suffix = Array.from(createHash("sha256").update(batch.id + attempt).digest().subarray(0, 8))
    .map((byte) => String.fromCharCode(97 + byte % 26)).join("");
  const graduated = batch.pricingVersion === GRADUATED_PRICING;
  const lineItems = graduated
    ? leasePriceLines(batch.fileCount, batch.catalogRates).map((tier) => tier.priceId
      ? { quantity: tier.quantity, price: tier.priceId }
      : {
          quantity: tier.quantity,
          price_data: {
            currency: "usd",
            unit_amount: tier.unitAmount,
            product_data: { name: `Lease abstraction · ${tier.label}` },
          },
        })
    : [{
        quantity: batch.fileCount,
        price_data: {
          currency: "usd",
          unit_amount: batch.unitAmount,
          product_data: { name: "Lease abstraction" },
        },
      }];
  const paymentIntentData = {
    capture_method: "manual" as const,
    description: `${batch.fileCount} commercial lease abstraction${batch.fileCount === 1 ? "" : "s"}`,
    metadata: { batch_id: batch.id },
    statement_descriptor_suffix: "ABSTRACTLY",
  };

  return getStripe().checkout.sessions.create(
    {
      mode: "payment",
      ui_mode: "hosted_page",
      origin_context: "web",
      integration_identifier: `abstractly_micropay_${suffix}`,
      client_reference_id: batch.id,
      metadata: { batch_id: batch.id },
      line_items: lineItems,
      customer: customerId,
      billing_address_collection: "required",
      name_collection: { individual: { enabled: true } },
      customer_update: { name: "auto", address: "auto" },
      saved_payment_method_options: { payment_method_save: "enabled" },
      payment_intent_data: paymentIntentData,
      success_url: `${appUrl}/?batch=${encodeURIComponent(batch.publicToken)}&checkout=success`,
      cancel_url: `${appUrl}/?batch=${encodeURIComponent(batch.publicToken)}&checkout=cancelled`,
      custom_text: {
        submit: {
          message: `This authorizes up to $${(batch.maxAmount / 100).toFixed(2)}. The final charge is based on the number of leases that pass validation.`,
        },
      },
    },
    {
      idempotencyKey: `abstractly_checkout_save_card_${batch.id}_${attempt}`,
    },
  );
}

