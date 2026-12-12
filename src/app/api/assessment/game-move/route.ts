import { fail, guard, json, readJson } from "@/lib/api";
import { currentItem, playGameMove } from "@/lib/assessment";
import { publicItem, publicState } from "@/lib/assessment-view";

/** Plays one move in a calibration game and lets the engine answer. */
export async function POST(request: Request): Promise<Response> {
  return guard(async () => {
    const body = await readJson<{ itemId?: number; move?: string }>(request);
    if (!body?.itemId || !body.move) return fail("itemId and move are required");

    const played = await playGameMove(body.itemId, body.move);
    if ("error" in played) return fail(played.error);

    // While the game continues the same item stays current; once it is done we
    // need whatever comes next in the plan.
    const next = played.itemFinished
      ? await currentItem(played.state.id)
      : { item: played.item, state: played.state };

    return json({
      note: played.note,
      engineMove: played.engineMove,
      itemFinished: played.itemFinished,
      state: publicState(next.state),
      next: publicItem(next.item),
    });
  });
}
