import { connection } from "next/server";
import { publicPuzzle, type PublicPuzzle } from "./api";
import { activeAssessment, currentItem, itemsOf, latestAssessment } from "./assessment";
import { publicItem, publicState } from "./assessment-view";
import { recentAttempts, stats } from "./attempts";
import { config, PHASES, type Phase } from "./config";
import { ensurePregen, pregenStatus } from "./pregen";
import { getProfile, targetRating } from "./profile";
import { calibrate } from "./puzzles/calibrate";
import { nextPuzzle } from "./puzzles/generate";
import { ensureImported, importedCount, sliceExists, unanalysedCount } from "./puzzles/import";
import { poolStats } from "./puzzles/store";
import { envDefaults, OVERRIDABLE, readOverrides, settings } from "./settings";

/**
 * Server side data loading for the pages.
 *
 * Every function here opens with `await connection()`. SQLite reads are
 * synchronous, so without it they would run while Next.js prerenders the route
 * at build time and bake a snapshot of an empty database into the HTML. With
 * it, nothing runs until a real request arrives, and the pages get their data
 * without a round trip through the API.
 *
 * The route handlers still exist, and are what the browser calls once the user
 * starts doing things.
 */

export async function loadDashboard() {
  await connection();
  ensureImported();
  ensurePregen();

  const cfg = settings();
  const profile = getProfile();
  const active = activeAssessment();
  const latest = latestAssessment();

  return {
    app: { name: config.app.name, tagline: config.app.tagline },
    profile,
    targets: Object.fromEntries(
      PHASES.map((phase) => [phase, targetRating(profile, phase)]),
    ) as Record<Phase, number>,
    assessment: {
      active: active
        ? { id: active.id, cursor: active.cursor, total: active.total }
        : null,
      latest:
        latest && latest.status === "finished"
          ? { id: latest.id, finishedAt: latest.finishedAt, result: latest.result }
          : null,
    },
    pool: poolStats(cfg.pregen.bucketWidthElo),
    recent: recentAttempts(12),
  };
}

export async function loadStats() {
  await connection();
  const latest = latestAssessment();
  return {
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
  };
}

export async function loadSettings() {
  await connection();
  ensureImported();
  const cfg = settings();
  return {
    keys: [...OVERRIDABLE],
    defaults: envDefaults(),
    overrides: readOverrides(),
    fixed: {
      "app.name": config.app.name,
      "app.url": config.app.url,
      "db.path": config.db.path,
      "engine.flavor": config.engine.flavor,
      "engine.poolSize": config.engine.poolSize,
      "engine.hashMb": config.engine.hashMb,
      "engine.threads": config.engine.threads,
      "engine.timeoutMs": config.engine.timeoutMs,
      "assessment.startingElo": config.assessment.startingElo,
      "rating.floor": config.rating.floor,
      "rating.ceiling": config.rating.ceiling,
    } as Record<string, string | number>,
    pregen: { status: pregenStatus(), pool: poolStats(cfg.pregen.bucketWidthElo) },
    lichess: {
      enabled: config.lichess.enabled,
      slicePresent: sliceExists(),
      imported: importedCount(),
      pendingAnalysis: unanalysedCount(),
      calibration: calibrate(),
    },
  };
}

export type InitialPuzzle = {
  puzzle: PublicPuzzle | null;
  targetElo: number;
  phase: Phase;
  note?: string;
  error?: string;
};

/**
 * The first puzzle, generated during the request.
 *
 * This can take seconds on a small machine, which is why the page wraps it in
 * a Suspense boundary: the shell and the navigation are served immediately and
 * the board streams in when the engine is done.
 */
export async function loadFirstPuzzle(requested?: Phase): Promise<InitialPuzzle> {
  await connection();
  ensureImported();
  ensurePregen();

  const profile = getProfile();
  const phase =
    requested ??
    PHASES.reduce((worst, candidate) =>
      profile.phases[candidate] < profile.phases[worst] ? candidate : worst,
    );
  const targetElo = targetRating(profile, phase);

  try {
    const { puzzle, note } = await nextPuzzle({ phase, targetElo });
    return {
      puzzle: puzzle ? publicPuzzle(puzzle) : null,
      targetElo,
      phase,
      note,
      error: puzzle
        ? undefined
        : "No position could be built for that phase yet. The engine may still be warming up.",
    };
  } catch (error) {
    return {
      puzzle: null,
      targetElo,
      phase,
      error: error instanceof Error ? error.message : "puzzle generation failed",
    };
  }
}

export async function loadAssessment() {
  await connection();
  const active = activeAssessment();
  if (!active) {
    const latest = latestAssessment();
    return { state: latest ? publicState(latest) : null, item: null };
  }
  const { item, state } = await currentItem(active.id);
  return { state: publicState(state), item: publicItem(item) };
}
