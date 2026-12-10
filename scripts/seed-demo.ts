/**
 * LOCAL-ONLY demo seed for RescueLoop.
 *
 * Wipes every table (FK-safe order) and reseeds synthetic "Demo" fixtures at
 * Greater Noida area level, then drives a few listings through the real
 * workflow functions so each status is represented.
 *
 * Run with:  npm run db:seed   (from rescue-surplus/)
 */
import { existsSync, readFileSync } from "fs";
import { resolve } from "path";
import type { StorageRequirement } from "../src/lib/workflow";

const ALLOWED_DATABASE_URLS = ["file:./dev.db", "file:./prisma/dev.db"];
const MINUTE_MS = 60_000;
const CLAIM_WINDOW_MINUTES = 30;
const PICKUP_IN_MINUTES = 180;

function fail(message: string): never {
  console.error(`SEED REFUSED: ${message}`);
  process.exit(1);
}

/** Reads DATABASE_URL from rescue-surplus/.env without printing the file. */
function readDatabaseUrlFromEnvFile(): string | undefined {
  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) {
    return undefined;
  }
  const line = readFileSync(envPath, "utf8")
    .split(/\r?\n/)
    .find((l) => /^\s*DATABASE_URL\s*=/.test(l));
  if (!line) {
    return undefined;
  }
  let value = line.slice(line.indexOf("=") + 1).trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }
  return value;
}

const CATERERS = [
  {
    name: "Demo Caterer Sector 62",
    areaName: "Sector 62, Greater Noida",
    latitude: 28.47,
    longitude: 77.5,
  },
  {
    name: "Demo Caterer Sector 76",
    areaName: "Sector 76, Greater Noida",
    latitude: 28.4595,
    longitude: 77.523,
  },
  {
    name: "Demo Caterer Knowledge Park",
    areaName: "Knowledge Park, Greater Noida",
    latitude: 28.4745,
    longitude: 77.5045,
  },
];

const RECEIVERS: Array<{
  kind: "NGO" | "COMMUNITY_KITCHEN";
  name: string;
  areaName: string;
  latitude: number;
  longitude: number;
  isActive: boolean;
}> = [
  {
    kind: "NGO",
    name: "Demo NGO Hope Sector 62",
    areaName: "Sector 62, Greater Noida",
    latitude: 28.47,
    longitude: 77.5,
    isActive: true,
  },
  {
    kind: "NGO",
    name: "Demo NGO Knowledge Park",
    areaName: "Knowledge Park, Greater Noida",
    latitude: 28.4745,
    longitude: 77.5045,
    isActive: true,
  },
  {
    kind: "NGO",
    name: "Demo NGO Far Eastern",
    areaName: "Far Eastern Greater Noida",
    latitude: 28.47,
    longitude: 77.65,
    isActive: true,
  },
  {
    kind: "COMMUNITY_KITCHEN",
    name: "Demo Kitchen Sector 76",
    areaName: "Sector 76, Greater Noida",
    latitude: 28.4595,
    longitude: 77.523,
    isActive: true,
  },
  {
    kind: "COMMUNITY_KITCHEN",
    name: "Demo Kitchen Sector 3",
    areaName: "Sector 3, Greater Noida",
    latitude: 28.47,
    longitude: 77.51,
    isActive: true,
  },
  {
    kind: "NGO",
    name: "Demo NGO Inactive",
    areaName: "Sector 62, Greater Noida",
    latitude: 28.47,
    longitude: 77.5,
    isActive: false,
  },
];

const STAGE_ORDER = ["POSTED", "OFFERED", "CLAIMED", "COLLECTED", "DELIVERED"] as const;
type Stage = (typeof STAGE_ORDER)[number];

interface ScenarioSpec {
  label: string;
  stage: Stage;
  catererIndex: number;
  foodType: string;
  quantityKg: number;
  storageRequirement: StorageRequirement;
  allergens: string;
}

const SCENARIOS: ScenarioSpec[] = [
  {
    label: "newly posted",
    stage: "POSTED",
    catererIndex: 0,
    foodType: "cooked meals",
    quantityKg: 20,
    storageRequirement: "CHILLED",
    allergens: "gluten,dairy",
  },
  {
    label: "offered",
    stage: "OFFERED",
    catererIndex: 1,
    foodType: "rice and dal",
    quantityKg: 35,
    storageRequirement: "AMBIENT",
    allergens: "",
  },
  {
    label: "claimed",
    stage: "CLAIMED",
    catererIndex: 2,
    foodType: "bread and bakery",
    quantityKg: 25,
    storageRequirement: "AMBIENT",
    allergens: "gluten,eggs",
  },
  {
    label: "collected",
    stage: "COLLECTED",
    catererIndex: 0,
    foodType: "fruit and vegetables",
    quantityKg: 40,
    storageRequirement: "CHILLED",
    allergens: "",
  },
  {
    label: "delivered",
    stage: "DELIVERED",
    catererIndex: 1,
    foodType: "cooked meals",
    quantityKg: 60,
    storageRequirement: "FROZEN",
    allergens: "nuts",
  },
];

