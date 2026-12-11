import type Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPaidBatchInvoice } from "@/lib/invoicing";
import { GRADUATED_PRICING } from "@/lib/pricing";
import type { BatchRecord } from "@/lib/schema";

const mocks = vi.hoisted(() => ({
  getBatchById: vi.fn(),
  saveInvoice: vi.fn(),
  invoices: {
    create: vi.fn(),
    retrieve: vi.fn(),
    finalizeInvoice: vi.fn(),
    attachPayment: vi.fn(),
    update: vi.fn(),
    pay: vi.fn(),
  },
  invoiceItems: { create: vi.fn() },
  charges: { retrieve: vi.fn() },
  checkout: { sessions: { retrieve: vi.fn() } },
  customers: { update: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ getBatchById: mocks.getBatchById, saveInvoice: mocks.saveInvoice }));
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({
    invoices: mocks.invoices, invoiceItems: mocks.invoiceItems, charges: mocks.charges,
    checkout: mocks.checkout, customers: mocks.customers,
  }),
}));

const payment = {
  id: "pi_example",
  customer: "cus_example",
  status: "succeeded",
  currency: "usd",
  amount: 2000,
  amount_received: 2000,
  latest_charge: "ch_example",
} as Stripe.PaymentIntent;

function batch(): BatchRecord {
  return {
    id: "batch_example",
    publicToken: "public_example",
    ownerId: "browser_example",
    pricingVersion: GRADUATED_PRICING,
    invoiceId: null,
    invoiceUrl: null,
    status: "COMPLETE",
    fileCount: 4,
    successCount: 3,
    unitAmount: 1000,
    maxAmount: 2100,
    captureAmount: 2000,
    checkoutSessionId: null,
    checkoutUrl: null,
    paymentIntentId: payment.id,
    outputPath: null,
    error: null,
    createdAt: "",
    updatedAt: "",
    expiresAt: "",
  };
}

const draft = {
  id: "in_example", status: "draft", lines: { data: [] }, currency: "usd",
  customer: "cus_example", metadata: { batch_id: "batch_example" },
};
const openInvoice = { ...draft, status: "open", total: 2000, amount_paid: 0, amount_remaining: 2000 };
const capturedCharge = {
  id: "ch_example", captured: true, status: "succeeded", currency: "usd",
  payment_intent: payment.id, amount_captured: 2000, amount_refunded: 0, disputed: false,
};

