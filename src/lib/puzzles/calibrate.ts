import { db } from "../db";
import type { PositionAnalysis } from "../engine/evaluate";
import { settings, writeOverrides } from "../settings";
import { estimateDifficulty, stableDepth } from "./difficulty";
import { hydrate, type PuzzleRow } from "./store";

/**
 * Fitting the difficulty estimator against real ratings.
 *
 * The estimator is a sum of terms. One of them, the search depth at which the
 * engine settled on the move, is the signal; the rest are fixed corrections
 * for how visible the move is. Written out:
 *
 *     estimate = base + depthWeight * max(0, stableDepth - 4) + corrections
 *
 * The imported Lichess puzzles come with a difficulty measured against
 * millions of human attempts, and once they have been analysed here we also
 * know their depth and corrections. So `base` and `depthWeight` are the only
 * unknowns in a straight line through real data, and ordinary least squares
 * gives the pair that fits best.
 *
 * This is the one place where the app stops guessing at difficulty. It needs
 * enough analysed imported puzzles to be meaningful, which is why it is a
 * button rather than something that runs on its own.
 */

export type CalibrationSample = {
  actual: number;
  depthTerm: number;
  corrections: number;
  estimateBefore: number;
};

export type Calibration = {
  samples: number;
  /** Suggested values, rounded to something a human would type. */
  base: number;
  depthWeight: number;
  current: { base: number; depthWeight: number };
  /** Mean absolute error in Elo, before and after the fit. */
  errorBefore: number;
  errorAfter: number;
  /** Correlation between the depth signal and the real rating, -1 to 1. */
  correlation: number;
  /**
   * Correlation between the estimator's whole output and the real rating.
   * This is the honest measure of whether the estimate is worth anything: a
   * value near zero means it is ranking puzzles no better than a constant.
   */
  estimateCorrelation: number;
  note: string;
};

function collect(limit: number): CalibrationSample[] {
  const rows = db()
    .prepare(
      `SELECT * FROM puzzle
        WHERE source = 'lichess' AND analysis IS NOT NULL
        ORDER BY id ASC
        LIMIT ?`,
    )
    .all(limit) as PuzzleRow[];

  const tuning = settings().difficulty;
  const samples: CalibrationSample[] = [];

  for (const row of rows) {
    const puzzle = hydrate(row);
    const analysis = puzzle.analysis as PositionAnalysis | null;
    if (!analysis || analysis.moves.length === 0) continue;

    const breakdown = estimateDifficulty(analysis, puzzle.phase);
    const depth = stableDepth(analysis.bestByDepth, analysis.moves[0].uci);
    const depthTerm = Math.max(0, depth - 4);

    // Everything the estimator added apart from the base and the depth term.
    const corrections =
      breakdown.terms.reduce((sum, term) => sum + term.delta, 0) -
      tuning.depthWeight * depthTerm;

    samples.push({
      actual: puzzle.difficulty,
      depthTerm,
      corrections,
      estimateBefore: breakdown.elo,
    });
  }
  return samples;
}

function meanAbsolute(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + Math.abs(value), 0) / values.length;
}

function correlationOf(xs: number[], ys: number[]): number {
  const n = xs.length;
  if (n < 2) return 0;
  const meanX = xs.reduce((sum, value) => sum + value, 0) / n;
  const meanY = ys.reduce((sum, value) => sum + value, 0) / n;
  let covariance = 0;
  let varianceX = 0;
  let varianceY = 0;
  for (let index = 0; index < n; index += 1) {
    const dx = xs[index] - meanX;
    const dy = ys[index] - meanY;
    covariance += dx * dy;
    varianceX += dx * dx;
    varianceY += dy * dy;
  }
  if (varianceX === 0 || varianceY === 0) return 0;
  return covariance / Math.sqrt(varianceX * varianceY);
}

