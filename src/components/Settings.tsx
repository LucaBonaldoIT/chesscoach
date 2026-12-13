"use client";

import { useState } from "react";
import { api } from "@/lib/client-types";
import { Notice } from "./ui";

/**
 * Everything tunable, in one place.
 *
 * The app has no accounts, so it has no admin either: whoever is looking at it
 * can change how it behaves. The values that need a restart are shown as read
 * only, because knowing what the running instance uses is half of debugging it.
 */

export type SettingsData = {
  keys: string[];
  defaults: Record<string, string>;
  overrides: Record<string, string>;
  fixed: Record<string, string | number>;
  pregen: PoolData;
  lichess: {
    enabled: boolean;
    slicePresent: boolean;
    imported: number;
    pendingAnalysis: number;
    calibration: Calibration;
  };
};

export type Calibration = {
  samples: number;
  base: number;
  depthWeight: number;
  current: { base: number; depthWeight: number };
  errorBefore: number;
  errorAfter: number;
  correlation: number;
  estimateCorrelation: number;
  note: string;
};

export type PoolData = {
  status: {
    running: boolean;
    lastRunAt: number | null;
    lastResult: string | null;
    generated: number;
    errors: number;
  };
  pool: {
    total: number;
    ready: number;
    generated: number;
    imported: number;
    byPhase: Record<string, { total: number; ready: number }>;
  };
};

const GROUP_LABEL: Record<string, string> = {
  analysis: "Engine analysis",
  lichess: "Lichess import",
  puzzles: "What counts as a puzzle",
  difficulty: "Difficulty estimation",
  pregen: "Background generation",
  assessment: "Assessment",
  rating: "Rating",
  coach: "Coaching",
};

const HELP: Record<string, string> = {
  "analysis.puzzleDepth":
    "Search depth for generating and grading. Higher is more reliable and slower.",
  "analysis.screenDepth": "Cheap first look that rejects most candidate positions.",
  "analysis.moveDepth": "Depth used when your move was not in the pre-analysed set.",
  "analysis.multiPvCap":
    "How many candidate moves are evaluated up front. Anything inside this is graded instantly.",
  "puzzles.minGapCp":
    "Centipawns the best move must beat the second best by. Lower means more puzzles, less clear-cut.",
  "puzzles.maxAbsEvalCp":
    "If the second best move is already winning by more than this, there is nothing to find.",
  "puzzles.ratingToleranceElo": "How far from your rating a puzzle may be.",
  "puzzles.maxGenerationAttempts": "Positions tried before settling for the closest one.",
  "puzzles.reofferAfterMinutes": "A puzzle you were shown but never answered comes back after this.",
  "lichess.enrichPerPass": "Imported puzzles the filler analyses before it falls back to generating.",
  "difficulty.base": "Rating given to a puzzle with no distinguishing features.",
  "difficulty.depthWeight": "Elo added per ply of search depth the engine needed to find the move.",
  "pregen.enabled": "Keep a warm pool of puzzles in the background.",
  "pregen.targetPerBucket": "Puzzles kept ready per phase and rating band.",
  "pregen.bucketWidthElo": "Width of a rating band, in Elo.",
  "pregen.intervalMs": "How often the filler wakes up.",
  "pregen.maxPoolSize": "Upper bound on banked puzzles, to keep the database small.",
  "assessment.puzzleCount": "Calibration puzzles, spread over the three phases.",
  "assessment.gameCount": "Short games against the engine.",
  "assessment.gamePlies": "Moves you play in each assessment game.",
  "assessment.initialStepElo": "First probe step. It shrinks as the estimate settles.",
  "assessment.engineMoveTimeMs": "Thinking time the engine gets per move in those games.",
  "assessment.gradeDepth": "Depth used to grade each of your game moves.",
  "assessment.cpLossCapPerMove": "One disaster cannot count for more than this.",
  "rating.k": "Elo K factor once you are established.",
  "rating.provisionalK": "Larger K while the rating is still provisional.",
  "rating.provisionalAttempts": "Attempts before the rating stops being provisional.",
  "coach.detailedFeedbackBelow": "Accuracy below which the refutation is spelled out.",
  "coach.pvPlies": "How many moves of the expected continuation are shown.",
};

