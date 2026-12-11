import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DATABASE_PATH } from "@/lib/paths";
import type {
  BatchRecord,
  BatchStatus,
  LeaseAbstract,
  LeaseJobRecord,
  ValidationReport,
} from "@/lib/schema";

type BatchRow = {
  id: string;
  public_token: string;
  owner_id: string | null;
  pricing_version: string | null;
  catalog_rates_json: string | null;
  invoice_id: string | null;
  invoice_url: string | null;
  status: BatchStatus;
  file_count: number;
  success_count: number;
  unit_amount: number;
  max_amount: number;
  capture_amount: number;
  checkout_session_id: string | null;
  checkout_url: string | null;
  payment_intent_id: string | null;
  output_path: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string;
};

type JobRow = {
  id: string;
  batch_id: string;
  filename: string;
  stored_path: string;
  status: LeaseJobRecord["status"];
  success: number;
  failure_reason: string | null;
  page_count: number | null;
  extracted_json: string | null;
  validation_json: string | null;
};

const globalForDb = globalThis as unknown as { abstractlyDb?: Database.Database };

function createDatabase() {
  mkdirSync(dirname(DATABASE_PATH), { recursive: true });
  const database = new Database(DATABASE_PATH);
  database.pragma("journal_mode = WAL");
  database.pragma("foreign_keys = ON");
  database.exec(`
    CREATE TABLE IF NOT EXISTS batches (
      id TEXT PRIMARY KEY,
      public_token TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL,
      file_count INTEGER NOT NULL,
      success_count INTEGER NOT NULL DEFAULT 0,
      unit_amount INTEGER NOT NULL,
      max_amount INTEGER NOT NULL,
      capture_amount INTEGER NOT NULL DEFAULT 0,
      checkout_session_id TEXT UNIQUE,
      checkout_url TEXT,
      payment_intent_id TEXT UNIQUE,
      output_path TEXT,
      error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lease_jobs (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      stored_path TEXT NOT NULL,
      status TEXT NOT NULL,
      success INTEGER NOT NULL DEFAULT 0,
      failure_reason TEXT,
      page_count INTEGER,
      extracted_json TEXT,
      validation_json TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_lease_jobs_batch ON lease_jobs(batch_id);

    CREATE TABLE IF NOT EXISTS stripe_events (
      event_id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      started_at TEXT NOT NULL,
      processed_at TEXT
    );
  `);
  return database;
}

function migrateBatchColumns(database: Database.Database) {
  const migrate = database.transaction(() => {
    const columns = database.pragma("table_info(batches)") as { name: string }[];
    for (const column of ["owner_id", "pricing_version", "catalog_rates_json", "invoice_id", "invoice_url"]) {
      if (!columns.some(({ name }) => name === column)) {
        database.exec(`ALTER TABLE batches ADD COLUMN ${column} TEXT`);
      }
    }
    database.exec("CREATE INDEX IF NOT EXISTS idx_batches_owner ON batches(owner_id)");
  });
  migrate.immediate();
}

export const db = globalForDb.abstractlyDb ?? createDatabase();
migrateBatchColumns(db);
db.exec(`
  CREATE TABLE IF NOT EXISTS auth_users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    stripe_customer_id TEXT UNIQUE
  );
  CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS auth_limits (
    key TEXT PRIMARY KEY,
    attempts INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
`);
if (process.env.NODE_ENV !== "production") globalForDb.abstractlyDb = db;

function toBatch(row: BatchRow | undefined): BatchRecord | null {
  if (!row) return null;
  return {
    id: row.id,
    publicToken: row.public_token,
    ownerId: row.owner_id,
    pricingVersion: row.pricing_version,
    catalogRates: row.catalog_rates_json ? JSON.parse(row.catalog_rates_json) : null,
    invoiceId: row.invoice_id,
    invoiceUrl: row.invoice_url,
    status: row.status,
    fileCount: row.file_count,
    successCount: row.success_count,
    unitAmount: row.unit_amount,
    maxAmount: row.max_amount,
    captureAmount: row.capture_amount,
    checkoutSessionId: row.checkout_session_id,
    checkoutUrl: row.checkout_url,
    paymentIntentId: row.payment_intent_id,
    outputPath: row.output_path,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at,
  };
}

