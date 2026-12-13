import { applyUci, detectPhase, formatVariation, uciToSan } from "../chess";
import type { Phase } from "../config";
import {
  VERDICT_LABEL,
  formatScore,
  grade,
  type Grade,
  type MoveEval,
  type PositionAnalysis,
} from "../engine/evaluate";
import { settings } from "../settings";
import { motifsFor, type Motif, type MotifContext } from "./motifs";

/**
 * The coach's answer to "why that move?".
 *
 * Every piece of feedback is assembled from two things we can defend: the
 * engine's numbers, and the motifs that are provably on the board. The tone is
 * fixed here rather than in the components so the app says the same kind of
 * thing everywhere.
 */

export type MoveExplanation = {
  uci: string;
  san: string;
  /** Evaluation after the move, e.g. "+1.40" or "#3". */
  evalText: string;
  cp: number;
  /** One line: the move and its main point. */
  headline: string;
  /** The supporting ideas, best first. */
  ideas: string[];
  /** Expected continuation in SAN with move numbers. */
  continuation: string;
};

export type Refutation = {
  /** The opponent's reply that makes the move bad. */
  san: string;
  /** Same move in UCI, so the board can draw an arrow for it. */
  uci: string;
  text: string;
};

export type Feedback = {
  grade: Grade;
  verdictLabel: string;
  /** Coach's opening line, tuned to how good the move was. */
  summary: string;
  played: MoveExplanation;
  best: MoveExplanation;
  /** Set when the played move was not the best one. */
  refutation: Refutation | null;
  /** Runners up, so the user sees what else was reasonable. */
  alternatives: MoveExplanation[];
};

function contextFor(fen: string, phase?: Phase): MotifContext {
  const resolved = phase ?? detectPhase(fen);
  return { endgame: resolved === "endgame", opening: resolved === "opening" };
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function explain(
  fen: string,
  move: MoveEval,
  context: MotifContext,
  pvPlies: number,
): MoveExplanation {
  const motifs = motifsFor(fen, move.uci, context);
  const ideas = dedupe(motifs).slice(0, 3).map((motif) => capitalise(motif.text));
  const continuation = formatVariation(fen, move.pv.slice(0, pvPlies));
  return {
    uci: move.uci,
    san: move.san,
    evalText: formatScore(move.score),
    cp: move.cp,
    headline: ideas.length > 0 ? `${move.san}: ${lowerFirst(ideas[0])}` : move.san,
    ideas,
    continuation,
  };
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/**
 * One motif per family, strongest first.
 *
 * Several detectors can fire on the same idea - a capture is also a trade is
 * also free material - and listing all three reads like padding.
 */
const FAMILY: Record<string, string> = {
  "free-material": "material",
  "favourable-trade": "material",
  capture: "material",
  "capture-checker": "material",
  fork: "double-attack",
  discovery: "double-attack",
  "new-attack": "pressure",
  pressure: "pressure",
  pin: "line",
  skewer: "line",
  "removes-defender": "line",
  "saves-piece": "safety",
  defends: "safety",
  "king-escape": "safety",
  interpose: "safety",
  castling: "safety",
  development: "build-up",
  "centre-pawn": "build-up",
  "centre-control": "build-up",
  "open-file": "build-up",
  outpost: "build-up",
};

function dedupe(motifs: Motif[]): Motif[] {
  const seen = new Set<string>();
  const kept: Motif[] = [];
  for (const motif of motifs) {
    const family = FAMILY[motif.id] ?? motif.id;
    if (seen.has(family)) continue;
    seen.add(family);
    kept.push(motif);
  }
  return kept;
}

/**
 * Why the played move does not work, told through the opponent's answer.
 *
 * The engine's variation for the move already contains the punishment, so the
 * reply is read off it and then described with the same motif engine, from the
 * opponent's side of the board.
 */
function refute(fen: string, played: MoveEval, context: MotifContext): Refutation | null {
  const reply = played.pv[1];
  if (!reply) return null;
  const afterPlayed = applyUci(fen, played.uci);
  if (!afterPlayed) return null;
  const replySan = uciToSan(afterPlayed, reply);
  if (!replySan) return null;

  const motifs = dedupe(motifsFor(afterPlayed, reply, context));
  const top = motifs[0];
  const rest = formatVariation(afterPlayed, played.pv.slice(1, 5));
  const line = rest.split(" ").length > 2 ? ` The line runs ${rest}.` : "";

  // When the reply has a real idea behind it, that idea is the punishment.
  // When it does not, saying so would dress up an ordinary developing move as
  // a refutation; the honest answer is that the chance has simply gone.
  if (top && top.weight >= 55) {
    return {
      san: replySan,
      uci: reply,
      text: `The answer is ${replySan}, and ${top.text}.${line}`,
    };
  }
  return {
    san: replySan,
    uci: reply,
    text:
      `The opponent just answers ${replySan}. Nothing is lost on the spot, ` +
      `but the chance that was there has gone.${line}`,
  };
}

const PRAISE: Record<string, string[]> = {
  best: [
    "That is the move.",
    "Exactly right.",
    "Spot on, that is the engine's first choice.",
  ],
  excellent: [
    "Not the top choice, but it changes nothing: the position is just as good.",
    "Practically as good as the best move.",
  ],
  good: [
    "A sound move. The best move was a little sharper.",
    "Playable, and nothing is thrown away.",
  ],
  inaccuracy: [
    "Reasonable idea, but it gives something back.",
    "Close, though the position is a bit worse now.",
  ],
  mistake: [
    "This one costs real ground.",
    "The idea misses the opponent's best answer.",
  ],
  blunder: [
    "This loses a lot, so it is worth understanding exactly why.",
    "The opponent gets a decisive answer here.",
  ],
};

function summarise(result: Grade, bestSan: string): string {
  const options = PRAISE[result.verdict] ?? PRAISE.good;
  // Deterministic choice so the same attempt always reads the same way.
  const pick = options[Math.floor(result.accuracy) % options.length];
  if (result.isBest) return pick;
  return `${pick} The best move was ${bestSan}.`;
}

export function buildFeedback(options: {
  fen: string;
  phase?: Phase;
  best: MoveEval;
  played: MoveEval;
  analysis: PositionAnalysis;
}): Feedback {
  const cfg = settings();
  const context = contextFor(options.fen, options.phase);
  const result = grade(options.best, options.played);

  const best = explain(options.fen, options.best, context, cfg.coach.pvPlies);
  const played = result.isBest
    ? best
    : explain(options.fen, options.played, context, cfg.coach.pvPlies);

  const alternatives = options.analysis.moves
    .filter((move) => move.uci !== options.best.uci && move.uci !== options.played.uci)
    .slice(0, 2)
    .map((move) => explain(options.fen, move, context, Math.min(4, cfg.coach.pvPlies)));

  const refutation =
    !result.isBest && result.winDrop >= 1
      ? refute(options.fen, options.played, context)
      : null;

  return {
    grade: result,
    verdictLabel: VERDICT_LABEL[result.verdict],
    summary: summarise(result, options.best.san),
    played,
    best,
    refutation,
    alternatives,
  };
}

/** Explanation of the best move alone, for the "show me" button. */
export function explainBest(options: {
  fen: string;
  phase?: Phase;
  best: MoveEval;
}): MoveExplanation {
  const cfg = settings();
  return explain(
    options.fen,
    options.best,
    contextFor(options.fen, options.phase),
    cfg.coach.pvPlies,
  );
}
