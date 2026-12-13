import { PHASES, type Phase } from "./config";
import { getProfile, targetRating } from "./profile";
import { ensureAnalysed, generatePuzzle } from "./puzzles/generate";
import { ensureImported, unanalysedCount } from "./puzzles/import";
import {
  analysedImportedCount,
  nextToEnrich,
  poolStats,
  randomToEnrich,
  trimPool,
} from "./puzzles/store";
import { settings } from "./settings";

/**
 * Background puzzle filler.
 *
 * Getting a puzzle ready costs seconds of search, which is too long to make
 * somebody wait for on a Raspberry Pi. So the app keeps a warm pool: one
 * puzzle at a time, in the rating bands the player is actually near, whenever
 * the server is otherwise idle. One puzzle per tick keeps the engine pool free
 * for anything the user asks for directly.
 *
 * There are two ways to get one, and the cheap one comes first. Analysing an
 * imported Lichess puzzle is a single search and yields a puzzle whose
 * difficulty was measured against real players. Generating one from scratch
 * costs many searches and a difficulty this app had to estimate. So the filler
 * only generates once the imported puzzles near the player have run out.
 */

type Status = {
  running: boolean;
  startedAt: number | null;
  lastRunAt: number | null;
  lastResult: string | null;
  /** Puzzles banked by generation this process. */
  generated: number;
  /** Imported puzzles analysed and made servable this process. */
  enriched: number;
  /** Imported puzzles still waiting for an analysis. */
  pending: number;
  /** Imported puzzles dropped because they failed the quality gate. */
  discarded: number;
  errors: number;
};

const globalCache = globalThis as unknown as {
  __chesscoachPregen?: { timer: NodeJS.Timeout | null; status: Status; busy: boolean };
};

function state() {
  globalCache.__chesscoachPregen ??= {
    timer: null,
    busy: false,
    status: {
      running: false,
      startedAt: null,
      lastRunAt: null,
      lastResult: null,
      generated: 0,
      enriched: 0,
      pending: 0,
      discarded: 0,
      errors: 0,
    },
  };
  return globalCache.__chesscoachPregen;
}

/** Bands worth keeping stocked: where the player is, and one step either side. */
function wantedBuckets(bucketWidth: number): { phase: Phase; centre: number }[] {
  const profile = getProfile();
  const wanted: { phase: Phase; centre: number }[] = [];
  for (const phase of PHASES) {
    const centre = targetRating(profile, phase);
    for (const offset of [0, -bucketWidth, bucketWidth]) {
      wanted.push({ phase, centre: centre + offset });
    }
  }
  return wanted;
}

function readyNear(
  stats: ReturnType<typeof poolStats>,
  phase: Phase,
  centre: number,
  width: number,
): number {
  const bucket = Math.floor(centre / width) * width;
  return (
    stats.buckets.find((row) => row.phase === phase && row.bucket === bucket)?.ready ?? 0
  );
}

/**
 * Chooses a bucket with probability proportional to how short it is.
 * Callers must not pass an empty list; there is nothing sensible to return.
 */
function weightedPick<T extends { ready: number }>(items: T[], target: number): T {
  const weights = items.map((item) => Math.max(1, target - item.ready));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let ticket = Math.random() * total;
  for (let index = 0; index < items.length; index += 1) {
    ticket -= weights[index];
    if (ticket <= 0) return items[index];
  }
  return items[items.length - 1];
}

