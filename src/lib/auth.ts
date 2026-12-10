import { cookies } from "next/headers";
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  buildSession,
  createSessionToken,
  getSessionSecret,
  verifySessionToken,
  type Session,
  type SessionRole,
} from "@/lib/session";

/** Returns the current session from the signed cookie, or null if absent or invalid. */
export async function getSession(now?: number): Promise<Session | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  return verifySessionToken(token, getSessionSecret(), now);
}

/** Starts a session for a persona by setting the signed, HttpOnly cookie. */
export async function startSession(role: SessionRole, recordId: string): Promise<void> {
  const session = buildSession(role, recordId);
  const token = createSessionToken(session, getSessionSecret());
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

/** Clears the session cookie. */
export async function endSession(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete({ name: SESSION_COOKIE_NAME, path: "/" });
}

/** Throws unless the signed-in session matches the given persona role and record id. */
export async function assertPersona(role: SessionRole, recordId: string): Promise<void> {
  const session = await getSession();
  if (!session || session.role !== role || session.recordId !== recordId) {
    throw new Error("Not authorised");
  }
}

