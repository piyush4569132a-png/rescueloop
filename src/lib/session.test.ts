import { describe, it, expect } from "vitest";
import { createHmac } from "node:crypto";
import {
  SESSION_TTL_SECONDS,
  buildSession,
  createSessionToken,
  getSessionSecret,
  verifySessionToken,
  type Session,
} from "./session";

// Test fixture only, not a real secret.
const SECRET = "test-secret-0123456789abcdef0123456789";
const T = 1_700_000_000_000;

/** Signs an arbitrary payload object the same way the module does. */
function signRaw(payloadObject: unknown, secret: string): string {
  const payload = Buffer.from(JSON.stringify(payloadObject), "utf8").toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

describe("session tokens", () => {
  it("round-trips a session", () => {
    const session = buildSession("CATERER", "cat-1", T);
    const token = createSessionToken(session, SECRET);
    expect(verifySessionToken(token, SECRET, T)).toEqual(session);
  });

  it("rejects a tampered payload that keeps the old signature", () => {
    const session = buildSession("CATERER", "cat-1", T);
    const token = createSessionToken(session, SECRET);
    const [, signature] = token.split(".");
    const forged = Buffer.from(
      JSON.stringify({ ...session, recordId: "cat-2" }),
      "utf8",
    ).toString("base64url");
    expect(verifySessionToken(`${forged}.${signature}`, SECRET, T)).toBeNull();
  });

  it("rejects a token verified with the wrong secret", () => {
    const token = createSessionToken(buildSession("RECEIVER", "rec-1", T), SECRET);
    expect(
      verifySessionToken(token, "another-secret-abcdef0123456789abcdef", T),
    ).toBeNull();
  });

  it("rejects a token with a tampered signature", () => {
    const token = createSessionToken(buildSession("RECEIVER", "rec-1", T), SECRET);
    const [payload, signature] = token.split(".");
    const flipped = signature[0] === "A" ? "B" + signature.slice(1) : "A" + signature.slice(1);
    expect(verifySessionToken(`${payload}.${flipped}`, SECRET, T)).toBeNull();
  });

  it("rejects malformed input without throwing", () => {
    for (const bad of ["", "abc", "a.b.c", "..", "."]) {
      expect(() => verifySessionToken(bad, SECRET, T)).not.toThrow();
      expect(verifySessionToken(bad, SECRET, T)).toBeNull();
    }
  });

  it("treats expiresAt as exclusive", () => {
    const session: Session = buildSession("CATERER", "cat-1", T);
    const token = createSessionToken(session, SECRET);
    expect(verifySessionToken(token, SECRET, session.expiresAt)).toBeNull();
    expect(verifySessionToken(token, SECRET, session.expiresAt - 1)).toEqual(session);
  });

  it("rejects a validly signed token with an unknown role", () => {
    const token = signRaw(
      { role: "ADMIN", recordId: "x", issuedAt: T, expiresAt: T + SESSION_TTL_SECONDS * 1000 },
      SECRET,
    );
    expect(verifySessionToken(token, SECRET, T)).toBeNull();
  });

  it("produces a different token for a different recordId", () => {
    const a = createSessionToken(buildSession("CATERER", "cat-1", T), SECRET);
    const b = createSessionToken(buildSession("CATERER", "cat-2", T), SECRET);
    expect(a.split(".")[1]).not.toBe(b.split(".")[1]);
  });
});

describe("getSessionSecret", () => {
  it("throws when SESSION_SECRET is missing", () => {
    expect(() => getSessionSecret({})).toThrow(/SESSION_SECRET is not set/);
  });

  it("throws when SESSION_SECRET is shorter than 32 characters", () => {
    expect(() => getSessionSecret({ SESSION_SECRET: "short" })).toThrow(/at least 32/);
  });

  it("returns a secret of 32 characters or more", () => {
    const value = "x".repeat(32);
    expect(getSessionSecret({ SESSION_SECRET: value })).toBe(value);
  });
});
