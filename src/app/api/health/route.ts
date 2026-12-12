import { guard, json } from "@/lib/api";
import { config } from "@/lib/config";
import { db } from "@/lib/db";
import { pool } from "@/lib/engine/pool";
import { pregenStatus } from "@/lib/pregen";
import { poolStats } from "@/lib/puzzles/store";
import { settings } from "@/lib/settings";

/** Liveness plus enough detail to debug a deployment from one request. */
export async function GET(): Promise<Response> {
  return guard(async () => {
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
