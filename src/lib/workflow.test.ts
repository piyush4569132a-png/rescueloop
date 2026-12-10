import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "@/lib/db";
import { claimListing } from "@/lib/claims";
import {
  postDonation,
  offerToNextEligible,
  declineOffer,
  sweepExpiredOffers,
} from "@/lib/workflow";

const BASE = new Date("2025-01-10T10:00:00.000Z");
const at = (minutes: number) => new Date(BASE.getTime() + minutes * 60_000);
const PICKUP_BY = at(180);

let catererId: string;
let nearId: string;
let offId: string;

/** Post a standard donation at the given time and return the workflow result. */
function post(now: Date = BASE) {
  return postDonation({
    catererId,
    foodType: "cooked meals",
    quantityKg: 40,
    pickupByAt: PICKUP_BY,
    storageRequirement: "CHILLED",
    now,
  });
}

/** Eligible receiver ids for a run, ordered by rank ascending. */
async function rankedEligibleIds(listingId: string, runId: string): Promise<string[]> {
  const rows = await prisma.match.findMany({
    where: { listingId, runId, eligible: true },
    orderBy: { rank: "asc" },
    select: { receiverId: true },
  });
  return rows.map((r) => r.receiverId);
}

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
  catererId = caterer.id;

  // Zero distance from the caterer.
  const near = await prisma.receiver.create({
    data: {
      kind: "NGO",
      name: "R-NEAR",
      areaName: "Greater Noida",
      latitude: 28.47,
      longitude: 77.5,
      needKg: 50,
      needLevel: 3,
      isActive: true,
    },
  });
  // About 9 km north.
  await prisma.receiver.create({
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
  // About 15 km east.
  await prisma.receiver.create({
    data: {
      kind: "NGO",
      name: "R-FAR",
      areaName: "Greater Noida",
      latitude: 28.47,
      longitude: 77.5 + 0.15,
      needKg: 50,
      needLevel: 3,
      isActive: true,
    },
  });
  // Same spot as R-NEAR, but inactive.
  const off = await prisma.receiver.create({
    data: {
      kind: "NGO",
      name: "R-OFF",
      areaName: "Greater Noida",
      latitude: 28.47,
      longitude: 77.5,
      needKg: 50,
      needLevel: 3,
      isActive: false,
    },
  });
  nearId = near.id;
  offId = off.id;
});

describe("matching on posting", () => {
  it("runs matching on posting and persists one Match row per receiver", async () => {
    const result = await post();

    expect(result.runId).toBeTruthy();

    const rows = await prisma.match.findMany({
      where: { listingId: result.listingId, runId: result.runId },
    });
    expect(rows).toHaveLength(4);

    const offRow = rows.find((r) => r.receiverId === offId);
    expect(offRow).toBeDefined();
    expect(offRow!.eligible).toBe(false);
    expect(offRow!.exclusionReason).toBe("Receiver is inactive");

    const eligibleRows = rows.filter((r) => r.eligible);
    for (const row of eligibleRows) {
      expect(row.rank).toBeGreaterThanOrEqual(1);
      expect(row.explanation.length).toBeGreaterThan(0);
      const breakdown = JSON.parse(row.breakdownJson);
      expect(typeof breakdown).toBe("object");
      expect(breakdown).toHaveProperty("distance");
      expect(breakdown).toHaveProperty("timing");
      expect(breakdown).toHaveProperty("quantity");
      expect(breakdown).toHaveProperty("urgency");
    }
  });
});

describe("offer routing", () => {
  it("offers the donation to the highest-ranked eligible receiver", async () => {
    const result = await post();

    expect(result.offeredReceiverId).toBe(nearId);

    const listing = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: result.listingId },
    });
    expect(listing.status).toBe("OFFERED");
    expect(listing.currentReceiverId).toBe(nearId);

    const claim = await prisma.claim.findFirstOrThrow({
      where: { listingId: result.listingId, status: "OFFERED" },
    });
    expect(claim.receiverId).toBe(nearId);
    expect(claim.activeListingKey).toBe(result.listingId);
  });

  it("notifies the offered receiver with an understandable message", async () => {
    const result = await post();

    const notification = await prisma.notification.findFirstOrThrow({
      where: { recipientType: "RECEIVER", receiverId: nearId, listingId: result.listingId },
    });
    expect(notification.message).toContain("New donation offered");
  });
});

