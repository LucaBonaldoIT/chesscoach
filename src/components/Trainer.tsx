"use client";

import { useCallback, useRef, useState } from "react";
import { Chess } from "chess.js";
import type {
  Feedback,
  Phase,
  PublicPuzzle,
  PuzzleResult,
} from "@/lib/client-types";
import { PHASE_LABEL } from "@/lib/ui-constants";
import { api } from "@/lib/client-types";
import { Board } from "./Board";
import { FeedbackPanel } from "./FeedbackPanel";
import { Notice, SegmentedControl, Spinner, StatTile } from "./ui";

/**
 * The training loop.
 *
 * One position, one move, then the coaching. There is no second chance on the
 * same puzzle on purpose: the feedback explains the move that was actually
 * played, and being allowed to guess again turns that into trial and error.
 */

type PhaseChoice = Phase | "auto";

const PHASE_OPTIONS: { value: PhaseChoice; label: string }[] = [
  { value: "auto", label: "Weakest" },
  { value: "opening", label: "Opening" },
  { value: "middlegame", label: "Middle" },
  { value: "endgame", label: "Endgame" },
];

type Answered = {
  feedback: Feedback;
  result: PuzzleResult;
  solution: { uci: string; san: string };
};

export type TrainerInitial = {
  puzzle: PublicPuzzle | null;
  targetElo: number;
  phase: Phase;
  note?: string;
  error?: string;
};

