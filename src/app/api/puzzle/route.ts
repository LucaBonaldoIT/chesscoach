import { fail, guard, json, parsePhase, publicPuzzle } from "@/lib/api";
import { PHASES, type Phase } from "@/lib/config";
import { ensurePregen } from "@/lib/pregen";
import { getProfile, targetRating } from "@/lib/profile";
import { nextPuzzle } from "@/lib/puzzles/generate";

/**
 * The next puzzle for a phase.
 *
 * `phase=auto` picks the phase the player is weakest at, which is the one
 * worth training; an explicit phase always wins.
 */
export async function GET(request: Request): Promise<Response> {
  return guard(async () => {
    ensurePregen();
    const url = new URL(request.url);
    const requested = url.searchParams.get("phase");
    const profile = getProfile();

    let phase = parsePhase(requested);
    if (!phase) {
      if (requested && requested !== "auto") return fail(`unknown phase "${requested}"`);
      phase = weakestPhase(profile.phases);
    }

    const override = url.searchParams.get("elo");
    const parsedOverride = override ? Number.parseInt(override, 10) : Number.NaN;
    const target = Number.isFinite(parsedOverride)
      ? parsedOverride
      : targetRating(profile, phase);

    const { puzzle, source, note } = await nextPuzzle({ phase, targetElo: target });
    if (!puzzle) {
      return fail(
        "could not produce a puzzle for that phase right now; the engine may still be warming up",
        503,
      );
    }

    return json({
      puzzle: publicPuzzle(puzzle),
      requestedPhase: phase,
      targetElo: target,
      source,
      note,
    });
  });
}

function weakestPhase(phases: Record<Phase, number>): Phase {
  return PHASES.reduce((worst, phase) => (phases[phase] < phases[worst] ? phase : worst));
}
