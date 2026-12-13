"use client";

import { useCallback, useState } from "react";
import type {
  AssessmentItemView,
  AssessmentStateView,
  Feedback,
} from "@/lib/client-types";
import { PHASE_LABEL, VERDICT_COLOR } from "@/lib/ui-constants";
import { api } from "@/lib/client-types";
import { Board } from "./Board";
import { FeedbackPanel } from "./FeedbackPanel";
import { Notice, Spinner, StatTile } from "./ui";

/**
 * The calibration run.
 *
 * Nine puzzles and two short games, mixed, each one chosen from what the
 * previous answers implied. Puzzles show their feedback straight away, because
 * being told nothing for ten minutes is miserable and knowing the answer to
 * puzzle three cannot help with puzzle four.
 */

type Phase = "idle" | "running" | "finished";

export type AssessmentInitial = {
  state: AssessmentStateView | null;
  item: AssessmentItemView | null;
};

export function Assessment({ initial }: { initial: AssessmentInitial }) {
  // Seeded by the server, so an assessment left half finished is already on
  // screen when the page arrives.
  const [state, setState] = useState<AssessmentStateView | null>(initial.state);
  const [item, setItem] = useState<AssessmentItemView | null>(initial.item);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gameNote, setGameNote] = useState<{ san: string; cpLoss: number; verdict: string } | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    const result = await api<{ state: AssessmentStateView | null; item: AssessmentItemView | null }>(
      "/api/assessment",
    );
    setLoading(false);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setState(result.data.state);
    setItem(result.data.item);
  }, []);

  const phase: Phase =
    state?.status === "in_progress" ? "running" : state?.result ? "finished" : "idle";

  const start = async () => {
    setBusy(true);
    setError(null);
    setFeedback(null);
    setGameNote(null);
    const result = await api<{ state: AssessmentStateView; item: AssessmentItemView | null }>(
      "/api/assessment/start",
      { method: "POST" },
    );
    setBusy(false);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setState(result.data.state);
    setItem(result.data.item);
  };

  const answerPuzzle = async (uci: string) => {
    if (!item || busy) return;
    setBusy(true);
    setError(null);
    const result = await api<{
      feedback: Feedback;
      state: AssessmentStateView;
      finished: boolean;
    }>("/api/assessment/answer", {
      method: "POST",
      body: JSON.stringify({ itemId: item.id, move: uci }),
    });
    setBusy(false);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setFeedback(result.data.feedback);
    setState(result.data.state);
    setItem(null);
  };

  // The next item is built on demand, which is why this can take a moment on
  // an empty puzzle pool.
  const continueAfterFeedback = () => {
    setFeedback(null);
    void refresh();
  };

  const playGameMove = async (uci: string) => {
    if (!item || busy) return;
    setBusy(true);
    setError(null);
    const result = await api<{
      note: { san: string; cpLoss: number; verdict: string };
      engineMove: { san: string } | null;
      itemFinished: boolean;
      state: AssessmentStateView;
      next: AssessmentItemView | null;
    }>("/api/assessment/game-move", {
      method: "POST",
      body: JSON.stringify({ itemId: item.id, move: uci }),
    });
    setBusy(false);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setGameNote(result.data.note);
    setState(result.data.state);
    setItem(result.data.next);
    if (result.data.itemFinished) void refresh();
  };

  const finishEarly = async () => {
    setBusy(true);
    const result = await api<{ state: AssessmentStateView }>("/api/assessment/finish", {
      method: "POST",
      body: JSON.stringify({}),
    });
    setBusy(false);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setState(result.data.state);
    setItem(null);
    setFeedback(null);
  };

  if (loading) {
    return (
      <section className="card p-4">
        <Spinner label="Checking for an assessment in progress…" />
      </section>
    );
  }

  return (
    <div className="space-y-4">
      {error ? <Notice tone="bad">{error}</Notice> : null}

      {phase === "idle" ? <Intro onStart={() => void start()} busy={busy} /> : null}

      {phase === "running" && state ? (
        <>
          <Progress state={state} />

          {feedback ? (
            <FeedbackPanel feedback={feedback}>
              <button
                type="button"
                className="btn btn-primary w-full"
                onClick={continueAfterFeedback}
                disabled={busy}
              >
                {state.cursor >= state.total ? "See the result" : "Continue"}
              </button>
            </FeedbackPanel>
          ) : item?.kind === "puzzle" && item.puzzle ? (
            <PuzzleItem item={item} busy={busy} onMove={answerPuzzle} />
          ) : item?.kind === "game" && item.game ? (
            <GameItem item={item} busy={busy} note={gameNote} onMove={playGameMove} />
          ) : (
            <section className="card p-4">
              <Spinner label="Building the next item…" />
            </section>
          )}

          <button
            type="button"
            className="btn w-full"
            onClick={() => void finishEarly()}
            disabled={busy}
          >
            Stop here and use what I have done
          </button>
        </>
      ) : null}

      {phase === "finished" && state?.result ? (
        <Result state={state} onRestart={() => void start()} busy={busy} />
      ) : null}
    </div>
  );
}