function toJob(row: JobRow): LeaseJobRecord {
  return {
    id: row.id,
    batchId: row.batch_id,
    filename: row.filename,
    storedPath: row.stored_path,
    status: row.status,
    success: row.success === 1,
    failureReason: row.failure_reason,
    pageCount: row.page_count,
    extracted: row.extracted_json
      ? (JSON.parse(row.extracted_json) as LeaseAbstract)
      : null,
    validation: row.validation_json
      ? (JSON.parse(row.validation_json) as ValidationReport)
      : null,
  };
}

export function insertBatch(
  batch: BatchRecord,
  jobs: Array<Pick<LeaseJobRecord, "id" | "batchId" | "filename" | "storedPath">>,
) {
  const insertBatchStatement = db.prepare(`
    INSERT INTO batches (
      id, public_token, status, file_count, success_count, unit_amount,
      max_amount, capture_amount, created_at, updated_at, expires_at, owner_id, pricing_version,
      catalog_rates_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertJobStatement = db.prepare(`
    INSERT INTO lease_jobs (id, batch_id, filename, stored_path, status)
    VALUES (?, ?, ?, ?, 'QUEUED')
  `);
  db.transaction(() => {
    insertBatchStatement.run(
      batch.id,
      batch.publicToken,
      batch.status,
      batch.fileCount,
      batch.successCount,
      batch.unitAmount,
      batch.maxAmount,
      batch.captureAmount,
      batch.createdAt,
      batch.updatedAt,
      batch.expiresAt,
      batch.ownerId,
      batch.pricingVersion,
      batch.catalogRates ? JSON.stringify(batch.catalogRates) : null,
    );
    for (const job of jobs) {
      insertJobStatement.run(job.id, job.batchId, job.filename, job.storedPath);
    }
  })();
}

export function getBatchByToken(token: string) {
  return toBatch(
    db.prepare("SELECT * FROM batches WHERE public_token = ?").get(token) as
      | BatchRow
      | undefined,
  );
}

export function getBatchById(id: string) {
  return toBatch(
    db.prepare("SELECT * FROM batches WHERE id = ?").get(id) as BatchRow | undefined,
  );
}

export function listOwnedBatches(ownerId: string | undefined, legacyToken: string | undefined) {
  if (!ownerId && !legacyToken) return [];
  const rows = db.prepare(`
    SELECT batches.*,
      (SELECT COUNT(*) FROM lease_jobs WHERE batch_id = batches.id AND status = 'SUCCEEDED') AS passed,
      (SELECT COUNT(*) FROM lease_jobs WHERE batch_id = batches.id AND status = 'FAILED') AS failed
    FROM batches
    WHERE owner_id = ? OR (owner_id IS NULL AND public_token = ?)
    ORDER BY created_at DESC
  `).all(ownerId ?? null, legacyToken ?? null) as Array<BatchRow & { passed: number; failed: number }>;
  return rows.map((row) => ({ ...toBatch(row)!, passed: row.passed, failed: row.failed }));
}

export function claimGuestBatches(accountOwnerId: string, ownerId?: string, legacyToken?: string) {
  if (!ownerId && !legacyToken) return;
  db.prepare(`
    UPDATE batches SET owner_id = ?
    WHERE owner_id = ? OR (owner_id IS NULL AND public_token = ?)
  `).run(accountOwnerId, ownerId ?? null, legacyToken ?? null);
}

export function saveInvoice(batchId: string, invoiceId: string, paidUrl?: string) {
  db.prepare(`
    UPDATE batches SET invoice_id = ?, invoice_url = COALESCE(?, invoice_url)
    WHERE id = ? AND (invoice_id IS NULL OR invoice_id = ?)
  `).run(invoiceId, paidUrl ?? null, batchId, invoiceId);
}

export function getBatchByPaymentIntent(id: string) {
  return toBatch(
    db.prepare("SELECT * FROM batches WHERE payment_intent_id = ?").get(id) as
      | BatchRow
      | undefined,
  );
}

export function getJobsForBatch(batchId: string) {
  return (
    db.prepare("SELECT * FROM lease_jobs WHERE batch_id = ? ORDER BY rowid").all(batchId) as JobRow[]
  ).map(toJob);
}

export function getJobForBatch(batchId: string, jobId: string) {
  const row = db.prepare("SELECT * FROM lease_jobs WHERE batch_id = ? AND id = ?")
    .get(batchId, jobId) as JobRow | undefined;
  return row ? toJob(row) : null;
}

export function setCheckoutSession(
  batchId: string,
  sessionId: string,
  checkoutUrl: string,
) {
  db.prepare(`
    UPDATE batches
    SET status = 'CHECKOUT_OPEN', checkout_session_id = ?, checkout_url = ?, updated_at = ?
    WHERE id = ? AND status IN ('UPLOADED', 'CHECKOUT_EXPIRED', 'PAYMENT_FAILED')
  `).run(sessionId, checkoutUrl, new Date().toISOString(), batchId);
}

export function attachPaymentIntent(batchId: string, paymentIntentId: string) {
  db.prepare(`
    UPDATE batches SET payment_intent_id = ?, updated_at = ? WHERE id = ?
  `).run(paymentIntentId, new Date().toISOString(), batchId);
}

export function setBatchStatus(
  batchId: string,
  status: BatchStatus,
  error: string | null = null,
) {
  db.prepare(`
    UPDATE batches SET status = ?, error = ?, updated_at = ? WHERE id = ?
  `).run(status, error, new Date().toISOString(), batchId);
}

export function markAuthorized(batchId: string, paymentIntentId: string) {
  db.prepare(`
    UPDATE batches
    SET status = 'AUTHORIZED', payment_intent_id = ?, error = NULL, updated_at = ?
    WHERE id = ? AND status IN ('CHECKOUT_OPEN', 'AUTHORIZED')
  `).run(paymentIntentId, new Date().toISOString(), batchId);
}

export function claimBatchForProcessing(batchId: string) {
  const result = db.prepare(`
    UPDATE batches SET status = 'PROCESSING', updated_at = ?
    WHERE id = ? AND status = 'AUTHORIZED'
  `).run(new Date().toISOString(), batchId);
  return result.changes === 1;
}

export function markJobProcessing(jobId: string) {
  db.prepare("UPDATE lease_jobs SET status = 'PROCESSING' WHERE id = ?").run(jobId);
}

export function completeJob(
  jobId: string,
  result: {
    success: boolean;
    failureReason: string | null;
    pageCount: number | null;
    extracted: LeaseAbstract | null;
    validation: ValidationReport | null;
  },
) {
  db.prepare(`
    UPDATE lease_jobs
    SET status = ?, success = ?, failure_reason = ?, page_count = ?,
        extracted_json = ?, validation_json = ?
    WHERE id = ?
  `).run(
    result.success ? "SUCCEEDED" : "FAILED",
    result.success ? 1 : 0,
    result.failureReason,
    result.pageCount,
    result.extracted ? JSON.stringify(result.extracted) : null,
    result.validation ? JSON.stringify(result.validation) : null,
    jobId,
  );
}

export function setBatchTotals(
  batchId: string,
  successCount: number,
  captureAmount: number,
) {
  db.prepare(`
    UPDATE batches
    SET success_count = ?, capture_amount = ?, updated_at = ?
    WHERE id = ?
  `).run(successCount, captureAmount, new Date().toISOString(), batchId);
}

export function beginStripeEvent(eventId: string, eventType: string) {
  const result = db.prepare(`
    INSERT OR IGNORE INTO stripe_events (event_id, event_type, started_at)
    VALUES (?, ?, ?)
  `).run(eventId, eventType, new Date().toISOString());
  return result.changes === 1;
}

export function completeStripeEvent(eventId: string) {
  db.prepare("UPDATE stripe_events SET processed_at = ? WHERE event_id = ?").run(
    new Date().toISOString(),
    eventId,
  );
}

export function releaseStripeEvent(eventId: string) {
  db.prepare("DELETE FROM stripe_events WHERE event_id = ? AND processed_at IS NULL").run(
    eventId,
  );
}

