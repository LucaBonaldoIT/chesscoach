import { fail, guard, json } from "@/lib/api";
import { activeAssessment, cancelAssessment } from "@/lib/assessment";

/** Throws the running assessment away without touching the ratings. */
export async function POST(): Promise<Response> {
  return guard(async () => {
    const active = activeAssessment();
    if (!active) return fail("no assessment is running");
    cancelAssessment(active.id);
    return json({ ok: true });
  });
}