function Intro({ onStart, busy }: { onStart: () => void; busy: boolean }) {
  return (
    <section className="card space-y-3 p-4">
      <h2 className="text-lg font-bold">Find your rating</h2>
      <p className="text-sm leading-relaxed" style={{ color: "var(--muted)" }}>
        Nine positions and two short games, about ten minutes. The positions get
        harder or easier depending on how you do, so the estimate narrows as you
        go rather than depending on any single answer.
      </p>
      <ul className="space-y-2 text-sm">
        <li className="flex gap-2">
          <span aria-hidden style={{ color: "var(--accent)" }}>1</span>
          <span>
            <strong>Puzzles.</strong> One move to find, three from each phase of
            the game. You see the answer immediately.
          </span>
        </li>
        <li className="flex gap-2">
          <span aria-hidden style={{ color: "var(--accent)" }}>2</span>
          <span>
            <strong>Games.</strong> Twelve moves against the engine, once as
            White and once as Black. Nobody tells you there is anything to find,
            which is the point: your rating comes from how much each move costs.
          </span>
        </li>
      </ul>
      <button type="button" className="btn btn-primary w-full" onClick={onStart} disabled={busy}>
        {busy ? "Setting up…" : "Start the assessment"}
      </button>
    </section>
  );
}

function Progress({ state }: { state: AssessmentStateView }) {
  return (
    <section className="card p-3">
      <div className="flex items-center justify-between text-xs" style={{ color: "var(--muted)" }}>
        <span className="font-semibold">
          Item {Math.min(state.cursor + 1, state.total)} of {state.total}
        </span>
        <span>{Math.round((state.cursor / state.total) * 100)}% done</span>
      </div>
      <div
        className="mt-2 flex gap-1"
        role="img"
        aria-label={`${state.cursor} of ${state.total} items answered`}
      >
        {state.plan.map((entry, index) => (
          <span
            key={index}
            className="h-1.5 flex-1 rounded-full"
            style={{
              background:
                index < state.cursor
                  ? "var(--accent)"
                  : index === state.cursor
                    ? "color-mix(in srgb, var(--accent) 45%, transparent)"
                    : "var(--surface-2)",
            }}
            title={entry.kind === "game" ? "short game" : `${entry.phase} puzzle`}
          />
        ))}
      </div>
    </section>
  );
}

function PuzzleItem({
  item,
  busy,
  onMove,
}: {
  item: AssessmentItemView;
  busy: boolean;
  onMove: (uci: string) => void;
}) {
  const puzzle = item.puzzle!;
  return (
    <>
      <Board
        fen={puzzle.fen}
        orientation={puzzle.sideToMove === "b" ? "black" : "white"}
        interactive={!busy}
        onMove={onMove}
        lastMove={puzzle.lastMove}
        caption={`${puzzle.sideToMove === "w" ? "White" : "Black"} to play — find the best move`}
      />
      <div className="flex items-center justify-center gap-2">
        <span className="pill">{PHASE_LABEL[puzzle.phase] ?? puzzle.phase}</span>
        {busy ? <span className="pill">checking…</span> : null}
      </div>
    </>
  );
}

