/**
 * Shapes the browser receives from the route handlers.
 *
 * Declared separately from the server types so a client component never pulls
 * in better-sqlite3 or the engine through a type import.
 */

export type Phase = "opening" | "middlegame" | "endgame";

export type PublicPuzzle = {
  id: number;
  fen: string;
  phase: Phase;
  difficulty: number;
  sideToMove: "w" | "b";
  legalMoveCount: number;
  origin: string;
  /** The move that led here, highlighted on the board. */
  lastMove: string | null;
  /** Whether the rating was measured by Lichess or estimated here. */
  ratingSource: "generated" | "lichess";
};

export type MoveExplanation = {
  uci: string;
  san: string;
  evalText: string;
  cp: number;
  headline: string;
  ideas: string[];
  continuation: string;
};

export type Grade = {
  verdict: string;
  accuracy: number;
  cpLoss: number;
  winBefore: number;
  winAfter: number;
  winDrop: number;
  isBest: boolean;
};

export type Feedback = {
  grade: Grade;
  verdictLabel: string;
  summary: string;
  played: MoveExplanation;
  best: MoveExplanation;
  refutation: { san: string; uci: string; text: string } | null;
  alternatives: MoveExplanation[];
};

export type PuzzleResult = {
  ratingBefore: number;
  ratingAfter: number;
  phaseBefore: number;
  phaseAfter: number;
  score: number;
  solved: boolean;
  streak: number;
};

export type Profile = {
  rating: number;
  phases: Record<Phase, number>;
  assessedAt: string | null;
  assessmentId: number | null;
  puzzlesAttempted: number;
  puzzlesSolved: number;
  currentStreak: number;
  bestStreak: number;
};

export type AttemptSummary = {
  id: number;
  puzzleId: number;
  phase: string;
  moveSan: string;
  accuracy: number;
  cpLoss: number;
  verdict: string;
  solved: boolean;
  difficulty: number;
  ratingAfter: number;
  createdAt: string;
};

export type AssessmentResult = {
  overall: number;
  phases: Record<Phase, number>;
  uncertainty: number;
  summary: string;
  items: {
    idx: number;
    kind: "puzzle" | "game";
    phase: string | null;
    targetElo: number;
    performance: number | null;
    detail: string;
  }[];
};

export type AssessmentStateView = {
  id: number;
  status: "in_progress" | "finished";
  cursor: number;
  total: number;
  plan: { kind: "puzzle" | "game"; phase: string | null }[];
  startedAt: string;
  finishedAt: string | null;
  result: AssessmentResult | null;
};

export type AssessmentItemView = {
  id: number;
  idx: number;
  kind: "puzzle" | "game";
  phase: string | null;
  status: string;
  puzzle?: { fen: string; phase: string; sideToMove: "w" | "b"; lastMove: string | null };
  game?: {
    fen: string;
    userColor: "w" | "b";
    engineElo: number;
    movesPlayed: number;
    pliesTarget: number;
    lastMoves: string[];
    notes: { san: string; cpLoss: number; verdict: string }[];
    gameOver: boolean;
    resultText: string | null;
  };
};

export type DashboardData = {
  app: { name: string; tagline: string };
  profile: Profile;
  targets: Record<Phase, number>;
  assessment: {
    active: { id: number; cursor: number; total: number } | null;
    latest: { id: number; finishedAt: string | null; result: AssessmentResult | null } | null;
  };
  pool: {
    total: number;
    ready: number;
    generated: number;
    imported: number;
    byPhase: Record<string, { total: number; ready: number }>;
  };
  recent: AttemptSummary[];
};

/** Small wrapper so every call site handles failures the same way. */
export async function api<T>(
  path: string,
  init?: RequestInit,
): Promise<{ data: T } | { error: string }> {
  try {
    const response = await fetch(path, {
      ...init,
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
      cache: "no-store",
    });
    const body = (await response.json()) as T & { error?: string };
    if (!response.ok) return { error: body.error ?? `request failed (${response.status})` };
    return { data: body };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "network error" };
  }
}
