/**
 * Where candidate positions come from.
 *
 * There is no puzzle database bundled with the app and no network call at
 * runtime: every position is built locally and then judged by the engine. The
 * three phases need three different sources.
 *
 *   opening     a named opening line, truncated at a random ply
 *   middlegame  one of those lines continued by short engine self play
 *   endgame     a material template with the pieces dropped on random squares
 */

import { Chess, SQUARES, type PieceSymbol, type Square } from "chess.js";
import { detectPhase, game, toUci } from "../chess";
import type { Phase } from "../config";
import { search } from "../engine/pool";

/** Main lines of common openings, in SAN. Validated by scripts/check-seeds.ts. */
export const OPENING_LINES: { name: string; moves: string }[] = [
  { name: "Italian Game", moves: "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+" },
  { name: "Two Knights Defence", moves: "e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Na5 Bb5+ c6" },
  { name: "Ruy Lopez, Closed", moves: "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3" },
  { name: "Ruy Lopez, Exchange", moves: "e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O f6 d4 exd4 Nxd4 c5" },
  { name: "Scotch Game", moves: "e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6 e5 Qe7 Qe2 Nd5 c4 Nb6" },
  { name: "Four Knights", moves: "e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5 Bb4 O-O O-O d3 d6 Bg5 Bxc3 bxc3 Qe7" },
  { name: "Petrov Defence", moves: "e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3 Nc6 O-O Be7 c4 Nb4" },
  { name: "Philidor Defence", moves: "e4 e5 Nf3 d6 d4 exd4 Nxd4 Nf6 Nc3 Be7 Be2 O-O O-O Re8 f4 Bf8" },
  { name: "Vienna Game", moves: "e4 e5 Nc3 Nf6 f4 d5 fxe5 Nxe4 Nf3 Be7 d4 O-O Bd3 f5 exf6 Bxf6" },
  { name: "King's Gambit Accepted", moves: "e4 e5 f4 exf4 Nf3 g5 h4 g4 Ng5 h6 Nxf7 Kxf7 d4 d5 Bxf4 dxe4" },
  { name: "Sicilian Najdorf", moves: "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7 Qd2 O-O" },
  { name: "Sicilian Dragon", moves: "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6 O-O-O d5" },
  { name: "Sicilian Sveshnikov", moves: "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6 Bg5 a6 Na3 b5" },
  { name: "Sicilian Accelerated Dragon", moves: "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6 c4 Nf6 Nc3 d6 Be2 Nxd4 Qxd4 Bg7" },
  { name: "Sicilian Alapin", moves: "e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 cxd4 d6 Nf3 Nc6 Bc4 Nb6 Bb5 dxe5" },
  { name: "French Winawer", moves: "e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7 Qg4 O-O Nf3 Nbc6" },
  { name: "French Classical", moves: "e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7 Bxe7 Qxe7 f4 O-O Nf3 c5" },
  { name: "Caro-Kann Classical", moves: "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3" },
  { name: "Caro-Kann Advance", moves: "e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3 Qb6 Nc3 Nc6 O-O cxd4" },
  { name: "Scandinavian Defence", moves: "e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5 Bd2 e6 Qe2 Bb4" },
  { name: "Alekhine Defence", moves: "e4 Nf6 e5 Nd5 d4 d6 Nf3 dxe5 Nxe5 c6 Be2 Bf5 O-O Nd7 Nf3 N7f6" },
  { name: "Pirc Defence", moves: "e4 d6 d4 Nf6 Nc3 g6 f4 Bg7 Nf3 c5 dxc5 Qa5 Bd3 Qxc5 Qe2 O-O" },
  { name: "Modern Defence", moves: "e4 g6 d4 Bg7 Nc3 d6 Be3 a6 Qd2 b5 f3 Nd7 O-O-O Bb7 g4 c5" },
  { name: "Queen's Gambit Declined", moves: "d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6 cxd5 Nxd5" },
  { name: "Queen's Gambit Accepted", moves: "d4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O a6 dxc5 Qxd1 Rxd1 Bxc5" },
  { name: "Slav Defence", moves: "d4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4 O-O Nbd7" },
  { name: "Semi-Slav", moves: "d4 d5 c4 c6 Nf3 Nf6 Nc3 e6 e3 Nbd7 Bd3 dxc4 Bxc4 b5 Bd3 a6" },
  { name: "Nimzo-Indian, Rubinstein", moves: "d4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5 Nf3 c5 O-O Nc6 a3 Bxc3" },
  { name: "King's Indian, Classical", moves: "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7 Ne1 Nd7" },
  { name: "Grünfeld Exchange", moves: "d4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Nf3 c5 Rb1 O-O Be2 Nc6" },
  { name: "Queen's Indian", moves: "d4 Nf6 c4 e6 Nf3 b6 g3 Ba6 b3 Bb4+ Bd2 Be7 Bg2 c6 Bc3 d5" },
  { name: "Catalan Opening", moves: "d4 Nf6 Nf3 e6 c4 d5 g3 Be7 Bg2 O-O O-O dxc4 Qc2 a6 Qxc4 b5" },
  { name: "Modern Benoni", moves: "d4 Nf6 c4 c5 d5 e6 Nc3 exd5 cxd5 d6 e4 g6 Nf3 Bg7 Be2 O-O O-O Re8" },
  { name: "Benko Gambit", moves: "d4 Nf6 c4 c5 d5 b5 cxb5 a6 bxa6 Bxa6 Nc3 d6 e4 g6 Nf3 Bg7" },
  { name: "Dutch Defence", moves: "d4 f5 g3 Nf6 Bg2 e6 Nf3 Be7 O-O O-O c4 d6 Nc3 Qe8 Re1 Qh5" },
  { name: "London System", moves: "d4 d5 Nf3 Nf6 Bf4 e6 e3 c5 c3 Nc6 Nbd2 Bd6 Bg3 O-O Bd3 b6" },
  { name: "Trompowsky Attack", moves: "d4 Nf6 Bg5 e6 e4 h6 Bxf6 Qxf6 Nc3 d6 Qd2 g5 f4 gxf4 Qxf4 Nc6" },
  { name: "English, Reversed Sicilian", moves: "c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5 cxd5 Nxd5 Bg2 Nb6 O-O Be7 a3 O-O" },
  { name: "English, Symmetrical", moves: "c4 c5 Nf3 Nf6 Nc3 Nc6 g3 d5 cxd5 Nxd5 Bg2 Nc7 O-O e5 d3 Be7" },
  { name: "Réti Opening", moves: "Nf3 d5 c4 e6 g3 Nf6 Bg2 Be7 O-O O-O b3 c5 e3 Nc6 Bb2 b6" },
  { name: "King's Indian Attack", moves: "Nf3 d5 g3 Nf6 Bg2 c6 O-O Bf5 d3 e6 Nbd2 Be7 Qe1 O-O e4 dxe4" },
  { name: "Bird's Opening", moves: "f4 d5 Nf3 Nf6 e3 g6 b3 Bg7 Bb2 O-O Be2 c5 O-O Nc6 Ne5 Qc7" },
];

