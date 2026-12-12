import { fail, guard, json, readJson } from "@/lib/api";
import { recordAttempt } from "@/lib/attempts";
import { getPuzzle } from "@/lib/puzzles/store";

/** Grades one move against one puzzle and returns the coaching for it. */
export async function POST(request: Request): Promise<Response> {
  return guard(async () => {
    const body = await readJson<{ puzzleId?: number; move?: string }>(request);
    if (!body?.puzzleId || !body.move) return fail("puzzleId and move are required");

    const puzzle = getPuzzle(body.puzzleId);
    if (!puzzle) return fail("no such puzzle", 404);

    const outcome = await recordAttempt({ puzzle, uci: body.move });
    if ("error" in outcome) return fail(outcome.error);

    return json({
      feedback: outcome.feedback,
      result: outcome.result,
      searchedOnDemand: outcome.searchedOnDemand,
      solution: { uci: puzzle.bestMove, san: puzzle.bestMoveSan },
    });
  });
}
