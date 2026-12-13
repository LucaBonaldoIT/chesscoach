import { Chess } from "chess.js";
import { findMove, toUci, uciToSan } from "./chess";
import { PHASES, type Phase } from "./config";
import { db } from "./db";
import {
  analyseSingleMove,
  formatScore,
  grade as gradeMove,
  gradeMoveAgainstBest,
  lookupMove,
  type MoveEval,
} from "./engine/evaluate";
import { search } from "./engine/pool";
import { buildFeedback, type Feedback } from "./coach/explain";
import { applyAssessment } from "./profile";
import { ensureAnalysed, nextPuzzle } from "./puzzles/generate";
import { getPuzzle } from "./puzzles/store";
import { acplToElo, clampRating, gamePerformance, solveScore, updateElo } from "./rating/elo";
import { settings } from "./settings";

/**
 * The calibration assessment.
 *
 * Two kinds of evidence, because they measure different things. Puzzles ask
 * "can you find the move when there is one to find", which is what the
 * training loop will drill. Short games ask "what do your own moves look like
 * when nobody tells you something is there", which is closer to a real rating
 * and catches the player who solves puzzles well but drifts in a quiet
 * position.
 *
 * The estimate walks towards the answer: a large first step that shrinks as
 * the evidence accumulates, so nine puzzles are enough to land in a band
 * rather than merely above or below a line.
 */

export type ItemKind = "puzzle" | "game";

export type PuzzlePayload = {
  puzzleId: number;
  fen: string;
  phase: Phase;
  difficulty: number;
  sideToMove: "w" | "b";
  /** The move that led here, highlighted on the board. */
  lastMove?: string | null;
};

export type GamePayload = {
  engineElo: number;
  userColor: "w" | "b";
  initialFen: string;
  fen: string;
  /** Every move so far, in UCI. */
  moves: string[];
  userMoves: number;
  pliesTarget: number;
  cpLossTotal: number;
  cpLossCount: number;
  /** Set once the game is over on the board. */
  gameOver: boolean;
  resultText: string | null;
  /** Running commentary on the user's moves, newest last. */
  notes: { san: string; cpLoss: number; verdict: string }[];
};

export type AssessmentItem = {
  id: number;
  idx: number;
  kind: ItemKind;
  phase: Phase | null;
  targetElo: number;
  status: "pending" | "done";
  payload: PuzzlePayload | GamePayload;
  performance: number | null;
};

export type AssessmentState = {
  id: number;
  status: "in_progress" | "finished";
  estimate: number;
  step: number;
  cursor: number;
  plan: PlanEntry[];
  total: number;
  startedAt: string;
  finishedAt: string | null;
  result: AssessmentResult | null;
};

export type PlanEntry = { kind: ItemKind; phase: Phase | null };

export type AssessmentResult = {
  overall: number;
  phases: Record<Phase, number>;
  /** Half width of the band we are willing to claim, in Elo. */
  uncertainty: number;
  items: {
    idx: number;
    kind: ItemKind;
    phase: Phase | null;
    targetElo: number;
    performance: number | null;
    detail: string;
  }[];
  summary: string;
};

/**
 * Builds the item order: the three phases rotate so each gets the same number
 * of puzzles, with the games spaced out between them.
 */
export function buildPlan(puzzleCount: number, gameCount: number): PlanEntry[] {
  const puzzles: PlanEntry[] = Array.from({ length: puzzleCount }, (_, index) => ({
    kind: "puzzle" as const,
    phase: PHASES[index % PHASES.length],
  }));
  if (gameCount <= 0) return puzzles;

  const plan: PlanEntry[] = [];
  const spacing = Math.max(1, Math.floor(puzzleCount / (gameCount + 1)));
  let placed = 0;
  puzzles.forEach((entry, index) => {
    plan.push(entry);
    const boundary = (index + 1) % spacing === 0;
    if (boundary && placed < gameCount && index + 1 < puzzleCount) {
      plan.push({ kind: "game", phase: null });
      placed += 1;
    }
  });
  while (placed < gameCount) {
    plan.push({ kind: "game", phase: null });
    placed += 1;
  }
  return plan;
}

