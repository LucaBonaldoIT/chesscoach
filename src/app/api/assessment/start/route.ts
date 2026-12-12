import { guard, json } from "@/lib/api";
import { createAssessment, currentItem } from "@/lib/assessment";
import { publicItem, publicState } from "@/lib/assessment-view";

/** Starts a fresh assessment, abandoning any half finished one. */
export async function POST(): Promise<Response> {
  return guard(async () => {
    const created = createAssessment();
    const { item, state } = await currentItem(created.id);
    return json({ state: publicState(state), item: publicItem(item) });
  });
}
