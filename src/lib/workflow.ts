import { randomUUID } from "crypto";
import { prisma } from "./db";
import { offerListing, releaseClaim, expireClaim } from "./claims";
import {
  rankReceivers,
  type DonationInput,
  type ReceiverInput,
} from "./matching";

const DEFAULT_CLAIM_WINDOW_MINUTES = 30;
/** Claim statuses meaning a receiver has already been tried for a listing. */
const TRIED_CLAIM_STATUSES = ["EXPIRED", "RELEASED"];

export type StorageRequirement = "AMBIENT" | "CHILLED" | "FROZEN";

export interface OfferResult {
  offeredReceiverId: string | null;
  status: string;
}

function toReceiverKind(kind: string): ReceiverInput["kind"] {
  if (kind === "NGO" || kind === "COMMUNITY_KITCHEN") {
    return kind;
  }
  throw new Error(`Unknown receiver kind: ${kind}`);
}

/**
 * Post a new donation, run matching, and offer it to the top eligible receiver.
 */
export async function postDonation(params: {
  catererId: string;
  foodType: string;
  quantityKg: number;
  pickupByAt: Date;
  storageRequirement: StorageRequirement;
  allergens?: string;
  claimWindowMinutes?: number;
  description?: string;
  now?: Date;
}): Promise<{
  listingId: string;
  runId: string;
  offeredReceiverId: string | null;
  status: string;
}> {
  const {
    catererId,
    foodType,
    quantityKg,
    pickupByAt,
    storageRequirement,
    allergens,
    claimWindowMinutes,
    description,
    now,
  } = params;
  const at = now ?? new Date();
  const windowMinutes = claimWindowMinutes ?? DEFAULT_CLAIM_WINDOW_MINUTES;

  if (!Number.isFinite(quantityKg) || quantityKg <= 0) {
    throw new Error("quantityKg must be > 0");
  }
  if (!Number.isFinite(windowMinutes) || windowMinutes <= 0) {
    throw new Error("claimWindowMinutes must be > 0");
  }
  if (pickupByAt.getTime() <= at.getTime()) {
    throw new Error("pickupByAt must be after now");
  }

  const listingId = await prisma.$transaction(async (tx) => {
    const listing = await tx.foodDonation.create({
      data: {
        catererId,
        foodType,
        description: description ?? null,
        quantityKg,
        pickupByAt,
        claimWindowMinutes: windowMinutes,
        storageRequirement,
        allergens: allergens ?? "",
        status: "POSTED",
        createdAt: at,
      },
    });

    await tx.statusHistory.create({
      data: {
        listingId: listing.id,
        fromStatus: null,
        toStatus: "POSTED",
        actor: `CATERER:${catererId}`,
        occurredAt: at,
      },
    });

    await tx.auditLog.create({
      data: {
        action: "CREATE",
        entityType: "FoodDonation",
        entityId: listing.id,
        actor: `CATERER:${catererId}`,
        details: JSON.stringify({ foodType, quantityKg, pickupByAt: pickupByAt.toISOString() }),
        createdAt: at,
      },
    });

    return listing.id;
  });

  const { runId } = await runMatching({ listingId, now: at });
  const next = await offerToNextEligible({
    listingId,
    runId,
    now: at,
    actor: "SYSTEM:MATCHING",
  });

  return {
    listingId,
    runId,
    offeredReceiverId: next.offeredReceiverId,
    status: next.status,
  };
}

/**
 * Score every receiver for a listing and persist one Match row per candidate
 * (eligible and excluded) under a new runId.
 */
export async function runMatching(params: {
  listingId: string;
  now?: Date;
}): Promise<{ runId: string; eligibleCount: number; excludedCount: number }> {
  const { listingId } = params;
  const at = params.now ?? new Date();

  const listing = await prisma.foodDonation.findUnique({
    where: { id: listingId },
    include: { caterer: true },
  });
  if (!listing) {
    throw new Error("Listing not found");
  }

  // Load all receivers (active or not) so the engine records inactive exclusions.
  const receivers = await prisma.receiver.findMany();

  // FoodDonation has no coordinates of its own; the pickup point is the caterer's location.
  const donation: DonationInput = {
    id: listing.id,
    quantityKg: listing.quantityKg,
    pickupByAt: listing.pickupByAt,
    latitude: listing.caterer.latitude,
    longitude: listing.caterer.longitude,
  };
  const candidates: ReceiverInput[] = receivers.map((r) => ({
    id: r.id,
    name: r.name,
    kind: toReceiverKind(r.kind),
    latitude: r.latitude,
    longitude: r.longitude,
    needKg: r.needKg,
    needLevel: r.needLevel,
    isActive: r.isActive,
  }));

  const { ranked, excluded } = rankReceivers(donation, candidates, at);
  const runId = randomUUID();

  const rows = [
    ...ranked.map((r) => ({
      listingId,
      receiverId: r.receiverId,
      runId,
      rank: r.rank,
      totalScore: r.totalScore,
      eligible: true,
      exclusionReason: null,
      breakdownJson: JSON.stringify(r.factors),
      explanation: r.explanation,
      computedAt: at,
    })),
    ...excluded.map((x) => ({
      listingId,
      receiverId: x.receiverId,
      runId,
      rank: 0,
      totalScore: 0,
      eligible: false,
      exclusionReason: x.exclusionReason,
      breakdownJson: "{}",
      explanation: x.exclusionReason,
      computedAt: at,
    })),
  ];

  await prisma.$transaction(async (tx) => {
    if (rows.length > 0) {
      await tx.match.createMany({ data: rows });
    }
    await tx.auditLog.create({
      data: {
        action: "MATCH_RUN",
        entityType: "FoodDonation",
        entityId: listingId,
        actor: "SYSTEM:MATCHING",
        details: JSON.stringify({
          runId,
          eligibleCount: ranked.length,
          excludedCount: excluded.length,
        }),
        createdAt: at,
      },
    });
  });

  return { runId, eligibleCount: ranked.length, excludedCount: excluded.length };
}

