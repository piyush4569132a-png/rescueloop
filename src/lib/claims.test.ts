import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "@/lib/db";
import {
  offerListing,
  claimListing,
  releaseClaim,
  expireClaim,
  cancelListing,
} from "@/lib/claims";

const BASE = new Date("2025-01-10T10:00:00.000Z");
const at = (minutes: number) => new Date(BASE.getTime() + minutes * 60_000);

let listingId: string;
let receiverAId: string;
let receiverBId: string;

beforeEach(async () => {
  await prisma.auditLog.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.statusHistory.deleteMany();
  await prisma.match.deleteMany();
  await prisma.claim.deleteMany();
  await prisma.foodDonation.deleteMany();
  await prisma.receiver.deleteMany();
  await prisma.caterer.deleteMany();

  const caterer = await prisma.caterer.create({
    data: {
      name: "Test Caterer",
      areaName: "Greater Noida",
      latitude: 28.47,
      longitude: 77.5,
    },
  });

  const receiverA = await prisma.receiver.create({
    data: {
      kind: "NGO",
      name: "Test NGO A",
      areaName: "Greater Noida",
      latitude: 28.47,
      longitude: 77.5,
      needKg: 50,
      needLevel: 3,
    },
  });
  const receiverB = await prisma.receiver.create({
    data: {
      kind: "COMMUNITY_KITCHEN",
      name: "Test Kitchen B",
      areaName: "Greater Noida",
      latitude: 28.47,
      longitude: 77.5,
      needKg: 50,
      needLevel: 3,
    },
  });
  receiverAId = receiverA.id;
  receiverBId = receiverB.id;

  const listing = await prisma.foodDonation.create({
    data: {
      catererId: caterer.id,
      foodType: "cooked meals",
      quantityKg: 40,
      pickupByAt: new Date(BASE.getTime() + 2 * 60 * 60_000),
      claimWindowMinutes: 30,
      storageRequirement: "CHILLED",
      allergens: "",
      status: "POSTED",
    },
  });
  listingId = listing.id;
});

describe("claim lifecycle", () => {
  it("successful claim moves listing and claim to CLAIMED and keeps the slot", async () => {
    await offerListing({ listingId, receiverId: receiverAId, now: at(0) });
    const claim = await claimListing({
      listingId,
      receiverId: receiverAId,
      now: at(1),
    });

    expect(claim.status).toBe("CLAIMED");
    expect(claim.activeListingKey).toBe(listingId);

    const listing = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: listingId },
    });
    expect(listing.status).toBe("CLAIMED");
    expect(listing.currentReceiverId).toBe(receiverAId);
  });

  it("prevents duplicate claims on the same listing", async () => {
    await offerListing({ listingId, receiverId: receiverAId, now: at(0) });

    await expect(
      offerListing({ listingId, receiverId: receiverBId, now: at(1) }),
    ).rejects.toThrow();

    await expect(
      claimListing({ listingId, receiverId: receiverBId, now: at(1) }),
    ).rejects.toThrow();

    const activeCount = await prisma.claim.count({
      where: { activeListingKey: listingId },
    });
    expect(activeCount).toBe(1);
  });

  it("releasing a claim frees the slot for another receiver", async () => {
    await offerListing({ listingId, receiverId: receiverAId, now: at(0) });
    await releaseClaim({
      listingId,
      receiverId: receiverAId,
      now: at(1),
    });

    const claim = await prisma.claim.findFirstOrThrow({
      where: { listingId, receiverId: receiverAId },
    });
    expect(claim.status).toBe("RELEASED");
    expect(claim.activeListingKey).toBeNull();

    const listing = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: listingId },
    });
    expect(listing.status).toBe("POSTED");
    expect(listing.currentReceiverId).toBeNull();

    await expect(
      offerListing({ listingId, receiverId: receiverBId, now: at(2) }),
    ).resolves.toBeDefined();
  });

  it("expires an offer only after the deadline, and is idempotent", async () => {
    await offerListing({ listingId, receiverId: receiverAId, now: at(0) });

    // Before the deadline: no-op.
    const early = await expireClaim({ listingId, now: at(10) });
    expect(early).toBe(false);
    const stillOffered = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: listingId },
    });
    expect(stillOffered.status).toBe("OFFERED");

    // After the deadline: expires.
    const expired = await expireClaim({ listingId, now: at(31) });
    expect(expired).toBe(true);

    const claim = await prisma.claim.findFirstOrThrow({
      where: { listingId, receiverId: receiverAId },
    });
    expect(claim.status).toBe("EXPIRED");
    expect(claim.activeListingKey).toBeNull();

    const listing = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: listingId },
    });
    expect(listing.status).toBe("POSTED");

    // Second sweep: no-op, nothing new written.
    const historyBefore = await prisma.statusHistory.count({ where: { listingId } });
    const auditBefore = await prisma.auditLog.count({ where: { entityId: listingId } });

    const again = await expireClaim({ listingId, now: at(32) });
    expect(again).toBe(false);

    expect(await prisma.statusHistory.count({ where: { listingId } })).toBe(historyBefore);
    expect(await prisma.auditLog.count({ where: { entityId: listingId } })).toBe(auditBefore);
  });

  it("claim at exactly the deadline is rejected and expiry applies", async () => {
    await offerListing({ listingId, receiverId: receiverAId, now: at(0) });

    // Exactly at the deadline (base + 30 min): claim must be rejected.
    await expect(
      claimListing({ listingId, receiverId: receiverAId, now: at(30) }),
    ).rejects.toThrow("Claim window has closed");

    // Same offer: expiry applies at the same instant.
    const expired = await expireClaim({ listingId, now: at(30) });
    expect(expired).toBe(true);

    const claim = await prisma.claim.findFirstOrThrow({
      where: { listingId, receiverId: receiverAId },
    });
    expect(claim.status).toBe("EXPIRED");
  });


  it("cancelling a claimed listing clears the active slot and cancels it", async () => {
    await offerListing({ listingId, receiverId: receiverAId, now: at(0) });
    await claimListing({ listingId, receiverId: receiverAId, now: at(1) });

    await cancelListing({
      listingId,
      actor: "CATERER:test",
      now: at(2),
      reason: "kitchen closed",
    });

    const claim = await prisma.claim.findFirstOrThrow({
      where: { listingId, receiverId: receiverAId },
    });
    expect(claim.activeListingKey).toBeNull();

    const listing = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: listingId },
    });
    expect(listing.status).toBe("CANCELLED");
    expect(listing.currentReceiverId).toBeNull();
  });

  it("records status history and audit logs in order", async () => {
    await offerListing({ listingId, receiverId: receiverAId, now: at(0) });
    await claimListing({ listingId, receiverId: receiverAId, now: at(1) });
    await releaseClaim({ listingId, receiverId: receiverAId, now: at(2) });

    const history = await prisma.statusHistory.findMany({
      where: { listingId },
      orderBy: { occurredAt: "asc" },
    });
    expect(history.map((h) => h.toStatus)).toEqual(["OFFERED", "CLAIMED", "POSTED"]);
    expect(history[2].fromStatus).toBe("CLAIMED");

    const audits = await prisma.auditLog.findMany({
      where: { entityId: listingId },
      orderBy: { createdAt: "asc" },
    });
    const actions = audits.map((a) => a.action);
    expect(actions).toContain("OFFER");
    expect(actions).toContain("CLAIM");
    expect(actions).toContain("RELEASE");
  });
});
