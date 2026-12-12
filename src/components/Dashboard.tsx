import Link from "next/link";
import { PHASE_LABEL, VERDICT_COLOR } from "@/lib/ui-constants";
import type { DashboardData } from "@/lib/client-types";
import { StatTile } from "./ui";

/**
 * The landing screen: where you are, and the one button worth pressing.
 *
 * Rendered on the server from the database, so there is no spinner and no
 * second request on the way in.
 */

export function Dashboard({ data }: { data: DashboardData }) {
  const { profile, assessment } = data;
  const needsAssessment = !profile.assessedAt;
  const solveRate =
    profile.puzzlesAttempted > 0
      ? Math.round((profile.puzzlesSolved / profile.puzzlesAttempted) * 100)
      : null;

  return (
    <div className="space-y-4">
      <section className="card p-4">
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--muted)" }}>
              Your rating
            </p>
            <p className="mono text-5xl font-bold leading-none" style={{ color: "var(--accent)" }}>
              {profile.rating}
            </p>
            <p className="mt-1 text-xs" style={{ color: "var(--muted)" }}>
              {needsAssessment
                ? "a starting guess, not a measurement yet"
                : `last assessed ${profile.assessedAt}`}
            </p>
          </div>
          <div className="text-right">
            <p className="mono text-2xl font-bold leading-none">{profile.currentStreak}</p>
            <p className="text-xs" style={{ color: "var(--muted)" }}>
              streak{profile.bestStreak > 0 ? ` · best ${profile.bestStreak}` : ""}
            </p>
          </div>
        </div>

        {needsAssessment ? (
          <Link href="/assessment" className="btn btn-primary mt-4 w-full">
            Take the assessment
          </Link>
        ) : (
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <Link href="/train" className="btn btn-primary flex-1">
              Train now
            </Link>
            <Link href="/assessment" className="btn flex-1">
              Reassess
            </Link>
          </div>
        )}

        {assessment.active ? (
          <p className="mt-3 text-xs" style={{ color: "var(--warn)" }}>
            An assessment is half finished ({assessment.active.cursor} of{" "}
            {assessment.active.total} items).{" "}
            <Link href="/assessment" className="underline">
              Pick it back up
            </Link>
            .
          </p>
        ) : null}
      </section>

      <div className="grid grid-cols-3 gap-2">
        {(["opening", "middlegame", "endgame"] as const).map((phase) => (
          <StatTile
            key={phase}
            label={PHASE_LABEL[phase]}
            value={profile.phases[phase]}
            hint={`next: ~${data.targets[phase]}`}
          />
        ))}
      </div>

      <div className="grid grid-cols-3 gap-2">
        <StatTile label="Puzzles" value={profile.puzzlesAttempted} />
        <StatTile
          label="Found the move"
          value={solveRate === null ? "—" : `${solveRate}%`}
          hint={`${profile.puzzlesSolved} of ${profile.puzzlesAttempted}`}
        />
        <StatTile
          label="Ready to serve"
          value={data.pool.ready}
          hint={`${data.pool.total} generated`}
        />
      </div>

      {data.recent.length > 0 ? (
        <section className="card p-4">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm font-bold" style={{ color: "var(--muted)" }}>
              Recent moves
            </h2>
            <Link href="/progress" className="text-xs underline" style={{ color: "var(--muted)" }}>
              All progress
            </Link>
          </div>
          <ul className="mt-3 divide-y" style={{ borderColor: "var(--border)" }}>
            {data.recent.map((attempt) => (
              <li key={attempt.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">
                    {attempt.moveSan}{" "}
                    <span
                      className="text-xs font-medium"
                      style={{ color: VERDICT_COLOR[attempt.verdict] ?? "var(--muted)" }}
                    >
                      {attempt.verdict}
                    </span>
                  </p>
                  <p className="text-xs" style={{ color: "var(--muted)" }}>
                    {PHASE_LABEL[attempt.phase] ?? attempt.phase} · puzzle rated{" "}
                    {attempt.difficulty}
                  </p>
                </div>
                <div className="text-right">
                  <p className="mono text-sm font-semibold">{Math.round(attempt.accuracy)}%</p>
                  <p className="mono text-xs" style={{ color: "var(--muted)" }}>
                    {attempt.ratingAfter}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <section className="card p-4">
          <p className="text-sm" style={{ color: "var(--muted)" }}>
            Nothing solved yet. {data.app.tagline}.
          </p>
        </section>
      )}
    </div>
  );
}
