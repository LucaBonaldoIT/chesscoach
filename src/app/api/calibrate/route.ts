import { fail, guard, json, readJson } from "@/lib/api";
import { applyCalibration, calibrate } from "@/lib/puzzles/calibrate";
import { ensureImported, importedCount, unanalysedCount } from "@/lib/puzzles/import";

/**
 * Fits the difficulty estimator against the imported Lichess ratings.
 *
 * GET reports what the fit would be; POST also applies it.
 */
export async function GET(): Promise<Response> {
  return guard(async () => {
    ensureImported();
    return json({
      calibration: calibrate(),
      imported: importedCount(),
      pendingAnalysis: unanalysedCount(),
    });
  });
}

export async function POST(request: Request): Promise<Response> {
  return guard(async () => {
    const body = await readJson<{ apply?: boolean; limit?: number }>(request);
    const calibration = calibrate({ limit: body?.limit });
    if (calibration.samples < 30) return fail(calibration.note);
    if (body?.apply !== false) applyCalibration(calibration);
    return json({ calibration, applied: body?.apply !== false });
  });
}
