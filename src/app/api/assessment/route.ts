import { guard, json } from "@/lib/api";
import { activeAssessment, currentItem, latestAssessment } from "@/lib/assessment";
import { publicItem, publicState } from "@/lib/assessment-view";

/** The running assessment and the item to answer, or the last finished one. */
export async function GET(): Promise<Response> {
  return guard(async () => {
    const active = activeAssessment();
    if (!active) {
      const latest = latestAssessment();
      return json({
        state: latest ? publicState(latest) : null,
        item: null,
      });
    }

    const { item, state } = await currentItem(active.id);
    return json({ state: publicState(state), item: publicItem(item) });
  });
}