type AssessmentRow = {
  id: number;
  status: string;
  estimate: number;
  step: number;
  plan: string;
  cursor: number;
  result: string | null;
  started_at: string;
  finished_at: string | null;
};

type ItemRow = {
  id: number;
  assessment_id: number;
  idx: number;
  kind: string;
  phase: string | null;
  target_elo: number;
  payload: string;
  outcome: string | null;
  performance: number | null;
  status: string;
};

function hydrateAssessment(row: AssessmentRow): AssessmentState {
  const plan = JSON.parse(row.plan) as PlanEntry[];
  return {
    id: row.id,
    status: row.status === "finished" ? "finished" : "in_progress",
    estimate: row.estimate,
    step: row.step,
    cursor: row.cursor,
    plan,
    total: plan.length,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    result: row.result ? (JSON.parse(row.result) as AssessmentResult) : null,
  };
}

function hydrateItem(row: ItemRow): AssessmentItem {
  return {
    id: row.id,
    idx: row.idx,
    kind: row.kind === "game" ? "game" : "puzzle",
    phase: (row.phase as Phase | null) ?? null,
    targetElo: row.target_elo,
    status: row.status === "done" ? "done" : "pending",
    payload: JSON.parse(row.payload) as PuzzlePayload | GamePayload,
    performance: row.performance,
  };
}

export function createAssessment(): AssessmentState {
  const cfg = settings();
  const plan = buildPlan(cfg.assessment.puzzleCount, cfg.assessment.gameCount);
  const conn = db();

  // Only one assessment runs at a time; an abandoned one is closed out.
  conn
    .prepare(
      `UPDATE assessment SET status = 'abandoned', finished_at = datetime('now')
        WHERE status = 'in_progress'`,
    )
    .run();

  const inserted = conn
    .prepare(
      `INSERT INTO assessment (status, estimate, step, plan, cursor)
       VALUES ('in_progress', ?, ?, ?, 0)`,
    )
    .run(cfg.assessment.startingElo, cfg.assessment.initialStepElo, JSON.stringify(plan));

  return getAssessment(Number(inserted.lastInsertRowid))!;
}

export function getAssessment(id: number): AssessmentState | null {
  const row = db().prepare(`SELECT * FROM assessment WHERE id = ?`).get(id) as
    | AssessmentRow
    | undefined;
  return row ? hydrateAssessment(row) : null;
}

export function activeAssessment(): AssessmentState | null {
  const row = db()
    .prepare(
      `SELECT * FROM assessment WHERE status = 'in_progress' ORDER BY id DESC LIMIT 1`,
    )
    .get() as AssessmentRow | undefined;
  return row ? hydrateAssessment(row) : null;
}

export function latestAssessment(): AssessmentState | null {
  const row = db()
    .prepare(`SELECT * FROM assessment ORDER BY id DESC LIMIT 1`)
    .get() as AssessmentRow | undefined;
  return row ? hydrateAssessment(row) : null;
}

export function getItem(id: number): AssessmentItem | null {
  const row = db().prepare(`SELECT * FROM assessment_item WHERE id = ?`).get(id) as
    | ItemRow
    | undefined;
  return row ? hydrateItem(row) : null;
}

export function itemsOf(assessmentId: number): AssessmentItem[] {
  const rows = db()
    .prepare(`SELECT * FROM assessment_item WHERE assessment_id = ? ORDER BY idx ASC`)
    .all(assessmentId) as ItemRow[];
  return rows.map(hydrateItem);
}

function pendingItem(assessmentId: number): AssessmentItem | null {
  const row = db()
    .prepare(
      `SELECT * FROM assessment_item
        WHERE assessment_id = ? AND status = 'pending'
        ORDER BY idx ASC LIMIT 1`,
    )
    .get(assessmentId) as ItemRow | undefined;
  return row ? hydrateItem(row) : null;
}

/**
 * The item the user should be looking at: the pending one, or a freshly built
 * one for the next slot in the plan.
 */
