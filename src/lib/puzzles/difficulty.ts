import { findMove } from "../chess";
import type { Phase } from "../config";
import { config } from "../config";
import type { PositionAnalysis } from "../engine/evaluate";
import { settings } from "../settings";

/**
 * How hard is this puzzle, in Elo?
 *
 * There is no rated-attempt history to learn from on a single user instance,
 * so difficulty is estimated from the search itself. The strongest signal is
 * how deep the engine had to look before it settled on the move: a move that
 * is already best at depth 4 is one a club player spots, while a move that
 * only takes over at depth 18 is one almost nobody finds over the board.
 *
 * The rest are corrections for how visible the move is (captures and checks
 * announce themselves, quiet moves do not) and for how much it actually wins.
 *
 * These weights are judgement, not measurement. They are deliberately in one
 * function with one test script so they can be retuned once real attempt data
 * exists; see docs/ASSUMPTIONS.md.
 */

export type DifficultyBreakdown = {
  elo: number;
  stableDepth: number;
  gapCp: number;
  terms: { label: string; delta: number }[];
};

/**
 * Shallowest depth from which the engine's final choice stayed its choice.
 * A move that flip-flops until the very end gets the full search depth.
 */
export function stableDepth(
  bestByDepth: Record<number, string>,
  bestMove: string,
): number {
  const depths = Object.keys(bestByDepth)
    .map((key) => Number.parseInt(key, 10))
    .sort((a, b) => a - b);
  if (depths.length === 0) return 0;

  let stable = depths[depths.length - 1];
  for (let index = depths.length - 1; index >= 0; index -= 1) {
    if (bestByDepth[depths[index]] !== bestMove) break;
    stable = depths[index];
  }
  return stable;
}

export function estimateDifficulty(
  analysis: PositionAnalysis,
  phase: Phase,
): DifficultyBreakdown {
  const best = analysis.moves[0];
  const runnerUp = analysis.moves[1];
  const terms: { label: string; delta: number }[] = [];
  const add = (label: string, delta: number) => {
    if (delta !== 0) terms.push({ label, delta: Math.round(delta) });
  };

  const tuning = settings().difficulty;
  const base = tuning.base;
  const depth = stableDepth(analysis.bestByDepth, best.uci);
  const gapCp = runnerUp ? Math.max(0, best.cp - runnerUp.cp) : 1_000;

  // Search depth needed. Everything up to depth 4 is "obvious".
  add(`has to be seen at depth ${depth}`, tuning.depthWeight * Math.max(0, depth - 4));

  // A crushing gap makes the move easier to trust once you see it.
  // Capped, so a mate score does not wipe out everything else.
  add(
    "winning margin",
    Math.max(-160, -180 * Math.log10(1 + Math.min(gapCp, 2_000) / 100)),
  );

  const move = findMove(analysis.fen, best.uci);
  const forcing: string[] = [];
  if (move?.isCapture()) {
    forcing.push("capture");
    add("the move is a capture", -90);
  }
  if (move?.san.includes("+") || move?.san.includes("#")) {
    forcing.push("check");
    add("the move gives check", -60);
  }
  if (move?.isPromotion()) {
    forcing.push("promotion");
    add("the move promotes", -40);
  }
  if (forcing.length === 0) {
    add("the move is quiet", 130);
  }

  if (best.score.kind === "mate") {
    const length = Math.abs(best.score.value);
    add("forced mate", -140 + Math.max(0, length - 3) * 70);
  }

  // More plausible tries means more to reject.
  add("number of legal moves", 7 * Math.max(0, analysis.legalCount - 22));

  // Endgames need technique rather than sight, and reward precision.
  if (phase === "endgame") add("endgame technique", 60);
  if (phase === "opening") add("opening theory", -20);

  const raw = base + terms.reduce((sum, term) => sum + term.delta, 0);
  const elo = Math.round(
    Math.max(config.rating.floor, Math.min(config.rating.ceiling, raw)),
  );

  return { elo, stableDepth: depth, gapCp, terms };
}