/** Material templates for generated endgames. Kings are always implied. */
const ENDGAME_TEMPLATES: {
  name: string;
  white: PieceSymbol[];
  black: PieceSymbol[];
  whitePawns: number;
  blackPawns: number;
}[] = [
  { name: "rook endgame", white: ["r"], black: ["r"], whitePawns: 2, blackPawns: 2 },
  { name: "rook and pawns", white: ["r"], black: ["r"], whitePawns: 3, blackPawns: 2 },
  { name: "rook vs bare king", white: ["r"], black: [], whitePawns: 1, blackPawns: 0 },
  { name: "queen vs rook", white: ["q"], black: ["r"], whitePawns: 1, blackPawns: 1 },
  { name: "queen endgame", white: ["q"], black: ["q"], whitePawns: 2, blackPawns: 2 },
  { name: "knight endgame", white: ["n"], black: ["n"], whitePawns: 3, blackPawns: 3 },
  { name: "bishop endgame", white: ["b"], black: ["b"], whitePawns: 3, blackPawns: 3 },
  { name: "bishop vs knight", white: ["b"], black: ["n"], whitePawns: 3, blackPawns: 3 },
  { name: "rook vs minor piece", white: ["r"], black: ["n"], whitePawns: 2, blackPawns: 3 },
  { name: "two minors each", white: ["b", "n"], black: ["b", "n"], whitePawns: 2, blackPawns: 2 },
  { name: "rook and minor each", white: ["r", "b"], black: ["r", "n"], whitePawns: 2, blackPawns: 2 },
  { name: "pawn endgame", white: [], black: [], whitePawns: 4, blackPawns: 3 },
  { name: "king and pawn race", white: [], black: [], whitePawns: 2, blackPawns: 2 },
  { name: "queen and rook each", white: ["q", "r"], black: ["q", "r"], whitePawns: 1, blackPawns: 1 },
];