export function Trainer({ initial }: { initial: TrainerInitial }) {
  // The first puzzle arrives with the page, generated during the request. Every
  // later one is fetched from a click, which is why there is no effect here.
  const [phase, setPhase] = useState<PhaseChoice>("auto");
  const [puzzle, setPuzzle] = useState<PublicPuzzle | null>(initial.puzzle);
  const [meta, setMeta] = useState<{ targetElo: number; note?: string } | null>({
    targetElo: initial.targetElo,
    note: initial.note,
  });
  const [answered, setAnswered] = useState<Answered | null>(null);
  const [loading, setLoading] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState<string | null>(initial.error ?? null);
  const [session, setSession] = useState({ solved: 0, attempted: 0, accuracy: 0 });
  const [revealed, setRevealed] = useState<{ san: string; uci: string; ideas: string[] } | null>(null);

  // A phase change while a puzzle is loading must not land the old puzzle.
  const requestId = useRef(0);

  const load = useCallback(
    async (which: PhaseChoice) => {
      const ticket = ++requestId.current;
      setLoading(true);
      setError(null);
      setAnswered(null);
      setRevealed(null);
      setPuzzle(null);

      const result = await api<{
        puzzle: PublicPuzzle;
        targetElo: number;
        source: string;
        note?: string;
      }>(`/api/puzzle?phase=${which}`);
      if (ticket !== requestId.current) return;

      if ("error" in result) {
        setError(result.error);
        setLoading(false);
        return;
      }
      setPuzzle(result.data.puzzle);
      setMeta({ targetElo: result.data.targetElo, note: result.data.note });
      setLoading(false);
    },
    [],
  );

  const choosePhase = (next: PhaseChoice) => {
    setPhase(next);
    void load(next);
  };

  const submit = async (uci: string) => {
    if (!puzzle || answered || thinking) return;
    setThinking(true);
    setError(null);

    const result = await api<{
      feedback: Feedback;
      result: PuzzleResult;
      solution: { uci: string; san: string };
    }>("/api/puzzle/attempt", {
      method: "POST",
      body: JSON.stringify({ puzzleId: puzzle.id, move: uci }),
    });
    setThinking(false);

    if ("error" in result) {
      setError(result.error);
      return;
    }
    setAnswered(result.data);
    setSession((current) => {
      const attempted = current.attempted + 1;
      const total = current.accuracy * current.attempted + result.data.feedback.grade.accuracy;
      return {
        attempted,
        solved: current.solved + (result.data.result.solved ? 1 : 0),
        accuracy: total / attempted,
      };
    });
  };

  const reveal = async () => {
    if (!puzzle || answered) return;
    setThinking(true);
    const result = await api<{
      solution: { uci: string; san: string };
      explanation: { ideas: string[] };
    }>("/api/puzzle/solution", {
      method: "POST",
      body: JSON.stringify({ puzzleId: puzzle.id }),
    });
    setThinking(false);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setRevealed({
      san: result.data.solution.san,
      uci: result.data.solution.uci,
      ideas: result.data.explanation.ideas,
    });
  };

  const orientation = puzzle?.sideToMove === "b" ? "black" : "white";

  // What the board draws once the move has been answered, or given up on.
  //
  // Three arrows at most, each a different question: what you should have
  // played, what you did play, and how the opponent would have punished it.
  // Any more and the board stops being readable.
  const ARROW = {
    best: "#4ade80",
    played: "#f87171",
    refutation: "#fbbf24",
  };

  const solutionUci = answered?.solution.uci ?? revealed?.uci;
  const playedUci = answered?.feedback.played.uci;
  const refutationUci = answered?.feedback.refutation?.uci ?? null;

  const arrows: { startSquare: string; endSquare: string; color: string }[] = [];
  const marks: { square: string; color: string; style?: "fill" | "ring" }[] = [];

  const addArrow = (uci: string | null | undefined, color: string) => {
    if (!uci || uci.length < 4) return;
    arrows.push({
      startSquare: uci.slice(0, 2),
      endSquare: uci.slice(2, 4),
      color,
    });
  };

  // Your move first so the green best move is drawn over it, not under it.
  if (playedUci && playedUci !== solutionUci) {
    addArrow(playedUci, ARROW.played);
    addArrow(refutationUci, ARROW.refutation);
  }
  addArrow(solutionUci, ARROW.best);

  if (solutionUci) {
    marks.push(
      { square: solutionUci.slice(0, 2), color: "color-mix(in srgb, var(--accent) 55%, transparent)" },
      { square: solutionUci.slice(2, 4), color: "color-mix(in srgb, var(--accent) 55%, transparent)" },
    );
  }

  const legend = answered
    ? [
        { color: ARROW.best, label: solutionUci === playedUci ? "your move, and the best" : "best move" },
        ...(playedUci && playedUci !== solutionUci
          ? [{ color: ARROW.played, label: "what you played" }]
          : []),
        ...(refutationUci ? [{ color: ARROW.refutation, label: "the reply that punishes it" }] : []),
      ]
    : revealed
      ? [{ color: ARROW.best, label: "best move" }]
      : [];

  const caption = puzzle
    ? `${puzzle.sideToMove === "w" ? "White" : "Black"} to play — find the best move`
    : undefined;

  const ratingNote =
    puzzle?.ratingSource === "lichess"
      ? "rated by Lichess players"
      : "difficulty estimated here";

  return (
    <div className="space-y-4">
      <SegmentedControl
        label="Which part of the game to train"
        options={PHASE_OPTIONS}
        value={phase}
        onChange={choosePhase}
      />

      {loading ? (
        <section className="card p-4">
          <Spinner label="Looking for a position at your level…" />
          <p className="text-xs" style={{ color: "var(--muted)" }}>
            Positions are generated here and checked by Stockfish, so a fresh one
            can take a few seconds on a small machine.
          </p>
        </section>
      ) : null}

      {error ? <Notice tone="bad">{error}</Notice> : null}

      {puzzle ? (
        <>
          <Board
            fen={puzzle.fen}
            orientation={orientation}
            interactive={!answered && !thinking && !revealed}
            onMove={submit}
            marks={marks}
            arrows={arrows}
            lastMove={puzzle.lastMove}
            caption={caption}
          />

          {legend.length > 0 ? (
            <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
              {legend.map((entry) => (
                <li key={entry.label} className="flex items-center gap-1.5 text-xs">
                  <span
                    aria-hidden
                    className="inline-block h-0.5 w-5 rounded-full"
                    style={{ background: entry.color }}
                  />
                  <span style={{ color: "var(--muted)" }}>{entry.label}</span>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="grid grid-cols-3 gap-2">
            <StatTile label="Phase" value={PHASE_LABEL[puzzle.phase] ?? puzzle.phase} />
            <StatTile label="Puzzle rating" value={puzzle.difficulty} hint={ratingNote} />
            <StatTile
              label="This session"
              value={`${session.solved}/${session.attempted}`}
              hint={
                session.attempted > 0 ? `${Math.round(session.accuracy)}% average` : undefined
              }
            />
          </div>

          {thinking ? (
            <section className="card p-4">
              <Spinner label="Checking your move against the engine…" />
            </section>
          ) : null}

          {revealed && !answered ? (
            <section className="card p-4 rise">
              <p className="text-sm font-bold" style={{ color: "var(--accent)" }}>
                The move is {revealed.san}
              </p>
              <ul className="mt-2 space-y-1.5">
                {revealed.ideas.map((idea) => (
                  <li key={idea} className="text-sm leading-snug">
                    {idea}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs" style={{ color: "var(--muted)" }}>
                Nothing was recorded for this one: looking is not guessing.
              </p>
              <button type="button" className="btn btn-primary mt-3 w-full" onClick={() => void load(phase)}>
                Next puzzle
              </button>
            </section>
          ) : null}

          {answered ? (
            <FeedbackPanel feedback={answered.feedback} result={answered.result}>
              <button
                type="button"
                className="btn btn-primary w-full"
                onClick={() => void load(phase)}
              >
                Next puzzle
              </button>
            </FeedbackPanel>
          ) : null}

          {!answered && !revealed && !thinking ? (
            <div className="flex gap-2">
              <button type="button" className="btn flex-1" onClick={() => void reveal()}>
                Show me
              </button>
              <button type="button" className="btn flex-1" onClick={() => void load(phase)}>
                Skip
              </button>
            </div>
          ) : null}

          {meta?.note ? (
            <p className="text-center text-xs" style={{ color: "var(--muted)" }}>
              {meta.note} (asked for about {meta.targetElo})
            </p>
          ) : null}

          <p className="text-center text-xs" style={{ color: "var(--muted)" }}>
            From {puzzle.origin}. {describeLegal(puzzle)}
          </p>
        </>
      ) : null}
    </div>
  );
}

function describeLegal(puzzle: PublicPuzzle): string {
  const board = new Chess(puzzle.fen);
  const count = board.moves().length;
  return `${count} legal move${count === 1 ? "" : "s"} here.`;
}
