import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { db } from "@/lib/db";

export const SESSION_COOKIE = "abstractly_session";
export const SESSION_MAX_AGE = 7 * 24 * 60 * 60;
export const MIN_PASSWORD_LENGTH = 15;
export const MAX_PASSWORD_LENGTH = 128;

type User = { id: string; email: string; stripeCustomerId: string | null };
type UserCredentials = User & { passwordHash: string };

const userColumns = "id, email, stripe_customer_id AS stripeCustomerId";
const hashOptions = { N: 32_768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function derivePassword(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, hashOptions, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

export async function createUser(email: string, password: string): Promise<User | null> {
  const salt = randomBytes(16);
  const key = await derivePassword(password, salt);
  const id = randomUUID();
  const result = db.prepare(`
    INSERT INTO auth_users (id, email, password_hash) VALUES (?, ?, ?)
    ON CONFLICT(email) DO NOTHING
  `).run(id, email, `${salt.toString("hex")}:${key.toString("hex")}`);
  return result.changes ? { id, email, stripeCustomerId: null } : null;
}

export async function verifyCredentials(email: string, password: string): Promise<User | null> {
  const user = db.prepare(`
    SELECT ${userColumns}, password_hash AS passwordHash FROM auth_users WHERE email = ?
  `).get(email) as UserCredentials | undefined;
  const [salt, expected] = user?.passwordHash.split(":") ?? ["0".repeat(32), "0".repeat(128)];
  const key = await derivePassword(password, Buffer.from(salt, "hex"));
  const savedKey = Buffer.from(expected, "hex");
  const matches = key.length === savedKey.length && timingSafeEqual(key, savedKey);
  return user && matches ? { id: user.id, email: user.email, stripeCustomerId: user.stripeCustomerId } : null;
}

export function saveStripeCustomer(id: string, customerId: string) {
  db.prepare(`
    UPDATE auth_users SET stripe_customer_id = ? WHERE id = ? AND stripe_customer_id IS NULL
  `).run(customerId, id);
}

export function accountOwnerId(userId: string) {
  return `account:${userId}`;
}

export async function getCurrentUser(): Promise<User | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const user = db.prepare(`
    SELECT ${userColumns} FROM auth_users
    WHERE id = (SELECT user_id FROM auth_sessions WHERE token_hash = ? AND expires_at > ?)
  `).get(sha256(token), Date.now()) as User | undefined;
  return user ?? null;
}

export function createSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  db.prepare("DELETE FROM auth_sessions WHERE expires_at <= ?").run(now);
  db.prepare("INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .run(sha256(token), userId, now + SESSION_MAX_AGE * 1_000);
  return token;
}

export async function revokeCurrentSession() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (token) db.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").run(sha256(token));
}

export function allowAuthAttempt(action: "signup" | "login", email: string) {
  const now = Date.now();
  const expires = now + 15 * 60 * 1_000;
  const consume = db.prepare(`
    INSERT INTO auth_limits (key, attempts, expires_at) VALUES (?, 1, ?)
    ON CONFLICT(key) DO UPDATE SET attempts = auth_limits.attempts + 1
    WHERE auth_limits.attempts < ?
  `);
  return db.transaction(() => {
    db.prepare("DELETE FROM auth_limits WHERE expires_at <= ?").run(now);
    const allowed = consume.run(`${action}:${sha256(email)}`, expires, 10).changes > 0;
    return allowed && (action !== "signup" || consume.run("signup", expires, 40).changes > 0);
  }).immediate();
}
