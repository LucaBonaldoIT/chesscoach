import { PHASES, type Phase } from "./config";
import { db } from "./db";
import type { Grade } from "./engine/evaluate";
import { isSolved, kFactorFor, solveScore, updateElo, clampRating } from "./rating/elo";
import { settings } from "./settings";

/**
 * The single profile.
 *
 * The app has no accounts by design: there is one row in `profile` and
 * everybody who opens the site is that player. Ratings are kept per phase as
 * well as overall, because being 1600 in the middlegame and 1100 in endgames
 * is the normal case and the app should train the weaker one.
 */

export type Profile = {
  rating: number;
  phases: Record<Phase, number>;
  assessedAt: string | null;
  assessmentId: number | null;
  puzzlesAttempted: number;
  puzzlesSolved: number;
  currentStreak: number;
  bestStreak: number;
  createdAt: string;
  updatedAt: string;
};

type ProfileRow = {
  rating: number;
  rating_opening: number;
  rating_middlegame: number;
  rating_endgame: number;
  assessed_at: string | null;
  assessment_id: number | null;
  puzzles_attempted: number;
  puzzles_solved: number;
  current_streak: number;
  best_streak: number;
  created_at: string;
  updated_at: string;
};

const PHASE_COLUMN: Record<Phase, string> = {
  opening: "rating_opening",
  middlegame: "rating_middlegame",
  endgame: "rating_endgame",
};

export function getProfile(): Profile {
  const row = db().prepare(`SELECT * FROM profile WHERE id = 1`).get() as ProfileRow;
  return {
    rating: row.rating,
    phases: {
      opening: row.rating_opening,
      middlegame: row.rating_middlegame,
      endgame: row.rating_endgame,
    },
    assessedAt: row.assessed_at,
    assessmentId: row.assessment_id,
    puzzlesAttempted: row.puzzles_attempted,
    puzzlesSolved: row.puzzles_solved,
    currentStreak: row.current_streak,
    bestStreak: row.best_streak,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Rating used when choosing the next puzzle for a phase. */
export function targetRating(profile: Profile, phase: Phase): number {
  // Lean on the phase rating but keep the overall rating in the mix, so a
  // phase with very few attempts does not drift off on its own.
  return clampRating((profile.phases[phase] * 2 + profile.rating) / 3);
}

function recordRatingEvent(options: {
  rating: number;
  phase: Phase | null;
  phaseRating: number | null;
  reason: string;
}): void {
  db()
    .prepare(
      `INSERT INTO rating_event (rating, phase, phase_rating, reason)
       VALUES (?, ?, ?, ?)`,
    )
    .run(options.rating, options.phase, options.phaseRating, options.reason);
}

export type PuzzleResult = {
  ratingBefore: number;
  ratingAfter: number;
  phaseBefore: number;
  phaseAfter: number;
  score: number;
  solved: boolean;
  streak: number;
};

/** Applies one graded puzzle attempt to the profile. */
export function applyPuzzleResult(options: {
  phase: Phase;
  difficulty: number;
  grade: Grade;
  /** Assessment attempts are recorded but must not move the training rating. */
  rated: boolean;
}): PuzzleResult {
  const cfg = settings();
  const profile = getProfile();
  const score = solveScore(options.grade);
  const solved = isSolved(options.grade);
  const k = kFactorFor(profile.puzzlesAttempted, cfg.rating);

  const ratingAfter = options.rated
    ? updateElo({
        rating: profile.rating,
        opponent: options.difficulty,
        score,
        k,
      })
    : profile.rating;

  // The phase rating moves faster: it has a third of the evidence behind it.
  const phaseBefore = profile.phases[options.phase];
  const phaseAfter = options.rated
    ? updateElo({
        rating: phaseBefore,
        opponent: options.difficulty,
        score,
        k: Math.round(k * 1.5),
      })
    : phaseBefore;

  const streak = solved ? profile.currentStreak + 1 : 0;

  if (options.rated) {
    db()
      .prepare(
        `UPDATE profile
            SET rating = ?,
                ${PHASE_COLUMN[options.phase]} = ?,
                puzzles_attempted = puzzles_attempted + 1,
                puzzles_solved = puzzles_solved + ?,
                current_streak = ?,
                best_streak = max(best_streak, ?),
                updated_at = datetime('now')
          WHERE id = 1`,
      )
      .run(ratingAfter, phaseAfter, solved ? 1 : 0, streak, streak);

    recordRatingEvent({
      rating: ratingAfter,
      phase: options.phase,
      phaseRating: phaseAfter,
      reason: solved ? "puzzle solved" : "puzzle missed",
    });
  }

  return {
    ratingBefore: profile.rating,
    ratingAfter,
    phaseBefore,
    phaseAfter,
    score,
    solved,
    streak,
  };
}

/** Writes the ratings an assessment concluded with. */
export function applyAssessment(options: {
  assessmentId: number;
  overall: number;
  phases: Record<Phase, number>;
}): void {
  db()
    .prepare(
      `UPDATE profile
          SET rating = ?,
              rating_opening = ?,
              rating_middlegame = ?,
              rating_endgame = ?,
              assessed_at = datetime('now'),
              assessment_id = ?,
              updated_at = datetime('now')
        WHERE id = 1`,
    )
    .run(
      options.overall,
      options.phases.opening,
      options.phases.middlegame,
      options.phases.endgame,
      options.assessmentId,
    );

  recordRatingEvent({
    rating: options.overall,
    phase: null,
    phaseRating: null,
    reason: "assessment",
  });
}

/** Manual override from the settings page. */
export function setRatings(options: {
  overall: number;
  phases?: Partial<Record<Phase, number>>;
  reason: string;
}): void {
  const profile = getProfile();
  const next: Record<Phase, number> = { ...profile.phases };
  for (const phase of PHASES) {
    const value = options.phases?.[phase];
    if (typeof value === "number") next[phase] = clampRating(value);
  }
  const overall = clampRating(options.overall);

  db()
    .prepare(
      `UPDATE profile
          SET rating = ?, rating_opening = ?, rating_middlegame = ?, rating_endgame = ?,
              updated_at = datetime('now')
        WHERE id = 1`,
    )
    .run(overall, next.opening, next.middlegame, next.endgame);

  recordRatingEvent({
    rating: overall,
    phase: null,
    phaseRating: null,
    reason: options.reason,
  });
}

/** Wipes progress but keeps the generated puzzle pool. */
export function resetProgress(): void {
  const conn = db();
  const start = settings().assessment.startingElo;
  conn.transaction(() => {
    conn.prepare(`DELETE FROM attempt`).run();
    conn.prepare(`DELETE FROM assessment_item`).run();
    conn.prepare(`DELETE FROM assessment`).run();
    conn.prepare(`DELETE FROM rating_event`).run();
    conn.prepare(`UPDATE puzzle SET served_at = NULL`).run();
    conn
      .prepare(
        `UPDATE profile
            SET rating = ?, rating_opening = ?, rating_middlegame = ?, rating_endgame = ?,
                assessed_at = NULL, assessment_id = NULL,
                puzzles_attempted = 0, puzzles_solved = 0,
                current_streak = 0, best_streak = 0,
                updated_at = datetime('now')
          WHERE id = 1`,
      )
      .run(start, start, start, start);
  })();
}
