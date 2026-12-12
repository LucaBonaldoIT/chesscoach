import { fail, guard, json, readJson } from "@/lib/api";
import { answerPuzzleItem, currentItem } from "@/lib/assessment";
import { publicItem, publicState } from "@/lib/assessment-view";

/** Answers a calibration puzzle and hands back the next item. */
export async function POST(request: Request): Promise<Response> {
  return guard(async () => {
    const body = await readJson<{ itemId?: number; move?: string }>(request);
    if (!body?.itemId || !body.move) return fail("itemId and move are required");

    const answer = await answerPuzzleItem(body.itemId, body.move);
    if ("error" in answer) return fail(answer.error);

    const next = await currentItem(answer.state.id);
    return json({
      feedback: answer.feedback,
      performance: answer.performance,
      state: publicState(next.state),
      next: publicItem(next.item),
    });
  });
}