export function calibrate(options: { limit?: number } = {}): Calibration {
  const tuning = settings().difficulty;
  const samples = collect(options.limit ?? 2_000);

  if (samples.length < 30) {
    return {
      samples: samples.length,
      base: tuning.base,
      depthWeight: tuning.depthWeight,
      current: { base: tuning.base, depthWeight: tuning.depthWeight },
      errorBefore: 0,
      errorAfter: 0,
      correlation: 0,
      estimateCorrelation: 0,
      note:
        `only ${samples.length} analysed imported puzzles so far, which is too few to fit. ` +
        `Let the background filler analyse more and try again.`,
    };
  }

  // Least squares on y = base + depthWeight * x, where y is the real rating
  // with the fixed corrections already taken out.
  const xs = samples.map((sample) => sample.depthTerm);
  const ys = samples.map((sample) => sample.actual - sample.corrections);
  const n = samples.length;
  const meanX = xs.reduce((sum, value) => sum + value, 0) / n;
  const meanY = ys.reduce((sum, value) => sum + value, 0) / n;

  let covariance = 0;
  let varianceX = 0;
  let varianceY = 0;
  for (let index = 0; index < n; index += 1) {
    const dx = xs[index] - meanX;
    const dy = ys[index] - meanY;
    covariance += dx * dy;
    varianceX += dx * dx;
    varianceY += dy * dy;
  }

  const depthWeight = varianceX === 0 ? tuning.depthWeight : covariance / varianceX;
  const base = meanY - depthWeight * meanX;
  const correlation =
    varianceX === 0 || varianceY === 0
      ? 0
      : covariance / Math.sqrt(varianceX * varianceY);

  const errorBefore = meanAbsolute(
    samples.map((sample) => sample.estimateBefore - sample.actual),
  );
  const errorAfter = meanAbsolute(
    samples.map(
      (sample) =>
        base + depthWeight * sample.depthTerm + sample.corrections - sample.actual,
    ),
  );

  const roundedBase = Math.round(base / 10) * 10;
  const roundedWeight = Math.round(depthWeight);

  const estimateCorrelation = correlationOf(
    samples.map((sample) => sample.estimateBefore),
    samples.map((sample) => sample.actual),
  );

  const improved = errorAfter < errorBefore;
  const flatDepth = Math.abs(correlation) < 0.05;
  // Not an absolute value: a negative correlation means the estimator ranks
  // puzzles backwards, which is worse than having no opinion at all.
  const weakEstimate = estimateCorrelation < 0.2;

  const parts: string[] = [];
  parts.push(
    improved
      ? `fitting on ${n} rated puzzles cuts the average error from ${Math.round(errorBefore)} to ${Math.round(errorAfter)} Elo`
      : `the current values already fit these ${n} puzzles as well as the line can`,
  );
  if (flatDepth) {
    parts.push(
      "the search depth signal is flat across this sample, so only the base moved",
    );
  }
  if (weakEstimate) {
    parts.push(
      estimateCorrelation < -0.05
        ? `the estimate correlates negatively with the real rating (${estimateCorrelation.toFixed(2)}) on this sample, so it is ranking puzzles backwards rather than merely imprecisely`
        : "the estimate barely correlates with the real rating, so treat the difficulty of a generated puzzle as a rough band rather than a number",
    );
  }

  return {
    samples: n,
    base: roundedBase,
    depthWeight: roundedWeight,
    current: { base: tuning.base, depthWeight: tuning.depthWeight },
    errorBefore: Math.round(errorBefore),
    errorAfter: Math.round(errorAfter),
    correlation: Math.round(correlation * 100) / 100,
    estimateCorrelation: Math.round(estimateCorrelation * 100) / 100,
    note: `${parts.join("; ")}.`,
  };
}

/** Writes the fitted values into the runtime settings. */
export function applyCalibration(calibration: Calibration): void {
  writeOverrides({
    "difficulty.base": String(calibration.base),
    "difficulty.depthWeight": String(calibration.depthWeight),
  });
}