function GameItem({
  item,
  busy,
  note,
  onMove,
}: {
  item: AssessmentItemView;
  busy: boolean;
  note: { san: string; cpLoss: number; verdict: string } | null;
  onMove: (uci: string) => void;
}) {
  const game = item.game!;
  const yourTurn = game.fen.split(" ")[1] === game.userColor;

  return (
    <>
      <Board
        fen={game.fen}
        orientation={game.userColor === "b" ? "black" : "white"}
        interactive={!busy && yourTurn && !game.gameOver}
        onMove={onMove}
        lastMove={game.lastMoves[game.lastMoves.length - 1] ?? null}
        caption={
          game.gameOver
            ? (game.resultText ?? "the game is over")
            : yourTurn
              ? `Your move — you are ${game.userColor === "w" ? "White" : "Black"}`
              : "The engine is thinking…"
        }
      />

      <div className="grid grid-cols-3 gap-2">
        <StatTile label="Your colour" value={game.userColor === "w" ? "White" : "Black"} />
        <StatTile label="Moves" value={`${game.movesPlayed}/${game.pliesTarget}`} />
        <StatTile label="Opponent" value={`${game.engineElo}`} hint="engine Elo" />
      </div>

      {note ? (
        <section className="card p-3 rise">
          <p className="text-sm">
            <strong>{note.san}</strong>{" "}
            <span style={{ color: VERDICT_COLOR[note.verdict] ?? "var(--muted)" }}>
              {note.verdict}
            </span>
            {note.cpLoss > 0 ? (
              <span style={{ color: "var(--muted)" }}>
                {" "}
                — cost {(note.cpLoss / 100).toFixed(2)}
              </span>
            ) : null}
          </p>
        </section>
      ) : null}

      {game.notes.length > 0 ? (
        <section className="card p-3">
          <h3 className="text-xs font-bold uppercase tracking-wide" style={{ color: "var(--muted)" }}>
            Your moves so far
          </h3>
          <div className="mono mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
            {game.notes.map((entry, index) => (
              <span key={index} style={{ color: VERDICT_COLOR[entry.verdict] ?? "var(--text)" }}>
                {entry.san}
              </span>
            ))}
          </div>
          <p className="mt-2 text-xs" style={{ color: "var(--muted)" }}>
            Colour is how much each move cost. No commentary until the end: in a
            game nobody tells you there is something to find.
          </p>
        </section>
      ) : null}
    </>
  );
}

function Result({
  state,
  onRestart,
  busy,
}: {
  state: AssessmentStateView;
  onRestart: () => void;
  busy: boolean;
}) {
  const result = state.result!;
  return (
    <div className="space-y-4 rise">
      <section className="card p-4 text-center">
        <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--muted)" }}>
          Your rating
        </p>
        <p className="mono text-5xl font-bold" style={{ color: "var(--accent)" }}>
          {result.overall}
        </p>
        <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>
          give or take {result.uncertainty}
        </p>
        <p className="mt-3 text-sm leading-relaxed">{result.summary}</p>
      </section>

      <div className="grid grid-cols-3 gap-2">
        <StatTile label="Opening" value={result.phases.opening} />
        <StatTile label="Middlegame" value={result.phases.middlegame} />
        <StatTile label="Endgame" value={result.phases.endgame} />
      </div>

      <section className="card p-4">
        <h3 className="text-sm font-bold" style={{ color: "var(--muted)" }}>
          How it was worked out
        </h3>
        <ol className="mt-3 space-y-2">
          {result.items.map((entry) => (
            <li key={entry.idx} className="text-sm">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-semibold">
                  {entry.kind === "game" ? "Short game" : `${PHASE_LABEL[entry.phase ?? ""] ?? entry.phase} puzzle`}
                </span>
                <span className="mono text-xs" style={{ color: "var(--muted)" }}>
                  {entry.performance ?? "—"}
                </span>
              </div>
              <p className="text-xs" style={{ color: "var(--muted)" }}>
                {entry.detail}
              </p>
            </li>
          ))}
        </ol>
      </section>

      <div className="flex flex-col gap-2 sm:flex-row">
        <a className="btn btn-primary flex-1" href="/train">
          Start training
        </a>
        <button type="button" className="btn flex-1" onClick={onRestart} disabled={busy}>
          Assess again
        </button>
      </div>
    </div>
  );
}