export function Settings({ initial }: { initial: SettingsData }) {
  const data = initial;
  const [pool, setPool] = useState<PoolData>(initial.pregen);
  const [draft, setDraft] = useState<Record<string, string>>(initial.overrides);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ratings, setRatings] = useState({ overall: "", opening: "", middlegame: "", endgame: "" });
  const [calibration, setCalibration] = useState<Calibration>(initial.lichess.calibration);

  // The server rendered this page, so a save just re-reads what came back from
  // the write rather than refetching everything.
  const refreshPool = async () => {
    const pregen = await api<PoolData>("/api/pregen");
    if (!("error" in pregen)) setPool(pregen.data);
  };

  const save = async () => {
    setBusy(true);
    setMessage(null);
    const overrides: Record<string, string | null> = {};
    for (const key of data.keys) {
      const value = draft[key];
      // An empty field means "go back to the environment default".
      overrides[key] = value === undefined || value === "" ? null : value;
    }
    const result = await api<{ ok: boolean }>("/api/settings", {
      method: "POST",
      body: JSON.stringify({ overrides }),
    });
    setBusy(false);
    if ("error" in result) setError(result.error);
    else {
      setMessage("Saved. New values apply to the next request.");
      void refreshPool();
    }
  };

  const groups = new Map<string, string[]>();
  for (const key of data.keys) {
    const group = key.split(".")[0];
    groups.set(group, [...(groups.get(group) ?? []), key]);
  }

  return (
    <div className="space-y-4">
      {message ? <Notice>{message}</Notice> : null}
      {error ? <Notice tone="bad">{error}</Notice> : null}

      <section className="card p-4">
        <h2 className="text-sm font-bold">Puzzle pool</h2>
        <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>
          {pool
            ? `${pool.pool.ready} ready to serve. ${pool.pool.imported} imported, ${pool.pool.generated} generated. Filler ${pool.status.running ? "running" : "stopped"}${pool.status.lastResult ? `: ${pool.status.lastResult}` : ""}.`
            : "unknown"}
        </p>
        <button
          type="button"
          className="btn mt-3 w-full"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const result = await api<PoolData>("/api/pregen", { method: "POST" });
            setBusy(false);
            if ("error" in result) setError(result.error);
            else {
              setPool(result.data);
              setMessage("Ran one generation pass.");
            }
          }}
        >
          Generate one more now
        </button>
      </section>

      <section className="card p-4">
        <h2 className="text-sm font-bold">Lichess puzzles</h2>
        {!data.lichess.enabled ? (
          <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>
            Turned off. The app is running on puzzles it generates itself.
          </p>
        ) : !data.lichess.slicePresent ? (
          <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>
            No slice file found, so only generated puzzles are available. Run{" "}
            <code className="mono">scripts/fetch-lichess-slice.mjs</code> to build one.
          </p>
        ) : (
          <>
            <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>
              {data.lichess.imported.toLocaleString()} imported, of which{" "}
              {data.lichess.pendingAnalysis.toLocaleString()} still need analysing
              before they can be served. Their difficulty is a real rating from
              Lichess players, not an estimate made here.
            </p>

            <h3 className="mt-4 text-xs font-bold uppercase tracking-wide" style={{ color: "var(--muted)" }}>
              Calibrate the difficulty estimator
            </h3>
            <p className="mt-1 text-xs leading-snug" style={{ color: "var(--muted)" }}>
              Generated puzzles have their difficulty guessed from how deep the
              engine had to search. Those guesses can be fitted against the real
              ratings above, which is the only way this app can check itself.
            </p>
            <p className="mt-2 text-sm">{calibration.note}</p>
            {calibration.samples >= 30 ? (
              <dl className="mono mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                <dt style={{ color: "var(--muted)" }}>base</dt>
                <dd>
                  {calibration.current.base} → {calibration.base}
                </dd>
                <dt style={{ color: "var(--muted)" }}>depth weight</dt>
                <dd>
                  {calibration.current.depthWeight} → {calibration.depthWeight}
                </dd>
                <dt style={{ color: "var(--muted)" }}>average error</dt>
                <dd>
                  {calibration.errorBefore} → {calibration.errorAfter} Elo
                </dd>
                <dt style={{ color: "var(--muted)" }}>depth correlation</dt>
                <dd>{calibration.correlation}</dd>
                <dt style={{ color: "var(--muted)" }}>estimate correlation</dt>
                <dd>{calibration.estimateCorrelation}</dd>
              </dl>
            ) : null}
            <button
              type="button"
              className="btn mt-3 w-full"
              disabled={busy || calibration.samples < 30}
              onClick={async () => {
                setBusy(true);
                const result = await api<{ calibration: Calibration }>("/api/calibrate", {
                  method: "POST",
                  body: JSON.stringify({ apply: true }),
                });
                setBusy(false);
                if ("error" in result) setError(result.error);
                else {
                  setCalibration(result.data.calibration);
                  setMessage("Difficulty estimator calibrated against the Lichess ratings.");
                }
              }}
            >
              {calibration.samples < 30
                ? "Not enough analysed puzzles yet"
                : "Fit and apply"}
            </button>
          </>
        )}
      </section>

      {[...groups.entries()].map(([group, keys]) => (
        <section key={group} className="card p-4">
          <h2 className="text-sm font-bold">{GROUP_LABEL[group] ?? group}</h2>
          <div className="mt-3 space-y-4">
            {keys.map((key) => {
              const leaf = key.split(".")[1];
              const isBoolean = data.defaults[key] === "true" || data.defaults[key] === "false";
              return (
                <div key={key}>
                  <label className="flex items-baseline justify-between gap-3 text-sm" htmlFor={key}>
                    <span className="font-semibold">{humanise(leaf)}</span>
                    <span className="mono text-xs" style={{ color: "var(--muted)" }}>
                      default {data.defaults[key]}
                    </span>
                  </label>
                  {HELP[key] ? (
                    <p className="mt-0.5 text-xs leading-snug" style={{ color: "var(--muted)" }}>
                      {HELP[key]}
                    </p>
                  ) : null}
                  {isBoolean ? (
                    <select
                      id={key}
                      className="btn mt-1.5 w-full justify-start"
                      value={draft[key] ?? ""}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, [key]: event.target.value }))
                      }
                    >
                      <option value="">use default ({data.defaults[key]})</option>
                      <option value="true">on</option>
                      <option value="false">off</option>
                    </select>
                  ) : (
                    <input
                      id={key}
                      inputMode="numeric"
                      className="mono mt-1.5 w-full rounded-lg border px-3 py-2.5 text-sm"
                      style={{
                        background: "var(--surface-2)",
                        borderColor: "var(--border)",
                        color: "var(--text)",
                      }}
                      placeholder={data.defaults[key]}
                      value={draft[key] ?? ""}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, [key]: event.target.value }))
                      }
                    />
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}

      <button type="button" className="btn btn-primary w-full" onClick={() => void save()} disabled={busy}>
        {busy ? "Saving…" : "Save settings"}
      </button>

      <section className="card p-4">
        <h2 className="text-sm font-bold">Set your rating by hand</h2>
        <p className="mt-1 text-xs" style={{ color: "var(--muted)" }}>
          If you already know roughly where you are, put it here and skip the
          assessment. Leave a phase empty to keep it as it is.
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {(["overall", "opening", "middlegame", "endgame"] as const).map((field) => (
            <div key={field}>
              <label className="text-xs font-semibold capitalize" htmlFor={`rating-${field}`}>
                {field}
              </label>
              <input
                id={`rating-${field}`}
                inputMode="numeric"
                className="mono mt-1 w-full rounded-lg border px-3 py-2.5 text-sm"
                style={{
                  background: "var(--surface-2)",
                  borderColor: "var(--border)",
                  color: "var(--text)",
                }}
                value={ratings[field]}
                onChange={(event) =>
                  setRatings((current) => ({ ...current, [field]: event.target.value }))
                }
              />
            </div>
          ))}
        </div>
        <button
          type="button"
          className="btn mt-3 w-full"
          disabled={busy || ratings.overall === ""}
          onClick={async () => {
            setBusy(true);
            const body: Record<string, number | string> = { action: "set" };
            for (const [field, value] of Object.entries(ratings)) {
              if (value !== "") body[field] = Number.parseInt(value, 10);
            }
            const result = await api<{ ok: boolean }>("/api/profile/reset", {
              method: "POST",
              body: JSON.stringify(body),
            });
            setBusy(false);
            if ("error" in result) setError(result.error);
            else setMessage("Ratings updated.");
          }}
        >
          Apply these ratings
        </button>
      </section>

      <section className="card p-4">
        <h2 className="text-sm font-bold">Read only</h2>
        <p className="mt-1 text-xs" style={{ color: "var(--muted)" }}>
          Set in the environment; changing these needs a restart.
        </p>
        <dl className="mt-3 space-y-1">
          {Object.entries(data.fixed).map(([key, value]) => (
            <div key={key} className="flex items-baseline justify-between gap-3 text-xs">
              <dt className="mono" style={{ color: "var(--muted)" }}>
                {key}
              </dt>
              <dd className="mono truncate">{String(value)}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section
        className="card p-4"
        style={{ borderColor: "color-mix(in srgb, var(--bad) 35%, transparent)" }}
      >
        <h2 className="text-sm font-bold" style={{ color: "var(--bad)" }}>
          Start over
        </h2>
        <p className="mt-1 text-xs" style={{ color: "var(--muted)" }}>
          Deletes every attempt, assessment and rating change, and puts the
          rating back to the starting value. The generated puzzles are kept, so
          training stays fast afterwards.
        </p>
        <ResetButton
          onDone={(text) => {
            setMessage(text);
            void refreshPool();
          }}
        />
      </section>
    </div>
  );
}

/** Two taps, because there is no undo. */
function ResetButton({ onDone }: { onDone: (message: string) => void }) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!armed) {
    return (
      <button type="button" className="btn mt-3 w-full" onClick={() => setArmed(true)}>
        Reset all progress
      </button>
    );
  }

  return (
    <div className="mt-3 flex gap-2">
      <button type="button" className="btn flex-1" onClick={() => setArmed(false)}>
        Keep it
      </button>
      <button
        type="button"
        className="btn flex-1"
        style={{ background: "var(--bad)", borderColor: "transparent", color: "#fff" }}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const result = await api<{ ok: boolean }>("/api/profile/reset", {
            method: "POST",
            body: JSON.stringify({ action: "reset" }),
          });
          setBusy(false);
          setArmed(false);
          onDone("error" in result ? result.error : "Progress reset.");
        }}
      >
        {busy ? "Resetting…" : "Yes, erase it"}
      </button>
    </div>
  );
}

function humanise(key: string): string {
  return key
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (character) => character.toUpperCase())
    .replace(/\bCp\b/g, "centipawns")
    .replace(/\bElo\b/g, "Elo")
    .replace(/\bMs\b/g, "(ms)")
    .replace(/\bPv\b/g, "variation");
}
