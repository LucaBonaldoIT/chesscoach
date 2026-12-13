import { legalMoves } from "../chess";
import type { Phase } from "../config";
import { analysePosition, type PositionAnalysis } from "../engine/evaluate";
import { settings } from "../settings";
import { estimateDifficulty } from "./difficulty";
import { candidateFor, phaseOf, type Candidate } from "./seeds";
import {
  attachAnalysis,
  discardPuzzle,
  getPuzzle,
  insertPuzzle,
  isAnalysed,
  markServed,
  nextToEnrich,
  setBestMove,
  takeAnyFromPool,
  takeAnyPhase,
  takeFromPool,
  type AnalysedPuzzle,
  type Puzzle,
} from "./store";

/**
 * Turning a position into a puzzle.
 *
 * The contract the app promises the user is "one optimal answer", so a
 * position only becomes a puzzle when the engine's first choice is clearly
 * ahead of its second choice. Because the search that proves this also
 * evaluates every other legal move, grading whatever the user plays later is a
 * lookup rather than another search.
 *
 * Any position that passes the quality gate is banked, even when it does not
 * match the difficulty that was asked for: it will fit somebody's next
 * request, and a search is far too expensive to throw away.
 */

export type GenerationOutcome = {
  puzzle: AnalysedPuzzle | null;
  attempts: number;
  banked: number;
  /** Set when the gate was relaxed to return something. */
  compromise?: string;
};

type Judged = {
  candidate: Candidate;
  analysis: PositionAnalysis;
  phase: Phase;
  difficulty: number;
  bestMove: string;
  bestMoveSan: string;
  reasons: { label: string; delta: number }[];
};

/** Is the best move clearly the only move? */
function isUniquelyBest(analysis: PositionAnalysis, minGapCp: number): boolean {
  const best = analysis.moves[0];
  const runnerUp = analysis.moves[1];
  if (!best) return false;
  if (!runnerUp) return false;

  // A forced mate that the alternative does not reach is always a puzzle,
  // however small the centipawn gap looks after the mate score mapping.
  if (best.score.kind === "mate" && runnerUp.score.kind !== "mate") return true;
  if (
    best.score.kind === "mate" &&
    runnerUp.score.kind === "mate" &&
    Math.abs(best.score.value) < Math.abs(runnerUp.score.value)
  ) {
    return true;
  }
  return best.cp - runnerUp.cp >= minGapCp;
}

async function judge(candidate: Candidate): Promise<Judged | null> {
  const cfg = settings();
  // Fewer than five options and the puzzle can be brute forced by trying them
  // all, which teaches nothing about finding a move.
  const legal = legalMoves(candidate.fen);
  if (legal.length < 5) return null;

  // Cheap screen first: two lines at shallow depth reject most positions for
  // a fraction of the cost of the full MultiPV search.
  const screen = await analysePosition(candidate.fen, {
    depth: cfg.analysis.screenDepth,
    multipv: 2,
  });
  if (!isUniquelyBest(screen, Math.round(cfg.puzzles.minGapCp * 0.6))) return null;

  const analysis = await analysePosition(candidate.fen, {
    depth: cfg.analysis.puzzleDepth,
    multipv: Math.min(cfg.analysis.multiPvCap, legal.length),
  });
  const best = analysis.moves[0];
  const runnerUp = analysis.moves[1];
  if (!best || !runnerUp) return null;
  if (!isUniquelyBest(analysis, cfg.puzzles.minGapCp)) return null;

  // Nothing to find when the position wins however you play it, and nothing to
  // learn when it is lost whatever you do. The test is on the second best
  // move: if that is already crushing, the user cannot go wrong.
  const limit = cfg.puzzles.maxAbsEvalCp;
  if (runnerUp.score.kind === "cp" && runnerUp.cp > limit) return null;
  if (best.score.kind === "cp" && best.cp < -limit) return null;

  const phase = phaseOf(candidate.fen);
  const breakdown = estimateDifficulty(analysis, phase);

  return {
    candidate,
    analysis,
    phase,
    difficulty: breakdown.elo,
    bestMove: best.uci,
    bestMoveSan: best.san,
    reasons: breakdown.terms,
  };
}

function bank(judged: Judged): number | null {
  return insertPuzzle({
    fen: judged.candidate.fen,
    phase: judged.phase,
    difficulty: judged.difficulty,
    bestMove: judged.bestMove,
    bestMoveSan: judged.bestMoveSan,
    analysis: judged.analysis,
    origin: {
      ...judged.candidate.origin,
      difficulty: judged.reasons,
    },
    lastMove: judged.candidate.lastMove ?? null,
  });
}

/**
 * Generates puzzles until one matches the requested phase and rating band.
 * Everything else generated along the way lands in the pool.
 */
