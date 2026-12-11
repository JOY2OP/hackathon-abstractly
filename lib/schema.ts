import { z } from "zod";
import type { CatalogLeaseRate } from "@/lib/pricing";

export const fieldStatusSchema = z.enum([
  "extracted",
  "conditional",
  "review_required",
  "couldnt_find",
]);

export const leaseDatumSchema = z.object({
  value: z.string(),
  status: fieldStatusSchema,
  page: z.number().int().positive().nullable(),
  clause: z.string(),
  evidence: z.string(),
  notes: z.string(),
});

export const rentEntrySchema = z.object({
  periodStart: z.string(),
  periodEnd: z.string(),
  annualBaseRent: z.string(),
  monthlyInstallment: z.string(),
  ratePerArea: z.string(),
  page: z.number().int().positive().nullable(),
  clause: z.string(),
  evidence: z.string(),
  notes: z.string(),
});

export const criticalDateSchema = z.object({
  event: z.string(),
  deadlineOrWindow: z.string(),
  triggerOrRule: z.string(),
  status: fieldStatusSchema,
  page: z.number().int().positive().nullable(),
  clause: z.string(),
  evidence: z.string(),
  actionNote: z.string(),
});

export const leaseAbstractSchema = z.object({
  isCommercialLease: z.boolean(),
  documentTitle: z.string(),
  landlord: leaseDatumSchema,
  tenant: leaseDatumSchema,
  propertyAddress: leaseDatumSchema,
  premises: leaseDatumSchema,
  rentableArea: leaseDatumSchema,
  permittedUse: leaseDatumSchema,
  commencementDate: leaseDatumSchema,
  expirationDate: leaseDatumSchema,
  baseRent: leaseDatumSchema,
  renewalOption: leaseDatumSchema,
  operatingExpenses: leaseDatumSchema,
  securityDeposit: leaseDatumSchema,
  rentSchedule: z.array(rentEntrySchema),
  criticalDates: z.array(criticalDateSchema),
  scopeNote: z.string(),
});

export type LeaseAbstract = z.infer<typeof leaseAbstractSchema>;
export type LeaseDatum = z.infer<typeof leaseDatumSchema>;
export type FieldStatus = z.infer<typeof fieldStatusSchema>;

export const batchStatusSchema = z.enum([
  "UPLOADED",
  "CHECKOUT_OPEN",
  "AUTHORIZED",
  "PROCESSING",
  "CAPTURING",
  "COMPLETE",
  "CHECKOUT_EXPIRED",
  "PAYMENT_FAILED",
  "NOT_CHARGED",
  "AUTH_EXPIRED",
]);

export type BatchStatus = z.infer<typeof batchStatusSchema>;
export type JobStatus = "QUEUED" | "PROCESSING" | "SUCCEEDED" | "FAILED";

export interface BatchRecord {
  id: string;
  publicToken: string;
  ownerId: string | null;
  pricingVersion: string | null;
  catalogRates?: CatalogLeaseRate[] | null;
  invoiceId: string | null;
  invoiceUrl: string | null;
  status: BatchStatus;
  fileCount: number;
  successCount: number;
  unitAmount: number;
  maxAmount: number;
  captureAmount: number;
  checkoutSessionId: string | null;
  checkoutUrl: string | null;
  paymentIntentId: string | null;
  outputPath: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}

export interface LeaseJobRecord {
  id: string;
  batchId: string;
  filename: string;
  storedPath: string;
  status: JobStatus;
  success: boolean;
  failureReason: string | null;
  pageCount: number | null;
  extracted: LeaseAbstract | null;
  validation: ValidationReport | null;
}

export interface ValidationReport {
  passed: boolean;
  isCommercialLease: boolean;
  populatedPrimaryFields: number;
  requiredPrimaryFields: number;
  missingMandatoryFields: string[];
  invalidCitations: string[];
  reasons: string[];
}

