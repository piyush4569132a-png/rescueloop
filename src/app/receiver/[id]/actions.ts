"use server";

import { revalidatePath } from "next/cache";
import { claimListing, collectListing, deliverListing } from "@/lib/claims";
import { declineOffer } from "@/lib/workflow";
import { assertPersona } from "@/lib/auth";

/** Reads a required, non-empty string field from the submitted form. */
function requireField(formData: FormData, name: string): string {
  const value = formData.get(name);
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`Missing or empty form field: ${name}`);
  }
  return value;
}

/**
 * Receiver accepts the current offer. Errors from claimListing (for example a
 * closed claim window) propagate to the caller.
 */
export async function acceptOffer(formData: FormData): Promise<void> {
  const listingId = requireField(formData, "listingId");
  const receiverId = requireField(formData, "receiverId");
  await assertPersona("RECEIVER", receiverId);

  await claimListing({ listingId, receiverId });

  revalidatePath(`/receiver/${receiverId}`);
}

/**
 * Receiver declines the current offer; the workflow moves the donation on to the
 * next eligible receiver. Errors propagate to the caller.
 */
export async function declineOfferAction(formData: FormData): Promise<void> {
  const listingId = requireField(formData, "listingId");
  const receiverId = requireField(formData, "receiverId");
  await assertPersona("RECEIVER", receiverId);

  const runId = requireField(formData, "runId");

  await declineOffer({ listingId, receiverId, runId });

  revalidatePath(`/receiver/${receiverId}`);
}

/**
 * Receiver confirms collection of a donation claimed by them. Errors from
 * collectListing (for example an invalid state) propagate to the caller.
 */
export async function collectAction(formData: FormData): Promise<void> {
  const listingId = requireField(formData, "listingId");
  const receiverId = requireField(formData, "receiverId");
  await assertPersona("RECEIVER", receiverId);

  await collectListing({ listingId, receiverId });

  revalidatePath(`/receiver/${receiverId}`);
}

/**
 * Receiver confirms delivery of a donation they have collected. Errors from
 * deliverListing (for example an invalid state) propagate to the caller.
 */
export async function deliverAction(formData: FormData): Promise<void> {
  const listingId = requireField(formData, "listingId");
  const receiverId = requireField(formData, "receiverId");
  await assertPersona("RECEIVER", receiverId);

  await deliverListing({ listingId, receiverId });

  revalidatePath(`/receiver/${receiverId}`);
}
