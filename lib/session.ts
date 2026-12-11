import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { getServerEnv } from "@/lib/env";
import { getBatchByToken } from "@/lib/db";
import { accountOwnerId, getCurrentUser } from "@/lib/auth";

export const BATCH_COOKIE = "abstractly_batch";
export const BROWSER_COOKIE = "abstractly_browser";

function signature(token: string) {
  return createHmac("sha256", getServerEnv().APP_SESSION_SECRET)
    .update(token)
    .digest("base64url");
}

export function signBatchToken(token: string) {
  return `${token}.${signature(token)}`;
}

export function verifyBatchToken(signed: string | undefined, token: string) {
  if (!signed) return false;
  const separator = signed.lastIndexOf(".");
  if (separator < 1) return false;
  const cookieToken = signed.slice(0, separator);
  const cookieSignature = signed.slice(separator + 1);
  if (cookieToken !== token) return false;
  const expected = signature(cookieToken);
  const supplied = Buffer.from(cookieSignature);
  const expectedBytes = Buffer.from(expected);
  return supplied.length === expectedBytes.length && timingSafeEqual(supplied, expectedBytes);
}

function readSignedToken(signed: string | undefined) {
  const token = signed?.slice(0, signed.lastIndexOf("."));
  return token && verifyBatchToken(signed, token) ? token : undefined;
}

export async function getGuestBatchAccess() {
  const store = await cookies();
  const browser = readSignedToken(store.get(BROWSER_COOKIE)?.value);
  const legacy = readSignedToken(store.get(BATCH_COOKIE)?.value);
  return {
    ownerId: browser && /^owner:[a-f0-9-]{36}$/.test(browser) ? browser.slice(6) : undefined,
    legacyToken: legacy && !legacy.startsWith("owner:") ? legacy : undefined,
  };
}

export async function ownsBatch(token: string) {
  const batch = getBatchByToken(token);
  if (!batch) return false;
  const user = await getCurrentUser();
  if (user) return batch.ownerId === accountOwnerId(user.id);
  const { ownerId, legacyToken } = await getGuestBatchAccess();
  return batch.ownerId ? batch.ownerId === ownerId : token === legacyToken;
}

