import { describe, it, expect, beforeEach, vi } from "vitest";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { postDonation } from "@/lib/workflow";
import {
  acceptOffer,
  declineOfferAction,
} from "@/app/receiver/[id]/actions";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ assertPersona: vi.fn(async () => undefined) }));

// The server actions use real time (new Date()), so donations for the action
// tests are posted with the real clock and a claim window that is still live.
const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000);

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    data.append(key, value);
  }
  return data;
}

let catererId: string;
let nearId: string;
let midId: string;
let listingId: string;
let runId: string;
let offeredId: string;
let otherId: string;

async function postLive(now: Date) {
  return postDonation({
    catererId,
    foodType: "cooked meals",
    quantityKg: 40,
    pickupByAt: new Date(now.getTime() + 180 * 60_000),
    storageRequirement: "CHILLED",
    claimWindowMinutes: 30,
    now,
  });
}

beforeEach(async () => {
  vi.clearAllMocks();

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
      areaName: "Sector 62, Greater Noida",
      latitude: 28.47,
      longitude: 77.5,
    },
  });
  catererId = caterer.id;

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
      areaName: "Sector 62, Greater Noida",
      latitude: 28.47 + 9 / 111.19,
      longitude: 77.5,
      needKg: 50,
      needLevel: 3,
      isActive: true,
    },
  });
  nearId = near.id;
  midId = mid.id;

  const posted = await postLive(new Date());
  listingId = posted.listingId;
  runId = posted.runId;
  offeredId = posted.offeredReceiverId as string;
  otherId = offeredId === nearId ? midId : nearId;
});

describe("acceptOffer", () => {
  // 1. Happy path
  it("claims the listing for the offered receiver and revalidates the page", async () => {
    await acceptOffer(form({ listingId, receiverId: offeredId }));

    const listing = await prisma.foodDonation.findUniqueOrThrow({ where: { id: listingId } });
    expect(listing.status).toBe("CLAIMED");

    const claim = await prisma.claim.findFirstOrThrow({
      where: { listingId, receiverId: offeredId },
    });
    expect(claim.status).toBe("CLAIMED");
    expect(claim.activeListingKey).toBe(listingId);

    expect(revalidatePath).toHaveBeenCalledWith(`/receiver/${offeredId}`);
  });

  // 2. Wrong receiver
  it("rejects a receiver who is not the current offer holder", async () => {
    await expect(
      acceptOffer(form({ listingId, receiverId: otherId })),
    ).rejects.toThrow();

    const listing = await prisma.foodDonation.findUniqueOrThrow({ where: { id: listingId } });
    expect(listing.status).toBe("OFFERED");
    expect(listing.currentReceiverId).toBe(offeredId);
  });

  // 3. Claim window closed
  it("rejects acceptance after the claim window has passed", async () => {
    const stale = await postLive(minutesFromNow(-60));
    const staleOffered = stale.offeredReceiverId as string;

    await expect(
      acceptOffer(form({ listingId: stale.listingId, receiverId: staleOffered })),
    ).rejects.toThrow();

    const listing = await prisma.foodDonation.findUniqueOrThrow({
      where: { id: stale.listingId },
    });
    expect(listing.status).toBe("OFFERED");
  });

  // 6. Missing receiverId
  it("rejects when receiverId is missing", async () => {
    await expect(acceptOffer(form({ listingId }))).rejects.toThrow(Error);
  });

  // 7. Duplicate protection through the action
  it("rejects a second accept and keeps exactly one active claim", async () => {
    await acceptOffer(form({ listingId, receiverId: offeredId }));

    await expect(
      acceptOffer(form({ listingId, receiverId: offeredId })),
    ).rejects.toThrow();

    const activeCount = await prisma.claim.count({
      where: { activeListingKey: listingId },
    });
    expect(activeCount).toBe(1);
  });

  // 8. Audit and history
  it("writes a CLAIMED status history row and a CLAIM audit log", async () => {
    await acceptOffer(form({ listingId, receiverId: offeredId }));

    const history = await prisma.statusHistory.findMany({ where: { listingId } });
    expect(
      history.some(
        (h) => h.toStatus === "CLAIMED" && h.actor === `RECEIVER:${offeredId}`,
      ),
    ).toBe(true);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "CLAIM", entityId: listingId },
    });
    expect(audit).not.toBeNull();
  });
});

describe("declineOfferAction", () => {
  // 4. Decline moves the offer on
  it("releases the decliner's claim and moves the offer to the next eligible receiver", async () => {
    await declineOfferAction(form({ listingId, receiverId: offeredId, runId }));

    const eligible = await prisma.match.findMany({
      where: { listingId, runId, eligible: true },
      orderBy: { rank: "asc" },
    });
    const listing = await prisma.foodDonation.findUniqueOrThrow({ where: { id: listingId } });

    if (eligible.length >= 2) {
      expect(listing.status).toBe("OFFERED");
      expect(listing.currentReceiverId).toBe(eligible[1].receiverId);
    } else {
      expect(listing.status).toBe("UNPLACED");
    }

    const released = await prisma.claim.findFirstOrThrow({
      where: { listingId, receiverId: offeredId },
    });
    expect(released.status).toBe("RELEASED");
    expect(released.activeListingKey).toBeNull();

    expect(revalidatePath).toHaveBeenCalledWith(`/receiver/${offeredId}`);
  });

  // 5. Missing fields
  it("rejects when listingId is empty", async () => {
    await expect(
      declineOfferAction(form({ listingId: "", receiverId: offeredId, runId })),
    ).rejects.toThrow(Error);
  });
});
