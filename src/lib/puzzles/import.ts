import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { config, PHASES, type Phase } from "../config";
import { db } from "../db";

/**
 * Importing the bundled Lichess puzzles.
 *
 * The slice in `assets/` comes from the Lichess open database, which is
 * released under CC0. What it buys is the one thing this app cannot produce
 * for itself: a difficulty rating measured against millions of human
 * attempts, rather than inferred from how deep the engine had to search.
 *
 * A Lichess puzzle gives the position *before* the opponent's move, so the
 * first move in `Moves` is played to reach the puzzle position, and is also
 * the move highlighted on the board as "what just happened". Only puzzles
 * tagged `oneMove` are in the slice, so what remains is exactly one answer,
 * which is the contract the rest of the app is built on.
 *
 * Imported puzzles arrive without an analysis. Grading an arbitrary user move
 * needs every candidate move evaluated, so the background filler analyses
 * them before they are served; see `pregen.ts`.
 */

export type ImportReport = {
  ran: boolean;
  reason?: string;
  read: number;
  imported: number;
  skipped: number;
  durationMs: number;
};

function slicePath(): string {
  // Same reason as in lib/db.ts: a configured path is opaque to the bundler,
  // which then traces the whole project into the standalone output.
  return path.resolve(/* turbopackIgnore: true */ process.cwd(), config.lichess.slicePath);
}

export function sliceExists(): boolean {
  try {
    return fs.existsSync(slicePath());
  } catch {
    return false;
  }
}

export function importedCount(): number {
  const row = db()
    .prepare(`SELECT count(*) AS count FROM puzzle WHERE source = 'lichess'`)
    .get() as { count: number };
  return row.count;
}

export function unanalysedCount(): number {
  const row = db()
    .prepare(
      `SELECT count(*) AS count FROM puzzle WHERE source = 'lichess' AND analysis IS NULL`,
    )
    .get() as { count: number };
  return row.count;
}

type Row = {
  id: string;
  fen: string;
  lastMove: string;
  solutionUci: string;
  solutionSan: string;
  rating: number;
  phase: Phase;
  themes: string;
  opening: string;
};

/**
 * Reads one prepared row.
 *
 * The slice is written by `scripts/fetch-lichess-slice.mjs` in the exact form
 * the app stores, so importing is a straight insert. No position is replayed
 * here: doing that for twenty six thousand puzzles took a minute of chess.js
 * on a laptop, which is not a thing to make a Raspberry Pi do during a page
 * load.
 */
function parse(line: string): Row | null {
  const fields = line.split(",");
  if (fields.length < 8) return null;
  const [id, fen, lastMove, solutionUci, solutionSan, rating, phase, themes] = fields;

  const parsedRating = Number.parseInt(rating, 10);
  if (!Number.isFinite(parsedRating)) return null;
  if (!PHASES.includes(phase as Phase)) return null;
  // Cheap shape checks instead of a full parse: a bad row is dropped, and the
  // engine would reject anything that slipped through anyway.
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(solutionUci)) return null;
  if (fen.split(" ").length < 4) return null;

  return {
    id,
    fen,
    lastMove,
    solutionUci,
    solutionSan,
    rating: parsedRating,
    phase: phase as Phase,
    themes,
    opening: fields[8] ?? "",
  };
}

/**
 * Loads the slice into the puzzle table. Safe to call repeatedly: rows are
 * keyed on the Lichess puzzle id and conflicts are ignored.
 */
export function importSlice(options: { force?: boolean } = {}): ImportReport {
  const started = Date.now();
  const empty = { read: 0, imported: 0, skipped: 0 };

  if (!config.lichess.enabled) {
    return { ran: false, reason: "disabled by configuration", ...empty, durationMs: 0 };
  }
  if (!sliceExists()) {
    return {
      ran: false,
      reason: `no slice at ${config.lichess.slicePath}`,
      ...empty,
      durationMs: 0,
    };
  }
  if (!options.force && importedCount() > 0) {
    return { ran: false, reason: "already imported", ...empty, durationMs: 0 };
  }

  const raw = zlib.gunzipSync(fs.readFileSync(slicePath())).toString("utf8");
  const lines = raw.split("\n");

  const conn = db();
  const insert = conn.prepare(
    `INSERT INTO puzzle
       (fen, side_to_move, phase, difficulty, best_move, best_move_san,
        analysis, origin, last_move, source, external_id, themes)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, 'lichess', ?, ?)
     ON CONFLICT DO NOTHING`,
  );

  let read = 0;
  let imported = 0;
  let skipped = 0;

  const run = conn.transaction(() => {
    for (const line of lines) {
      if (!line || line.startsWith("PuzzleId,")) continue;
      read += 1;

      const row = parse(line);
      if (!row) {
        skipped += 1;
        continue;
      }

      const sideToMove = row.fen.split(" ")[1] === "b" ? "b" : "w";
      const result = insert.run(
        row.fen,
        sideToMove,
        row.phase,
        row.rating,
        row.solutionUci,
        row.solutionSan,
        JSON.stringify({
          source: "lichess",
          detail: row.opening || "Lichess puzzle",
          puzzleId: row.id,
        }),
        row.lastMove || null,
        row.id,
        row.themes,
      );
      if (result.changes > 0) imported += 1;
      else skipped += 1;
    }
  });
  run();

  return {
    ran: true,
    read,
    imported,
    skipped,
    durationMs: Date.now() - started,
  };
}

/** Runs the import once per process, on the first request that needs puzzles. */
const globalCache = globalThis as unknown as { __chesscoachImported?: ImportReport };

export function ensureImported(): ImportReport {
  if (globalCache.__chesscoachImported) return globalCache.__chesscoachImported;
  const report = importSlice();
  globalCache.__chesscoachImported = report;
  if (report.ran) {
    console.log(
      `[chesscoach] imported ${report.imported} Lichess puzzles in ${report.durationMs}ms`,
    );
  }
  return report;
}