export type Candidate = {
  fen: string;
  /** Where it came from, stored on the puzzle for debugging. */
  origin: { source: string; detail: string };
  /**
   * The move that produced this position, in UCI, when there is one. The
   * board highlights it, the way every chess site shows the move just played.
   * A generated endgame has no history, so it has none.
   */
  lastMove?: string | null;
};

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function randomInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

/** Replays a SAN line, stopping after `plies` moves. */
export function replayLine(moves: string, plies: number): Chess {
  const board = new Chess();
  const tokens = moves.trim().split(/\s+/);
  for (const token of tokens.slice(0, plies)) board.move(token);
  return board;
}

/**
 * An opening position with something to find.
 *
 * A well played opening usually has several equally good moves, which is the
 * opposite of what a puzzle needs. Real opening puzzles come from the moment
 * somebody steps out of line, so the generator plays the theory and then has
 * the opponent produce a move of its own invention. Most of those moves are
 * harmless and the position gets rejected a moment later, which is cheap; the
 * ones that are not harmless are exactly the opening traps worth knowing.
 */
export function openingCandidate(): Candidate {
  const line = pick(OPENING_LINES);
  const total = line.moves.trim().split(/\s+/).length;
  // Before ply 6 almost every move is playable, which makes a poor puzzle.
  const plies = randomInt(Math.min(6, total), total);
  const board = replayLine(line.moves, plies);

  const chosen = pickDeviation(board);
  if (chosen) board.move(chosen.san);

  const detail = chosen
    ? `${line.name} after ${plies} plies, then ${chosen.san}`
    : `${line.name} after ${plies} plies`;
  return {
    fen: board.fen(),
    origin: { source: "opening-line", detail },
    lastMove: chosen?.uci ?? null,
  };
}

/**
 * Continues an opening line with short engine self play, then deviates.
 *
 * Engine moves build a real middlegame: pieces developed, pawns committed,
 * a structure that makes sense. But two engines playing each other keep the
 * position balanced, and a balanced position has several good moves rather
 * than one. So the last move is the generator's own, chosen at random, which
 * is where the thing to find comes from.
 */
export async function middlegameCandidate(): Promise<Candidate> {
  const line = pick(OPENING_LINES);
  const total = line.moves.trim().split(/\s+/).length;
  const board = replayLine(line.moves, total);
  const extraPlies = randomInt(2, 12);
  const engineElo = randomInt(1500, 2400);
  const movetime = randomInt(30, 70);

  for (let ply = 0; ply < extraPlies; ply += 1) {
    if (board.isGameOver()) break;
    const options = board.moves({ verbose: true });
    if (options.length === 0) break;
    const result = await search({
      fen: board.fen(),
      movetime,
      strength: { elo: engineElo },
    });
    const match = result.bestMove
      ? options.find((move) => toUci(move) === result.bestMove)
      : undefined;
    board.move((match ?? pick(options)).san);
  }

  // The deviation: one move nobody chose on purpose, leaving the solver to
  // work out whether it can be punished.
  let deviation: { san: string; uci: string } | null = null;
  if (!board.isGameOver()) {
    deviation = pickDeviation(board);
    if (deviation) board.move(deviation.san);
  }

  return {
    fen: board.fen(),
    origin: {
      source: "self-play",
      detail: `${line.name} + ${extraPlies} plies at ~${engineElo} Elo${deviation ? `, then ${deviation.san}` : ""}`,
    },
    lastMove: deviation?.uci ?? null,
  };
}

/**
 * The deviation: a move nobody would choose on purpose.
 *
 * Half the time it is simply a random legal move, which produces the subtle
 * errors that make harder puzzles. The other half it prefers a move that
 * leaves the piece where the opponent attacks it and nothing defends it, which
 * is what a real beginner's mistake looks like and gives the solver something
 * to find more often than chance would.
 */
