import { config } from "./config";
import { db } from "./db";

/**
 * Runtime overrides on top of `config`.
 *
 * The settings page writes dotted keys into the `setting` table; readers call
 * `settings()` to get the effective configuration. Only the numeric and
 * boolean knobs are overridable: paths and the engine flavor need a restart,
 * so they stay environment only.
 */

export const OVERRIDABLE = [
  "analysis.puzzleDepth",
  "analysis.screenDepth",
  "analysis.moveDepth",
  "analysis.multiPvCap",
  "puzzles.minGapCp",
  "puzzles.maxAbsEvalCp",
  "puzzles.ratingToleranceElo",
  "puzzles.maxGenerationAttempts",
  "puzzles.generationBudgetMs",
  "puzzles.reofferAfterMinutes",
  "lichess.enrichPerPass",
  "difficulty.base",
  "difficulty.depthWeight",
  "difficulty.calibrationSample",
  "pregen.enabled",
  "pregen.targetPerBucket",
  "pregen.bucketWidthElo",
  "pregen.intervalMs",
  "pregen.maxPoolSize",
  "assessment.puzzleCount",
  "assessment.gameCount",
  "assessment.gamePlies",
  "assessment.initialStepElo",
  "assessment.engineMoveTimeMs",
  "assessment.gradeDepth",
  "assessment.cpLossCapPerMove",
  "rating.k",
  "rating.provisionalK",
  "rating.provisionalAttempts",
  "coach.detailedFeedbackBelow",
  "coach.pvPlies",
] as const;

export type OverridableKey = (typeof OVERRIDABLE)[number];

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> };
export type EffectiveConfig = Mutable<typeof config>;

function clone(): EffectiveConfig {
  return JSON.parse(JSON.stringify(config)) as EffectiveConfig;
}

function assign(target: EffectiveConfig, key: string, raw: string): void {
  const [group, leaf] = key.split(".");
  const section = (target as unknown as Record<string, Record<string, unknown>>)[group];
  if (!section || !(leaf in section)) return;
  const current = section[leaf];
  if (typeof current === "boolean") {
    section[leaf] = /^(1|true|yes|on)$/i.test(raw);
  } else if (typeof current === "number") {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed)) section[leaf] = parsed;
  } else {
    section[leaf] = raw;
  }
}

/** Effective config: environment defaults with the stored overrides applied. */
export function settings(): EffectiveConfig {
  const merged = clone();
  const rows = db()
    .prepare(`SELECT key, value FROM setting`)
    .all() as { key: string; value: string }[];
  for (const row of rows) assign(merged, row.key, row.value);
  return merged;
}

export function readOverrides(): Record<string, string> {
  const rows = db()
    .prepare(`SELECT key, value FROM setting`)
    .all() as { key: string; value: string }[];
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}

export function writeOverrides(patch: Record<string, string | null>): void {
  const conn = db();
  const upsert = conn.prepare(
    `INSERT INTO setting (key, value, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
  );
  const remove = conn.prepare(`DELETE FROM setting WHERE key = ?`);
  const allowed = new Set<string>(OVERRIDABLE);

  conn.transaction(() => {
    for (const [key, value] of Object.entries(patch)) {
      if (!allowed.has(key)) continue;
      if (value === null || value === "") remove.run(key);
      else upsert.run(key, String(value));
    }
  })();
}

/** Defaults as they came from the environment, for display next to overrides. */
export function envDefaults(): Record<string, string> {
  const flat: Record<string, string> = {};
  for (const key of OVERRIDABLE) {
    const [group, leaf] = key.split(".");
    const section = (config as unknown as Record<string, Record<string, unknown>>)[group];
    flat[key] = String(section?.[leaf]);
  }
  return flat;
}
