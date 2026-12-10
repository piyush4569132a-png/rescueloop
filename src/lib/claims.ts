import { Prisma, type Claim } from "../generated/prisma/client";
import { prisma } from "@/lib/db";

const MS_PER_MINUTE = 60_000;

/**
 * Offer a POSTED listing to a receiver, opening an active claim.
 *
 * The status check runs inside the transaction before any writes. The unique
 * constraint on Claim.activeListingKey is the database-level backstop: a second
 * active claim for the same listing fails with P2002.
 */
export async function offerListing(params: {
  listingId: string;
  receiverId: string;
  claimWindowMinutes?: number;
  now?: Date;
  actor?: string;
}): Promise<Claim> {
  const { listingId, receiverId, claimWindowMinutes, now, actor } = params;
  const at = now ?? new Date();
  const actorId = actor ?? "SYSTEM";

  try {
    return await prisma.$transaction(async (tx) => {
      const listing = await tx.foodDonation.findUnique({
        where: { id: listingId },
      });
      if (!listing) {
        throw new Error("Listing not found");
      }
      if (listing.status !== "POSTED") {
        throw new Error(
          `Listing is not offerable (status ${listing.status})`,
        );
      }

      const windowMinutes = claimWindowMinutes ?? listing.claimWindowMinutes;
      if (!Number.isFinite(windowMinutes) || windowMinutes <= 0) {
        throw new Error("claimWindowMinutes must be > 0");
      }
      const claimDeadlineAt = new Date(at.getTime() + windowMinutes * MS_PER_MINUTE);

      const claim = await tx.claim.create({
        data: {
          listingId,
          receiverId,
          status: "OFFERED",
          offeredAt: at,
          claimDeadlineAt,
          activeListingKey: listingId,
        },
      });

      // Guarded update: only moves the listing if it is still POSTED.
      const updated = await tx.foodDonation.updateMany({
        where: { id: listingId, status: "POSTED" },
        data: {
          status: "OFFERED",
          currentReceiverId: receiverId,
          claimDeadlineAt,
        },
      });
      if (updated.count !== 1) {
        throw new Error("Listing changed state during offer");
      }

      await tx.statusHistory.create({
        data: {
          listingId,
          fromStatus: listing.status,
          toStatus: "OFFERED",
          actor: actorId,
          occurredAt: at,
        },
      });

      await tx.auditLog.create({
        data: {
          action: "OFFER",
          entityType: "FoodDonation",
          entityId: listingId,
          actor: actorId,
          details: JSON.stringify({
            receiverId,
            claimId: claim.id,
            claimDeadlineAt: claimDeadlineAt.toISOString(),
          }),
          createdAt: at,
        },
      });

      return claim;
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new Error("Listing already has an active claim");
    }
    throw err;
  }
}

/**
 * Accept an open offer: the receiver that holds the OFFERED listing claims it
 * before the claim deadline.
 */
export async function claimListing(params: {
  listingId: string;
  receiverId: string;
  now?: Date;
}): Promise<Claim> {
  const { listingId, receiverId, now } = params;
  const at = now ?? new Date();

  return prisma.$transaction(async (tx) => {
    const listing = await tx.foodDonation.findUnique({
      where: { id: listingId },
    });
    if (!listing) {
      throw new Error("Listing not found");
    }
    if (listing.status !== "OFFERED") {
      throw new Error(`Listing is not claimable (status ${listing.status})`);
    }
    if (listing.currentReceiverId !== receiverId) {
      throw new Error("Receiver does not hold the offer for this listing");
    }
    if (listing.claimDeadlineAt && at.getTime() >= listing.claimDeadlineAt.getTime()) {
      throw new Error("Claim window has closed");
    }

    // Select the claim row that holds the active slot for this listing.
    const openClaim = await tx.claim.findFirst({
      where: { activeListingKey: listingId, listingId, receiverId, status: "OFFERED" },
      orderBy: { offeredAt: "desc" },
    });
    if (!openClaim) {
      throw new Error("No open claim found for this receiver");
    }

    const claim = await tx.claim.update({
      where: { id: openClaim.id },
      data: {
        status: "CLAIMED",
        respondedAt: at,
        // activeListingKey intentionally left set while CLAIMED.
      },
    });

    // Guarded update: only moves the listing if it is still OFFERED to this receiver.
    const updated = await tx.foodDonation.updateMany({
      where: { id: listingId, status: "OFFERED", currentReceiverId: receiverId },
      data: { status: "CLAIMED" },
    });
    if (updated.count !== 1) {
      throw new Error("Listing changed state during claim");
    }

    await tx.statusHistory.create({
      data: {
        listingId,
        fromStatus: "OFFERED",
        toStatus: "CLAIMED",
        actor: `RECEIVER:${receiverId}`,
        occurredAt: at,
      },
    });

    await tx.auditLog.create({
      data: {
        action: "CLAIM",
        entityType: "FoodDonation",
        entityId: listingId,
        actor: `RECEIVER:${receiverId}`,
        details: JSON.stringify({ claimId: claim.id }),
        createdAt: at,
      },
    });

    return claim;
  });
}

/**
 * Release the active claim held by a receiver. The listing returns to POSTED
 * and the active-claim slot (activeListingKey) is freed.
 */
export async function releaseClaim(params: {
  listingId: string;
  receiverId: string;
  now?: Date;
  actor?: string;
  reason?: string;
}): Promise<void> {
  const { listingId, receiverId, now, actor, reason } = params;
  const at = now ?? new Date();
  const actorId = actor ?? `RECEIVER:${receiverId}`;

  await prisma.$transaction(async (tx) => {
    const listing = await tx.foodDonation.findUnique({
      where: { id: listingId },
    });
    if (!listing) {
      throw new Error("Listing not found");
    }
    if (listing.currentReceiverId !== receiverId) {
      throw new Error("Receiver does not hold this listing");
    }
    if (listing.status !== "OFFERED" && listing.status !== "CLAIMED") {
      throw new Error(`Listing cannot be released (status ${listing.status})`);
    }

    const claim = await tx.claim.findFirst({
      where: { activeListingKey: listingId, listingId, receiverId },
    });
    if (!claim) {
      throw new Error("No active claim found for this receiver");
    }

    await tx.claim.update({
      where: { id: claim.id },
      data: {
        status: "RELEASED",
        respondedAt: at,
        activeListingKey: null,
      },
    });

    // Guarded update: only moves the listing if it is still held by this receiver.
    const updated = await tx.foodDonation.updateMany({
      where: {
        id: listingId,
        status: listing.status,
        currentReceiverId: receiverId,
      },
      data: {
        status: "POSTED",
        currentReceiverId: null,
        claimDeadlineAt: null,
      },
    });
    if (updated.count !== 1) {
      throw new Error("Listing changed state during release");
    }

    await tx.statusHistory.create({
      data: {
        listingId,
        fromStatus: listing.status,
        toStatus: "POSTED",
        actor: actorId,
        reason,
        occurredAt: at,
      },
    });

    await tx.auditLog.create({
      data: {
        action: "RELEASE",
        entityType: "FoodDonation",
        entityId: listingId,
        actor: actorId,
        details: JSON.stringify({ receiverId, reason: reason ?? null, claimId: claim.id }),
        createdAt: at,
      },
    });
  });
}

/**
 * Expire an OFFERED listing whose claim window has passed. Returns false (and
 * writes nothing) when there is nothing to expire, so repeated sweeps are safe.
 */
export async function expireClaim(params: {
  listingId: string;
  now: Date;
  actor?: string;
}): Promise<boolean> {
  const { listingId, now, actor } = params;
  const actorId = actor ?? "SYSTEM:EXPIRY";

  return prisma.$transaction(async (tx) => {
    const listing = await tx.foodDonation.findUnique({
      where: { id: listingId },
    });
    if (!listing) {
      throw new Error("Listing not found");
    }
    const deadline = listing.claimDeadlineAt;
    if (listing.status !== "OFFERED" || !deadline || now.getTime() < deadline.getTime()) {
      return false;
    }

    const claim = await tx.claim.findFirst({
      where: { activeListingKey: listingId, listingId, status: "OFFERED" },
    });
    if (!claim) {
      throw new Error("No active offered claim found for listing");
    }

    await tx.claim.update({
      where: { id: claim.id },
      data: {
        status: "EXPIRED",
        activeListingKey: null,
        respondedAt: now,
      },
    });

    // Guarded update: only moves the listing if it is still OFFERED.
    const updated = await tx.foodDonation.updateMany({
      where: { id: listingId, status: "OFFERED" },
      data: {
        status: "POSTED",
        currentReceiverId: null,
        claimDeadlineAt: null,
      },
    });
    if (updated.count !== 1) {
      throw new Error("Listing changed state during expiry");
    }

    await tx.statusHistory.create({
      data: {
        listingId,
        fromStatus: "OFFERED",
        toStatus: "POSTED",
        actor: actorId,
        reason: "claim window expired",
        occurredAt: now,
      },
    });

    await tx.auditLog.create({
      data: {
        action: "EXPIRE",
        entityType: "FoodDonation",
        entityId: listingId,
        actor: actorId,
        details: JSON.stringify({
          receiverId: claim.receiverId,
          claimId: claim.id,
          claimDeadlineAt: deadline.toISOString(),
        }),
        createdAt: now,
      },
    });

    return true;
  });
}

const CANCELLABLE_STATUSES = ["POSTED", "OFFERED", "CLAIMED"];

/**
 * Cancel a listing that has not yet been collected. Any active claim is
 * released and its active-claim slot freed.
 */
export async function cancelListing(params: {
  listingId: string;
  actor: string;
  now?: Date;
  reason?: string;
}): Promise<void> {
  const { listingId, actor, now, reason } = params;
  const at = now ?? new Date();

  await prisma.$transaction(async (tx) => {
    const listing = await tx.foodDonation.findUnique({
      where: { id: listingId },
    });
    if (!listing) {
      throw new Error("Listing not found");
    }
    if (!CANCELLABLE_STATUSES.includes(listing.status)) {
      throw new Error(`Listing cannot be cancelled (status ${listing.status})`);
    }

    await tx.claim.updateMany({
      where: { activeListingKey: listingId },
      data: {
        status: "RELEASED",
        activeListingKey: null,
        respondedAt: at,
      },
    });

    // Guarded update: only cancels if the status is still the one we validated.
    const updated = await tx.foodDonation.updateMany({
      where: { id: listingId, status: listing.status },
      data: {
        status: "CANCELLED",
        currentReceiverId: null,
        claimDeadlineAt: null,
      },
    });
    if (updated.count !== 1) {
      throw new Error("Listing changed state during cancel");
    }

    await tx.statusHistory.create({
      data: {
        listingId,
        fromStatus: listing.status,
        toStatus: "CANCELLED",
        actor,
        reason,
        occurredAt: at,
      },
    });

    await tx.auditLog.create({
      data: {
        action: "CANCEL",
        entityType: "FoodDonation",
        entityId: listingId,
        actor,
        details: JSON.stringify({ reason: reason ?? null, fromStatus: listing.status }),
        createdAt: at,
      },
    });
  });
}

/**
 * Confirm collection: the receiver that holds a CLAIMED listing has picked it
 * up. The claim stays CLAIMED with its active-claim slot held until delivery.
 */
export async function collectListing(params: {
  listingId: string;
  receiverId: string;
  now?: Date;
}): Promise<void> {
  const { listingId, receiverId, now } = params;
  const at = now ?? new Date();
  const actorId = `RECEIVER:${receiverId}`;

  await prisma.$transaction(async (tx) => {
    const listing = await tx.foodDonation.findUnique({
      where: { id: listingId },
    });
    if (!listing) {
      throw new Error("Listing not found");
    }
    if (listing.status !== "CLAIMED") {
      throw new Error(`Cannot collect: listing is ${listing.status}`);
    }
    if (listing.currentReceiverId !== receiverId) {
      throw new Error("Receiver does not hold this listing");
    }

    const claim = await tx.claim.findFirst({
      where: { activeListingKey: listingId, listingId, receiverId },
    });
    if (!claim) {
      throw new Error("No active claim found for this receiver");
    }

    // Guarded update: only moves the listing if it is still CLAIMED by this receiver.
    const updated = await tx.foodDonation.updateMany({
      where: { id: listingId, status: "CLAIMED", currentReceiverId: receiverId },
      data: { status: "COLLECTED" },
    });
    if (updated.count !== 1) {
      throw new Error("Listing changed state during collect");
    }

    await tx.statusHistory.create({
      data: {
        listingId,
        fromStatus: "CLAIMED",
        toStatus: "COLLECTED",
        actor: actorId,
        occurredAt: at,
      },
    });

    await tx.auditLog.create({
      data: {
        action: "COLLECT",
        entityType: "FoodDonation",
        entityId: listingId,
        actor: actorId,
        details: JSON.stringify({ receiverId, claimId: claim.id }),
        createdAt: at,
      },
    });
  });
}

/**
 * Confirm delivery: the receiver that collected the listing has delivered it.
 * The claim is COMPLETED and its active-claim slot is freed, since the listing
 * can no longer be OFFERED or CLAIMED.
 */
export async function deliverListing(params: {
  listingId: string;
  receiverId: string;
  now?: Date;
}): Promise<void> {
  const { listingId, receiverId, now } = params;
  const at = now ?? new Date();
  const actorId = `RECEIVER:${receiverId}`;

  await prisma.$transaction(async (tx) => {
    const listing = await tx.foodDonation.findUnique({
      where: { id: listingId },
    });
    if (!listing) {
      throw new Error("Listing not found");
    }
    if (listing.status !== "COLLECTED") {
      throw new Error(`Cannot deliver: listing is ${listing.status}`);
    }
    if (listing.currentReceiverId !== receiverId) {
      throw new Error("Receiver does not hold this listing");
    }

    const claim = await tx.claim.findFirst({
      where: { activeListingKey: listingId, listingId, receiverId },
    });
    if (!claim) {
      throw new Error("No active claim found for this receiver");
    }

    await tx.claim.update({
      where: { id: claim.id },
      data: {
        status: "COMPLETED",
        respondedAt: at,
        activeListingKey: null,
      },
    });

    // Guarded update: only moves the listing if it is still COLLECTED by this receiver.
    const updated = await tx.foodDonation.updateMany({
      where: { id: listingId, status: "COLLECTED", currentReceiverId: receiverId },
      data: { status: "DELIVERED" },
    });
    if (updated.count !== 1) {
      throw new Error("Listing changed state during delivery");
    }

    await tx.statusHistory.create({
      data: {
        listingId,
        fromStatus: "COLLECTED",
        toStatus: "DELIVERED",
        actor: actorId,
        occurredAt: at,
      },
    });

    await tx.auditLog.create({
      data: {
        action: "DELIVER",
        entityType: "FoodDonation",
        entityId: listingId,
        actor: actorId,
        details: JSON.stringify({ receiverId, claimId: claim.id }),
        createdAt: at,
      },
    });
  });
}

