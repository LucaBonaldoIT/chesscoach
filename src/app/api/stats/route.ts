import { guard, json } from "@/lib/api";
import { stats } from "@/lib/attempts";
import { itemsOf, latestAssessment } from "@/lib/assessment";
import { getProfile } from "@/lib/profile";

/** Progress page data. */
export async function GET(): Promise<Response> {
  return guard(async () => {
    const latest = latestAssessment();
    return json({
      profile: getProfile(),
      stats: stats(),
      assessment:
        latest && latest.status === "finished"
          ? {
              id: latest.id,
              finishedAt: latest.finishedAt,
              result: latest.result,
              items: itemsOf(latest.id).map((item) => ({
                idx: item.idx,
                kind: item.kind,
                phase: item.phase,
                targetElo: item.targetElo,
                performance: item.performance,
              })),
            }
          : null,
    });
  });
}
