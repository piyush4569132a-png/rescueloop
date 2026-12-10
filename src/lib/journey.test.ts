import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "@/lib/db";
import { postDonation, declineOffer } from "@/lib/workflow";
import { claimListing, collectListing, deliverListing } from "@/lib/claims";

// Real wall-clock base so the offer is live; later steps are offset from it.
let T0 = new Date();
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

let catererId: string;
let nearId: string;
let midId: string;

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
      name: "Journey Caterer",
      areaName: "Sector 62, Greater Noida",
      latitude: 28.47,
      longitude: 77.5,
    },
  });

  const near = await prisma.receiver.create({
    data: {
      kind: "NGO",
      name: "R-NEAR",
      areaName: "Sector 62, Greater Noida",
      latitude: 28.47,
      longitude: 77.5,
      needKg: 50,
      needLevel: 3,
      isActive: true,
    },
  });
  const mid = await prisma.receiver.create({
    data: {
      kind: "COMMUNITY_KITCHEN",
      name: "R-MID",
      areaName: "Greater Noida",
      latitude: 28.47 + 9 / 111.19,
      longitude: 77.5,
      needKg: 50,
      needLevel: 3,
      isActive: true,
    },
  });

  catererId = caterer.id;
  nearId = near.id;
  midId = mid.id;
});

describe("donation journey", () => {
  it("complete donation journey", async () => {
    // a. Post the donation; matching offers it to the top-ranked receiver.
    const posted = await postDonation({
      catererId,
      foodType: "cooked meals",
      quantityKg: 40,
      pickupByAt: at(180),
      storageRequirement: "CHILLED",
      claimWindowMinutes: 30,
      now: T0,
    });
    const { listingId, runId, offeredReceiverId } = posted;

    expect(offeredReceiverId).toBe(nearId);

    const offered = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: listingId },
    });
    expect(offered.status).toBe("OFFERED");
    expect(offered.currentReceiverId).toBe(offeredReceiverId);

    // b. Match rows for this run: rank 1 is the offered receiver, with a full breakdown.
    const matches = await prisma.match.findMany({
      where: { listingId, runId },
      orderBy: { rank: "asc" },
    });
    expect(matches).toHaveLength(2);

    const top = matches.find((m) => m.eligible && m.rank === 1);
    if (!top) {
      throw new Error("No eligible rank-1 match row");
    }
    expect(top.receiverId).toBe(offeredReceiverId);

    const breakdown = JSON.parse(top.breakdownJson);
    expect(Object.keys(breakdown)).toEqual(
      expect.arrayContaining(["distance", "timing", "quantity", "urgency"]),
    );
    expect(top.explanation.length).toBeGreaterThan(0);

    // c. Receiver accepts the offer.
    await claimListing({ listingId, receiverId: offeredReceiverId!, now: at(1) });

    const claimed = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: listingId },
    });
    expect(claimed.status).toBe("CLAIMED");

    const claimAfterClaim = await prisma.claim.findFirstOrThrow({
      where: { listingId, activeListingKey: listingId },
    });
    expect(claimAfterClaim.status).toBe("CLAIMED");

    // d. Receiver confirms collection.
    await collectListing({ listingId, receiverId: offeredReceiverId!, now: at(2) });

    const collected = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: listingId },
    });
    expect(collected.status).toBe("COLLECTED");

    const claimAfterCollect = await prisma.claim.findFirstOrThrow({
      where: { listingId, receiverId: nearId },
    });
    expect(claimAfterCollect.status).toBe("CLAIMED");
    expect(claimAfterCollect.activeListingKey).toBe(listingId);

    // e. Receiver confirms delivery.
    await deliverListing({ listingId, receiverId: offeredReceiverId!, now: at(3) });

    const delivered = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: listingId },
    });
    expect(delivered.status).toBe("DELIVERED");
    expect(delivered.currentReceiverId).toBe(nearId);

    const claimAfterDeliver = await prisma.claim.findFirstOrThrow({
      where: { listingId, receiverId: nearId },
    });
    expect(claimAfterDeliver.status).toBe("COMPLETED");
    expect(claimAfterDeliver.activeListingKey).toBeNull();

    // f. Status history: exact sequence, and each fromStatus matches the prior toStatus.
    const history = await prisma.statusHistory.findMany({
      where: { listingId },
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    });
    expect(history.map((h) => h.toStatus)).toEqual([
      "POSTED",
      "OFFERED",
      "CLAIMED",
      "COLLECTED",
      "DELIVERED",
    ]);
    for (let i = 1; i < history.length; i++) {
      expect(history[i].fromStatus).toBe(history[i - 1].toStatus);
    }

    // g. Audit trail covers every step.
    const audits = await prisma.auditLog.findMany({
      where: { entityId: listingId },
    });
    const actions = audits.map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining(["CREATE", "MATCH_RUN", "OFFER", "CLAIM", "COLLECT", "DELIVER"]),
    );

    // h. The offered receiver was notified.
    const notification = await prisma.notification.findFirst({
      where: { recipientType: "RECEIVER", receiverId: offeredReceiverId!, listingId },
    });
    expect(notification).not.toBeNull();
    expect(notification?.listingId).toBe(listingId);
  });

  it("decline then accept on next receiver", async () => {
    // a. Post the donation; the top-ranked receiver (R-NEAR) is offered it.
    const posted = await postDonation({
      catererId,
      foodType: "cooked meals",
      quantityKg: 40,
      pickupByAt: at(180),
      storageRequirement: "CHILLED",
      claimWindowMinutes: 30,
      now: T0,
    });
    const { listingId, runId, offeredReceiverId } = posted;

    expect(offeredReceiverId).toBe(nearId);

    // b. Decline: the offer moves to the rank-2 eligible receiver.
    const secondMatch = await prisma.match.findFirstOrThrow({
      where: { listingId, runId, eligible: true, rank: 2 },
    });
    expect(secondMatch.receiverId).toBe(midId);

    const declined = await declineOffer({
      listingId,
      receiverId: offeredReceiverId!,
      runId,
      now: at(1),
    });
    expect(declined.offeredReceiverId).toBe(secondMatch.receiverId);
    expect(declined.status).toBe("OFFERED");

    // d (first half): the declining receiver's claim is RELEASED with no active slot.
    const firstClaim = await prisma.claim.findFirstOrThrow({
      where: { listingId, receiverId: nearId },
    });
    expect(firstClaim.status).toBe("RELEASED");
    expect(firstClaim.activeListingKey).toBeNull();

    // c. The second receiver accepts, collects and delivers.
    await claimListing({ listingId, receiverId: midId, now: at(2) });

    const activeAfterClaim = await prisma.claim.count({
      where: { activeListingKey: listingId },
    });
    expect(activeAfterClaim).toBe(1);

    await collectListing({ listingId, receiverId: midId, now: at(3) });
    await deliverListing({ listingId, receiverId: midId, now: at(4) });

    const finalListing = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: listingId },
    });
    expect(finalListing.status).toBe("DELIVERED");

    // d (second half): no active claim remains after delivery.
    const activeAfterDeliver = await prisma.claim.count({
      where: { activeListingKey: listingId },
    });
    expect(activeAfterDeliver).toBe(0);

    // e. Status history shows the decline and re-offer before the claim sequence.
    const history = await prisma.statusHistory.findMany({
      where: { listingId },
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    });
    expect(history.map((h) => h.toStatus)).toEqual([
      "POSTED",
      "OFFERED",
      "POSTED",
      "OFFERED",
      "CLAIMED",
      "COLLECTED",
      "DELIVERED",
    ]);
  });
});
