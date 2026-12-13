import { guard, json } from "@/lib/api";
import { config } from "@/lib/config";
import { db } from "@/lib/db";
import { pool } from "@/lib/engine/pool";
import { ensurePregen, pregenStatus } from "@/lib/pregen";
import { poolStats } from "@/lib/puzzles/store";
import { settings } from "@/lib/settings";

/**
 * Liveness plus enough detail to debug a deployment from one request.
 *
 * It also starts the background filler. There is no startup hook (see
 * docs/ASSUMPTIONS.md), so the filler is started by whatever touches the app
 * first, and on a freshly deployed container that is the Docker health check
 * rather than a person. Without this the pool stays empty until somebody opens
 * a page, which is exactly when a warm pool is wanted.
 */
export async function GET(): Promise<Response> {
  return guard(async () => {
    ensurePregen();
    const cfg = settings();
    const puzzles = poolStats(cfg.pregen.bucketWidthElo);
    const profile = db().prepare(`SELECT rating FROM profile WHERE id = 1`).get();
    return json({
      ok: true,
      app: config.app.name,
      engine: { flavor: config.engine.flavor, ...pool().stats },
      puzzles: { total: puzzles.total, ready: puzzles.ready, byPhase: puzzles.byPhase },
      pregen: pregenStatus(),
      profile,
    });
  });
}