export async function currentItem(
  assessmentId: number,
): Promise<{ item: AssessmentItem | null; state: AssessmentState }> {
  const state = getAssessment(assessmentId);
  if (!state) throw new Error("assessment not found");
  if (state.status === "finished") return { item: null, state };

  const existing = pendingItem(assessmentId);
  if (existing) return { item: existing, state };

  if (state.cursor >= state.plan.length) {
    const finished = await finishAssessment(assessmentId);
    return { item: null, state: finished };
  }

  const entry = state.plan[state.cursor];
  const item =
    entry.kind === "puzzle"
      ? await createPuzzleItem(state, entry.phase ?? "middlegame")
      : await createGameItem(state);
  return { item, state: getAssessment(assessmentId)! };
}

async function createPuzzleItem(
  state: AssessmentState,
  phase: Phase,
): Promise<AssessmentItem> {
  const target = clampRating(state.estimate);
  const { puzzle } = await nextPuzzle({ phase, targetElo: target });
  if (!puzzle) {
    throw new Error(
      "no calibration puzzle could be produced: the engine may be unavailable, " +
        "check /api/health",
    );
  }

  const payload: PuzzlePayload = {
    puzzleId: puzzle.id,
    fen: puzzle.fen,
    phase: puzzle.phase,
    difficulty: puzzle.difficulty,
    sideToMove: puzzle.sideToMove,
    lastMove: puzzle.lastMove,
  };

  const inserted = db()
    .prepare(
      `INSERT INTO assessment_item
         (assessment_id, idx, kind, phase, target_elo, payload)
       VALUES (?, ?, 'puzzle', ?, ?, ?)`,
    )
    .run(state.id, state.cursor, puzzle.phase, target, JSON.stringify(payload));

  return getItem(Number(inserted.lastInsertRowid))!;
}

async function createGameItem(state: AssessmentState): Promise<AssessmentItem> {
  const cfg = settings();
  const target = clampRating(state.estimate);
  // Alternate colours so the assessment sees the user on both sides.
  const gamesSoFar = itemsOf(state.id).filter((item) => item.kind === "game").length;
  const userColor = gamesSoFar % 2 === 0 ? "w" : "b";
  const board = new Chess();
  const initialFen = board.fen();
  const moves: string[] = [];

  // Playing Black means the engine opens, so make its move now rather than
  // handing the user a position where it is not their turn.
  if (userColor === "b") {
    const opening = await engineReply(board.fen(), target, cfg.assessment.engineMoveTimeMs);
    const san = opening ? uciToSan(board.fen(), opening) : null;
    if (opening && san) {
      board.move(san);
      moves.push(opening);
    }
  }

  const payload: GamePayload = {
    engineElo: target,
    userColor,
    initialFen,
    fen: board.fen(),
    moves,
    userMoves: 0,
    pliesTarget: cfg.assessment.gamePlies,
    cpLossTotal: 0,
    cpLossCount: 0,
    gameOver: false,
    resultText: null,
    notes: [],
  };

  const inserted = db()
    .prepare(
      `INSERT INTO assessment_item
         (assessment_id, idx, kind, phase, target_elo, payload)
       VALUES (?, ?, 'game', NULL, ?, ?)`,
    )
    .run(state.id, state.cursor, target, JSON.stringify(payload));

  return getItem(Number(inserted.lastInsertRowid))!;
}

function savePayload(itemId: number, payload: PuzzlePayload | GamePayload): void {
  db()
    .prepare(`UPDATE assessment_item SET payload = ? WHERE id = ?`)
    .run(JSON.stringify(payload), itemId);
}

