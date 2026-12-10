"use server";

import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { endSession, startSession } from "@/lib/auth";
import type { SessionRole } from "@/lib/session";

/**
 * Signs in as a seeded persona. The form value is "CATERER:<id>" or
 * "RECEIVER:<id>". No password is used; this is demo-only sign-in.
 */
export async function loginAction(formData: FormData): Promise<void> {
  const persona = formData.get("persona");
  if (typeof persona !== "string") {
    throw new Error("Invalid persona selection");
  }

  const separator = persona.indexOf(":");
  const prefix = separator === -1 ? "" : persona.slice(0, separator);
  const id = separator === -1 ? "" : persona.slice(separator + 1);
  if ((prefix !== "CATERER" && prefix !== "RECEIVER") || id.trim() === "") {
    throw new Error("Invalid persona selection");
  }
  const role: SessionRole = prefix;

  if (role === "CATERER") {
    const caterer = await prisma.caterer.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!caterer) throw new Error("Persona not found");
  } else {
    const receiver = await prisma.receiver.findUnique({
      where: { id },
      select: { id: true, isActive: true },
    });
    if (!receiver || !receiver.isActive) throw new Error("Persona not found");
  }

  await startSession(role, id);

  // redirect() throws internally, so it must run after the session is set and
  // outside any try/catch.
  redirect(role === "CATERER" ? "/caterer" : `/receiver/${id}`);
}

/** Clears the session and returns to the sign-in page. */
export async function logoutAction(): Promise<void> {
  await endSession();
  redirect("/login?signedOut=1");
}
