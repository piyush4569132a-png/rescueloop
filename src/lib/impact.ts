/**
 * Pure impact-calculation module for the RescueLoop impact dashboard.
 *
 * No database access, no side effects: callers load the rows and pass them in.
 */

export const IMPACT_ASSUMPTIONS = {
  // 0.4 kg per meal is an assumed planning figure, configurable here,
  // not a certified measurement.
  kgPerMeal: 0.4,
} as const;

export const ACTIVE_STATUSES = [
  "POSTED",
  "OFFERED",
  "CLAIMED",
  "COLLECTED",
] as const;

export const SUCCESS_STATUS = "DELIVERED";

export type ActiveStatus = (typeof ACTIVE_STATUSES)[number];

export interface ImpactDonationInput {
  status: string;
  quantityKg: number;
  foodType: string;
  updatedAt: Date;
}

export interface ImpactSummary {
  deliveredKg: number;
  estimatedMealsSaved: number;
  successfulDeliveries: number;
  activeDonations: number;
  activeByStatus: Record<ActiveStatus, number>;
  caterers: number;
  receivers: number;
  deliveredByFoodType: Array<{ foodType: string; kg: number; count: number }>;
  activityByDay: Array<{ day: string; delivered: number; posted: number }>;
}

export interface RecentDonationInput extends ImpactDonationInput {
  id: string;
  catererName: string;
  receiverName: string | null;
  createdAt: Date;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function isActiveStatus(status: string): status is ActiveStatus {
  return (ACTIVE_STATUSES as readonly string[]).includes(status);
}

export function computeImpact(
  donations: ImpactDonationInput[],
  counts: { caterers: number; receivers: number },
  kgPerMeal: number = IMPACT_ASSUMPTIONS.kgPerMeal,
): ImpactSummary {
  if (!Number.isFinite(kgPerMeal) || kgPerMeal <= 0) {
    throw new Error("kgPerMeal must be a positive number");
  }

  const activeByStatus: Record<ActiveStatus, number> = {
    POSTED: 0,
    OFFERED: 0,
    CLAIMED: 0,
    COLLECTED: 0,
  };

  let rawDeliveredKg = 0;
  let successfulDeliveries = 0;
  let activeDonations = 0;

  const byFoodType = new Map<string, { kg: number; count: number }>();
  const byDay = new Map<string, { delivered: number }>();

  for (const d of donations) {
    if (isActiveStatus(d.status)) {
      activeByStatus[d.status] += 1;
      activeDonations += 1;
    }

    if (d.status !== SUCCESS_STATUS) {
      continue;
    }

    rawDeliveredKg += d.quantityKg;
    successfulDeliveries += 1;

    const food = byFoodType.get(d.foodType) ?? { kg: 0, count: 0 };
    food.kg += d.quantityKg;
    food.count += 1;
    byFoodType.set(d.foodType, food);

    // UTC calendar day as YYYY-MM-DD (ISO strings are always UTC).
    const day = d.updatedAt.toISOString().slice(0, 10);
    const dayEntry = byDay.get(day) ?? { delivered: 0 };
    dayEntry.delivered += 1;
    byDay.set(day, dayEntry);
  }

  const deliveredByFoodType = Array.from(byFoodType.entries())
    .map(([foodType, v]) => ({ foodType, kg: round1(v.kg), count: v.count }))
    .sort((a, b) => b.kg - a.kg || a.foodType.localeCompare(b.foodType));

  // posted is 0 here because updatedAt cannot show when a donation was posted;
  // only delivery activity can be placed on a day from the available data.
  const activityByDay = Array.from(byDay.entries())
    .map(([day, v]) => ({ day, delivered: v.delivered, posted: 0 }))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));

  return {
    deliveredKg: round1(rawDeliveredKg),
    estimatedMealsSaved: Math.floor(rawDeliveredKg / kgPerMeal),
    successfulDeliveries,
    activeDonations,
    activeByStatus,
    caterers: counts.caterers,
    receivers: counts.receivers,
    deliveredByFoodType,
    activityByDay,
  };
}

export function recentDelivered(
  donations: RecentDonationInput[],
  limit: number = 10,
): RecentDonationInput[] {
  return donations
    .filter((d) => d.status === SUCCESS_STATUS)
    .sort((a, b) => {
      const diff = b.updatedAt.getTime() - a.updatedAt.getTime();
      if (diff !== 0) return diff;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })
    .slice(0, limit);
}