describe("paid batch invoices", () => {
  beforeEach(() => vi.resetAllMocks());

  it("attaches the captured payment and reuses the saved paid invoice", async () => {
    const stored = batch();
    const url = "https://invoice.stripe.com/example";
    mocks.getBatchById.mockImplementation(() => ({ ...stored }));
    mocks.saveInvoice.mockImplementation((_batchId, invoiceId, paidUrl) => {
      stored.invoiceId = invoiceId;
      if (paidUrl) stored.invoiceUrl = paidUrl;
    });
    mocks.invoices.create.mockResolvedValue(draft);
    mocks.invoices.retrieve.mockResolvedValue({ id: "in_example", status: "draft", total: 2000 });
    mocks.invoices.finalizeInvoice.mockResolvedValue(openInvoice);
    mocks.invoices.attachPayment.mockResolvedValue({
      id: "in_example", status: "paid", amount_paid: 2000, hosted_invoice_url: url,
    });

    await createPaidBatchInvoice(stored, payment);
    await createPaidBatchInvoice(stored, payment);

    expect(mocks.invoices.create).toHaveBeenCalledTimes(1);
    expect(mocks.invoices.create.mock.calls[0][0]).toMatchObject({ auto_advance: false });
    expect(mocks.invoiceItems.create.mock.calls.map(([line]) => line.quantity)).toEqual([1, 2]);
    expect(mocks.invoices.attachPayment).toHaveBeenCalledExactlyOnceWith(
      "in_example", { payment_intent: payment.id }, { idempotencyKey: "abstractly_invoice_batch_example_attach" },
    );
    expect(stored.invoiceUrl).toBe(url);
    expect(mocks.invoices.pay).not.toHaveBeenCalled();
  });

  it("settles the existing invoice with a confirmed partial capture without charging", async () => {
    const stored = { ...batch(), invoiceId: openInvoice.id };
    const url = "https://invoice.stripe.com/example";
    mocks.getBatchById.mockReturnValue(stored);
    mocks.invoices.retrieve.mockResolvedValue(openInvoice);
    mocks.charges.retrieve.mockResolvedValue(capturedCharge);
    mocks.invoices.pay.mockResolvedValue({ ...openInvoice, status: "paid", amount_paid: 2000, hosted_invoice_url: url });

    await createPaidBatchInvoice(stored, { ...payment, amount: 2100 });

    expect(mocks.invoices.create).not.toHaveBeenCalled();
    expect(mocks.invoices.attachPayment).not.toHaveBeenCalled();
    expect(mocks.invoices.update).toHaveBeenCalledExactlyOnceWith(openInvoice.id, {
      metadata: {
        abstractly_settlement: "checkout_partial_capture",
        payment_intent_id: payment.id,
        charge_id: capturedCharge.id,
      },
    }, { idempotencyKey: "abstractly_invoice_batch_example_checkout_reference" });
    expect(mocks.invoices.pay).toHaveBeenCalledExactlyOnceWith(
      openInvoice.id, { paid_out_of_band: true }, { idempotencyKey: "abstractly_invoice_batch_example_record_existing_payment" },
    );
    expect(mocks.saveInvoice).toHaveBeenLastCalledWith(stored.id, openInvoice.id, url);
  });

  it("does not mark the invoice paid if the partial capture was refunded", async () => {
    const stored = { ...batch(), invoiceId: openInvoice.id };
    mocks.getBatchById.mockReturnValue(stored);
    mocks.invoices.retrieve.mockResolvedValue(openInvoice);
    mocks.charges.retrieve.mockResolvedValue({ ...capturedCharge, amount_refunded: 500 });

    await expect(createPaidBatchInvoice(stored, { ...payment, amount: 2100 })).rejects.toThrow("could not be verified");
    expect(mocks.invoices.pay).not.toHaveBeenCalled();
  });

  it("recovers missing India invoice details from the matching Checkout before finalizing", async () => {
    const stored = { ...batch(), invoiceId: draft.id, checkoutSessionId: "cs_example" };
    const address = { line1: "1 Example Street", city: "Mumbai", country: "IN", postal_code: "400001" };
    const indiaDraft = { ...draft, account_country: "IN", total: 2000, customer_name: null, customer_address: null };
    mocks.getBatchById.mockReturnValue(stored);
    mocks.invoices.retrieve.mockResolvedValue(indiaDraft);
    mocks.checkout.sessions.retrieve.mockResolvedValue({
      payment_intent: payment.id, customer: payment.customer,
      customer_details: { name: "Example Buyer", address },
    });
    mocks.invoices.finalizeInvoice.mockResolvedValue(openInvoice);
    mocks.invoices.attachPayment.mockResolvedValue({
      ...openInvoice, status: "paid", amount_paid: 2000, hosted_invoice_url: "https://invoice.stripe.com/example",
    });

    await createPaidBatchInvoice(stored, payment);

    expect(mocks.customers.update).toHaveBeenCalledWith(
      payment.customer, { name: "Example Buyer", address },
      { idempotencyKey: "abstractly_invoice_batch_example_billing_details" },
    );
    expect(mocks.customers.update.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.invoices.finalizeInvoice.mock.invocationCallOrder[0],
    );
  });

  it("refuses to copy billing details from a Checkout for a different payment", async () => {
    const stored = { ...batch(), invoiceId: draft.id, checkoutSessionId: "cs_other" };
    mocks.getBatchById.mockReturnValue(stored);
    mocks.invoices.retrieve.mockResolvedValue({ ...draft, account_country: "IN", total: 2000 });
    mocks.checkout.sessions.retrieve.mockResolvedValue({ payment_intent: "pi_other", customer: payment.customer });

    await expect(createPaidBatchInvoice(stored, payment)).rejects.toThrow("do not match");
    expect(mocks.customers.update).not.toHaveBeenCalled();
    expect(mocks.invoices.finalizeInvoice).not.toHaveBeenCalled();
  });

  it("leaves the invoice in draft when its amount disagrees with the capture", async () => {
    const stored = batch();
    mocks.getBatchById.mockReturnValue(stored);
    mocks.invoices.create.mockResolvedValue(draft);
    mocks.invoices.retrieve.mockResolvedValue({ id: "in_example", status: "draft", total: 2100 });

    await expect(createPaidBatchInvoice(stored, payment)).rejects.toThrow("Draft invoice total");
    expect(mocks.invoices.finalizeInvoice).not.toHaveBeenCalled();
    expect(mocks.invoices.attachPayment).not.toHaveBeenCalled();
  });
});