function completeItem(options: {
  item: AssessmentItem;
  performance: number;
  outcome: unknown;
  /** How strongly this item moves the estimate; 1 is a full step. */
  weight: number;
  score?: number;
}): AssessmentState {
  const state = getAssessment(assessmentIdOf(options.item.id))!;

  db()
    .prepare(
      `UPDATE assessment_item
          SET status = 'done', outcome = ?, performance = ?, finished_at = datetime('now')
        WHERE id = ?`,
    )
    .run(JSON.stringify(options.outcome), Math.round(options.performance), options.item.id);

  // Puzzles move the estimate through an Elo update against the puzzle's own
  // difficulty; games move it towards the performance their move quality
  // implies. Both shrink as the assessment proceeds.
  const nextEstimate =
    options.score !== undefined
      ? updateElo({
          rating: state.estimate,
          opponent: options.item.targetElo,
          score: options.score,
          k: state.step * options.weight,
        })
      : clampRating(
          state.estimate + (options.performance - state.estimate) * 0.35 * options.weight,
        );

  const nextStep = Math.max(40, Math.round(state.step * 0.78));

  db()
    .prepare(
      `UPDATE assessment
          SET estimate = ?, step = ?, cursor = cursor + 1
        WHERE id = ?`,
    )
    .run(nextEstimate, nextStep, state.id);

  return getAssessment(state.id)!;
}

export type PuzzleAnswer = {
  feedback: Feedback;
  performance: number;
  state: AssessmentState;
  finished: boolean;
};

