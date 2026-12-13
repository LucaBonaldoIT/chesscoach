/**
 * Builds the bundled puzzle slice from the Lichess open database.
 *
 * This is a development tool, not something the app runs. It downloads the
 * full puzzle export (about 310MB compressed, six million puzzles), keeps the
 * ones this app can use, takes an even spread across rating bands and the
 * three phases, and writes a small gzipped CSV that is committed to the repo
 * and baked into the Docker image.
 *
 *   node scripts/fetch-lichess-slice.mjs [--source <file.zst>] [--per-cell 600]
 *
 * The Lichess data is released under CC0, so bundling it is unencumbered.
 *
 * The slice is written in the form the app actually needs: a Lichess puzzle
 * gives the position *before* the opponent's move, so this script plays that
 * move, stores the resulting position, and records the move itself as the one
 * to highlight on the board. Doing that here rather than at import time is
 * the difference between a one second import and a minute of chess.js on a
 * Raspberry Pi.
 *
 * What is kept, and why:
 *   oneMove, short   this app asks for a single move. A `oneMove` puzzle is
 *                    exactly that. A `short` puzzle is two of the player's
 *                    moves, and we keep only the first: Lichess builds its
 *                    puzzles so that every player move is the only one that
 *                    holds the win, so the first move is a puzzle in its own
 *                    right. Its rating is for solving the whole sequence, so
 *                    it slightly overstates the difficulty of that first move.
 *   NbPlays >= 100   a rating off five attempts is noise
 *   RatingDeviation  likewise: a wide deviation means Lichess is unsure too
 *   a phase theme    the app trains opening, middlegame and endgame, and
 *                    Lichess has already classified every puzzle
 *
 * Mate in one is capped per cell. Nearly every `oneMove` puzzle on Lichess is
 * a mate in one, and an unfiltered slice came out 99% mate, which would make
 * this a mate drill rather than a chess trainer.
 *
 * Needs the `zstd` command line tool. Node's built in zstd refuses this file:
 * it begins with a skippable frame, which the CLI handles and the library
 * reports as "Unknown frame descriptor".
 */