describe("escalation", () => {
  it("moves to the next-ranked eligible receiver when an offer is declined", async () => {
    const result = await post();
    const ranked = await rankedEligibleIds(result.listingId, result.runId);
    const rank2 = ranked[1];
    expect(rank2).toBeDefined();

    const next = await declineOffer({
      listingId: result.listingId,
      receiverId: nearId,
      runId: result.runId,
      now: at(5),
    });
    expect(next.offeredReceiverId).toBe(rank2);

    const declined = await prisma.claim.findFirstOrThrow({
      where: { listingId: result.listingId, receiverId: nearId },
    });
    expect(declined.status).toBe("RELEASED");
    expect(declined.activeListingKey).toBeNull();

    const active = await prisma.claim.findMany({
      where: { activeListingKey: result.listingId },
    });
    expect(active).toHaveLength(1);
    expect(active[0].receiverId).toBe(rank2);
  });

  it("expires an unanswered offer and moves to the next-ranked receiver, then is idempotent", async () => {
    const result = await post();
    const ranked = await rankedEligibleIds(result.listingId, result.runId);
    const rank2 = ranked[1];
    expect(rank2).toBeDefined();

    const sweep = await sweepExpiredOffers({ now: at(31) });
    expect(sweep).toHaveLength(1);
    expect(sweep[0].listingId).toBe(result.listingId);
    expect(sweep[0].expiredReceiverId).toBe(nearId);
    expect(sweep[0].next.offeredReceiverId).toBe(rank2);

    const expiredClaim = await prisma.claim.findFirstOrThrow({
      where: { listingId: result.listingId, receiverId: nearId },
    });
    expect(expiredClaim.status).toBe("EXPIRED");

    // Second sweep at the same instant: nothing due, nothing written.
    const historyBefore = await prisma.statusHistory.count({
      where: { listingId: result.listingId },
    });
    const auditBefore = await prisma.auditLog.count({
      where: { entityId: result.listingId },
    });

    const again = await sweepExpiredOffers({ now: at(31) });
    expect(again).toEqual([]);

    expect(
      await prisma.statusHistory.count({ where: { listingId: result.listingId } }),
    ).toBe(historyBefore);
    expect(
      await prisma.auditLog.count({ where: { entityId: result.listingId } }),
    ).toBe(auditBefore);
  });
});

describe("no simultaneous claims", () => {
  it("does not offer a second receiver while the listing is OFFERED", async () => {
    const result = await post();
    const ranked = await rankedEligibleIds(result.listingId, result.runId);
    const rank2 = ranked[1];
    expect(rank2).toBeDefined();

    const attempt = await offerToNextEligible({
      listingId: result.listingId,
      runId: result.runId,
      now: at(1),
    });
    expect(attempt.status).toBe("OFFERED");
    expect(attempt.offeredReceiverId).toBeNull();

    const activeCount = await prisma.claim.count({
      where: { activeListingKey: result.listingId },
    });
    expect(activeCount).toBe(1);
  });

  it("rejects a claim from a receiver who does not hold the offer", async () => {
    const result = await post();
    const ranked = await rankedEligibleIds(result.listingId, result.runId);
    const rank2 = ranked[1];
    expect(rank2).toBeDefined();

    await expect(
      claimListing({ listingId: result.listingId, receiverId: rank2, now: at(1) }),
    ).rejects.toThrow();
  });
});

describe("claim path", () => {
  it("lets the top receiver claim the offer within the window", async () => {
    const result = await post();

    const claim = await claimListing({
      listingId: result.listingId,
      receiverId: nearId,
      now: at(5),
    });
    expect(claim.status).toBe("CLAIMED");

    const listing = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: result.listingId },
    });
    expect(listing.status).toBe("CLAIMED");
  });
});

describe("exhaustion", () => {
  it("becomes UNPLACED and notifies the caterer once no eligible receiver remains", async () => {
    const result = await post();

    // Decline until the listing leaves OFFERED; capped to avoid an endless loop.
    for (let i = 0; i < 10; i++) {
      const listing = await prisma.foodDonation.findUniqueOrThrow({
        where: { id: result.listingId },
      });
      if (listing.status !== "OFFERED" || !listing.currentReceiverId) {
        break;
      }
      await declineOffer({
        listingId: result.listingId,
        receiverId: listing.currentReceiverId,
        runId: result.runId,
        now: at(i + 1),
      });
    }

    const listing = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: result.listingId },
    });
    expect(listing.status).toBe("UNPLACED");
    expect(listing.currentReceiverId).toBeNull();

    const catererNotes = await prisma.notification.findMany({
      where: { recipientType: "CATERER", listingId: result.listingId },
    });
    expect(catererNotes).toHaveLength(1);
    expect(catererNotes[0].message).toBe("No eligible receiver found; donation is unplaced.");
  });
});

describe("history and audit", () => {
  it("records status history in order and audit entries for the listing", async () => {
    const result = await post();

    await declineOffer({
      listingId: result.listingId,
      receiverId: nearId,
      runId: result.runId,
      now: at(5),
    });
    await sweepExpiredOffers({ now: at(36) });

    // Ties on occurredAt (POSTED and OFFERED share an instant) resolve by insertion order.
    const history = await prisma.statusHistory.findMany({
      where: { listingId: result.listingId },
      orderBy: { occurredAt: "asc" },
    });
    const statuses = history.map((h) => h.toStatus);
    expect(statuses.slice(0, 2)).toEqual(["POSTED", "OFFERED"]);
    expect(statuses.slice(2, 4)).toEqual(["POSTED", "OFFERED"]);

    const audits = await prisma.auditLog.findMany({
      where: { entityId: result.listingId },
    });
    const actions = audits.map((a) => a.action);
    expect(actions).toContain("CREATE");
    expect(actions).toContain("MATCH_RUN");
    expect(actions).toContain("OFFER");
  });
});

describe("validation", () => {
  it("rejects zero quantity and a pickup time not after now", async () => {
    await expect(
      postDonation({
        catererId,
        foodType: "cooked meals",
        quantityKg: 0,
        pickupByAt: PICKUP_BY,
        storageRequirement: "CHILLED",
        now: BASE,
      }),
    ).rejects.toThrow("quantityKg must be > 0");

    await expect(
      postDonation({
        catererId,
        foodType: "cooked meals",
        quantityKg: 40,
        pickupByAt: BASE,
        storageRequirement: "CHILLED",
        now: BASE,
      }),
    ).rejects.toThrow("pickupByAt must be after now");
  });
});