export async function answerPuzzleItem(
  itemId: number,
  uci: string,
): Promise<PuzzleAnswer | { error: string }> {
  const item = getItem(itemId);
  if (!item || item.kind !== "puzzle") return { error: "no such puzzle item" };
  if (item.status === "done") return { error: "that item is already answered" };

  const payload = item.payload as PuzzlePayload;
  const stored = getPuzzle(payload.puzzleId);
  if (!stored) return { error: "the puzzle behind this item is gone" };
  const puzzle = await ensureAnalysed(stored);
  if (!puzzle) return { error: "the puzzle could not be analysed" };

  const best = puzzle.analysis.moves[0];
  if (!best) return { error: "the puzzle has no analysis" };

  let played: MoveEval | null = lookupMove(puzzle.analysis, uci);
  if (!played) played = await analyseSingleMove(puzzle.fen, uci);
  if (!played) return { error: "that move is not legal here" };

  const feedback = buildFeedback({
    fen: puzzle.fen,
    phase: puzzle.phase,
    best,
    played,
    analysis: puzzle.analysis,
  });

  const score = solveScore(feedback.grade);
  // Performance rating for one item: the classic 400 point swing either way.
  const performance = clampRating(payload.difficulty + 400 * (2 * score - 1));

  // Calibration attempts are logged for the history but do not move ratings.
  db()
    .prepare(
      `INSERT INTO attempt
         (puzzle_id, phase, move, move_san, accuracy, cp_loss, verdict, solved,
          difficulty, rating_before, rating_after, assessment_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      puzzle.id,
      puzzle.phase,
      played.uci,
      played.san,
      Math.round(feedback.grade.accuracy * 10) / 10,
      feedback.grade.cpLoss,
      feedback.grade.verdict,
      feedback.grade.isBest ? 1 : 0,
      puzzle.difficulty,
      0,
      0,
      assessmentIdOf(item.id),
    );

  const state = completeItem({
    item,
    performance,
    score,
    weight: 1,
    outcome: {
      move: played.san,
      accuracy: Math.round(feedback.grade.accuracy),
      verdict: feedback.grade.verdict,
      best: best.san,
    },
  });

  const finished = state.cursor >= state.plan.length;
  return { feedback, performance, state, finished };
}

export type GameMoveResult = {
  state: AssessmentState;
  item: AssessmentItem;
  /** The engine's answer, when it had one to give. */
  engineMove: { uci: string; san: string } | null;
  note: { san: string; cpLoss: number; verdict: string; evalText: string };
  itemFinished: boolean;
  finished: boolean;
};

/**
 * Plays one user move in an assessment game and answers it.
 *
 * The user's move is graded with its own short search so the game yields an
 * average centipawn loss, which is the number the rating is read from.
 */
export async function playGameMove(
  itemId: number,
  uci: string,
): Promise<GameMoveResult | { error: string }> {
  const cfg = settings();
  const item = getItem(itemId);
  if (!item || item.kind !== "game") return { error: "no such game item" };
  if (item.status === "done") return { error: "that game is already over" };

  const payload = item.payload as GamePayload;
  const board = new Chess(payload.fen);
  if (board.turn() !== payload.userColor) return { error: "it is not your turn" };

  const move = findMove(payload.fen, uci);
  if (!move) return { error: "that move is not legal here" };

  // Grade the move before playing it.
  const graded = await gradeMoveAgainstBest(
    payload.fen,
    uci,
    cfg.assessment.gradeDepth,
  );

  let note = { san: move.san, cpLoss: 0, verdict: "good", evalText: "" };
  if (graded) {
    const { best, played } = graded;
    const result = gradeMove(best, played);
    const capped = Math.min(result.cpLoss, cfg.assessment.cpLossCapPerMove);
    payload.cpLossTotal += capped;
    payload.cpLossCount += 1;
    note = {
      san: move.san,
      cpLoss: capped,
      verdict: result.verdict,
      evalText: formatScore(played.score),
    };
  }

  board.move(move.san);
  payload.moves.push(toUci(move));
  payload.userMoves += 1;
  payload.fen = board.fen();
  payload.notes.push({ san: note.san, cpLoss: note.cpLoss, verdict: note.verdict });

  // Engine replies, unless the game ended or the user has finished their share.
  let engineMove: { uci: string; san: string } | null = null;
  if (board.isGameOver()) {
    payload.gameOver = true;
    payload.resultText = describeResult(board, payload.userColor);
  } else if (payload.userMoves < payload.pliesTarget) {
    const reply = await engineReply(payload.fen, payload.engineElo, cfg.assessment.engineMoveTimeMs);
    if (reply) {
      const san = uciToSan(payload.fen, reply);
      board.move(san!);
      payload.moves.push(reply);
      payload.fen = board.fen();
      engineMove = { uci: reply, san: san! };
      if (board.isGameOver()) {
        payload.gameOver = true;
        payload.resultText = describeResult(board, payload.userColor);
      }
    }
  }

  const itemFinished = payload.gameOver || payload.userMoves >= payload.pliesTarget;
  savePayload(item.id, payload);

  if (!itemFinished) {
    return {
      state: getAssessment(assessmentIdOf(item.id))!,
      item: getItem(item.id)!,
      engineMove,
      note,
      itemFinished: false,
      finished: false,
    };
  }

  const acpl =
    payload.cpLossCount > 0 ? payload.cpLossTotal / payload.cpLossCount : 150;
  const outcomeScore = scoreOf(payload);
  const performance = gamePerformance({
    acpl,
    result: outcomeScore,
    opponentElo: payload.engineElo,
  });

  const state = completeItem({
    item: getItem(item.id)!,
    performance,
    weight: 1,
    outcome: {
      acpl: Math.round(acpl),
      moves: payload.userMoves,
      result: payload.resultText ?? "stopped after the planned moves",
      impliedByAccuracy: acplToElo(acpl),
    },
  });

  return {
    state,
    item: getItem(item.id)!,
    engineMove,
    note,
    itemFinished: true,
    finished: state.cursor >= state.plan.length,
  };
}

function assessmentIdOf(itemId: number): number {
  return (
    db()
      .prepare(`SELECT assessment_id FROM assessment_item WHERE id = ?`)
      .get(itemId) as { assessment_id: number }
  ).assessment_id;
}

function scoreOf(payload: GamePayload): number {
  if (!payload.gameOver) return 0.5;
  const board = new Chess(payload.fen);
  if (board.isCheckmate()) {
    // The side to move is the one that got mated.
    return board.turn() === payload.userColor ? 0 : 1;
  }
  return 0.5;
}

function describeResult(board: Chess, userColor: "w" | "b"): string {
  if (board.isCheckmate()) {
    return board.turn() === userColor ? "checkmated" : "you delivered checkmate";
  }
  if (board.isStalemate()) return "stalemate";
  if (board.isInsufficientMaterial()) return "draw, not enough material";
  if (board.isThreefoldRepetition()) return "draw by repetition";
  if (board.isDrawByFiftyMoves()) return "draw by the fifty move rule";
  return "drawn";
}

async function engineReply(
  fen: string,
  elo: number,
  movetime: number,
): Promise<string | null> {
  const result = await search({ fen, movetime, strength: { elo } });
  return result.bestMove;
}

/** Turns the finished items into ratings and writes them to the profile. */
export async function finishAssessment(id: number): Promise<AssessmentState> {
  const existing = getAssessment(id);
  if (!existing) throw new Error("assessment not found");
  if (existing.status === "finished") return existing;

  const items = itemsOf(id).filter((item) => item.status === "done");
  const overall = clampRating(existing.estimate);

  // Per phase: a performance rating from that phase's puzzles, pulled towards
  // the overall estimate because three puzzles on their own are noisy.
  const phases = {} as Record<Phase, number>;
  for (const phase of PHASES) {
    const relevant = items.filter(
      (item) => item.kind === "puzzle" && item.phase === phase && item.performance !== null,
    );
    if (relevant.length === 0) {
      phases[phase] = overall;
      continue;
    }
    const mean =
      relevant.reduce((sum, item) => sum + (item.performance ?? 0), 0) / relevant.length;
    phases[phase] = clampRating(mean * 0.6 + overall * 0.4);
  }

  const performances = items
    .map((item) => item.performance)
    .filter((value): value is number => value !== null);
  const spread =
    performances.length > 1
      ? Math.sqrt(
          performances.reduce(
            (sum, value) => sum + (value - overall) ** 2,
            0,
          ) / (performances.length - 1),
        )
      : 300;
  const uncertainty = Math.round(
    Math.max(60, Math.min(400, spread / Math.sqrt(Math.max(1, performances.length)))),
  );

  const result: AssessmentResult = {
    overall,
    phases,
    uncertainty,
    items: items.map((item) => ({
      idx: item.idx,
      kind: item.kind,
      phase: item.phase,
      targetElo: item.targetElo,
      performance: item.performance,
      detail: describeItem(item),
    })),
    summary: summarise(overall, uncertainty, phases),
  };

  db()
    .prepare(
      `UPDATE assessment
          SET status = 'finished', result = ?, finished_at = datetime('now')
        WHERE id = ?`,
    )
    .run(JSON.stringify(result), id);

  applyAssessment({ assessmentId: id, overall, phases });
  return getAssessment(id)!;
}

function describeItem(item: AssessmentItem): string {
  const row = db()
    .prepare(`SELECT outcome FROM assessment_item WHERE id = ?`)
    .get(item.id) as { outcome: string | null };
  if (!row.outcome) return "";
  const outcome = JSON.parse(row.outcome) as Record<string, unknown>;
  if (item.kind === "puzzle") {
    return `played ${outcome.move}, best was ${outcome.best} (${outcome.accuracy}% accurate)`;
  }
  return `${outcome.moves} moves, ${outcome.acpl} centipawns lost per move, ${outcome.result}`;
}

function summarise(
  overall: number,
  uncertainty: number,
  phases: Record<Phase, number>,
): string {
  const weakest = PHASES.reduce((worst, phase) =>
    phases[phase] < phases[worst] ? phase : worst,
  );
  const strongest = PHASES.reduce((best, phase) =>
    phases[phase] > phases[best] ? phase : best,
  );
  const band = `${overall - uncertainty} to ${overall + uncertainty}`;
  if (phases[strongest] - phases[weakest] < 60) {
    return `Around ${overall} Elo, most likely between ${band}. Your three phases came out level, so training can follow whatever you enjoy.`;
  }
  return `Around ${overall} Elo, most likely between ${band}. The ${strongest} is your strongest phase and the ${weakest} your weakest, so that is where the easy improvement is.`;
}

/** Abandons the running assessment without writing ratings. */
export function cancelAssessment(id: number): void {
  db()
    .prepare(
      `UPDATE assessment SET status = 'abandoned', finished_at = datetime('now')
        WHERE id = ? AND status = 'in_progress'`,
    )
    .run(id);
}
