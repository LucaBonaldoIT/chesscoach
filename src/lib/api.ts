import { connection } from "next/server";
import type { Phase } from "./config";
import { PHASES } from "./config";
import { legalMoves } from "./chess";
import type { Puzzle } from "./puzzles/store";

/** Shared helpers for the route handlers. */

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      // Everything here is per-request state for a single user.
      "cache-control": "no-store",
    },
  });
}

export function fail(message: string, status = 400): Response {
  return json({ error: message }, status);
}

/**
 * Wraps a handler so an engine or database failure becomes a clean 500.
 *
 * It also waits for the request before doing anything. Without that, a GET
 * handler that only reads SQLite looks static to Next.js and gets prerendered
 * at build time, which would serve a snapshot of an empty database for ever.
 */
export async function guard(handler: () => Promise<Response>): Promise<Response> {
  // Outside the try on purpose: while Next.js prerenders a route this promise
  // is rejected to abort the attempt, and that rejection belongs to Next.js,
  // not in our error log.
  await connection();
  try {
    return await handler();
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown failure";
    console.error("[chesscoach] request failed:", error);
    return fail(message, 500);
  }
}

export async function readJson<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

export function parsePhase(value: string | null): Phase | null {
  if (!value) return null;
  return PHASES.includes(value as Phase) ? (value as Phase) : null;
}

export type PublicPuzzle = {
  id: number;
  fen: string;
  phase: Phase;
  difficulty: number;
  sideToMove: "w" | "b";
  /** Shown as context, never the move itself. */
  legalMoveCount: number;
  origin: string;
  /** The move that led here, highlighted on the board. */
  lastMove: string | null;
  /** Whether the rating is measured or estimated, which the UI says plainly. */
  ratingSource: "generated" | "lichess";
};

/**
 * The puzzle as the client is allowed to see it.
 *
 * The stored puzzle carries the solution and the full analysis, so it can
 * never be handed to the browser: the whole exercise is to find that move.
 */
export function publicPuzzle(puzzle: Puzzle): PublicPuzzle {
  return {
    id: puzzle.id,
    fen: puzzle.fen,
    phase: puzzle.phase,
    difficulty: puzzle.difficulty,
    sideToMove: puzzle.sideToMove,
    legalMoveCount: puzzle.analysis?.legalCount ?? legalMoves(puzzle.fen).length,
    origin: puzzle.origin.detail ?? puzzle.origin.source,
    lastMove: puzzle.lastMove,
    // Themes are stored but never sent: "mateIn1" or "hangingPiece" would
    // hand over the answer. The opening name is already in `origin`.
    ratingSource: puzzle.source,
  };
}
