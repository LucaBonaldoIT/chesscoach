import type { AssessmentItem, AssessmentState, GamePayload, PuzzlePayload } from "./assessment";

/**
 * The assessment as the client may see it.
 *
 * Same rule as for training puzzles: the position goes out, the solution does
 * not. Game items may send their whole payload, since the user can see the
 * board anyway.
 */

export type PublicItem = {
  id: number;
  idx: number;
  kind: "puzzle" | "game";
  phase: string | null;
  status: string;
  puzzle?: {
    fen: string;
    phase: string;
    sideToMove: "w" | "b";
    lastMove: string | null;
  };
  game?: {
    fen: string;
    userColor: "w" | "b";
    engineElo: number;
    movesPlayed: number;
    pliesTarget: number;
    lastMoves: string[];
    notes: GamePayload["notes"];
    gameOver: boolean;
    resultText: string | null;
  };
};

export function publicItem(item: AssessmentItem | null): PublicItem | null {
  if (!item) return null;
  if (item.kind === "puzzle") {
    const payload = item.payload as PuzzlePayload;
    return {
      id: item.id,
      idx: item.idx,
      kind: "puzzle",
      phase: item.phase,
      status: item.status,
      puzzle: {
        fen: payload.fen,
        phase: payload.phase,
        sideToMove: payload.sideToMove,
        lastMove: payload.lastMove ?? null,
      },
    };
  }

  const payload = item.payload as GamePayload;
  return {
    id: item.id,
    idx: item.idx,
    kind: "game",
    phase: null,
    status: item.status,
    game: {
      fen: payload.fen,
      userColor: payload.userColor,
      engineElo: payload.engineElo,
      movesPlayed: payload.userMoves,
      pliesTarget: payload.pliesTarget,
      lastMoves: payload.moves.slice(-2),
      notes: payload.notes,
      gameOver: payload.gameOver,
      resultText: payload.resultText,
    },
  };
}

export function publicState(state: AssessmentState) {
  return {
    id: state.id,
    status: state.status,
    cursor: state.cursor,
    total: state.total,
    plan: state.plan,
    startedAt: state.startedAt,
    finishedAt: state.finishedAt,
    result: state.result,
  };
}
