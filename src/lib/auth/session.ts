import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getServerEnv, isProductionRuntime } from "@/lib/config/env";
import { getDb, type DbUser } from "@/lib/db/database";

const SESSION_COOKIE_NAME = "geovista_session";
const RATE_WINDOW_MS = 60_000;

export function isSessionSigningConfigured(): boolean {
  return Boolean(getServerEnv().authSecret);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(keyHex, "hex");
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

export interface SessionTokenPayload {
  uid: string;
  role: DbUser["role"];
  exp: number;
}

function signedSessionData(encoded: string): string {
  // Keep the production signature separate from legacy development sessions.
  return isProductionRuntime() ? `geovista-session-v2:${encoded}` : encoded;
}

export function signSessionToken(user: Pick<DbUser, "id" | "role">): string {
  const secret = getServerEnv().authSecret;
  if (!secret) throw new Error("Session signing is not configured");
  const payload: SessionTokenPayload = {
    uid: user.id,
    role: user.role,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto
    .createHmac("sha256", secret)
    .update(signedSessionData(encoded))
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined): SessionTokenPayload | null {
  const secret = getServerEnv().authSecret;
  if (!token || token.length > 2048 || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(signedSessionData(encoded))
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as SessionTokenPayload;
    if (typeof decoded.uid !== "string" || !decoded.uid || !Number.isSafeInteger(decoded.exp) || Date.now() >= decoded.exp ||
      !["user", "moderator", "admin"].includes(decoded.role)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export async function getCurrentUser(): Promise<Omit<DbUser, "passwordHash"> | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = verifySessionToken(token);
  if (!session) return null;
  const user = getDb().findUserById(session.uid);
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    createdAt: user.createdAt,
  };
}

export async function setSessionCookie(user: Pick<DbUser, "id" | "role">): Promise<void> {
  const cookieStore = await cookies();
  const token = signSessionToken(user);
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE_NAME);
}

// Sliding-window in-memory rate limiter for API routes
const rateBuckets = new Map<string, number[]>();
let lastRateSweep = 0;
const MAX_RATE_BUCKETS = 10000;

export function checkRateLimit(
  identifier: string,
  maxRequestsPerMinute = 60
): { allowed: boolean; remaining: number; resetInSeconds: number } {
  const now = Date.now();
  const windowStart = now - RATE_WINDOW_MS;
  if (now - lastRateSweep >= RATE_WINDOW_MS) {
    lastRateSweep = now;
    for (const [key, timestamps] of rateBuckets) {
      if ((timestamps.at(-1) ?? 0) <= windowStart) rateBuckets.delete(key);
    }
  }
  if (rateBuckets.size >= MAX_RATE_BUCKETS && !rateBuckets.has(identifier)) {
    return { allowed: false, remaining: 0, resetInSeconds: Math.max(1, Math.ceil((lastRateSweep + RATE_WINDOW_MS - now) / 1000)) };
  }
  const history = (rateBuckets.get(identifier) ?? []).filter((ts) => ts > windowStart);

  if (history.length >= maxRequestsPerMinute) {
    const oldest = history[0] ?? now;
    return {
      allowed: false,
      remaining: 0,
      resetInSeconds: Math.max(1, Math.ceil((oldest + RATE_WINDOW_MS - now) / 1000)),
    };
  }

  history.push(now);
  rateBuckets.set(identifier, history);
  return {
    allowed: true,
    remaining: Math.max(0, maxRequestsPerMinute - history.length),
    resetInSeconds: 60,
  };
}