async function main(): Promise<void> {
  // ---- Safety guards (before any database client is created) ----
  if (process.env.NODE_ENV === "production") {
    fail("NODE_ENV is production. This script only seeds local development databases.");
  }

  const databaseUrl = process.env.DATABASE_URL || readDatabaseUrlFromEnvFile();
  if (!databaseUrl) {
    fail("DATABASE_URL is not set in the environment or in rescue-surplus/.env.");
  }
  // Do not echo the value on refusal: it may carry credentials if it is not a local file.
  if (!databaseUrl.startsWith("file:") || !ALLOWED_DATABASE_URLS.includes(databaseUrl)) {
    fail(
      `DATABASE_URL must be exactly one of ${ALLOWED_DATABASE_URLS.join(" or ")} (local SQLite only).`,
    );
  }

  process.env.DATABASE_URL = databaseUrl;
  console.log(`Seeding LOCAL SQLite database only: ${databaseUrl}`);

  // Imported after the guards so the Prisma client is created with the verified URL.
  const { prisma } = await import("../src/lib/db");
  const { postDonation } = await import("../src/lib/workflow");
  const { claimListing, collectListing, deliverListing } = await import("../src/lib/claims");

  try {
    // ---- Idempotent wipe (FK-safe order) ----
    await prisma.auditLog.deleteMany();
    await prisma.notification.deleteMany();
    await prisma.statusHistory.deleteMany();
    await prisma.match.deleteMany();
    await prisma.claim.deleteMany();
    await prisma.foodDonation.deleteMany();
    await prisma.receiver.deleteMany();
    await prisma.caterer.deleteMany();

    // ---- Fixtures ----
    const catererIds: string[] = [];
    for (const c of CATERERS) {
      const created = await prisma.caterer.create({ data: c });
      catererIds.push(created.id);
    }

    for (const r of RECEIVERS) {
      await prisma.receiver.create({
        data: { ...r, needKg: 50, needLevel: 3 },
      });
    }

    // ---- Scenarios ----
    const now = new Date();
    const pickupByAt = new Date(now.getTime() + PICKUP_IN_MINUTES * MINUTE_MS);
    const scenarioResults: Array<{
      listingId: string;
      description: string;
      status: string;
      receiver: string;
    }> = [];

    for (const spec of SCENARIOS) {
      const catererId = catererIds[spec.catererIndex];
      const description = `Demo ${spec.label}: ${spec.foodType}, ${spec.quantityKg} kg`;
      const reaches = (s: Stage): boolean =>
        STAGE_ORDER.indexOf(spec.stage) >= STAGE_ORDER.indexOf(s);

      let listingId: string;

      if (spec.stage === "POSTED") {
        // Created directly so it stays POSTED (no matching or offer).
        const listing = await prisma.foodDonation.create({
          data: {
            catererId,
            foodType: spec.foodType,
            description,
            quantityKg: spec.quantityKg,
            pickupByAt,
            claimWindowMinutes: CLAIM_WINDOW_MINUTES,
            storageRequirement: spec.storageRequirement,
            allergens: spec.allergens,
            status: "POSTED",
            createdAt: now,
          },
        });
        await prisma.statusHistory.create({
          data: {
            listingId: listing.id,
            fromStatus: null,
            toStatus: "POSTED",
            actor: `CATERER:${catererId}`,
            occurredAt: now,
          },
        });
        listingId = listing.id;
      } else {
        const posted = await postDonation({
          catererId,
          foodType: spec.foodType,
          quantityKg: spec.quantityKg,
          pickupByAt,
          storageRequirement: spec.storageRequirement,
          allergens: spec.allergens,
          claimWindowMinutes: CLAIM_WINDOW_MINUTES,
          description,
          now,
        });
        if (posted.offeredReceiverId === null) {
          throw new Error(
            `${description}: matching offered to no receiver (status ${posted.status})`,
          );
        }
        listingId = posted.listingId;
        const receiverId = posted.offeredReceiverId;

        if (reaches("CLAIMED")) {
          await claimListing({ listingId, receiverId, now });
        }
        if (reaches("COLLECTED")) {
          await collectListing({ listingId, receiverId, now });
        }
        if (reaches("DELIVERED")) {
          await deliverListing({ listingId, receiverId, now });
        }
      }

      const row = await prisma.foodDonation.findUniqueOrThrow({
        where: { id: listingId },
        include: { currentReceiver: true },
      });
      scenarioResults.push({
        listingId,
        description,
        status: row.status,
        receiver: row.currentReceiver?.name ?? "(none)",
      });
    }

    // ---- Summary ----
    const counts = {
      Caterer: await prisma.caterer.count(),
      Receiver: await prisma.receiver.count(),
      FoodDonation: await prisma.foodDonation.count(),
      Claim: await prisma.claim.count(),
      Match: await prisma.match.count(),
      StatusHistory: await prisma.statusHistory.count(),
      Notification: await prisma.notification.count(),
      AuditLog: await prisma.auditLog.count(),
    };

    console.log("\nRow counts:");
    console.table(counts);

    console.log("Scenarios:");
    for (const s of scenarioResults) {
      console.log(
        `- listingId=${s.listingId}\n    description=${s.description}\n    status=${s.status}\n    currentReceiver=${s.receiver}`,
      );
    }
    console.log("\nSeed complete.");
  } finally {
    await prisma.$disconnect();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err: unknown) => {
    console.error("Seed failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