async function tick(): Promise<void> {
  const current = state();
  if (current.busy) return;
  const cfg = settings();
  if (!cfg.pregen.enabled) return;

  current.busy = true;
  try {
    // Cheap and idempotent after the first call.
    ensureImported();
    current.status.pending = unanalysedCount();

    const stats = poolStats(cfg.pregen.bucketWidthElo);
    // The cap is on what this app generates. Imported puzzles are a fixed
    // bundled set that is never trimmed, and counting them here stopped the
    // filler dead the moment the import landed.
    if (stats.generated >= cfg.pregen.maxPoolSize) {
      const removed = trimPool(cfg.pregen.maxPoolSize);
      current.status.lastResult = `generated pool at capacity, trimmed ${removed}`;
      return;
    }

    // Pick a bucket at random, weighted by how short it is.
    //
    // Always taking the emptiest one starves the rest. Generation cannot aim
    // at a difficulty: it makes a position, the engine judges it, and the
    // difficulty is whatever it turns out to be. So a band that the generator
    // rarely produces stays at zero for ever, sorts first for ever, and no
    // other phase is ever filled. Weighting means the emptiest bands still get
    // most of the effort while every band keeps making progress.
    const shortfalls = wantedBuckets(cfg.pregen.bucketWidthElo)
      .map((wanted) => ({
        ...wanted,
        ready: readyNear(stats, wanted.phase, wanted.centre, cfg.pregen.bucketWidthElo),
      }))
      .filter((wanted) => wanted.ready < cfg.pregen.targetPerBucket);

    if (shortfalls.length === 0) {
      // Nothing urgent. Spend the idle time analysing imported puzzles, which
      // is how the calibration sample is built: each one is both a data point
      // for fitting the difficulty estimator and another ready puzzle whose
      // rating came from real players. Bounded, so it does not grind away for
      // ever on a machine that has better things to do.
      const analysed = analysedImportedCount();
      if (analysed >= cfg.difficulty.calibrationSample) {
        current.status.lastResult = `pool is full and ${analysed} puzzles are calibrated`;
        return;
      }
      const sample = randomToEnrich();
      if (!sample) {
        current.status.lastResult = "pool is full enough";
        return;
      }
      const done = await ensureAnalysed(sample);
      current.status.lastResult = done
        ? `calibration sample ${analysed + 1} of ${cfg.difficulty.calibrationSample}` +
          ` (${sample.phase} rated ${sample.difficulty})`
        : `discarded an imported ${sample.phase} puzzle: its best move was not clearly best`;
      if (done) current.status.enriched += 1;
      return;
    }

    const target = weightedPick(shortfalls, cfg.pregen.targetPerBucket);

    // Prefer analysing an imported puzzle near this band: one search instead
    // of many, and a rating that was measured rather than guessed.
    const pending = nextToEnrich(target.phase, target.centre);
    if (
      pending &&
      Math.abs(pending.difficulty - target.centre) <=
        cfg.pregen.bucketWidthElo * 2
    ) {
      const analysed = await ensureAnalysed(pending);
      if (analysed) {
        current.status.enriched += 1;
        current.status.lastResult =
          `analysed imported ${target.phase} puzzle rated ${pending.difficulty}` +
          ` for the band near ${target.centre}`;
        return;
      }
      // It failed the quality gate and has been dropped. Say so, and let the
      // next tick try another rather than falling through to the slow path.
      current.status.discarded += 1;
      current.status.lastResult =
        `discarded an imported ${target.phase} puzzle rated ${pending.difficulty}:` +
        ` its best move was not clearly best`;
      return;
    }

    const outcome = await generatePuzzle({
      phase: target.phase,
      targetElo: target.centre,
      maxAttempts: 3,
      bankOnly: true,
    });
    current.status.generated += outcome.banked;
    current.status.lastResult = `generated ${target.phase} near ${target.centre}: banked ${outcome.banked} of ${outcome.attempts} tried`;
  } catch (error) {
    current.status.errors += 1;
    current.status.lastResult = `error: ${(error as Error).message}`;
  } finally {
    current.status.lastRunAt = Date.now();
    current.busy = false;
  }
}

/** Starts the filler if configuration allows it. Safe to call repeatedly. */
export function ensurePregen(): Status {
  const current = state();
  const cfg = settings();
  if (!cfg.pregen.enabled) {
    if (current.timer) {
      clearInterval(current.timer);
      current.timer = null;
      current.status.running = false;
    }
    return current.status;
  }
  if (current.timer) return current.status;

  current.timer = setInterval(() => {
    void tick();
  }, Math.max(2_000, cfg.pregen.intervalMs));
  current.timer.unref?.();
  current.status.running = true;
  current.status.startedAt = Date.now();
  // Start filling straight away rather than after the first interval: on a
  // fresh deployment the pool is empty and the first session would otherwise
  // wait for every single puzzle.
  void tick();
  return current.status;
}

export function pregenStatus(): Status {
  return state().status;
}

/** Runs one filler pass immediately, for the settings page button. */
export async function pregenOnce(): Promise<Status> {
  await tick();
  return state().status;
}
