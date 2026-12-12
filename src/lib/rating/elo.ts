import { config } from "../config";
import type { Grade } from "../engine/evaluate";

/** Rating arithmetic: Elo updates, partial credit, and ACPL to Elo. */

export function expectedScore(player: number, opponent: number): number {
  return 1 / (1 + 10 ** ((opponent - player) / 400));
}

export function clampRating(rating: number): number {
  return Math.round(
    Math.max(config.rating.floor, Math.min(config.rating.ceiling, rating)),
  );
}

export function updateElo(options: {
  rating: number;
  opponent: number;
  score: number;
  k: number;
}): number {
  const expected = expectedScore(options.rating, options.opponent);
  return clampRating(options.rating + options.k * (options.score - expected));
}

/**
 * Credit for an attempt, between 0 and 1.
 *
 * The accuracy percentage shown to the user is deliberately forgiving, because
 * it answers "how much did this cost?". Rating needs a harsher scale, because
 * it answers "did you find the move?". So a mistake scores 0.15 here while it
 * still reads as 40% accurate.
 */
export function solveScore(grade: Grade): number {
  if (grade.isBest) return 1;
  if (grade.winDrop < 2) return 0.9;
  if (grade.winDrop < 5) return 0.7;
  if (grade.winDrop < 10) return 0.4;
  if (grade.winDrop < 20) return 0.15;
  return 0;
}

export function isSolved(grade: Grade): boolean {
  return grade.isBest || grade.winDrop < 2;
}

export function kFactorFor(attempts: number, overrides?: { k: number; provisionalK: number; provisionalAttempts: number }): number {
  const limits = overrides ?? {
    k: config.rating.k,
    provisionalK: config.rating.provisionalK,
    provisionalAttempts: config.rating.provisionalAttempts,
  };
  return attempts < limits.provisionalAttempts ? limits.provisionalK : limits.k;
}

/**
 * Average centipawn loss to a performance rating.
 *
 * Anchored on the rough consensus about how accurately players at each level
 * actually move: a strong club player gives up something like 40 centipawns a
 * move, a beginner several times that. Interpolated between the anchors and
 * flat outside them. This is an approximation and is documented as one.
 */
const ACPL_ANCHORS: { acpl: number; elo: number }[] = [
  { acpl: 10, elo: 2600 },
  { acpl: 20, elo: 2300 },
  { acpl: 30, elo: 2050 },
  { acpl: 45, elo: 1800 },
  { acpl: 60, elo: 1600 },
  { acpl: 80, elo: 1400 },
  { acpl: 110, elo: 1200 },
  { acpl: 150, elo: 1000 },
  { acpl: 200, elo: 800 },
  { acpl: 280, elo: 600 },
];

export function acplToElo(acpl: number): number {
  const anchors = ACPL_ANCHORS;
  if (acpl <= anchors[0].acpl) return clampRating(anchors[0].elo);
  const last = anchors[anchors.length - 1];
  if (acpl >= last.acpl) return clampRating(last.elo);

  for (let index = 0; index < anchors.length - 1; index += 1) {
    const low = anchors[index];
    const high = anchors[index + 1];
    if (acpl >= low.acpl && acpl <= high.acpl) {
      const ratio = (acpl - low.acpl) / (high.acpl - low.acpl);
      return clampRating(low.elo + ratio * (high.elo - low.elo));
    }
  }
  return clampRating(last.elo);
}

/**
 * Blends a game result into the rating the accuracy suggests.
 *
 * Twelve plies against a limited engine is far too short to rate on the result
 * alone, so the result only nudges the move-quality estimate.
 */
export function gamePerformance(options: {
  acpl: number;
  /** 1 win, 0.5 unfinished or drawn, 0 loss. */
  result: number;
  opponentElo: number;
}): number {
  const fromMoves = acplToElo(options.acpl);
  const resultBias = (options.result - 0.5) * 2 * 120;
  const anchored = (fromMoves * 3 + (options.opponentElo + resultBias)) / 4;
  return clampRating(anchored);
}
