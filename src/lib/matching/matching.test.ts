import { describe, it, expect } from "vitest";
import {
  scoreReceiver,
  rankReceivers,
  haversineKm,
  assertWeightsSumTo100,
  MATCHING_CONFIG,
  type DonationInput,
  type ReceiverInput,
  type ScoreResult,
} from "./index";

// ---- Synthetic fixtures (Greater Noida area) ----

const NOW = new Date("2025-01-10T10:00:00Z");
const DONOR_LAT = 28.47;
const DONOR_LNG = 77.5;
const KM_PER_DEG_LAT = 111.19;

type Eligible = Extract<ScoreResult, { eligible: true }>;

function minutesAfterNow(minutes: number): Date {
  return new Date(NOW.getTime() + minutes * 60_000);
}

function makeDonation(overrides: Partial<DonationInput> = {}): DonationInput {
  return {
    id: "D1",
    quantityKg: 40,
    pickupByAt: minutesAfterNow(120),
    latitude: DONOR_LAT,
    longitude: DONOR_LNG,
    ...overrides,
  };
}

function makeReceiver(overrides: Partial<ReceiverInput> = {}): ReceiverInput {
  return {
    id: "R1",
    name: "Receiver",
    kind: "NGO",
    latitude: DONOR_LAT,
    longitude: DONOR_LNG,
    needKg: 50,
    needLevel: 3,
    isActive: true,
    ...overrides,
  };
}

// Point due north of the donor at approximately `km` kilometres.
function northKm(km: number): number {
  return DONOR_LAT + km / KM_PER_DEG_LAT;
}

// Narrowing helpers so assertions read cleanly and type-check.
function eligibleOf(result: ScoreResult): Eligible {
  if (!result.eligible) {
    throw new Error(`expected eligible result, got exclusion: ${result.exclusionReason}`);
  }
  return result;
}

function reasonOf(result: ScoreResult): string {
  if (result.eligible) {
    throw new Error("expected exclusion, got eligible result");
  }
  return result.exclusionReason;
}

// ---- Weights ----

describe("matching weights", () => {
  // Weights must total exactly 100.
  it("assertWeightsSumTo100 passes for the default config", () => {
    expect(() => assertWeightsSumTo100(MATCHING_CONFIG)).not.toThrow();
  });

  it("assertWeightsSumTo100 throws when weights sum to 99", () => {
    const bad = {
      ...MATCHING_CONFIG,
      weights: { ...MATCHING_CONFIG.weights, urgency: 19 },
    };
    expect(() => assertWeightsSumTo100(bad)).toThrow();
  });
});

// ---- Haversine ----

describe("haversineKm", () => {
  // Identical points have zero distance.
  it("returns 0 for identical points", () => {
    expect(haversineKm(DONOR_LAT, DONOR_LNG, DONOR_LAT, DONOR_LNG)).toBe(0);
  });

  // One degree of latitude is about 111.2 km.
  it("returns about 111.2 km for one degree of latitude", () => {
    const km = haversineKm(0, 0, 1, 0);
    expect(Math.abs(km - 111.2)).toBeLessThan(0.5);
  });
});

// ---- Distance factor ----

describe("distance factor", () => {
  // Receiver at the donor's exact location gets full distance points.
  it("gives full distance score at the donor's exact location", () => {
    const result = eligibleOf(scoreReceiver(makeDonation(), makeReceiver(), NOW));
    expect(result.factors.distance.score).toBe(30);
    expect(result.factors.distance.rawKm).toBe(0);
  });

  // About 20 km away is beyond the 15 km zero-score threshold.
  it("gives zero distance score at about 20 km", () => {
    const donation = makeDonation({ pickupByAt: minutesAfterNow(600) });
    const receiver = makeReceiver({ latitude: DONOR_LAT + 0.18 });
    const result = eligibleOf(scoreReceiver(donation, receiver, NOW));
    expect(result.factors.distance.rawKm).toBeGreaterThan(15);
    expect(result.factors.distance.score).toBe(0);
  });

  // 9 km sits midway between 3 km (full) and 15 km (zero): 30 * (15-9)/(15-3) = 15.
  it("gives linear midpoint distance score at 9 km", () => {
    const receiver = makeReceiver({ latitude: northKm(9) });
    const result = eligibleOf(scoreReceiver(makeDonation(), receiver, NOW));
    expect(result.factors.distance.rawKm).toBeCloseTo(9, 0);
    expect(result.factors.distance.score).toBeCloseTo(15, 0);
  });
});

// ---- Timing factor ----

