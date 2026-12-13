"use client";

import { VERDICT_COLOR } from "@/lib/ui-constants";
import type { Feedback, MoveExplanation, PuzzleResult } from "@/lib/client-types";
import { AccuracyBar, RatingDelta } from "./ui";

/**
 * What the coach says after a move.
 *
 * The order is deliberate. First how good the move was, as a number, because
 * that is what the user wants to know. Then what their own move does, so the
 * idea behind it is acknowledged rather than dismissed. Then the refutation if
 * there is one, then the best move and its point, then the near misses.
 */

function MoveBlock({
  title,
  explanation,
  accent,
}: {
  title: string;
  explanation: MoveExplanation;
  accent?: string;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-bold" style={{ color: "var(--muted)" }}>
          {title}
        </h3>
        <span className="mono text-xs" style={{ color: "var(--muted)" }}>
          {explanation.evalText}
        </span>
      </div>
      <p className="mt-1 font-semibold" style={{ color: accent ?? "var(--text)" }}>
        {explanation.san}
      </p>
      {explanation.ideas.length > 0 ? (
        <ul className="mt-2 space-y-1.5">
          {explanation.ideas.map((idea) => (
            <li key={idea} className="flex gap-2 text-sm leading-snug">
              <span aria-hidden style={{ color: "var(--accent)" }}>
                •
              </span>
              <span>{idea}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {explanation.continuation ? (
        <p className="mono mt-2 text-xs" style={{ color: "var(--muted)" }}>
          {explanation.continuation}
        </p>
      ) : null}
    </div>
  );
}

export function FeedbackPanel({
  feedback,
  result,
  children,
}: {
  feedback: Feedback;
  result?: PuzzleResult | null;
  children?: React.ReactNode;
}) {
  const color = VERDICT_COLOR[feedback.grade.verdict] ?? "var(--text)";
  const accuracy = Math.round(feedback.grade.accuracy);
  const sameMove = feedback.played.uci === feedback.best.uci;

  // Mate is scored as a huge centipawn number so it sorts above any material
  // advantage, which makes "1009.23 pawns lost" the literal truth and a
  // useless thing to read. Say what happened instead.
  const missedMate = feedback.best.evalText.startsWith("#");
  const lost =
    feedback.grade.cpLoss >= 5000
      ? missedMate
        ? "a mate"
        : "decisive"
      : (feedback.grade.cpLoss / 100).toFixed(2);

  return (
    <div className="space-y-4 rise">
      <section className="card p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-lg font-bold" style={{ color }}>
              {feedback.verdictLabel}
            </p>
            <p className="text-sm" style={{ color: "var(--muted)" }}>
              {feedback.summary}
            </p>
          </div>
          <div className="text-right">
            <p className="mono text-3xl font-bold leading-none" style={{ color }}>
              {accuracy}
              <span className="text-base">%</span>
            </p>
            <p className="text-[11px]" style={{ color: "var(--muted)" }}>
              accuracy
            </p>
          </div>
        </div>

        <div className="mt-3">
          <AccuracyBar accuracy={feedback.grade.accuracy} color={color} />
        </div>

        <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div>
            <dt className="text-[11px]" style={{ color: "var(--muted)" }}>
              Lost
            </dt>
            <dd className="mono text-sm font-semibold">{lost}</dd>
          </div>
          <div>
            <dt className="text-[11px]" style={{ color: "var(--muted)" }}>
              Winning chances
            </dt>
            <dd className="mono text-sm font-semibold">
              {Math.round(feedback.grade.winBefore)}% → {Math.round(feedback.grade.winAfter)}%
            </dd>
          </div>
          <div>
            <dt className="text-[11px]" style={{ color: "var(--muted)" }}>
              Rating
            </dt>
            <dd>
              {result ? (
                <RatingDelta from={result.ratingBefore} to={result.ratingAfter} />
              ) : (
                <span className="mono text-sm" style={{ color: "var(--muted)" }}>
                  —
                </span>
              )}
            </dd>
          </div>
        </dl>
      </section>

      {!sameMove ? (
        <section className="card space-y-4 p-4">
          <MoveBlock title="Your move" explanation={feedback.played} accent={color} />
          {feedback.refutation ? (
            <div
              className="rounded-lg border p-3 text-sm leading-snug"
              style={{
                borderColor: "color-mix(in srgb, var(--bad) 35%, transparent)",
                background: "color-mix(in srgb, var(--bad) 8%, transparent)",
              }}
            >
              <p className="mb-1 text-xs font-bold uppercase tracking-wide" style={{ color: "var(--bad)" }}>
                Why it does not work
              </p>
              {feedback.refutation.text}
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="card p-4">
        <MoveBlock
          title={sameMove ? "The move you found" : "The best move"}
          explanation={feedback.best}
          accent="var(--accent)"
        />
      </section>

      {feedback.alternatives.length > 0 ? (
        <section className="card p-4">
          <h3 className="text-sm font-bold" style={{ color: "var(--muted)" }}>
            Other moves worth knowing about
          </h3>
          <div className="mt-3 space-y-4">
            {feedback.alternatives.map((alternative) => (
              <div key={alternative.uci}>
                <div className="flex items-baseline justify-between gap-2">
                  <p className="font-semibold">{alternative.san}</p>
                  <span className="mono text-xs" style={{ color: "var(--muted)" }}>
                    {alternative.evalText}
                  </span>
                </div>
                {alternative.ideas[0] ? (
                  <p className="mt-0.5 text-sm leading-snug" style={{ color: "var(--muted)" }}>
                    {alternative.ideas[0]}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {children}
    </div>
  );
}
