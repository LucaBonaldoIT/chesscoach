import { legalMoves, toUci, uciToSan } from "../chess";
import { settings } from "../settings";
import { search } from "./pool";
import type { Score, SearchResult } from "./uci";

/**
 * Position analysis and move grading.
 *
 * Everything is expressed from the point of view of the side to move in the
 * puzzle, which is always the user: a positive evaluation is good for them and
 * `cpLoss` is how much of that they threw away.
 */

/** Centipawn stand-in for a forced mate, so scores stay comparable. */
const MATE_CP = 100_000;

export function scoreToCp(score: Score): number {
  if (score.kind === "cp") return score.value;
  const sign = score.value >= 0 ? 1 : -1;
  // A mate in 1 beats a mate in 6, and both beat any material advantage.
  return sign * (MATE_CP - Math.min(Math.abs(score.value), 200) * 100);
}

export function isMateScore(score: Score): boolean {
  return score.kind === "mate";
}

export type MoveEval = {
  uci: string;
  san: string;
  /** Evaluation after the move, from the mover's point of view, in centipawns. */
  cp: number;
  score: Score;
  /** Continuation the engine expects, starting with this move. */
  pv: string[];
  rank: number;
};

export type PositionAnalysis = {
  fen: string;
  depth: number;
  /** Sorted best first. */
  moves: MoveEval[];
  /** Engine's favourite move at each completed depth. */
  bestByDepth: Record<number, string>;
  legalCount: number;
  /** How many candidates the engine was asked to keep. */
  multipv: number;
  nodes: number;
  timeMs: number;
};

function collect(fen: string, result: SearchResult, legalCount: number): PositionAnalysis {
  const moves: MoveEval[] = [];
  for (const line of result.lines) {
    const uci = line.moves[0];
    if (!uci) continue;
    const san = uciToSan(fen, uci);
    if (!san) continue;
    moves.push({
      uci,
      san,
      cp: scoreToCp(line.score),
      score: line.score,
      pv: line.moves,
      rank: line.multipv,
    });
  }
  moves.sort((a, b) => b.cp - a.cp);
  moves.forEach((move, index) => {
    move.rank = index + 1;
  });
  return {
    fen,
    depth: result.depth,
    moves,
    bestByDepth: result.bestByDepth,
    legalCount,
    multipv: result.lines.length,
    nodes: result.nodes,
    timeMs: result.timeMs,
  };
}

/** Analyses every legal move (up to the MultiPV cap) at the given depth. */
export async function analysePosition(
  fen: string,
  options: { depth?: number; multipv?: number } = {},
): Promise<PositionAnalysis> {
  const cfg = settings();
  const legal = legalMoves(fen);
  const multipv = Math.min(
    options.multipv ?? cfg.analysis.multiPvCap,
    Math.max(1, legal.length),
  );
  const result = await search({
    fen,
    depth: options.depth ?? cfg.analysis.puzzleDepth,
    multipv,
  });
  return collect(fen, result, legal.length);
}

/**
 * Grades one move that the stored analysis does not cover, by forcing the
 * engine to search only that move.
 */
export async function analyseSingleMove(
  fen: string,
  uci: string,
  depth?: number,
): Promise<MoveEval | null> {
  const cfg = settings();
  const san = uciToSan(fen, uci);
  if (!san) return null;
  const result = await search({
    fen,
    depth: depth ?? cfg.analysis.moveDepth,
    multipv: 1,
    searchmoves: [uci],
  });
  const line = result.lines.find((candidate) => candidate.moves[0] === uci) ?? result.lines[0];
  if (!line) return null;
  return {
    uci,
    san,
    cp: scoreToCp(line.score),
    score: line.score,
    pv: line.moves,
    rank: 0,
  };
}

