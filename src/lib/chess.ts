import { Chess, SQUARES, type Color, type Move, type PieceSymbol, type Square } from "chess.js";
import type { Phase } from "./config";

/** Shared chess helpers: notation conversion, material, phase detection. */

export const PIECE_VALUE: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3.25,
  r: 5,
  q: 9,
  k: 0,
};

export const PIECE_NAME: Record<PieceSymbol, string> = {
  p: "pawn",
  n: "knight",
  b: "bishop",
  r: "rook",
  q: "queen",
  k: "king",
};

export function game(fen: string): Chess {
  return new Chess(fen);
}

export function legalMoves(fen: string): Move[] {
  return game(fen).moves({ verbose: true });
}

export function toUci(move: Move): string {
  return `${move.from}${move.to}${move.promotion ?? ""}`;
}

/** Resolves a UCI move against a position, or null when it is not legal. */
export function findMove(fen: string, uci: string): Move | null {
  const normalised = uci.trim().toLowerCase();
  return legalMoves(fen).find((move) => toUci(move) === normalised) ?? null;
}

export function uciToSan(fen: string, uci: string): string | null {
  return findMove(fen, uci)?.san ?? null;
}

/** Converts a UCI variation into SAN, stopping at the first illegal move. */
export function variationToSan(fen: string, moves: string[]): string[] {
  const board = game(fen);
  const san: string[] = [];
  for (const uci of moves) {
    const candidate = board
      .moves({ verbose: true })
      .find((move) => toUci(move) === uci.toLowerCase());
    if (!candidate) break;
    board.move(candidate.san);
    san.push(candidate.san);
  }
  return san;
}

/** Renders a SAN variation with move numbers, e.g. "1... Nf6 2. e5 Nd5". */
export function formatVariation(fen: string, moves: string[]): string {
  const san = variationToSan(fen, moves);
  if (san.length === 0) return "";
  const board = game(fen);
  let number = Number.parseInt(board.fen().split(" ")[5] ?? "1", 10);
  let white = board.turn() === "w";
  const parts: string[] = [];
  for (const entry of san) {
    if (white) parts.push(`${number}. ${entry}`);
    else {
      parts.push(parts.length === 0 ? `${number}... ${entry}` : entry);
      number += 1;
    }
    white = !white;
  }
  return parts.join(" ");
}

export function applyUci(fen: string, uci: string): string | null {
  const board = game(fen);
  const move = board.moves({ verbose: true }).find((candidate) => toUci(candidate) === uci.toLowerCase());
  if (!move) return null;
  board.move(move.san);
  return board.fen();
}

export type MaterialCount = {
  /** Centipawn-ish material, white minus black, pawns = 100. */
  balance: number;
  /** Total non-king, non-pawn material for both sides, in pawns. */
  pieces: number;
  pawns: number;
  byColor: Record<Color, Record<PieceSymbol, number>>;
};

export function material(fen: string): MaterialCount {
  const board = game(fen);
  const byColor: Record<Color, Record<PieceSymbol, number>> = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
  };
  let balance = 0;
  let pieces = 0;
  let pawns = 0;

  for (const square of SQUARES) {
    const piece = board.get(square);
    if (!piece) continue;
    byColor[piece.color][piece.type] += 1;
    const value = PIECE_VALUE[piece.type];
    balance += piece.color === "w" ? value * 100 : -value * 100;
    if (piece.type === "p") pawns += 1;
    else if (piece.type !== "k") pieces += value;
  }

  return { balance, pieces, pawns, byColor };
}

/**
 * Which phase a position belongs to.
 *
 * Deliberately simple and explainable: the opening lasts while little has been
 * developed and nothing has been traded, the endgame starts once the heavy
 * material is gone, and everything between the two is the middlegame.
 */
export function detectPhase(fen: string): Phase {
  const board = game(fen);
  const counts = material(fen);
  const fullMoves = Number.parseInt(fen.split(" ")[5] ?? "1", 10);
  const queens = counts.byColor.w.q + counts.byColor.b.q;
  const minors =
    counts.byColor.w.n + counts.byColor.w.b + counts.byColor.b.n + counts.byColor.b.b;
  const rooks = counts.byColor.w.r + counts.byColor.b.r;
  const heavy = counts.pieces;

  if (heavy <= 13 || (queens === 0 && heavy <= 20)) return "endgame";
  if (fullMoves <= 12 && heavy >= 28 && occupiedBackRank(board) >= 8) return "opening";
  if (fullMoves <= 10) return "opening";
  void minors;
  void rooks;
  return "middlegame";
}

function occupiedBackRank(board: Chess): number {
  const squares: Square[] = [
    "a1", "b1", "c1", "d1", "e1", "f1", "g1", "h1",
    "a8", "b8", "c8", "d8", "e8", "f8", "g8", "h8",
  ];
  return squares.filter((square) => board.get(square) !== undefined).length;
}

export function sideName(color: Color): string {
  return color === "w" ? "White" : "Black";
}

export function squaresOf(fen: string, color: Color, type: PieceSymbol): Square[] {
  return game(fen).findPiece({ color, type });
}

export function isCentral(square: Square): boolean {
  return ["d4", "e4", "d5", "e5"].includes(square);
}

export function isExtendedCentre(square: Square): boolean {
  const file = square[0];
  const rank = Number.parseInt(square[1], 10);
  return "cdef".includes(file) && rank >= 3 && rank <= 6;
}

export { type Color, type Move, type PieceSymbol, type Square };
