"use server";

import { redirect } from "next/navigation";
import { postDonation, type StorageRequirement } from "../../lib/workflow";
import { assertPersona } from "@/lib/auth";

const STORAGE_OPTIONS: readonly StorageRequirement[] = ["AMBIENT", "CHILLED", "FROZEN"];

/** Reads a string field from the submitted form, returning the fallback when absent. */
function readString(formData: FormData, name: string, fallback = ""): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : fallback;
}

/** Reads a required, non-empty string field from the submitted form. */
function requireField(formData: FormData, name: string): string {
  const value = readString(formData, name);
  if (value.trim() === "") {
    throw new Error(`Missing or empty form field: ${name}`);
  }
  return value;
}

function isStorageRequirement(value: string): value is StorageRequirement {
  return (STORAGE_OPTIONS as readonly string[]).includes(value);
}

/**
 * Caterer posts a surplus donation. Matching runs and the donation is offered to
 * the top eligible receiver. Errors on invalid input or from the workflow propagate.
 */
export async function postDonationAction(formData: FormData): Promise<void> {
  const catererId = requireField(formData, "catererId");
  await assertPersona("CATERER", catererId);
  const foodType = requireField(formData, "foodType");
  const storageRaw = requireField(formData, "storageRequirement");

  const quantityKg = Number(requireField(formData, "quantityKg"));
  if (!Number.isFinite(quantityKg) || quantityKg <= 0) {
    throw new Error("quantityKg must be a number greater than 0");
  }

  const minutesUntilPickup = Number(requireField(formData, "minutesUntilPickup"));
  if (!Number.isInteger(minutesUntilPickup) || minutesUntilPickup <= 0) {
    throw new Error("minutesUntilPickup must be a whole number greater than 0");
  }

  if (!isStorageRequirement(storageRaw)) {
    throw new Error("storageRequirement must be AMBIENT, CHILLED or FROZEN");
  }

  const allergens = readString(formData, "allergens").trim();

  const claimWindowRaw = readString(formData, "claimWindowMinutes", "30").trim();
  const claimWindowMinutes = Number(claimWindowRaw === "" ? "30" : claimWindowRaw);
  if (!Number.isInteger(claimWindowMinutes) || claimWindowMinutes <= 0) {
    throw new Error("claimWindowMinutes must be a whole number greater than 0");
  }

  const descriptionRaw = readString(formData, "description").trim();
  const description = descriptionRaw === "" ? undefined : descriptionRaw;

  const now = new Date();
  const pickupByAt = new Date(now.getTime() + minutesUntilPickup * 60000);

  const { listingId } = await postDonation({
    catererId,
    foodType,
    quantityKg,
    pickupByAt,
    storageRequirement: storageRaw,
    allergens,
    claimWindowMinutes,
    description,
    now,
  });

  // Called outside any try/catch: redirect() works by throwing.
  redirect(`/caterer?posted=${listingId}`);
}
