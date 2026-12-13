import { PHASES, type Phase } from "./config";
import { getProfile, targetRating } from "./profile";
import { generatePuzzle } from "./puzzles/generate";
import { poolStats, trimPool } from "./puzzles/store";
import { settings } from "./settings";

/**
 * Background puzzle filler.
 *
 * Generating a puzzle costs a few seconds of search, which is too long to make
 * somebody wait for on a Raspberry Pi. So the app keeps a warm pool: one
 * puzzle at a time, in the rating bands the player is actually near, whenever
 * the server is otherwise idle. One puzzle per tick keeps the engine pool free
 * for anything the user asks for directly.
 */

type Status = {
  running: boolean;
  startedAt: number | null;
  lastRunAt: number | null;
  lastResult: string | null;
  generated: number;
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

async function tick(): Promise<void> {
  const current = state();
  if (current.busy) return;
  const cfg = settings();
  if (!cfg.pregen.enabled) return;

  current.busy = true;
  try {
    const stats = poolStats(cfg.pregen.bucketWidthElo);
    if (stats.total >= cfg.pregen.maxPoolSize) {
      const removed = trimPool(cfg.pregen.maxPoolSize);
      current.status.lastResult = `pool at capacity, trimmed ${removed}`;
      return;
    }

    // Fill the emptiest wanted bucket first, breaking ties at random.
    //
    // On a fresh install every bucket is empty, and a stable tie break would
    // fill the first phase completely before touching the others: ask for an
    // endgame on day one and you would wait for every opening bucket first.
    const shortfalls = wantedBuckets(cfg.pregen.bucketWidthElo)
      .map((wanted) => ({
        ...wanted,
        ready: readyNear(stats, wanted.phase, wanted.centre, cfg.pregen.bucketWidthElo),
        jitter: Math.random(),
      }))
      .filter((wanted) => wanted.ready < cfg.pregen.targetPerBucket)
      .sort((a, b) => a.ready - b.ready || a.jitter - b.jitter);

    if (shortfalls.length === 0) {
      current.status.lastResult = "pool is full enough";
      return;
    }

    const target = shortfalls[0];
    const outcome = await generatePuzzle({
      phase: target.phase,
      targetElo: target.centre,
      maxAttempts: 3,
      bankOnly: true,
    });
    current.status.generated += outcome.banked;
    current.status.lastResult = `${target.phase} near ${target.centre}: banked ${outcome.banked} of ${outcome.attempts} tried`;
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