/**
 * Offer a POSTED listing to the highest-ranked eligible receiver not yet tried
 * for it. If none remain, the listing becomes UNPLACED and the caterer is notified.
 */
export async function offerToNextEligible(params: {
  listingId: string;
  runId: string;
  now?: Date;
  actor?: string;
}): Promise<OfferResult> {
  const { listingId, runId } = params;
  const at = params.now ?? new Date();
  const actorId = params.actor ?? "SYSTEM:ESCALATION";

  const listing = await prisma.foodDonation.findUnique({ where: { id: listingId } });
  if (!listing) {
    throw new Error("Listing not found");
  }
  if (listing.status !== "POSTED") {
    return { offeredReceiverId: null, status: listing.status };
  }

  const triedClaims = await prisma.claim.findMany({
    where: { listingId, status: { in: TRIED_CLAIM_STATUSES } },
    select: { receiverId: true },
  });
  const tried = new Set<string>(triedClaims.map((c) => c.receiverId));

  const candidates = await prisma.match.findMany({
    where: { listingId, runId, eligible: true },
    orderBy: { rank: "asc" },
    select: { receiverId: true },
  });
  const next = candidates.find((c) => !tried.has(c.receiverId));

  if (next) {
    await offerListing({
      listingId,
      receiverId: next.receiverId,
      claimWindowMinutes: listing.claimWindowMinutes,
      now: at,
      actor: actorId,
    });

    await prisma.notification.create({
      data: {
        recipientType: "RECEIVER",
        receiverId: next.receiverId,
        listingId,
        channel: "IN_APP",
        message:
          `New donation offered: ${listing.foodType}, ${listing.quantityKg} kg, ` +
          `pick up by ${listing.pickupByAt.toISOString()}. ` +
          `Reply within ${listing.claimWindowMinutes} minutes.`,
        createdAt: at,
      },
    });

    return { offeredReceiverId: next.receiverId, status: "OFFERED" };
  }

  await prisma.$transaction(async (tx) => {
    // Guarded update: only unplaces if the listing is still POSTED.
    const updated = await tx.foodDonation.updateMany({
      where: { id: listingId, status: "POSTED" },
      data: { status: "UNPLACED", currentReceiverId: null, claimDeadlineAt: null },
    });
    if (updated.count !== 1) {
      throw new Error("Listing changed state during unplace");
    }

    await tx.statusHistory.create({
      data: {
        listingId,
        fromStatus: "POSTED",
        toStatus: "UNPLACED",
        actor: actorId,
        reason: "No eligible receiver remaining",
        occurredAt: at,
      },
    });

    await tx.auditLog.create({
      data: {
        action: "UNPLACED",
        entityType: "FoodDonation",
        entityId: listingId,
        actor: actorId,
        details: JSON.stringify({ runId, triedReceiverIds: Array.from(tried) }),
        createdAt: at,
      },
    });

    await tx.notification.create({
      data: {
        recipientType: "CATERER",
        catererId: listing.catererId,
        listingId,
        channel: "IN_APP",
        message: "No eligible receiver found; donation is unplaced.",
        createdAt: at,
      },
    });
  });

  return { offeredReceiverId: null, status: "UNPLACED" };
}

/**
 * Receiver declines an offer: release the claim, then move to the next eligible receiver.
 */
export async function declineOffer(params: {
  listingId: string;
  receiverId: string;
  runId: string;
  now?: Date;
}): Promise<OfferResult> {
  const { listingId, receiverId, runId } = params;
  const at = params.now ?? new Date();

  await releaseClaim({
    listingId,
    receiverId,
    now: at,
    actor: `RECEIVER:${receiverId}`,
    reason: "declined",
  });

  return offerToNextEligible({
    listingId,
    runId,
    now: at,
    actor: "SYSTEM:ESCALATION",
  });
}

/**
 * Expire every OFFERED listing whose claim deadline has passed, and move each
 * to its next eligible receiver. Safe to run repeatedly.
 */
export async function sweepExpiredOffers(params: { now: Date }): Promise<
  Array<{
    listingId: string;
    expiredReceiverId: string;
    next: OfferResult;
  }>
> {
  const at = params.now;

  const due = await prisma.foodDonation.findMany({
    where: { status: "OFFERED", claimDeadlineAt: { lte: at } },
    select: { id: true, currentReceiverId: true },
  });

  const results: Array<{
    listingId: string;
    expiredReceiverId: string;
    next: OfferResult;
  }> = [];

  for (const listing of due) {
    const expiredReceiverId = listing.currentReceiverId;
    if (expiredReceiverId === null) {
      continue;
    }

    const expired = await expireClaim({
      listingId: listing.id,
      now: at,
      actor: "SYSTEM:EXPIRY",
    });
    if (!expired) {
      continue;
    }

    const latestMatch = await prisma.match.findFirst({
      where: { listingId: listing.id },
      orderBy: { computedAt: "desc" },
      select: { runId: true },
    });
    if (!latestMatch) {
      throw new Error(`No matching run found for listing ${listing.id}`);
    }

    const next = await offerToNextEligible({
      listingId: listing.id,
      runId: latestMatch.runId,
      now: at,
      actor: "SYSTEM:ESCALATION",
    });

    results.push({ listingId: listing.id, expiredReceiverId, next });
  }

  return results;
}
