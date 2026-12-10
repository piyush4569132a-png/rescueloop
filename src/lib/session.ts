import { createHmac, timingSafeEqual } from "node:crypto";

export type SessionRole = "CATERER" | "RECEIVER";

export interface Session {
  role: SessionRole;
  recordId: string;
  issuedAt: number;
  expiresAt: number;
}

export const SESSION_COOKIE_NAME = "rescueloop_session";
export const SESSION_TTL_SECONDS = 4 * 60 * 60;
export const MIN_SECRET_LENGTH = 32;

/** Reads SESSION_SECRET from the environment. Never logs the value. */
export function getSessionSecret(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const secret = env.SESSION_SECRET;
  if (!secret) {
    throw new Error(
      "SESSION_SECRET is not set. Add it to .env (local) or the hosting environment (production).",
    );
  }
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error("SESSION_SECRET must be at least 32 characters.");
  }
  return secret;
}

/** HMAC-SHA256 over the payload segment, encoded as base64url. */
function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

/** Type guard for a decoded payload: checks shape only, not expiry. */
function isSession(value: unknown): value is Session {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    (v.role === "CATERER" || v.role === "RECEIVER") &&
    typeof v.recordId === "string" &&
    v.recordId.length > 0 &&
    typeof v.issuedAt === "number" &&
    Number.isFinite(v.issuedAt) &&
    typeof v.expiresAt === "number" &&
    Number.isFinite(v.expiresAt)
  );
}

/** Produces `${base64url(json)}.${base64url(hmac)}`. */
export function createSessionToken(session: Session, secret: string): string {
  const payload = Buffer.from(JSON.stringify(session), "utf8").toString("base64url");
  return `${payload}.${sign(payload, secret)}`;
}

/**
 * Returns the session if the token is well formed, correctly signed, unexpired
 * and has a valid shape. Returns null for any bad input and never throws.
 */
export function verifySessionToken(
  token: string,
  secret: string,
  now: number = Date.now(),
): Session | null {
  if (typeof token !== "string") return null;

  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  if (!payload || !signature) return null;

  // Constant-time comparison; timingSafeEqual requires equal-length buffers.
  const expected = Buffer.from(sign(payload, secret), "utf8");
  const actual = Buffer.from(signature, "utf8");
  if (expected.length !== actual.length) return null;
  if (!timingSafeEqual(expected, actual)) return null;

  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!isSession(decoded)) return null;
  if (decoded.expiresAt <= decoded.issuedAt) return null;
  if (now >= decoded.expiresAt) return null;

  return {
    role: decoded.role,
    recordId: decoded.recordId,
    issuedAt: decoded.issuedAt,
    expiresAt: decoded.expiresAt,
  };
}

/** Builds a session that lasts SESSION_TTL_SECONDS from `now`. */
export function buildSession(
  role: SessionRole,
  recordId: string,
  now: number = Date.now(),
): Session {
  if (!recordId) {
    throw new Error("Cannot build a session without a record id.");
  }
  return {
    role,
    recordId,
    issuedAt: now,
    expiresAt: now + SESSION_TTL_SECONDS * 1000,
  };
}
