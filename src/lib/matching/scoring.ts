import { MATCHING_CONFIG, type MatchingConfig } from "./config";

const EARTH_RADIUS_KM = 6371;
const MS_PER_MINUTE = 60_000;

export interface DonationInput {
  id: string;
  quantityKg: number;
  pickupByAt: Date;
  latitude: number;
  longitude: number;
}

export interface ReceiverInput {
  id: string;
  name: string;
  kind: "NGO" | "COMMUNITY_KITCHEN";
  latitude: number;
  longitude: number;
  needKg: number;
  needLevel: number;
  isActive: boolean;
}

export type ScoreResult =
  | { eligible: false; receiverId: string; exclusionReason: string }
  | {
      eligible: true;
      receiverId: string;
      totalScore: number;
      factors: {
        distance: { rawKm: number; score: number; max: number };
        timing: { travelMinutes: number; slackMinutes: number; score: number; max: number };
        quantity: { ratio: number; score: number; max: number };
        urgency: { needLevel: number; score: number; max: number };
      };
      explanation: string;
    };

type EligibleScoreResult = Extract<ScoreResult, { eligible: true }>;

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number): number => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

export function scoreReceiver(
  donation: DonationInput,
  receiver: ReceiverInput,
  now: Date,
  cfg: MatchingConfig = MATCHING_CONFIG,
): ScoreResult {
  const excluded = (exclusionReason: string): ScoreResult => ({
    eligible: false,
    receiverId: receiver.id,
    exclusionReason,
  });

  if (!receiver.isActive) {
    return excluded("Receiver is inactive");
  }
  if (
    receiver.needKg <= 0 ||
    !Number.isInteger(receiver.needLevel) ||
    receiver.needLevel < 1 ||
    receiver.needLevel > 5
  ) {
    return excluded("Invalid receiver need data");
  }
  if (donation.quantityKg <= 0) {
    return excluded("Invalid donation quantity");
  }
  if (now.getTime() >= donation.pickupByAt.getTime()) {
    return excluded("Pickup-by time has passed");
  }

  const rawKm = haversineKm(
    donation.latitude,
    donation.longitude,
    receiver.latitude,
    receiver.longitude,
  );
  const travelMinutes = (rawKm / cfg.travelSpeedKmh) * 60;
  const minutesUntilPickup = (donation.pickupByAt.getTime() - now.getTime()) / MS_PER_MINUTE;
  const spareMinutes = minutesUntilPickup - (travelMinutes + cfg.pickupBufferMinutes);
  if (spareMinutes < 0) {
    return excluded(
      `Cannot reach before pickup-by time (short by ${Math.ceil(-spareMinutes)} min)`,
    );
  }

  const w = cfg.weights;

  // Distance: full weight at or under full-score km, zero at or over zero-score km, linear between.
  let distancePoints: number;
  if (rawKm <= cfg.distanceFullScoreKm) {
    distancePoints = w.distance;
  } else if (rawKm >= cfg.distanceZeroScoreKm) {
    distancePoints = 0;
  } else {
    distancePoints =
      (w.distance * (cfg.distanceZeroScoreKm - rawKm)) /
      (cfg.distanceZeroScoreKm - cfg.distanceFullScoreKm);
  }

  const timingPoints = w.timing * Math.min(1, spareMinutes / cfg.timingFullSlackMinutes);

  const q = donation.quantityKg;
  const need = receiver.needKg;
  const ratio = Math.min(q, need) / Math.max(q, need);
  const quantityPoints = w.quantity * ratio;

  const urgencyPoints = (w.urgency * (receiver.needLevel - 1)) / 4;

  const totalScore = Math.min(
    100,
    Math.max(0, distancePoints + timingPoints + quantityPoints + urgencyPoints),
  );

  const explanation =
    `Ranked on: ${rawKm.toFixed(1)} km away (distance ${distancePoints.toFixed(1)}/${w.distance}), ` +
    `reaches with ${spareMinutes.toFixed(0)} min to spare (timing ${timingPoints.toFixed(1)}/${w.timing}), ` +
    `quantity ${q.toFixed(0)} kg vs ${need.toFixed(0)} kg need (fit ${quantityPoints.toFixed(1)}/${w.quantity}), ` +
    `need level ${receiver.needLevel}/5 (urgency ${urgencyPoints.toFixed(1)}/${w.urgency}).`;

  return {
    eligible: true,
    receiverId: receiver.id,
    totalScore,
    factors: {
      distance: { rawKm, score: distancePoints, max: w.distance },
      timing: { travelMinutes, slackMinutes: spareMinutes, score: timingPoints, max: w.timing },
      quantity: { ratio, score: quantityPoints, max: w.quantity },
      urgency: { needLevel: receiver.needLevel, score: urgencyPoints, max: w.urgency },
    },
    explanation,
  };
}

export function rankReceivers(
  donation: DonationInput,
  receivers: ReceiverInput[],
  now: Date,
  cfg: MatchingConfig = MATCHING_CONFIG,
): {
  ranked: Array<EligibleScoreResult & { rank: number }>;
  excluded: Array<Extract<ScoreResult, { eligible: false }>>;
} {
  const eligible: EligibleScoreResult[] = [];
  const excluded: Array<Extract<ScoreResult, { eligible: false }>> = [];

  for (const receiver of receivers) {
    const result = scoreReceiver(donation, receiver, now, cfg);
    if (result.eligible) {
      eligible.push(result);
    } else {
      excluded.push(result);
    }
  }

  eligible.sort((a, b) => {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    if (a.factors.distance.rawKm !== b.factors.distance.rawKm) {
      return a.factors.distance.rawKm - b.factors.distance.rawKm;
    }
    return a.receiverId < b.receiverId ? -1 : a.receiverId > b.receiverId ? 1 : 0;
  });

  excluded.sort((a, b) => (a.receiverId < b.receiverId ? -1 : a.receiverId > b.receiverId ? 1 : 0));

  const ranked = eligible.map((r, i) => ({ ...r, rank: i + 1 }));
  return { ranked, excluded };
}
