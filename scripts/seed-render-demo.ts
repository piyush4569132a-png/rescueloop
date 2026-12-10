import { prisma } from "../src/lib/db";

async function main() {
  console.log("Adding RescueLoop demo data...");

  const caterers = [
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

  const receivers = [
    {
      kind: "NGO",
      name: "Demo NGO Hope Sector 62",
      areaName: "Sector 62, Greater Noida",
      latitude: 28.47,
      longitude: 77.5,
    },
    {
      kind: "NGO",
      name: "Demo NGO Knowledge Park",
      areaName: "Knowledge Park, Greater Noida",
      latitude: 28.4745,
      longitude: 77.5045,
    },
    {
      kind: "NGO",
      name: "Demo NGO Far Eastern",
      areaName: "Far Eastern Greater Noida",
      latitude: 28.47,
      longitude: 77.65,
    },
    {
      kind: "COMMUNITY_KITCHEN",
      name: "Demo Kitchen Sector 76",
      areaName: "Sector 76, Greater Noida",
      latitude: 28.4595,
      longitude: 77.523,
    },
    {
      kind: "COMMUNITY_KITCHEN",
      name: "Demo Kitchen Sector 3",
      areaName: "Sector 3, Greater Noida",
      latitude: 28.47,
      longitude: 77.51,
    },
  ];

  const catererIds: string[] = [];

  for (const item of caterers) {
    let row = await prisma.caterer.findFirst({
      where: { name: item.name },
    });

    if (!row) {
      row = await prisma.caterer.create({ data: item });
    }

    catererIds.push(row.id);
  }

  for (const item of receivers) {
    const existing = await prisma.receiver.findFirst({
      where: { name: item.name },
    });

    if (!existing) {
      await prisma.receiver.create({
        data: {
          ...item,
          needKg: 50,
          needLevel: 3,
          isActive: true,
        },
      });
    }
  }

  const scenarios = [
    ["cooked meals", 20, "CHILLED", "gluten,dairy"],
    ["rice and dal", 35, "AMBIENT", ""],
    ["bread and bakery", 25, "AMBIENT", "gluten,eggs"],
    ["fruit and vegetables", 40, "CHILLED", ""],
    ["cooked meals", 60, "FROZEN", "nuts"],
  ] as const;

  for (let i = 0; i < scenarios.length; i++) {
    const [foodType, quantityKg, storageRequirement, allergens] =
      scenarios[i];

    const description = `RescueLoop demo donation ${i + 1}`;

    const existing = await prisma.foodDonation.findFirst({
      where: { description },
    });

    if (!existing) {
      const donation = await prisma.foodDonation.create({
        data: {
          catererId: catererIds[i % catererIds.length],
          foodType,
          description,
          quantityKg,
          pickupByAt: new Date(Date.now() + 3 * 60 * 60 * 1000),
          claimWindowMinutes: 30,
          storageRequirement,
          allergens,
          status: "POSTED",
        },
      });

      await prisma.statusHistory.create({
        data: {
          listingId: donation.id,
          fromStatus: null,
          toStatus: "POSTED",
          actor: `CATERER:${donation.catererId}`,
        },
      });
    }
  }

  console.log("Demo caterers:", await prisma.caterer.count());
  console.log("Demo receivers:", await prisma.receiver.count());
  console.log("Total donations:", await prisma.foodDonation.count());
  console.log("Demo data added successfully.");
}

main()
  .catch((error) => {
    console.error("Demo seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });