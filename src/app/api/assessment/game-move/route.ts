import { fail, guard, json, readJson } from "@/lib/api";
import { playGameMove } from "@/lib/assessment";
import { publicItem, publicState } from "@/lib/assessment-view";

/**
 * Plays one move in a calibration game and lets the engine answer.
 *
 * While the game continues the same item stays current and comes straight
 * back. Once it is over the client asks for whatever is next, so building that
 * never delays the move the user just made.
 */
export async function POST(request: Request): Promise<Response> {
  return guard(async () => {
    const body = await readJson<{ itemId?: number; move?: string }>(request);
    if (!body?.itemId || !body.move) return fail("itemId and move are required");

    const played = await playGameMove(body.itemId, body.move);
    if ("error" in played) return fail(played.error);

    return json({
      note: played.note,
      engineMove: played.engineMove,
      itemFinished: played.itemFinished,
      state: publicState(played.state),
      next: played.itemFinished ? null : publicItem(played.item),
    });
  });
}