import { Chess } from "chess.js";
import { spawn } from "node:child_process";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { createInterface } from "node:readline";
import { createGzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import path from "node:path";

const SOURCE_URL = "https://database.lichess.org/lichess_db_puzzle.csv.zst";
const PHASES = ["opening", "middlegame", "endgame"];
const BAND = 100;
/** At most this fraction of each cell may be a mate in one. */
const MATE_SHARE = 0.25;
const MIN_RATING = 500;
const MAX_RATING = 2400;
const MIN_PLAYS = 100;
const MAX_DEVIATION = 90;

const projectRoot = path.resolve(import.meta.dirname, "..");
const outputPath = path.join(projectRoot, "assets", "lichess-slice.csv.gz");

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const perCell = Number.parseInt(arg("per-cell", "600"), 10);
const sourcePath = arg("source", path.join(projectRoot, "scripts", "lichess_db_puzzle.csv.zst"));

async function ensureSource() {
  if (existsSync(sourcePath)) {
    const info = await stat(sourcePath);
    console.log(`using ${sourcePath} (${(info.size / 1e6).toFixed(0)}MB)`);
    return;
  }
  console.log(`downloading ${SOURCE_URL}`);
  await mkdir(path.dirname(sourcePath), { recursive: true });
  const response = await fetch(SOURCE_URL);
  if (!response.ok) throw new Error(`download failed: ${response.status}`);
  await pipeline(response.body, createWriteStream(sourcePath));
  console.log("downloaded");
}

await ensureSource();

const decompressor = spawn("zstd", ["-dc", sourcePath], {
  stdio: ["ignore", "pipe", "inherit"],
});
const reader = createInterface({ input: decompressor.stdout, crlfDelay: Infinity });

/** cell key -> rows kept for that (phase, rating band) */
const cells = new Map();
const mateCounts = new Map();
let scanned = 0;
let eligible = 0;
let rejected = 0;

/** Plays the opponent's move and resolves the answer, or null if it will not. */
function prepare(fen, movePair) {
  let board;
  try {
    board = new Chess(fen);
  } catch {
    return null;
  }
  const setup = board
    .moves({ verbose: true })
    .find((move) => `${move.from}${move.to}${move.promotion ?? ""}` === movePair[0]);
  if (!setup) return null;
  board.move(setup.san);

  const solution = board
    .moves({ verbose: true })
    .find((move) => `${move.from}${move.to}${move.promotion ?? ""}` === movePair[1]);
  if (!solution) return null;

  return {
    fen: board.fen(),
    solutionUci: `${solution.from}${solution.to}${solution.promotion ?? ""}`,
    solutionSan: solution.san,
  };
}

/**
 * Lichess opening tags come as a general name and a more specific one, which
 * share a prefix: "Caro-Kann_Defense Caro-Kann_Defense_Hillbilly_Attack".
 * Only the specific one is worth showing.
 */
function cleanOpening(tags) {
  if (!tags) return "";
  const parts = tags.split(" ").filter(Boolean);
  const longest = parts.reduce((best, tag) => (tag.length > best.length ? tag : best), "");
  return longest.replace(/_/g, " ");
}

for await (const line of reader) {
  if (!line || line.startsWith("PuzzleId,")) continue;
  scanned += 1;

  const fields = line.split(",");
  if (fields.length < 8) continue;
  const [id, fen, moves, rating, deviation, , plays, themes] = fields;
  const openingTags = fields[9] ?? "";

  const themeList = themes.split(" ");
  const isOneMove = themeList.includes("oneMove");
  const isShort = themeList.includes("short");
  if (!isOneMove && !isShort) continue;

  // [opponent setup, our move, ...]. Only the first two matter here.
  const allMoves = moves.split(" ");
  if (isOneMove && allMoves.length !== 2) continue;
  if (isShort && allMoves.length < 3) continue;
  const movePair = [allMoves[0], allMoves[1]];

  const ratingValue = Number.parseInt(rating, 10);
  if (!(ratingValue >= MIN_RATING && ratingValue <= MAX_RATING)) continue;
  if (Number.parseInt(deviation, 10) > MAX_DEVIATION) continue;
  if (Number.parseInt(plays, 10) < MIN_PLAYS) continue;

  const phase = PHASES.find((candidate) => themeList.includes(candidate));
  if (!phase) continue;

  eligible += 1;
  const band = Math.floor(ratingValue / BAND) * BAND;
  const key = `${phase}:${band}`;
  const bucket = cells.get(key) ?? [];
  if (bucket.length >= perCell) continue;

  // Keep mate in one to a minority of each cell.
  const isMateInOne = themeList.includes("mateIn1");
  if (isMateInOne) {
    const mates = mateCounts.get(key) ?? 0;
    if (mates >= Math.ceil(perCell * MATE_SHARE)) continue;
    mateCounts.set(key, mates + 1);
  }

  // Advance to the position the user is actually shown, and resolve the
  // solution to SAN here so the app never has to.
  const prepared = prepare(fen, movePair);
  if (!prepared) {
    rejected += 1;
    continue;
  }

  // A reservoir is unnecessary: the export is ordered by puzzle id, which is
  // unrelated to anything we filter on, so taking the first N per cell is
  // already an arbitrary sample.
  bucket.push(
    [
      id,
      prepared.fen,
      movePair[0],
      prepared.solutionUci,
      prepared.solutionSan,
      rating,
      phase,
      themes,
      cleanOpening(openingTags),
    ].join(","),
  );
  cells.set(key, bucket);
}

const rows = [...cells.entries()]
  .sort(([a], [b]) => a.localeCompare(b))
  .flatMap(([, bucket]) => bucket);

await mkdir(path.dirname(outputPath), { recursive: true });
const gzip = createGzip({ level: 9 });
const out = createWriteStream(outputPath);
const writing = pipeline(gzip, out);
gzip.write("PuzzleId,Fen,LastMove,SolutionUci,SolutionSan,Rating,Phase,Themes,Opening\n");
for (const row of rows) gzip.write(`${row}\n`);
gzip.end();
await writing;

const info = await stat(outputPath);
console.log(`scanned ${scanned}, eligible ${eligible}, unplayable ${rejected}, kept ${rows.length}`);
console.log(`wrote ${outputPath} (${(info.size / 1024).toFixed(0)}KB)`);
for (const phase of PHASES) {
  const counts = [];
  for (let band = MIN_RATING; band < MAX_RATING; band += BAND) {
    counts.push(cells.get(`${phase}:${band}`)?.length ?? 0);
  }
  console.log(`  ${phase.padEnd(11)} ${counts.join(" ")}`);
}
