import { fail, guard, json, readJson } from "@/lib/api";
import { resetProgress, setRatings } from "@/lib/profile";

/**
 * Wipes progress, or sets the ratings by hand.
 *
 * Manual ratings exist so somebody who already knows their strength can skip
 * the assessment, and so a bad calibration can be corrected without starting
 * over.
 */
export async function POST(request: Request): Promise<Response> {
  return guard(async () => {
    const body = await readJson<{
      action?: "reset" | "set";
      overall?: number;
      opening?: number;
      middlegame?: number;
      endgame?: number;
    }>(request);
    if (!body) return fail("expected a JSON body");

    if (body.action === "set") {
      if (typeof body.overall !== "number") return fail("overall rating is required");
      setRatings({
        overall: body.overall,
        phases: {
          opening: body.opening,
          middlegame: body.middlegame,
          endgame: body.endgame,
        },
        reason: "set by hand",
      });
      return json({ ok: true });
    }

    resetProgress();
    return json({ ok: true });
  });
}
