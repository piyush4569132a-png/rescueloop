import { describe, it, expect } from "vitest";
import {
  IMPACT_ASSUMPTIONS,
  computeImpact,
  recentDelivered,
  type ImpactDonationInput,
  type RecentDonationInput,
} from "./impact";

const COUNTS = { caterers: 0, receivers: 0 };

function row(
  status: string,
  quantityKg: number,
  overrides: Partial<ImpactDonationInput> = {},
): ImpactDonationInput {
  return {
    status,
    quantityKg,
    foodType: "cooked meals",
    updatedAt: new Date("2026-03-10T10:00:00Z"),
    ...overrides,
  };
}

const MIXED: ImpactDonationInput[] = [
  row("POSTED", 10),
  row("OFFERED", 20),
  row("CLAIMED", 30),
  row("COLLECTED", 40),
  row("DELIVERED", 5),
  row("DELIVERED", 7.5),
];

describe("computeImpact", () => {
  it("counts only DELIVERED toward deliveredKg and successfulDeliveries", () => {
    const s = computeImpact(MIXED, COUNTS);
    expect(s.deliveredKg).toBe(12.5);
    expect(s.successfulDeliveries).toBe(2);
  });

  it("counts active donations and breaks them down by status; DELIVERED is not active", () => {
    const s = computeImpact(MIXED, COUNTS);
    expect(s.activeDonations).toBe(4);
    expect(s.activeByStatus).toEqual({
      POSTED: 1,
      OFFERED: 1,
      CLAIMED: 1,
      COLLECTED: 1,
    });
  });

  it("estimates meals with the default 0.4 kg per meal", () => {
    expect(computeImpact(MIXED, COUNTS).estimatedMealsSaved).toBe(31);
    expect(computeImpact([], COUNTS).estimatedMealsSaved).toBe(0);
  });

  it("uses a custom kgPerMeal when given", () => {
    const s = computeImpact([row("DELIVERED", 10)], COUNTS, 0.5);
    expect(s.estimatedMealsSaved).toBe(20);
  });

  it("throws for a non-positive or non-finite kgPerMeal", () => {
    expect(() => computeImpact([], COUNTS, 0)).toThrow(
      "kgPerMeal must be a positive number",
    );
    expect(() => computeImpact([], COUNTS, -1)).toThrow(
      "kgPerMeal must be a positive number",
    );
    expect(() => computeImpact([], COUNTS, NaN)).toThrow(
      "kgPerMeal must be a positive number",
    );
  });

  it("returns zeros, empty arrays, and counts from the counts argument for empty input", () => {
    const s = computeImpact([], { caterers: 3, receivers: 5 });
    expect(s.deliveredKg).toBe(0);
    expect(s.estimatedMealsSaved).toBe(0);
    expect(s.successfulDeliveries).toBe(0);
    expect(s.activeDonations).toBe(0);
    expect(s.activeByStatus).toEqual({
      POSTED: 0,
      OFFERED: 0,
      CLAIMED: 0,
      COLLECTED: 0,
    });
    expect(s.caterers).toBe(3);
    expect(s.receivers).toBe(5);
    expect(s.deliveredByFoodType).toEqual([]);
    expect(s.activityByDay).toEqual([]);
  });

  it("rounds deliveredKg to one decimal place", () => {
    const s = computeImpact(
      [row("DELIVERED", 0.123), row("DELIVERED", 0.456)],
      COUNTS,
    );
    expect(s.deliveredKg).toBe(0.6);
  });

  it("groups deliveredByFoodType, sums correctly, and sorts by kg desc then foodType asc", () => {
    const s = computeImpact(
      [
        row("DELIVERED", 5, { foodType: "bread" }),
        row("DELIVERED", 5, { foodType: "rice" }),
        row("DELIVERED", 2, { foodType: "bread" }),
        row("DELIVERED", 10, { foodType: "cooked meals" }),
        row("POSTED", 99, { foodType: "bread" }),
      ],
      COUNTS,
    );
    expect(s.deliveredByFoodType).toEqual([
      { foodType: "cooked meals", kg: 10, count: 1 },
      { foodType: "bread", kg: 7, count: 2 },
      { foodType: "rice", kg: 5, count: 1 },
    ]);
  });

  it("sorts equal-kg food types by foodType ascending", () => {
    const s = computeImpact(
      [
        row("DELIVERED", 4, { foodType: "rice" }),
        row("DELIVERED", 4, { foodType: "bread" }),
      ],
      COUNTS,
    );
    expect(s.deliveredByFoodType.map((f) => f.foodType)).toEqual([
      "bread",
      "rice",
    ]);
  });

  it("merges same-day DELIVERED rows, separates other days, sorts ascending, ignores non-delivered", () => {
    const s = computeImpact(
      [
        row("DELIVERED", 1, { updatedAt: new Date("2026-03-12T08:00:00Z") }),
        row("DELIVERED", 1, { updatedAt: new Date("2026-03-10T23:59:00Z") }),
        row("DELIVERED", 1, { updatedAt: new Date("2026-03-10T00:00:00Z") }),
        row("POSTED", 1, { updatedAt: new Date("2026-03-11T10:00:00Z") }),
        row("OFFERED", 1, { updatedAt: new Date("2026-03-11T10:00:00Z") }),
      ],
      COUNTS,
    );
    expect(s.activityByDay).toEqual([
      { day: "2026-03-10", delivered: 2, posted: 0 },
      { day: "2026-03-12", delivered: 1, posted: 0 },
    ]);
  });
});

describe("IMPACT_ASSUMPTIONS", () => {
  it("documents 0.4 kg per meal", () => {
    expect(IMPACT_ASSUMPTIONS.kgPerMeal).toBe(0.4);
  });
});

describe("recentDelivered", () => {
  function donation(
    id: string,
    status: string,
    updatedAt: Date,
  ): RecentDonationInput {
    return {
      id,
      status,
      quantityKg: 1,
      foodType: "cooked meals",
      updatedAt,
      catererName: "Caterer",
      receiverName: "Receiver",
      createdAt: updatedAt,
    };
  }

  it("excludes non-DELIVERED rows, sorts by updatedAt desc, and respects the limit", () => {
    const result = recentDelivered(
      [
        donation("a", "DELIVERED", new Date("2026-03-10T10:00:00Z")),
        donation("b", "POSTED", new Date("2026-03-20T10:00:00Z")),
        donation("c", "DELIVERED", new Date("2026-03-12T10:00:00Z")),
        donation("d", "DELIVERED", new Date("2026-03-15T10:00:00Z")),
      ],
      2,
    );
    expect(result.map((r) => r.id)).toEqual(["d", "c"]);
  });

  it("uses id ascending as tie-breaker for equal updatedAt", () => {
    const same = new Date("2026-03-10T10:00:00Z");
    const result = recentDelivered([
      donation("z", "DELIVERED", same),
      donation("m", "DELIVERED", same),
    ]);
    expect(result.map((r) => r.id)).toEqual(["m", "z"]);
  });
});
