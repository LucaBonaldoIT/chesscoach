/**
 * Every tunable lives here, read from the environment once at module load.
 *
 * Nothing in the app reads `process.env` directly: a single place means the
 * `.env.example` file can document the whole surface, and the settings page
 * can show the operator what the running instance actually uses.
 *
 * Values that a user may reasonably want to change while the app is running
 * (search depth, rating K factor, ...) are overridable per request through the
 * `setting` table; see `lib/settings.ts`. The values here are the defaults.
 */

function str(name: string, fallback: string): string {
  const raw = process.env[name];
  return raw === undefined || raw === "" ? fallback : raw;
}

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function bool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return /^(1|true|yes|on)$/i.test(raw);
}

export const config = {
  app: {
    name: str("APP_NAME", "ChessCoach"),
    /** Public origin, used for metadata and absolute links. */
    url: str("APP_URL", "http://localhost:3000"),
    tagline: str("APP_TAGLINE", "Learn chess one honest move at a time"),
  },

  db: {
    /** SQLite file. Relative paths resolve against the process working dir. */
    path: str("DATABASE_PATH", "./data/chesscoach.db"),
  },

  engine: {
    /**
     * Which stockfish.js build to load: one of the package keywords
     * ("lite-single", "single", "lite", "full", "asm") or a path to an engine
     * file. The threaded builds need SharedArrayBuffer and buy nothing here,
     * since we run one process per concurrent analysis anyway.
     */
    flavor: str("STOCKFISH_FLAVOR", "lite-single"),
    /** Engine processes kept alive. Each one costs ~100-200MB of RSS. */
    poolSize: int("ENGINE_POOL_SIZE", 2),
    /** Hash table per engine process, in MB. */
    hashMb: int("ENGINE_HASH_MB", 64),
    /** Threads per engine process; ignored by the single-threaded builds. */
    threads: int("ENGINE_THREADS", 1),
    /** Hard ceiling on one search, after which the engine is killed. */
    timeoutMs: int("ENGINE_TIMEOUT_MS", 120_000),
    /** How long an idle engine process is kept before being reaped. */
    idleTtlMs: int("ENGINE_IDLE_TTL_MS", 600_000),
  },

  analysis: {
    /** Depth used when generating and grading a puzzle. */
    puzzleDepth: int("ANALYSIS_PUZZLE_DEPTH", 16),
    /** Depth used for the cheap pre-filter during puzzle generation. */
    screenDepth: int("ANALYSIS_SCREEN_DEPTH", 10),
    /** Depth used to grade a single user move that was not pre-analysed. */
    moveDepth: int("ANALYSIS_MOVE_DEPTH", 14),
    /** Upper bound on MultiPV lines, which is what makes move grading free. */
    multiPvCap: int("ANALYSIS_MULTIPV_CAP", 24),
  },

  puzzles: {
    /**
     * A puzzle needs one clearly best move. This is the minimum centipawn gap
     * between the best and the second best move for the puzzle to be accepted
     * (a forced mate that the runner up does not reach also qualifies).
     */
    minGapCp: int("PUZZLE_MIN_GAP_CP", 120),
    /** Positions already this lopsided are boring; skip them. */
    maxAbsEvalCp: int("PUZZLE_MAX_ABS_EVAL_CP", 900),
    /** Accept a generated puzzle for a target rating within this band. */
    ratingToleranceElo: int("PUZZLE_RATING_TOLERANCE_ELO", 250),
    /** Candidate positions tried before the band is widened. */
    maxGenerationAttempts: int("PUZZLE_MAX_GENERATION_ATTEMPTS", 24),
    /**
     * Wall clock budget for one generation request. This matters on a cold
     * start, where the pool is empty and there is nothing to fall back on: it
     * is better to make the first puzzle take twenty seconds than to tell
     * somebody their brand new install cannot produce one.
     */
    generationBudgetMs: int("PUZZLE_GENERATION_BUDGET_MS", 25_000),
    /** A served but abandoned puzzle is offered again after this long. */
    reofferAfterMinutes: int("PUZZLE_REOFFER_AFTER_MINUTES", 5),
  },

  lichess: {
    /**
     * The bundled slice of the Lichess open database (CC0). It is what makes
     * difficulty ratings real rather than estimated. Set to false to run the
     * app purely on its own generated puzzles.
     */
    enabled: bool("LICHESS_IMPORT_ENABLED", true),
    slicePath: str("LICHESS_SLICE_PATH", "./assets/lichess-slice.csv.gz"),
    /** Imported puzzles the filler analyses per pass before it generates. */
    enrichPerPass: int("LICHESS_ENRICH_PER_PASS", 1),
  },

  difficulty: {
    /**
     * Difficulty estimation. `base` is the rating of a puzzle with no
     * distinguishing features; `depthWeight` is how much Elo each extra ply
     * of search depth the engine needed is worth.
     *
     * The default base comes from fitting these against 161 Lichess puzzles
     * with real ratings, which moved it from a guessed 1100 to 1420 and cut
     * the average error from 396 to 322 Elo. Run the fit again from the
     * settings page once your own instance has collected a sample.
     */
    base: int("DIFFICULTY_BASE_ELO", 1400),
    depthWeight: int("DIFFICULTY_DEPTH_WEIGHT_ELO", 65),
    /**
     * How many imported puzzles to analyse in total, which is both the sample
     * the estimator is fitted against and a large warm pool of puzzles whose
     * difficulty came from real players. The filler works towards this only
     * when it has nothing else to do, and stops once it is reached.
     */
    calibrationSample: int("DIFFICULTY_CALIBRATION_SAMPLE", 400),
  },

  pregen: {
    /** Keep a warm pool of puzzles so the UI never waits for a search. */
    enabled: bool("PREGEN_ENABLED", true),
    /** Desired ready puzzles per (phase, rating bucket). */
    targetPerBucket: int("PREGEN_TARGET_PER_BUCKET", 4),
    /** Width of a rating bucket, in Elo. */
    bucketWidthElo: int("PREGEN_BUCKET_WIDTH_ELO", 200),
    /** How often the background filler wakes up. */
    intervalMs: int("PREGEN_INTERVAL_MS", 10_000),
    /** Hard cap on banked puzzles, to keep the SQLite file small. */
    maxPoolSize: int("PREGEN_MAX_POOL_SIZE", 400),
  },

  assessment: {
    /** Calibration puzzles, spread over the three phases. */
    puzzleCount: int("ASSESSMENT_PUZZLE_COUNT", 9),
    /** Short games against a strength limited engine. */
    gameCount: int("ASSESSMENT_GAME_COUNT", 2),
    /** Plies (half moves) the user plays in each assessment game. */
    gamePlies: int("ASSESSMENT_GAME_PLIES", 12),
    /** Where everybody starts before any evidence comes in. */
    startingElo: int("ASSESSMENT_STARTING_ELO", 1200),
    /** First probe step; halves as the estimate settles. */
    initialStepElo: int("ASSESSMENT_INITIAL_STEP_ELO", 320),
    /** Engine thinking time per move in an assessment game. */
    engineMoveTimeMs: int("ASSESSMENT_ENGINE_MOVETIME_MS", 300),
    /** Depth used to grade each move the user plays in an assessment game. */
    gradeDepth: int("ASSESSMENT_GRADE_DEPTH", 12),
    /** Per-move centipawn loss is capped here so one disaster is not the whole score. */
    cpLossCapPerMove: int("ASSESSMENT_CP_LOSS_CAP", 400),
  },

  rating: {
    floor: int("RATING_FLOOR", 400),
    ceiling: int("RATING_CEILING", 2800),
    /** Elo K factor for a training puzzle. */
    k: int("RATING_K", 24),
    /** Larger K until this many puzzles have been solved. */
    provisionalK: int("RATING_PROVISIONAL_K", 48),
    provisionalAttempts: int("RATING_PROVISIONAL_ATTEMPTS", 20),
  },

  coach: {
    /** Below this accuracy the coach explains the refutation in detail. */
    detailedFeedbackBelow: int("COACH_DETAILED_FEEDBACK_BELOW", 90),
    /** Plies of the principal variation shown as "what follows". */
    pvPlies: int("COACH_PV_PLIES", 6),
  },
} as const;

export type Phase = "opening" | "middlegame" | "endgame";
export const PHASES: Phase[] = ["opening", "middlegame", "endgame"];
