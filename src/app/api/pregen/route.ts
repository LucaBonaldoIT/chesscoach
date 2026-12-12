import { guard, json } from "@/lib/api";
import { ensurePregen, pregenOnce, pregenStatus } from "@/lib/pregen";
import { poolStats } from "@/lib/puzzles/store";
import { settings } from "@/lib/settings";

/** Background filler status, and a button to run one pass now. */
export async function GET(): Promise<Response> {
  return guard(async () => {
    ensurePregen();
    const cfg = settings();
    return json({ status: pregenStatus(), pool: poolStats(cfg.pregen.bucketWidthElo) });
  });
}

export async function POST(): Promise<Response> {
  return guard(async () => {
    const status = await pregenOnce();
    const cfg = settings();
    return json({ status, pool: poolStats(cfg.pregen.bucketWidthElo) });
  });
}