/**
 * Grades one move without analysing the whole position.
 *
 * Puzzle feedback needs every candidate move, which is what the stored
 * MultiPV analysis is for. Grading a move in a game needs only two numbers:
 * the best move's evaluation and this move's. Two single line searches cost a
 * fraction of one wide MultiPV search, which is the difference between a
 * playable game and a slideshow on a Raspberry Pi.
 */
export async function gradeMoveAgainstBest(
  fen: string,
  uci: string,
  depth: number,
): Promise<{ best: MoveEval; played: MoveEval } | null> {
  const result = await search({ fen, depth, multipv: 1 });
  const line = result.lines[0];
  if (!line || !result.bestMove) return null;
  const bestSan = uciToSan(fen, result.bestMove);
  if (!bestSan) return null;

  const best: MoveEval = {
    uci: result.bestMove,
    san: bestSan,
    cp: scoreToCp(line.score),
    score: line.score,
    pv: line.moves,
    rank: 1,
  };

  if (uci === best.uci) return { best, played: best };

  const played = await analyseSingleMove(fen, uci, depth);
  return played ? { best, played } : null;
}

/**
 * Winning chances for the side to move, 0-100.
 * The logistic constant is the one Lichess uses, fitted on real games.
 */
export function winPercent(cp: number): number {
  const clamped = Math.max(-1500, Math.min(1500, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

/**
 * Lichess' move accuracy curve: how much of your winning chances survived the
 * move. It is generous near the top on purpose, because a move that keeps the
 * position is a good move even when it is not the engine's first choice.
 */
export function accuracyFromWinDrop(before: number, after: number): number {
  const drop = Math.max(0, before - after);
  const raw = 103.1668 * Math.exp(-0.04354 * drop) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}

export type Verdict =
  | "best"
  | "excellent"
  | "good"
  | "inaccuracy"
  | "mistake"
  | "blunder";

export const VERDICT_LABEL: Record<Verdict, string> = {
  best: "Best move",
  excellent: "Excellent",
  good: "Good",
  inaccuracy: "Inaccuracy",
  mistake: "Mistake",
  blunder: "Blunder",
};

export function classify(options: {
  isBest: boolean;
  winDrop: number;
}): Verdict {
  if (options.isBest) return "best";
  if (options.winDrop < 2) return "excellent";
  if (options.winDrop < 5) return "good";
  if (options.winDrop < 10) return "inaccuracy";
  if (options.winDrop < 20) return "mistake";
  return "blunder";
}

export type Grade = {
  verdict: Verdict;
  /** 0-100. */
  accuracy: number;
  cpLoss: number;
  winBefore: number;
  winAfter: number;
  winDrop: number;
  isBest: boolean;
};

export function grade(best: MoveEval, played: MoveEval): Grade {
  const winBefore = winPercent(best.cp);
  const winAfter = winPercent(played.cp);
  const winDrop = Math.max(0, winBefore - winAfter);
  const isBest = played.uci === best.uci || played.cp >= best.cp;
  return {
    verdict: classify({ isBest, winDrop }),
    accuracy: isBest ? 100 : accuracyFromWinDrop(winBefore, winAfter),
    cpLoss: Math.max(0, Math.round(best.cp - played.cp)),
    winBefore,
    winAfter,
    winDrop,
    isBest,
  };
}

/** Human readable evaluation, e.g. "+1.4" or "#3". */
export function formatScore(score: Score): string {
  if (score.kind === "mate") {
    return score.value >= 0 ? `#${score.value}` : `#-${Math.abs(score.value)}`;
  }
  const pawns = score.value / 100;
  return `${pawns >= 0 ? "+" : ""}${pawns.toFixed(2)}`;
}

export function bestOf(analysis: PositionAnalysis): MoveEval | null {
  return analysis.moves[0] ?? null;
}

export function lookupMove(
  analysis: PositionAnalysis,
  uci: string,
): MoveEval | null {
  return analysis.moves.find((move) => move.uci === uci) ?? null;
}

export { toUci };