function pickDeviation(board: Chess): { san: string; uci: string } | null {
  const options = board.moves({ verbose: true });
  if (options.length === 0) return null;
  const chosen = (() => {
    if (Math.random() < 0.5) return pick(options);
    const loose = options.filter((move) => {
      const after = new Chess(board.fen());
      after.move(move.san);
      const opponent = after.turn();
      return (
        after.isAttacked(move.to, opponent) && !after.isAttacked(move.to, move.color)
      );
    });
    return loose.length > 0 ? pick(loose) : pick(options);
  })();
  return { san: chosen.san, uci: toUci(chosen) };
}

function isAdjacent(a: Square, b: Square): boolean {
  const fileDelta = Math.abs(a.charCodeAt(0) - b.charCodeAt(0));
  const rankDelta = Math.abs(Number(a[1]) - Number(b[1]));
  return fileDelta <= 1 && rankDelta <= 1;
}

const PAWN_SQUARES = SQUARES.filter((square) => {
  const rank = Number(square[1]);
  return rank >= 2 && rank <= 7;
});

/**
 * Drops a material template onto an empty board.
 *
 * Random placement produces plenty of nonsense, so the caller gets `null` for
 * anything that is not a legal, playable, not-yet-decided position and simply
 * tries again; the engine then decides whether what is left makes a puzzle.
 */
export function endgameCandidate(): Candidate | null {
  const template = pick(ENDGAME_TEMPLATES);
  const board = new Chess();
  board.clear();

  const free = new Set<Square>(SQUARES);
  const take = (from: Square[]): Square | null => {
    const options = from.filter((square) => free.has(square));
    if (options.length === 0) return null;
    const square = pick(options);
    free.delete(square);
    return square;
  };

  const whiteKing = take([...SQUARES]);
  if (!whiteKing) return null;
  const blackKingOptions = SQUARES.filter(
    (square) => free.has(square) && !isAdjacent(square, whiteKing),
  );
  if (blackKingOptions.length === 0) return null;
  const blackKing = pick(blackKingOptions);
  free.delete(blackKing);

  board.put({ type: "k", color: "w" }, whiteKing);
  board.put({ type: "k", color: "b" }, blackKing);

  for (const type of template.white) {
    const square = take([...SQUARES]);
    if (!square) return null;
    board.put({ type, color: "w" }, square);
  }
  for (const type of template.black) {
    const square = take([...SQUARES]);
    if (!square) return null;
    board.put({ type, color: "b" }, square);
  }
  for (let index = 0; index < template.whitePawns; index += 1) {
    const square = take(PAWN_SQUARES);
    if (!square) return null;
    board.put({ type: "p", color: "w" }, square);
  }
  for (let index = 0; index < template.blackPawns; index += 1) {
    const square = take(PAWN_SQUARES);
    if (!square) return null;
    board.put({ type: "p", color: "b" }, square);
  }

  const side = Math.random() < 0.5 ? "w" : "b";
  const fen = `${board.fen().split(" ")[0]} ${side} - - 0 1`;

  let candidate: Chess;
  try {
    candidate = new Chess(fen);
  } catch {
    return null;
  }
  // The side that just moved may not be left in check, and a position that is
  // already over, or has only one legal move, is not a puzzle.
  const mirror = new Chess(`${board.fen().split(" ")[0]} ${side === "w" ? "b" : "w"} - - 0 1`);
  if (mirror.inCheck()) return null;
  if (candidate.isGameOver()) return null;
  if (candidate.moves().length < 5) return null;

  return {
    fen: candidate.fen(),
    origin: { source: "endgame-template", detail: template.name },
    // Pieces were placed, not played here, so there is no previous move.
    lastMove: null,
  };
}

/** One candidate position for the requested phase, or null to try again. */
export async function candidateFor(phase: Phase): Promise<Candidate | null> {
  if (phase === "opening") return openingCandidate();
  if (phase === "middlegame") return middlegameCandidate();
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const candidate = endgameCandidate();
    if (candidate) return candidate;
  }
  return null;
}

/** Phase the position actually belongs to, which decides where it is banked. */
export function phaseOf(fen: string): Phase {
  return detectPhase(fen);
}

export { game };