describe("timing factor", () => {
  // Spare time of at least 60 minutes earns full timing points.
  it("gives full timing score when spare time is at least 60 minutes", () => {
    const result = eligibleOf(scoreReceiver(makeDonation(), makeReceiver(), NOW));
    expect(result.factors.timing.score).toBe(25);
  });

  // 30 minutes of spare time earns half the timing points.
  it("gives partial timing score for 30 minutes of spare time", () => {
    // Travel is 0 at the donor's location and buffer is 10 min, so spare = 40 - 10 = 30.
    const donation = makeDonation({ pickupByAt: minutesAfterNow(40) });
    const result = eligibleOf(scoreReceiver(donation, makeReceiver(), NOW));
    expect(result.factors.timing.slackMinutes).toBeCloseTo(30, 1);
    expect(result.factors.timing.score).toBeCloseTo(12.5, 1);
  });
});

// ---- Exclusions ----

describe("receiver exclusions", () => {
  // Inactive receivers are never eligible.
  it("excludes an inactive receiver", () => {
    const result = scoreReceiver(makeDonation(), makeReceiver({ isActive: false }), NOW);
    expect(result.eligible).toBe(false);
    expect(reasonOf(result)).toBe("Receiver is inactive");
  });

  // needLevel outside 1..5 is invalid need data.
  it("excludes a receiver with needLevel 6", () => {
    const result = scoreReceiver(makeDonation(), makeReceiver({ needLevel: 6 }), NOW);
    expect(reasonOf(result)).toBe("Invalid receiver need data");
  });

  // needKg of 0 is invalid need data.
  it("excludes a receiver with needKg 0", () => {
    const result = scoreReceiver(makeDonation(), makeReceiver({ needKg: 0 }), NOW);
    expect(reasonOf(result)).toBe("Invalid receiver need data");
  });

  // A donation with zero quantity cannot be matched.
  it("excludes every receiver when donation quantityKg is 0", () => {
    const result = scoreReceiver(makeDonation({ quantityKg: 0 }), makeReceiver(), NOW);
    expect(reasonOf(result)).toBe("Invalid donation quantity");
  });

  // At the pickup-by instant the window is closed.
  it("excludes when now equals pickupByAt", () => {
    const donation = makeDonation({ pickupByAt: NOW });
    const result = scoreReceiver(donation, makeReceiver(), NOW);
    expect(reasonOf(result)).toBe("Pickup-by time has passed");
  });

  // Travel (~24 min) plus buffer (10 min) exceeds a 20-minute window.
  it("excludes a far receiver with a tight pickup window", () => {
    const donation = makeDonation({ pickupByAt: minutesAfterNow(20) });
    const receiver = makeReceiver({ latitude: northKm(10) });
    const result = scoreReceiver(donation, receiver, NOW);
    const reason = reasonOf(result);
    expect(reason.startsWith("Cannot reach before pickup-by time (short by ")).toBe(true);
    expect(reason.endsWith(" min)")).toBe(true);
  });
});

// ---- Quantity factor ----

describe("quantity factor", () => {
  // 40 kg donation vs 50 kg need gives ratio 0.8 and 20 points.
  it("gives ratio 0.8 and score 20 for 40 kg vs 50 kg", () => {
    const result = eligibleOf(scoreReceiver(makeDonation(), makeReceiver({ needKg: 50 }), NOW));
    expect(result.factors.quantity.ratio).toBeCloseTo(0.8, 5);
    expect(result.factors.quantity.score).toBeCloseTo(20, 5);
  });

  // Equal quantities give ratio 1 and full points.
  it("gives ratio 1 and score 25 when quantities are equal", () => {
    const result = eligibleOf(scoreReceiver(makeDonation(), makeReceiver({ needKg: 40 }), NOW));
    expect(result.factors.quantity.ratio).toBe(1);
    expect(result.factors.quantity.score).toBe(25);
  });
});

// ---- Urgency factor ----

describe("urgency factor", () => {
  // Need level maps linearly: 1 -> 0, 3 -> 10, 5 -> 20 points.
  it("maps need levels 1, 3, 5 to urgency 0, 10, 20", () => {
    const low = eligibleOf(scoreReceiver(makeDonation(), makeReceiver({ needLevel: 1 }), NOW));
    const mid = eligibleOf(scoreReceiver(makeDonation(), makeReceiver({ needLevel: 3 }), NOW));
    const high = eligibleOf(scoreReceiver(makeDonation(), makeReceiver({ needLevel: 5 }), NOW));
    expect(low.factors.urgency.score).toBe(0);
    expect(mid.factors.urgency.score).toBe(10);
    expect(high.factors.urgency.score).toBe(20);
  });
});

