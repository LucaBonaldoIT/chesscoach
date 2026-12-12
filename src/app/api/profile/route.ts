import { guard, json } from "@/lib/api";
import { recentAttempts } from "@/lib/attempts";
import { latestAssessment, activeAssessment } from "@/lib/assessment";
import { config } from "@/lib/config";
import { ensurePregen } from "@/lib/pregen";
import { getProfile, targetRating } from "@/lib/profile";
import { poolStats } from "@/lib/puzzles/store";
import { settings } from "@/lib/settings";

/** Everything the dashboard needs in one request. */
export async function GET(): Promise<Response> {
  return guard(async () => {
    ensurePregen();
    const cfg = settings();
    const profile = getProfile();
    const active = activeAssessment();
    const latest = latestAssessment();

    return json({
      app: { name: config.app.name, tagline: config.app.tagline },
      profile,
      targets: {
        opening: targetRating(profile, "opening"),
        middlegame: targetRating(profile, "middlegame"),
        endgame: targetRating(profile, "endgame"),
      },
      assessment: {
        active: active ? { id: active.id, cursor: active.cursor, total: active.total } : null,
        latest:
          latest && latest.status === "finished"
            ? { id: latest.id, finishedAt: latest.finishedAt, result: latest.result }
            : null,
      },
      pool: poolStats(cfg.pregen.bucketWidthElo),
      recent: recentAttempts(12),
    });
  });
}
