import { NextResponse } from "next/server";
import { z } from "zod";
import {
  accountOwnerId, allowAuthAttempt, createSession, createUser, MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH, revokeCurrentSession, saveStripeCustomer, SESSION_COOKIE,
  SESSION_MAX_AGE, verifyCredentials,
} from "@/lib/auth";
import { claimGuestBatches } from "@/lib/db";
import { getAppUrl } from "@/lib/env";
import { BATCH_COOKIE, BROWSER_COOKIE, getGuestBatchAccess } from "@/lib/session";
import { createStripeCustomer } from "@/lib/stripe";

export const runtime = "nodejs";

const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(1).max(MAX_PASSWORD_LENGTH),
});

function go(request: Request, path: string, error?: string) {
  const url = new URL(path, request.url);
  if (error) url.searchParams.set("error", error);
  const response = NextResponse.redirect(url, 303);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  const origin = request.headers.get("origin");
  const requestOrigin = new URL(request.url).origin;
  if (!origin || (origin !== requestOrigin && origin !== new URL(getAppUrl()).origin)) {
    return new NextResponse("Invalid request origin.", { status: 403 });
  }

  if (action === "logout") {
    await revokeCurrentSession();
    const response = go(request, "/login");
    response.cookies.delete(SESSION_COOKIE);
    return response;
  }
  if (action !== "signup" && action !== "login") return new NextResponse(null, { status: 404 });
  const path = `/${action}`;
  if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded") ||
      Number(request.headers.get("content-length") ?? 0) > 4096) {
    return go(request, path, "invalid");
  }
  const body = await request.text();
  if (body.length > 4096) return go(request, path, "invalid");
  const fields = new URLSearchParams(body);
  const parsed = credentialsSchema.safeParse({ email: fields.get("email"), password: fields.get("password") });
  if (!parsed.success) return go(request, path, "invalid");
  const { email, password } = parsed.data;
  if (action === "signup" && password.length < MIN_PASSWORD_LENGTH) return go(request, path, "password");
  if (!allowAuthAttempt(action, email)) return go(request, path, "limited");

  const user = action === "signup" ? await createUser(email, password) : await verifyCredentials(email, password);
  if (!user) return go(request, path, action === "signup" ? "signup" : "credentials");

  if (!user.stripeCustomerId) {
    try {
      const customer = await createStripeCustomer(user);
      saveStripeCustomer(user.id, customer.id);
    } catch {
      console.error("[Abstractly] Stripe customer setup failed", { userId: user.id });
      return go(request, "/login", "stripe");
    }
  }

  const guest = await getGuestBatchAccess();
  claimGuestBatches(accountOwnerId(user.id), guest.ownerId, guest.legacyToken);
  await revokeCurrentSession();
  const response = go(request, "/");
  response.cookies.set(SESSION_COOKIE, createSession(user.id), {
    httpOnly: true,
    sameSite: "lax",
    secure: new URL(getAppUrl()).protocol === "https:" || new URL(request.url).protocol === "https:",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  if (guest.ownerId) response.cookies.delete(BROWSER_COOKIE);
  if (guest.legacyToken) response.cookies.delete(BATCH_COOKIE);
  return response;
}