// ---- Total score ----

describe("total score", () => {
  // Total must equal the sum of the four factor scores and stay within 0..100.
  it("equals the sum of factor scores and stays within 0..100", () => {
    const inputs: Array<Partial<ReceiverInput>> = [
      {},
      { latitude: northKm(9), needLevel: 5, needKg: 20 },
      { latitude: northKm(14), needLevel: 1, needKg: 200 },
    ];
    for (const overrides of inputs) {
      const result = eligibleOf(scoreReceiver(makeDonation(), makeReceiver(overrides), NOW));
      const sum =
        result.factors.distance.score +
        result.factors.timing.score +
        result.factors.quantity.score +
        result.factors.urgency.score;
      expect(result.totalScore).toBeCloseTo(sum, 5);
      expect(result.totalScore).toBeGreaterThanOrEqual(0);
      expect(result.totalScore).toBeLessThanOrEqual(100);
      expect(typeof result.explanation).toBe("string");
      expect(result.explanation.length).toBeGreaterThan(0);
    }
  });
});

// ---- Ranking ----

describe("rankReceivers", () => {
  // Higher total scores rank first, with ranks 1..n matching position.
  it("sorts eligible receivers by totalScore descending with sequential ranks", () => {
    const receivers = [
      makeReceiver({ id: "R-far", latitude: DONOR_LAT + 0.15, needLevel: 1 }),
      makeReceiver({ id: "R-near", latitude: DONOR_LAT, needLevel: 3 }),
      makeReceiver({ id: "R-mid", latitude: DONOR_LAT + 0.1, needLevel: 5 }),
    ];
    const { ranked } = rankReceivers(makeDonation(), receivers, NOW);

    expect(ranked.map((r) => r.receiverId)).toEqual(["R-near", "R-mid", "R-far"]);
    for (let i = 0; i < ranked.length; i++) {
      expect(ranked[i].rank).toBe(i + 1);
      if (i > 0) {
        expect(ranked[i - 1].totalScore).toBeGreaterThanOrEqual(ranked[i].totalScore);
      }
    }
  });

  // Equal scores and distance break ties by receiverId ascending.
  it("breaks exact ties by receiverId ascending", () => {
    const receivers = [
      makeReceiver({ id: "R-B" }),
      makeReceiver({ id: "R-A" }),
    ];
    const { ranked } = rankReceivers(makeDonation(), receivers, NOW);
    expect(ranked.map((r) => r.receiverId)).toEqual(["R-A", "R-B"]);
    expect(ranked[0].totalScore).toBe(ranked[1].totalScore);
  });

  // Identical inputs must produce identical output.
  it("is deterministic across repeated calls", () => {
    const receivers = [
      makeReceiver({ id: "R-1", latitude: northKm(5) }),
      makeReceiver({ id: "R-2", latitude: northKm(12), needLevel: 5 }),
      makeReceiver({ id: "R-3", isActive: false }),
    ];
    const a = rankReceivers(makeDonation(), receivers, NOW);
    const b = rankReceivers(makeDonation(), receivers, NOW);
    expect(a).toEqual(b);
  });

  // Excluded receivers go to their own list, sorted by receiverId ascending.
  it("returns excluded receivers separately, sorted by receiverId", () => {
    const receivers = [
      makeReceiver({ id: "R-Z", isActive: false }),
      makeReceiver({ id: "R-OK" }),
      makeReceiver({ id: "R-M", needLevel: 9 }),
    ];
    const { ranked, excluded } = rankReceivers(makeDonation(), receivers, NOW);
    expect(ranked.map((r) => r.receiverId)).toEqual(["R-OK"]);
    expect(excluded.map((r) => r.receiverId)).toEqual(["R-M", "R-Z"]);
  });
});

// ---- Boundary ----

describe("pickup window boundary", () => {
  // Spare exactly 0 is not negative, so the receiver is still eligible.
  it("keeps a receiver eligible when spare time is exactly 0", () => {
    // Travel is 0 at the donor's location and buffer is 10 min; 10 min remain, so spare = 0.
    const donation = makeDonation({ pickupByAt: minutesAfterNow(10) });
    const result = eligibleOf(scoreReceiver(donation, makeReceiver(), NOW));
    expect(result.factors.timing.slackMinutes).toBeCloseTo(0, 5);
    expect(result.factors.timing.score).toBeCloseTo(0, 5);
  });
});
