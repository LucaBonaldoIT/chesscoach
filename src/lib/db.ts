import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { config } from "./config";

/**
 * One SQLite file, opened once per process.
 *
 * The app has a single user by design, so there is no tenancy anywhere: the
 * `profile` table holds exactly one row with id 1 and everyone who connects
 * sees and changes it.
 */

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS profile (
  id                  INTEGER PRIMARY KEY CHECK (id = 1),
  rating              INTEGER NOT NULL,
  rating_opening      INTEGER NOT NULL,
  rating_middlegame   INTEGER NOT NULL,
  rating_endgame      INTEGER NOT NULL,
  -- NULL until the calibration assessment has been completed at least once.
  assessed_at         TEXT,
  assessment_id       INTEGER,
  puzzles_attempted   INTEGER NOT NULL DEFAULT 0,
  puzzles_solved      INTEGER NOT NULL DEFAULT 0,
  current_streak      INTEGER NOT NULL DEFAULT 0,
  best_streak         INTEGER NOT NULL DEFAULT 0,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Runtime overrides for anything in lib/config.ts, as dotted keys such as
-- "analysis.puzzleDepth". Absent key means "use the environment default".
CREATE TABLE IF NOT EXISTS setting (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS puzzle (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  fen            TEXT NOT NULL,
  side_to_move   TEXT NOT NULL,
  phase          TEXT NOT NULL,
  -- Estimated difficulty in Elo, from how hard the engine found the move.
  difficulty     INTEGER NOT NULL,
  best_move      TEXT NOT NULL,
  best_move_san  TEXT NOT NULL,
  -- Full MultiPV analysis: every candidate move with its eval and variation.
  analysis       TEXT NOT NULL,
  -- How the position was built, for debugging the generator.
  origin         TEXT NOT NULL,
  served_at      TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS puzzle_pool
  ON puzzle (phase, difficulty, served_at);
CREATE UNIQUE INDEX IF NOT EXISTS puzzle_fen ON puzzle (fen);

CREATE TABLE IF NOT EXISTS attempt (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  puzzle_id      INTEGER NOT NULL REFERENCES puzzle (id) ON DELETE CASCADE,
  phase          TEXT NOT NULL,
  move           TEXT NOT NULL,
  move_san       TEXT NOT NULL,
  accuracy       REAL NOT NULL,
  cp_loss        INTEGER NOT NULL,
  verdict        TEXT NOT NULL,
  solved         INTEGER NOT NULL,
  difficulty     INTEGER NOT NULL,
  rating_before  INTEGER NOT NULL,
  rating_after   INTEGER NOT NULL,
  -- NULL for a training attempt, set while calibrating.
  assessment_id  INTEGER REFERENCES assessment (id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS attempt_recent ON attempt (created_at DESC);
CREATE INDEX IF NOT EXISTS attempt_puzzle ON attempt (puzzle_id);

CREATE TABLE IF NOT EXISTS assessment (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  status         TEXT NOT NULL DEFAULT 'in_progress',
  -- Running estimate, updated after every item.
  estimate       INTEGER NOT NULL,
  step           INTEGER NOT NULL,
  plan           TEXT NOT NULL,
  cursor         INTEGER NOT NULL DEFAULT 0,
  result         TEXT,
  started_at     TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at    TEXT
);

CREATE TABLE IF NOT EXISTS assessment_item (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  assessment_id  INTEGER NOT NULL REFERENCES assessment (id) ON DELETE CASCADE,
  idx            INTEGER NOT NULL,
  kind           TEXT NOT NULL,
  phase          TEXT,
  target_elo     INTEGER NOT NULL,
  payload        TEXT NOT NULL,
  outcome        TEXT,
  performance    INTEGER,
  status         TEXT NOT NULL DEFAULT 'pending',
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at    TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS assessment_item_idx
  ON assessment_item (assessment_id, idx);

-- Rating history, one row per change, so the progress page can plot it.
CREATE TABLE IF NOT EXISTS rating_event (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  rating      INTEGER NOT NULL,
  phase       TEXT,
  phase_rating INTEGER,
  reason      TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS rating_event_time ON rating_event (created_at);
`;

let handle: Database.Database | null = null;

/** Keeps one connection across dev-server hot reloads. */
const globalCache = globalThis as unknown as {
  __chesscoachDb?: Database.Database;
};

export function db(): Database.Database {
  if (handle) return handle;
  if (globalCache.__chesscoachDb) {
    handle = globalCache.__chesscoachDb;
    return handle;
  }

  // The path comes from configuration, so the bundler cannot see where it
  // points. Left alone it decides the whole project might be read at runtime
  // and traces every source file into the standalone output.
  const file = path.resolve(/* turbopackIgnore: true */ process.cwd(), config.db.path);
  fs.mkdirSync(path.dirname(file), { recursive: true });

  const opened = new Database(file);
  opened.exec(SCHEMA);
  seedProfile(opened);

  handle = opened;
  globalCache.__chesscoachDb = opened;
  return handle;
}

function seedProfile(conn: Database.Database): void {
  const start = config.assessment.startingElo;
  conn
    .prepare(
      `INSERT INTO profile (id, rating, rating_opening, rating_middlegame, rating_endgame)
       VALUES (1, ?, ?, ?, ?)
       ON CONFLICT (id) DO NOTHING`,
    )
    .run(start, start, start, start);
}

export function nowIso(): string {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}
