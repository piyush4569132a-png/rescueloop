import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "@/lib/db";
import {
  offerListing,
  claimListing,
  releaseClaim,
  collectListing,
  deliverListing,
} from "@/lib/claims";

// Real wall-clock base so claims are live; later steps are offset from it so
// StatusHistory ordering by occurredAt is deterministic.
let T0 = new Date();
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

let listingId: string;
let receiverAId: string;
let receiverBId: string;

beforeEach(async () => {
  T0 = new Date();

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
      isActive: true,
    },
  });
  const receiverB = await prisma.receiver.create({
    data: {
      kind: "NGO",
      name: "Test NGO B",
      areaName: "Greater Noida",
      latitude: 28.47,
      longitude: 77.5,
      needKg: 50,
      needLevel: 3,
      isActive: true,
    },
  });
  receiverAId = receiverA.id;
  receiverBId = receiverB.id;

  const listing = await prisma.foodDonation.create({
    data: {
      catererId: caterer.id,
      foodType: "cooked meals",
      quantityKg: 40,
      pickupByAt: new Date(Date.now() + 180 * 60_000),
      claimWindowMinutes: 30,
      storageRequirement: "CHILLED",
      allergens: "",
      status: "POSTED",
    },
  });
  listingId = listing.id;
});

describe("collection and delivery", () => {
  it("full path: claim -> collect -> deliver updates listing, claim, history and audit", async () => {
    await offerListing({ listingId, receiverId: receiverAId, now: at(0) });
    await claimListing({ listingId, receiverId: receiverAId, now: at(1) });

    await collectListing({ listingId, receiverId: receiverAId, now: at(2) });

    const afterCollect = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: listingId },
    });
    expect(afterCollect.status).toBe("COLLECTED");

    const claimAfterCollect = await prisma.claim.findFirstOrThrow({
      where: { listingId, receiverId: receiverAId },
    });
    expect(claimAfterCollect.status).toBe("CLAIMED");
    expect(claimAfterCollect.activeListingKey).toBe(listingId);

    await deliverListing({ listingId, receiverId: receiverAId, now: at(3) });

    const afterDeliver = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: listingId },
    });
    expect(afterDeliver.status).toBe("DELIVERED");

    const claimAfterDeliver = await prisma.claim.findFirstOrThrow({
      where: { listingId, receiverId: receiverAId },
    });
    expect(claimAfterDeliver.status).toBe("COMPLETED");
    expect(claimAfterDeliver.activeListingKey).toBeNull();

    const history = await prisma.statusHistory.findMany({
      where: { listingId },
      orderBy: { occurredAt: "asc" },
    });
    expect(history.map((h) => h.toStatus)).toEqual([
      "OFFERED",
      "CLAIMED",
      "COLLECTED",
      "DELIVERED",
    ]);
    expect(history[2].fromStatus).toBe("CLAIMED");
    expect(history[3].fromStatus).toBe("COLLECTED");

    const audits = await prisma.auditLog.findMany({
      where: { entityId: listingId },
      orderBy: { createdAt: "asc" },
    });
    const actions = audits.map((a) => a.action);
    expect(actions).toContain("COLLECT");
    expect(actions).toContain("DELIVER");
    expect(audits.every((a) => a.entityId === listingId)).toBe(true);
  });

  it("duplicate collect is rejected and records exactly one COLLECTED transition", async () => {
    await offerListing({ listingId, receiverId: receiverAId, now: at(0) });
    await claimListing({ listingId, receiverId: receiverAId, now: at(1) });
    await collectListing({ listingId, receiverId: receiverAId, now: at(2) });

    await expect(
      collectListing({ listingId, receiverId: receiverAId, now: at(3) }),
    ).rejects.toThrow();

    const listing = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: listingId },
    });
    expect(listing.status).toBe("COLLECTED");

    const collectedCount = await prisma.statusHistory.count({
      where: { listingId, toStatus: "COLLECTED" },
    });
    expect(collectedCount).toBe(1);
  });

  it("collect before claim is rejected and status stays OFFERED", async () => {
    await offerListing({ listingId, receiverId: receiverAId, now: at(0) });

    await expect(
      collectListing({ listingId, receiverId: receiverAId, now: at(1) }),
    ).rejects.toThrow();

    const listing = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: listingId },
    });
    expect(listing.status).toBe("OFFERED");
  });

  it("wrong receiver cannot collect or deliver", async () => {
    await offerListing({ listingId, receiverId: receiverAId, now: at(0) });
    await claimListing({ listingId, receiverId: receiverAId, now: at(1) });

    await expect(
      collectListing({ listingId, receiverId: receiverBId, now: at(2) }),
    ).rejects.toThrow();

    const afterRejectedCollect = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: listingId },
    });
    expect(afterRejectedCollect.status).toBe("CLAIMED");

    await collectListing({ listingId, receiverId: receiverAId, now: at(3) });

    await expect(
      deliverListing({ listingId, receiverId: receiverBId, now: at(4) }),
    ).rejects.toThrow();

    const afterRejectedDeliver = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: listingId },
    });
    expect(afterRejectedDeliver.status).toBe("COLLECTED");
  });

  it("deliver before collect is rejected and status stays CLAIMED", async () => {
    await offerListing({ listingId, receiverId: receiverAId, now: at(0) });
    await claimListing({ listingId, receiverId: receiverAId, now: at(1) });

    await expect(
      deliverListing({ listingId, receiverId: receiverAId, now: at(2) }),
    ).rejects.toThrow();

    const listing = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: listingId },
    });
    expect(listing.status).toBe("CLAIMED");
  });

  it("duplicate deliver is rejected and records exactly one DELIVERED transition", async () => {
    await offerListing({ listingId, receiverId: receiverAId, now: at(0) });
    await claimListing({ listingId, receiverId: receiverAId, now: at(1) });
    await collectListing({ listingId, receiverId: receiverAId, now: at(2) });
    await deliverListing({ listingId, receiverId: receiverAId, now: at(3) });

    await expect(
      deliverListing({ listingId, receiverId: receiverAId, now: at(4) }),
    ).rejects.toThrow();

    const deliveredCount = await prisma.statusHistory.count({
      where: { listingId, toStatus: "DELIVERED" },
    });
    expect(deliveredCount).toBe(1);
  });

  it("terminal DELIVERED state blocks further offer or claim by another receiver", async () => {
    await offerListing({ listingId, receiverId: receiverAId, now: at(0) });
    await claimListing({ listingId, receiverId: receiverAId, now: at(1) });
    await collectListing({ listingId, receiverId: receiverAId, now: at(2) });
    await deliverListing({ listingId, receiverId: receiverAId, now: at(3) });

    await expect(
      offerListing({ listingId, receiverId: receiverBId, now: at(4) }),
    ).rejects.toThrow();
    await expect(
      claimListing({ listingId, receiverId: receiverBId, now: at(4) }),
    ).rejects.toThrow();

    const activeCount = await prisma.claim.count({
      where: { activeListingKey: listingId },
    });
    expect(activeCount).toBe(0);
  });

  it("releaseClaim is still blocked once the listing is COLLECTED", async () => {
    await offerListing({ listingId, receiverId: receiverAId, now: at(0) });
    await claimListing({ listingId, receiverId: receiverAId, now: at(1) });
    await collectListing({ listingId, receiverId: receiverAId, now: at(2) });

    await expect(
      releaseClaim({ listingId, receiverId: receiverAId, now: at(3) }),
    ).rejects.toThrow();

    const listing = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: listingId },
    });
    expect(listing.status).toBe("COLLECTED");
    expect(listing.currentReceiverId).toBe(receiverAId);
  });
});
