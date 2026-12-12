import { PHASE_LABEL, VERDICT_COLOR } from "@/lib/ui-constants";
import type { AssessmentResult, Profile } from "@/lib/client-types";
import { StatTile } from "./ui";

/** Progress over time, plus the breakdown by phase and by kind of mistake. */

type StatsData = {
  profile: Profile;
  stats: {
    attempts: number;
    solved: number;
    averageAccuracy: number;
    byPhase: {
      phase: string;
      attempts: number;
      solved: number;
      averageAccuracy: number;
      averageDifficulty: number;
    }[];
    byVerdict: { verdict: string; count: number }[];
    ratingHistory: { createdAt: string; rating: number; reason: string }[];
    activity: { day: string; attempts: number; solved: number }[];
  };
  assessment: { id: number; finishedAt: string | null; result: AssessmentResult | null } | null;
};

const VERDICT_ORDER = ["best", "excellent", "good", "inaccuracy", "mistake", "blunder"];

export function Progress({ data }: { data: StatsData }) {
  const { stats, profile } = data;
  const totalVerdicts = stats.byVerdict.reduce((sum, row) => sum + row.count, 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2">
        <StatTile label="Rating" value={profile.rating} accent="var(--accent)" />
        <StatTile label="Puzzles" value={stats.attempts} />
        <StatTile
          label="Average accuracy"
          value={stats.attempts > 0 ? `${stats.averageAccuracy}%` : "—"}
        />
      </div>

      <section className="card p-4">
        <h2 className="text-sm font-bold" style={{ color: "var(--muted)" }}>
          Rating over time
        </h2>
        {stats.ratingHistory.length > 1 ? (
          <RatingChart points={stats.ratingHistory} />
        ) : (
          <p className="mt-2 text-sm" style={{ color: "var(--muted)" }}>
            Not enough history yet. Solve a few puzzles and the line appears here.
          </p>
        )}
      </section>

      <section className="card p-4">
        <h2 className="text-sm font-bold" style={{ color: "var(--muted)" }}>
          By phase
        </h2>
        <div className="mt-3 space-y-3">
          {(["opening", "middlegame", "endgame"] as const).map((phase) => {
            const row = stats.byPhase.find((entry) => entry.phase === phase);
            return (
              <div key={phase}>
                <div className="flex items-baseline justify-between text-sm">
                  <span className="font-semibold">{PHASE_LABEL[phase]}</span>
                  <span className="mono" style={{ color: "var(--muted)" }}>
                    {profile.phases[phase]}
                  </span>
                </div>
                <p className="text-xs" style={{ color: "var(--muted)" }}>
                  {row
                    ? `${row.solved}/${row.attempts} found · ${row.averageAccuracy}% average · puzzles rated ~${row.averageDifficulty}`
                    : "no attempts yet"}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {totalVerdicts > 0 ? (
        <section className="card p-4">
          <h2 className="text-sm font-bold" style={{ color: "var(--muted)" }}>
            What your moves look like
          </h2>
          <div className="mt-3 space-y-2">
            {VERDICT_ORDER.map((verdict) => {
              const count = stats.byVerdict.find((row) => row.verdict === verdict)?.count ?? 0;
              const share = totalVerdicts > 0 ? (count / totalVerdicts) * 100 : 0;
              return (
                <div key={verdict} className="flex items-center gap-3">
                  <span className="w-20 text-xs font-semibold capitalize">{verdict}</span>
                  <div
                    className="h-2 flex-1 overflow-hidden rounded-full"
                    style={{ background: "var(--surface-2)" }}
                  >
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.max(count > 0 ? 2 : 0, share)}%`,
                        background: VERDICT_COLOR[verdict],
                      }}
                    />
                  </div>
                  <span className="mono w-12 text-right text-xs" style={{ color: "var(--muted)" }}>
                    {count}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {stats.activity.length > 0 ? (
        <section className="card p-4">
          <h2 className="text-sm font-bold" style={{ color: "var(--muted)" }}>
            Last {stats.activity.length} active day{stats.activity.length === 1 ? "" : "s"}
          </h2>
          <ul className="mt-3 space-y-1">
            {stats.activity.map((day) => (
              <li key={day.day} className="flex items-center justify-between text-sm">
                <span className="mono text-xs" style={{ color: "var(--muted)" }}>
                  {day.day}
                </span>
                <span className="mono text-xs">
                  {day.solved}/{day.attempts}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {data.assessment?.result ? (
        <section className="card p-4">
          <h2 className="text-sm font-bold" style={{ color: "var(--muted)" }}>
            Last assessment
          </h2>
          <p className="mt-1 text-sm leading-relaxed">{data.assessment.result.summary}</p>
          <p className="mt-2 text-xs" style={{ color: "var(--muted)" }}>
            Finished {data.assessment.finishedAt}
          </p>
        </section>
      ) : null}
    </div>
  );
}

/**
 * A plain line chart, drawn as an SVG.
 *
 * No chart library: one series of integers over time does not need one, and
 * the dependency would be larger than the whole rest of the page.
 */
function RatingChart({ points }: { points: { createdAt: string; rating: number }[] }) {
  const width = 600;
  const height = 160;
  const padding = { top: 12, right: 8, bottom: 20, left: 36 };

  const ratings = points.map((point) => point.rating);
  const min = Math.min(...ratings);
  const max = Math.max(...ratings);
  // Always show some vertical range, so a flat line is not a flat zero.
  const low = Math.floor((min - 40) / 50) * 50;
  const high = Math.ceil((max + 40) / 50) * 50;

  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const x = (index: number) =>
    padding.left + (points.length === 1 ? plotWidth / 2 : (index / (points.length - 1)) * plotWidth);
  const y = (rating: number) =>
    padding.top + plotHeight - ((rating - low) / (high - low)) * plotHeight;

  const path = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)},${y(point.rating).toFixed(1)}`)
    .join(" ");
  const area = `${path} L${x(points.length - 1).toFixed(1)},${padding.top + plotHeight} L${x(0).toFixed(1)},${padding.top + plotHeight} Z`;

  return (
    <figure className="mt-3">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        role="img"
        aria-label={`Rating from ${ratings[0]} to ${ratings[ratings.length - 1]} over ${points.length} changes`}
      >
        {[low, Math.round((low + high) / 2), high].map((tick) => (
          <g key={tick}>
            <line
              x1={padding.left}
              x2={width - padding.right}
              y1={y(tick)}
              y2={y(tick)}
              stroke="var(--border)"
              strokeWidth="1"
            />
            <text
              x={padding.left - 6}
              y={y(tick) + 4}
              textAnchor="end"
              fontSize="10"
              fill="var(--muted)"
              className="mono"
            >
              {tick}
            </text>
          </g>
        ))}
        <path d={area} fill="color-mix(in srgb, var(--accent) 14%, transparent)" />
        <path
          d={path}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <circle
          cx={x(points.length - 1)}
          cy={y(ratings[ratings.length - 1])}
          r="3.5"
          fill="var(--accent)"
        />
      </svg>
      <figcaption className="mt-1 text-xs" style={{ color: "var(--muted)" }}>
        {points.length} rating changes, from {points[0].createdAt.slice(0, 10)} to{" "}
        {points[points.length - 1].createdAt.slice(0, 10)}
      </figcaption>
    </figure>
  );
}
