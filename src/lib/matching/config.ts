export interface MatchingWeights {
  distance: number;
  timing: number;
  quantity: number;
  urgency: number;
}

export interface MatchingConfig {
  weights: MatchingWeights;
  distanceFullScoreKm: number;
  distanceZeroScoreKm: number;
  travelSpeedKmh: number;
  pickupBufferMinutes: number;
  timingFullSlackMinutes: number;
}

export const MATCHING_CONFIG: MatchingConfig = {
  weights: {
    distance: 30,
    timing: 25,
    quantity: 25,
    urgency: 20,
  },
  distanceFullScoreKm: 3,
  distanceZeroScoreKm: 15,
  travelSpeedKmh: 25,
  pickupBufferMinutes: 10,
  timingFullSlackMinutes: 60,
};

export function assertWeightsSumTo100(cfg: MatchingConfig): void {
  const w = cfg.weights;
  const sum = w.distance + w.timing + w.quantity + w.urgency;
  if (sum !== 100) {
    throw new Error(`Matching weights must sum to exactly 100 (got ${sum})`);
  }
}
