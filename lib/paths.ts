import path from "node:path";
import { mkdir } from "node:fs/promises";

export const DATA_ROOT = path.join(process.cwd(), ".data");
export const UPLOAD_ROOT = path.join(DATA_ROOT, "uploads");
export const OUTPUT_ROOT = path.join(DATA_ROOT, "outputs");
export const DATABASE_PATH = path.join(DATA_ROOT, "abstractly.db");

export function leaseWorkbookPath(batchId: string, jobId: string) {
  return path.join(OUTPUT_ROOT, batchId, `${jobId}.xlsx`);
}

export async function ensureDataDirectories() {
  await Promise.all([
    mkdir(DATA_ROOT, { recursive: true }),
    mkdir(UPLOAD_ROOT, { recursive: true }),
    mkdir(OUTPUT_ROOT, { recursive: true }),
  ]);
}

