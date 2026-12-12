import { fail, guard, json, readJson } from "@/lib/api";
import { answerPuzzleItem } from "@/lib/assessment";
import { publicState } from "@/lib/assessment-view";

/**
 * Answers a calibration puzzle.
 *
 * It deliberately does not build the next item: that can mean generating a
 * puzzle, and nobody should wait several seconds to find out how they did.
 * The client asks for the next item when the user has finished reading.
 */
export async function POST(request: Request): Promise<Response> {
  return guard(async () => {
    const body = await readJson<{ itemId?: number; move?: string }>(request);
    if (!body?.itemId || !body.move) return fail("itemId and move are required");

    const answer = await answerPuzzleItem(body.itemId, body.move);
    if ("error" in answer) return fail(answer.error);

    return json({
      feedback: answer.feedback,
      performance: answer.performance,
      state: publicState(answer.state),
      finished: answer.finished,
    });
  });
}
