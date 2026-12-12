import { db } from "../db";
import type { Phase } from "../config";
import type { PositionAnalysis } from "../engine/evaluate";

/** Reading and writing the banked puzzle pool. */

export type PuzzleRow = {
  id: number;
  fen: string;
  side_to_move: string;
  phase: Phase;
  difficulty: number;
  best_move: string;
  best_move_san: string;
  analysis: string;
  origin: string;
  served_at: string | null;
  created_at: string;
};

export type Puzzle = {
  id: number;
  fen: string;
  sideToMove: "w" | "b";
  phase: Phase;
  difficulty: number;
  bestMove: string;
  bestMoveSan: string;
  analysis: PositionAnalysis;
  origin: { source: string; detail: string; difficulty?: unknown };
  servedAt: string | null;
  createdAt: string;
};

export function hydrate(row: PuzzleRow): Puzzle {
  return {
    id: row.id,
    fen: row.fen,
    sideToMove: row.side_to_move === "b" ? "b" : "w",
    phase: row.phase,
    difficulty: row.difficulty,
    bestMove: row.best_move,
    bestMoveSan: row.best_move_san,
    analysis: JSON.parse(row.analysis) as PositionAnalysis,
    origin: JSON.parse(row.origin) as Puzzle["origin"],
    servedAt: row.served_at,
    createdAt: row.created_at,
  };
}

export function insertPuzzle(input: {
  fen: string;
  phase: Phase;
  difficulty: number;
  bestMove: string;
  bestMoveSan: string;
  analysis: PositionAnalysis;
  origin: unknown;
}): number | null {
  const sideToMove = input.fen.split(" ")[1] === "b" ? "b" : "w";
  const result = db()
    .prepare(
      `INSERT INTO puzzle
         (fen, side_to_move, phase, difficulty, best_move, best_move_san, analysis, origin)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (fen) DO NOTHING`,
    )
    .run(
      input.fen,
      sideToMove,
      input.phase,
      input.difficulty,
      input.bestMove,
      input.bestMoveSan,
      JSON.stringify(input.analysis),
      JSON.stringify(input.origin),
    );
  return result.changes > 0 ? Number(result.lastInsertRowid) : null;
}

export function getPuzzle(id: number): Puzzle | null {
  const row = db().prepare(`SELECT * FROM puzzle WHERE id = ?`).get(id) as
    | PuzzleRow
    | undefined;
  return row ? hydrate(row) : null;
}

/**
 * Closest matching puzzle of the right phase within the tolerance band.
 *
 * A puzzle that has ever been attempted is never served again. One that was
 * handed out but abandoned becomes available once more after a few minutes,
 * so a reload does not burn through the pool.
 */
export function takeFromPool(options: {
  phase: Phase;
  targetElo: number;
  toleranceElo: number;
  reofferAfterMinutes: number;
}): Puzzle | null {
  const row = db()
    .prepare(
      `SELECT p.* FROM puzzle p
        WHERE p.phase = ?
          AND abs(p.difficulty - ?) <= ?
          AND (p.served_at IS NULL OR p.served_at < datetime('now', ?))
          AND p.id NOT IN (SELECT puzzle_id FROM attempt)
        ORDER BY (p.served_at IS NOT NULL) ASC, abs(p.difficulty - ?) ASC, p.id ASC
        LIMIT 1`,
    )
    .get(
      options.phase,
      options.targetElo,
      options.toleranceElo,
      `-${Math.max(1, options.reofferAfterMinutes)} minutes`,
      options.targetElo,
    ) as PuzzleRow | undefined;
  return row ? hydrate(row) : null;
}

/** Last resort: any never-attempted puzzle of the phase, closest difficulty. */
export function takeAnyFromPool(phase: Phase, targetElo: number): Puzzle | null {
  const row = db()
    .prepare(
      `SELECT p.* FROM puzzle p
        WHERE p.phase = ?
          AND p.id NOT IN (SELECT puzzle_id FROM attempt)
        ORDER BY abs(p.difficulty - ?) ASC
        LIMIT 1`,
    )
    .get(phase, targetElo) as PuzzleRow | undefined;
  return row ? hydrate(row) : null;
}

/**
 * Truly last resort: the closest never-attempted puzzle of any phase.
 *
 * Serving a middlegame puzzle to somebody who asked for an endgame is worse
 * than serving the right phase, and much better than an error page. The item
 * records the phase of the puzzle that was actually served, so the per-phase
 * ratings stay honest either way.
 */
export function takeAnyPhase(targetElo: number): Puzzle | null {
  const row = db()
    .prepare(
      `SELECT p.* FROM puzzle p
        WHERE p.id NOT IN (SELECT puzzle_id FROM attempt)
        ORDER BY abs(p.difficulty - ?) ASC
        LIMIT 1`,
    )
    .get(targetElo) as PuzzleRow | undefined;
  return row ? hydrate(row) : null;
}

export function markServed(id: number): void {
  db()
    .prepare(`UPDATE puzzle SET served_at = datetime('now') WHERE id = ?`)
    .run(id);
}

export type PoolStats = {
  total: number;
  ready: number;
  byPhase: Record<string, { total: number; ready: number }>;
  buckets: { phase: string; bucket: number; ready: number }[];
};

export function poolStats(bucketWidth: number): PoolStats {
  const conn = db();
  const totals = conn
    .prepare(
      `SELECT phase,
              count(*) AS total,
              sum(CASE WHEN served_at IS NULL THEN 1 ELSE 0 END) AS ready
         FROM puzzle GROUP BY phase`,
    )
    .all() as { phase: string; total: number; ready: number }[];

  const buckets = conn
    .prepare(
      `SELECT phase,
              -- Integer division: the bound width arrives as a float, so the
              -- cast is what keeps buckets on round boundaries.
              cast(difficulty / ? AS INTEGER) * ? AS bucket,
              count(*) AS ready
         FROM puzzle
        WHERE served_at IS NULL
        GROUP BY phase, bucket
        ORDER BY phase, bucket`,
    )
    .all(bucketWidth, bucketWidth) as {
    phase: string;
    bucket: number;
    ready: number;
  }[];

  const byPhase: PoolStats["byPhase"] = {};
  let total = 0;
  let ready = 0;
  for (const row of totals) {
    byPhase[row.phase] = { total: row.total, ready: row.ready ?? 0 };
    total += row.total;
    ready += row.ready ?? 0;
  }
  return { total, ready, byPhase, buckets };
}

/** Drops the oldest never-attempted puzzles once the pool is over budget. */
export function trimPool(maxSize: number): number {
  const result = db()
    .prepare(
      `DELETE FROM puzzle
        WHERE id IN (
          SELECT id FROM puzzle
           WHERE id NOT IN (SELECT puzzle_id FROM attempt)
           ORDER BY id DESC
           LIMIT -1 OFFSET ?
        )`,
    )
    .run(maxSize);
  return result.changes;
}
