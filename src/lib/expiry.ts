import { sweepExpiredOffers } from "@/lib/workflow";

/**
 * Runs the expiry sweep for offers whose claim window has passed. Idempotent:
 * repeated calls only act on listings that are still OFFERED and overdue.
 * Failures are logged without throwing, so a page render is never broken by it.
 */
export async function runExpirySweep(now: Date = new Date()): Promise<number> {
  try {
    const results = await sweepExpiredOffers({ now });
    return results.length;
  } catch (error) {
    console.error("Expiry sweep failed:", error instanceof Error ? error.message : "unknown error");
    return 0;
  }
}
