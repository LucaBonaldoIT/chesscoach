import { fail, guard, json, readJson } from "@/lib/api";
import { explainBest } from "@/lib/coach/explain";
import { ensureAnalysed } from "@/lib/puzzles/generate";
import { getPuzzle } from "@/lib/puzzles/store";

/**
 * Reveals the answer without grading anything.
 *
 * Giving up is a legitimate way to learn from a position that is simply over
 * your head, so it costs no rating and records no attempt.
 */
export async function POST(request: Request): Promise<Response> {
  return guard(async () => {
    const body = await readJson<{ puzzleId?: number }>(request);
    if (!body?.puzzleId) return fail("puzzleId is required");

    const stored = getPuzzle(body.puzzleId);
    if (!stored) return fail("no such puzzle", 404);
    const puzzle = await ensureAnalysed(stored);
    if (!puzzle) return fail("that puzzle could not be analysed");
    const best = puzzle.analysis.moves[0];
    if (!best) return fail("that puzzle has no analysis");

    return json({
      solution: { uci: puzzle.bestMove, san: puzzle.bestMoveSan },
      explanation: explainBest({ fen: puzzle.fen, phase: puzzle.phase, best }),
      alternatives: puzzle.analysis.moves.slice(1, 4).map((move) => ({
        san: move.san,
        uci: move.uci,
        cp: move.cp,
      })),
    });
  });
}
