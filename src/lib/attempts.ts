import { buildFeedback, type Feedback } from "./coach/explain";
import { db } from "./db";
import {
  analyseSingleMove,
  lookupMove,
  type MoveEval,
} from "./engine/evaluate";
import { applyPuzzleResult, type PuzzleResult } from "./profile";
import type { AnalysedPuzzle } from "./puzzles/store";

/** Grading a move against a puzzle, and the attempt history. */

export type AttemptOutcome = {
  feedback: Feedback;
  result: PuzzleResult;
  attemptId: number;
  /** True when the move needed its own search because it was outside MultiPV. */
  searchedOnDemand: boolean;
};

export async function recordAttempt(options: {
  puzzle: AnalysedPuzzle;
  uci: string;
  /** Set while calibrating: the attempt is stored but does not move ratings. */
  assessmentId?: number | null;
}): Promise<AttemptOutcome | { error: string }> {
  const { puzzle } = options;
  const best = puzzle.analysis.moves[0];
  if (!best) return { error: "this puzzle has no analysis" };

  let played: MoveEval | null = lookupMove(puzzle.analysis, options.uci);
  let searchedOnDemand = false;
  if (!played) {
    // The MultiPV cap means rare moves are not pre-analysed; search just that
    // move so the user still gets a real evaluation rather than a shrug.
    played = await analyseSingleMove(puzzle.fen, options.uci);
    searchedOnDemand = true;
  }
  if (!played) return { error: "that move is not legal in this position" };

  const feedback = buildFeedback({
    fen: puzzle.fen,
    phase: puzzle.phase,
    best,
    played,
    analysis: puzzle.analysis,
  });

  const rated = !options.assessmentId;
  const result = applyPuzzleResult({
    phase: puzzle.phase,
    difficulty: puzzle.difficulty,
    grade: feedback.grade,
    rated,
  });

  const inserted = db()
    .prepare(
      `INSERT INTO attempt
         (puzzle_id, phase, move, move_san, accuracy, cp_loss, verdict, solved,
          difficulty, rating_before, rating_after, assessment_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      puzzle.id,
      puzzle.phase,
      played.uci,
      played.san,
      Math.round(feedback.grade.accuracy * 10) / 10,
      feedback.grade.cpLoss,
      feedback.grade.verdict,
      result.solved ? 1 : 0,
      puzzle.difficulty,
      result.ratingBefore,
      result.ratingAfter,
      options.assessmentId ?? null,
    );

  return {
    feedback,
    result,
    attemptId: Number(inserted.lastInsertRowid),
    searchedOnDemand,
  };
}

export type AttemptSummary = {
  id: number;
  puzzleId: number;
  phase: string;
  moveSan: string;
  accuracy: number;
  cpLoss: number;
  verdict: string;
  solved: boolean;
  difficulty: number;
  ratingAfter: number;
  createdAt: string;
};

export function recentAttempts(limit = 20): AttemptSummary[] {
  const rows = db()
    .prepare(
      `SELECT id, puzzle_id, phase, move_san, accuracy, cp_loss, verdict, solved,
              difficulty, rating_after, created_at
         FROM attempt
        WHERE assessment_id IS NULL
        ORDER BY id DESC
        LIMIT ?`,
    )
    .all(limit) as Record<string, never>[];

  return rows.map((row) => ({
    id: Number(row.id),
    puzzleId: Number(row.puzzle_id),
    phase: String(row.phase),
    moveSan: String(row.move_san),
    accuracy: Number(row.accuracy),
    cpLoss: Number(row.cp_loss),
    verdict: String(row.verdict),
    solved: Number(row.solved) === 1,
    difficulty: Number(row.difficulty),
    ratingAfter: Number(row.rating_after),
    createdAt: String(row.created_at),
  }));
}

export type Stats = {
  attempts: number;
  solved: number;
  averageAccuracy: number;
  byPhase: {
    phase: string;
    attempts: number;
    solved: number;
    averageAccuracy: number;
    averageDifficulty: number;
  }[];
  byVerdict: { verdict: string; count: number }[];
  ratingHistory: { createdAt: string; rating: number; reason: string }[];
  /** Attempts grouped by day, for the activity strip. */
  activity: { day: string; attempts: number; solved: number }[];
};

export function stats(): Stats {
  const conn = db();
  const overall = conn
    .prepare(
      `SELECT count(*) AS attempts,
              coalesce(sum(solved), 0) AS solved,
              coalesce(avg(accuracy), 0) AS accuracy
         FROM attempt WHERE assessment_id IS NULL`,
    )
    .get() as { attempts: number; solved: number; accuracy: number };

  const byPhase = conn
    .prepare(
      `SELECT phase,
              count(*) AS attempts,
              coalesce(sum(solved), 0) AS solved,
              coalesce(avg(accuracy), 0) AS accuracy,
              coalesce(avg(difficulty), 0) AS difficulty
         FROM attempt WHERE assessment_id IS NULL
        GROUP BY phase`,
    )
    .all() as { phase: string; attempts: number; solved: number; accuracy: number; difficulty: number }[];

  const byVerdict = conn
    .prepare(
      `SELECT verdict, count(*) AS count
         FROM attempt WHERE assessment_id IS NULL
        GROUP BY verdict`,
    )
    .all() as { verdict: string; count: number }[];

  const ratingHistory = conn
    .prepare(
      `SELECT created_at, rating, reason FROM rating_event
        ORDER BY id ASC LIMIT 500`,
    )
    .all() as { created_at: string; rating: number; reason: string }[];

  const activity = conn
    .prepare(
      `SELECT date(created_at) AS day,
              count(*) AS attempts,
              coalesce(sum(solved), 0) AS solved
         FROM attempt WHERE assessment_id IS NULL
        GROUP BY day ORDER BY day DESC LIMIT 30`,
    )
    .all() as { day: string; attempts: number; solved: number }[];

  return {
    attempts: overall.attempts,
    solved: overall.solved,
    averageAccuracy: Math.round(overall.accuracy * 10) / 10,
    byPhase: byPhase.map((row) => ({
      phase: row.phase,
      attempts: row.attempts,
      solved: row.solved,
      averageAccuracy: Math.round(row.accuracy * 10) / 10,
      averageDifficulty: Math.round(row.difficulty),
    })),
    byVerdict,
    ratingHistory: ratingHistory.map((row) => ({
      createdAt: row.created_at,
      rating: row.rating,
      reason: row.reason,
    })),
    activity,
  };
}
