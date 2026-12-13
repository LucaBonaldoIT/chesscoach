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
  analysis: string | null;
  origin: string;
  last_move: string | null;
  source: string;
  themes: string | null;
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
  /** NULL on an imported puzzle until the filler has analysed it. */
  analysis: PositionAnalysis | null;
  origin: { source: string; detail: string; difficulty?: unknown };
  /** The move that led here, in UCI, when it is known. */
  lastMove: string | null;
  source: "generated" | "lichess";
  themes: string[];
  servedAt: string | null;
  createdAt: string;
};

/** A puzzle guaranteed to carry its analysis, which is what serving needs. */
export type AnalysedPuzzle = Puzzle & { analysis: PositionAnalysis };

export function hydrate(row: PuzzleRow): Puzzle {
  return {
    id: row.id,
    fen: row.fen,
    sideToMove: row.side_to_move === "b" ? "b" : "w",
    phase: row.phase,
    difficulty: row.difficulty,
    bestMove: row.best_move,
    bestMoveSan: row.best_move_san,
    analysis: row.analysis ? (JSON.parse(row.analysis) as PositionAnalysis) : null,
    origin: JSON.parse(row.origin) as Puzzle["origin"],
    lastMove: row.last_move,
    source: row.source === "lichess" ? "lichess" : "generated",
    themes: row.themes ? row.themes.split(" ").filter(Boolean) : [],
    servedAt: row.served_at,
    createdAt: row.created_at,
  };
}

export function isAnalysed(puzzle: Puzzle): puzzle is AnalysedPuzzle {
  return puzzle.analysis !== null;
}

export function insertPuzzle(input: {
  fen: string;
  phase: Phase;
  difficulty: number;
  bestMove: string;
  bestMoveSan: string;
  analysis: PositionAnalysis;
  origin: unknown;
  lastMove?: string | null;
}): number | null {
  const sideToMove = input.fen.split(" ")[1] === "b" ? "b" : "w";
  const result = db()
    .prepare(
      `INSERT INTO puzzle
         (fen, side_to_move, phase, difficulty, best_move, best_move_san,
          analysis, origin, last_move, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'generated')
       ON CONFLICT DO NOTHING`,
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
      input.lastMove ?? null,
    );
  return result.changes > 0 ? Number(result.lastInsertRowid) : null;
}

/** Attaches an analysis to an imported puzzle once the engine has produced one. */
export function attachAnalysis(id: number, analysis: PositionAnalysis): void {
  db()
    .prepare(`UPDATE puzzle SET analysis = ? WHERE id = ?`)
    .run(JSON.stringify(analysis), id);
}

/**
 * The imported puzzle nearest this rating that still needs analysing.
 *
 * Analysing one of these is cheaper than generating a puzzle from nothing and
 * produces a better one, so the filler always prefers it.
 */
export function nextToEnrich(phase: Phase, targetElo: number): Puzzle | null {
  const row = db()
    .prepare(
      `SELECT * FROM puzzle
        WHERE analysis IS NULL AND phase = ?
        ORDER BY abs(difficulty - ?) ASC
        LIMIT 1`,
    )
    .get(phase, targetElo) as PuzzleRow | undefined;
  return row ? hydrate(row) : null;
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
          AND p.analysis IS NOT NULL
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
          AND p.analysis IS NOT NULL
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
        WHERE p.analysis IS NOT NULL
          AND p.id NOT IN (SELECT puzzle_id FROM attempt)
        ORDER BY abs(p.difficulty - ?) ASC
        LIMIT 1`,
    )
    .get(targetElo) as PuzzleRow | undefined;
  return row ? hydrate(row) : null;
}

/**
 * Any imported puzzle that still needs analysing, chosen at random.
 *
 * Random rather than nearest-rating on purpose: these are the sample the
 * difficulty estimator is fitted against, and a sample drawn from one rating
 * band would fit a line through one point.
 */
export function randomToEnrich(): Puzzle | null {
  const row = db()
    .prepare(
      `SELECT * FROM puzzle
        WHERE analysis IS NULL AND source = 'lichess'
        ORDER BY random()
        LIMIT 1`,
    )
    .get() as PuzzleRow | undefined;
  return row ? hydrate(row) : null;
}

/** Imported puzzles that have been analysed, i.e. the calibration sample. */
export function analysedImportedCount(): number {
  const row = db()
    .prepare(
      `SELECT count(*) AS count FROM puzzle
        WHERE source = 'lichess' AND analysis IS NOT NULL`,
    )
    .get() as { count: number };
  return row.count;
}

/** Corrects a stored solution to match the analysis the app grades against. */
export function setBestMove(id: number, uci: string, san: string): void {
  db()
    .prepare(`UPDATE puzzle SET best_move = ?, best_move_san = ? WHERE id = ?`)
    .run(uci, san, id);
}

/**
 * Removes a puzzle that turned out not to be one.
 *
 * Only ever used on a puzzle that has never been attempted, so no history is
 * lost, and there are hundreds of thousands more where it came from.
 */
export function discardPuzzle(id: number): void {
  db()
    .prepare(`DELETE FROM puzzle WHERE id = ? AND id NOT IN (SELECT puzzle_id FROM attempt)`)
    .run(id);
}

export function markServed(id: number): void {
  db()
    .prepare(`UPDATE puzzle SET served_at = datetime('now') WHERE id = ?`)
    .run(id);
}

export type PoolStats = {
  total: number;
  ready: number;
  /** Puzzles this app generated, which is what the size cap applies to. */
  generated: number;
  /** Puzzles imported from Lichess, which are a fixed bundled set. */
  imported: number;
  byPhase: Record<string, { total: number; ready: number }>;
  buckets: { phase: string; bucket: number; ready: number }[];
};

export function poolStats(bucketWidth: number): PoolStats {
  const conn = db();
  const totals = conn
    .prepare(
      `SELECT phase,
              count(*) AS total,
              sum(CASE WHEN served_at IS NULL AND analysis IS NOT NULL THEN 1 ELSE 0 END) AS ready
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
        WHERE served_at IS NULL AND analysis IS NOT NULL
        GROUP BY phase, bucket
        ORDER BY phase, bucket`,
    )
    .all(bucketWidth, bucketWidth) as {
    phase: string;
    bucket: number;
    ready: number;
  }[];

  const bySource = conn
    .prepare(`SELECT source, count(*) AS count FROM puzzle GROUP BY source`)
    .all() as { source: string; count: number }[];

  const byPhase: PoolStats["byPhase"] = {};
  let total = 0;
  let ready = 0;
  for (const row of totals) {
    byPhase[row.phase] = { total: row.total, ready: row.ready ?? 0 };
    total += row.total;
    ready += row.ready ?? 0;
  }
  return {
    total,
    ready,
    generated: bySource.find((row) => row.source === "generated")?.count ?? 0,
    imported: bySource.find((row) => row.source === "lichess")?.count ?? 0,
    byPhase,
    buckets,
  };
}

/** Drops the oldest never-attempted puzzles once the pool is over budget. */
export function trimPool(maxSize: number): number {
  const result = db()
    .prepare(
      `DELETE FROM puzzle
        WHERE id IN (
          SELECT id FROM puzzle
           WHERE source = 'generated'
             AND id NOT IN (SELECT puzzle_id FROM attempt)
           ORDER BY id DESC
           LIMIT -1 OFFSET ?
        )`,
    )
    .run(maxSize);
  return result.changes;
}
