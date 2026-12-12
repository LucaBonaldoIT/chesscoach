import { fail, guard, json, readJson } from "@/lib/api";
import { activeAssessment, finishAssessment } from "@/lib/assessment";
import { publicState } from "@/lib/assessment-view";

/**
 * Finishes early with the evidence collected so far.
 *
 * Half an assessment still beats no assessment: the estimate is whatever the
 * answered items say, and the uncertainty reported with it will be wider.
 */
export async function POST(request: Request): Promise<Response> {
  return guard(async () => {
    const body = await readJson<{ id?: number }>(request);
    const id = body?.id ?? activeAssessment()?.id;
    if (!id) return fail("no assessment is running");
    const state = await finishAssessment(id);
    return json({ state: publicState(state) });
  });
}