export async function generatePuzzle(options: {
  phase: Phase;
  targetElo: number;
  /** Stop after this many candidates even without a match. */
  maxAttempts?: number;
  /** Bank matches only; never return one (used by the background filler). */
  bankOnly?: boolean;
}): Promise<GenerationOutcome> {
  const cfg = settings();
  const maxAttempts = options.maxAttempts ?? cfg.puzzles.maxGenerationAttempts;
  const deadline = Date.now() + cfg.puzzles.generationBudgetMs;
  let attempts = 0;
  let banked = 0;
  let fallbackId: number | null = null;

  // Bounded by both the attempt count and the clock: candidate positions vary
  // enormously in how long they take to judge, so neither limit alone gives a
  // predictable request.
  while (attempts < maxAttempts && Date.now() < deadline) {
    attempts += 1;
    const candidate = await candidateFor(options.phase);
    if (!candidate) continue;

    const judged = await judge(candidate);
    if (!judged) continue;

    const id = bank(judged);
    if (id === null) continue; // already in the pool
    banked += 1;

    const matchesPhase = judged.phase === options.phase;
    const matchesRating =
      Math.abs(judged.difficulty - options.targetElo) <=
      cfg.puzzles.ratingToleranceElo;

    if (matchesPhase && !fallbackId) fallbackId = id;
    if (options.bankOnly) continue;
    if (matchesPhase && matchesRating) {
      const puzzle = getPuzzle(id);
      if (puzzle && isAnalysed(puzzle)) {
        markServed(puzzle.id);
        return { puzzle, attempts, banked };
      }
    }
  }

  if (options.bankOnly) return { puzzle: null, attempts, banked };

  // Nothing landed in the band. Prefer anything already banked at the right
  // difficulty over a freshly generated position of the wrong difficulty.
  const widened = takeFromPool({
    phase: options.phase,
    targetElo: options.targetElo,
    toleranceElo: cfg.puzzles.ratingToleranceElo * 3,
    reofferAfterMinutes: cfg.puzzles.reofferAfterMinutes,
  });
  if (widened && isAnalysed(widened)) {
    markServed(widened.id);
    return {
      puzzle: widened,
      attempts,
      banked,
      compromise: "widened the difficulty band",
    };
  }

  const any = takeAnyFromPool(options.phase, options.targetElo);
  if (any && isAnalysed(any)) {
    markServed(any.id);
    return {
      puzzle: any,
      attempts,
      banked,
      compromise: "closest puzzle in the pool, outside the band",
    };
  }

  const anyPhase = takeAnyPhase(options.targetElo);
  if (anyPhase && isAnalysed(anyPhase)) {
    markServed(anyPhase.id);
    return {
      puzzle: anyPhase,
      attempts,
      banked,
      compromise: `no ${options.phase} puzzle was available, so this is a ${anyPhase.phase} one`,
    };
  }

  return { puzzle: null, attempts, banked };
}

/**
 * Makes sure a puzzle carries the full analysis that grading needs, and that
 * it still deserves to be a puzzle.
 *
 * Imported puzzles arrive with a position, a solution and a human rating, but
 * no evaluation of the other legal moves, and that evaluation is what lets the
 * app tell somebody how accurate their move was.
 *
 * It is also where imported puzzles meet the same standard as generated ones.
 * Two things can go wrong. The engine here searches to its own depth and may
 * prefer a different move to the one Lichess recorded, in which case the row
 * is made consistent with the analysis the app will actually grade against.
 * And a `short` puzzle, where only the first move was kept, may have a first
 * move that is not uniquely best on its own; that breaks the promise of one
 * optimal answer, so the puzzle is dropped rather than served.
 */
export async function ensureAnalysed(puzzle: Puzzle): Promise<AnalysedPuzzle | null> {
  if (isAnalysed(puzzle)) return puzzle;

  const cfg = settings();
  const legal = legalMoves(puzzle.fen);
  if (legal.length < 2) {
    discardPuzzle(puzzle.id);
    return null;
  }

  const analysis = await analysePosition(puzzle.fen, {
    depth: cfg.analysis.puzzleDepth,
    multipv: Math.min(cfg.analysis.multiPvCap, legal.length),
  });
  const best = analysis.moves[0];
  if (!best) return null;

  if (!isUniquelyBest(analysis, cfg.puzzles.minGapCp)) {
    discardPuzzle(puzzle.id);
    return null;
  }

  attachAnalysis(puzzle.id, analysis);
  if (best.uci !== puzzle.bestMove) {
    // Trust the engine that will do the grading over the recorded solution.
    setBestMove(puzzle.id, best.uci, best.san);
  }
  return {
    ...puzzle,
    analysis,
    bestMove: best.uci,
    bestMoveSan: best.san,
  };
}

/**
 * The puzzle to show next.
 *
 * In order of preference: one already analysed and waiting in the pool, an
 * imported one that only needs analysing, and finally a position generated
 * from scratch. The middle step matters because an imported puzzle costs one
 * search and comes with a rating measured against real players, while
 * generating costs many searches and a difficulty this app had to guess.
 */
export async function nextPuzzle(options: {
  phase: Phase;
  targetElo: number;
}): Promise<{
  puzzle: AnalysedPuzzle | null;
  source: "pool" | "imported" | "generated";
  note?: string;
}> {
  const cfg = settings();
  const pooled = takeFromPool({
    phase: options.phase,
    targetElo: options.targetElo,
    toleranceElo: cfg.puzzles.ratingToleranceElo,
    reofferAfterMinutes: cfg.puzzles.reofferAfterMinutes,
  });
  if (pooled && isAnalysed(pooled)) {
    markServed(pooled.id);
    return { puzzle: pooled, source: "pool" };
  }

  const pending = nextToEnrich(options.phase, options.targetElo);
  if (
    pending &&
    Math.abs(pending.difficulty - options.targetElo) <=
      cfg.puzzles.ratingToleranceElo * 2
  ) {
    const analysed = await ensureAnalysed(pending);
    if (analysed) {
      markServed(analysed.id);
      return { puzzle: analysed, source: "imported" };
    }
  }

  const outcome = await generatePuzzle(options);
  return {
    puzzle: outcome.puzzle,
    source: "generated",
    note: outcome.compromise,
  };
}
