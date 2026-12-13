"use client";

import { useMemo, useState } from "react";
import { Chess, type Move, type Square } from "chess.js";
import { Chessboard, defaultBoardStyle, type Arrow } from "react-chessboard";

/**
 * The chessboard.
 *
 * Both input styles work, because both get used: drag a piece with a mouse,
 * tap the piece and then the square on a phone. Legal targets light up as soon
 * as a piece is picked, which is the one piece of help the app gives away for
 * free - knowing where a piece may go is not the puzzle.
 *
 * Promotions ask rather than assume: a queen is nearly always right, and the
 * "nearly" is the whole point of some endgame puzzles.
 */

export type SquareMark = {
  square: string;
  color: string;
  /**
   * "fill" washes the whole square, which is how every chess site shows the
   * move just played. "ring" outlines it, for squares we are pointing at
   * without claiming a move happened there.
   */
  style?: "fill" | "ring";
};

export type BoardProps = {
  fen: string;
  orientation: "white" | "black";
  /** False while waiting for the server, or once the puzzle is answered. */
  interactive: boolean;
  onMove: (uci: string) => void;
  /** Squares to tint, e.g. the move just played or the solution. */
  marks?: SquareMark[];
  arrows?: Arrow[];
  /**
   * The move that led to this position, in UCI. Highlighted in yellow across
   * both of its squares, so the position reads as a moment in a game rather
   * than an arrangement of pieces.
   */
  lastMove?: string | null;
  /** Shown over the board, e.g. "White to play". */
  caption?: string;
};

/** Yellow wash, the colour every chess site uses for the move just played. */
const LAST_MOVE_COLOR = "rgba(255, 213, 79, 0.45)";

const PROMOTION_PIECES: { piece: "q" | "r" | "b" | "n"; label: string; glyph: string }[] = [
  { piece: "q", label: "Queen", glyph: "♛" },
  { piece: "r", label: "Rook", glyph: "♜" },
  { piece: "b", label: "Bishop", glyph: "♝" },
  { piece: "n", label: "Knight", glyph: "♞" },
];

export function Board({
  fen,
  orientation,
  interactive,
  onMove,
  marks = [],
  arrows = [],
  lastMove,
  caption,
}: BoardProps) {
  const [selected, setSelected] = useState<Square | null>(null);
  const [promotion, setPromotion] = useState<{ from: Square; to: Square } | null>(null);

  const board = useMemo(() => new Chess(fen), [fen]);

  // A new position clears any half finished input. Adjusting state during the
  // render that brought the new position in is what React recommends here: an
  // effect would show one frame of the old selection on the new board.
  const [renderedFen, setRenderedFen] = useState(fen);
  if (fen !== renderedFen) {
    setRenderedFen(fen);
    setSelected(null);
    setPromotion(null);
  }

  const movesFrom = (square: Square): Move[] => {
    try {
      return board.moves({ square, verbose: true });
    } catch {
      return [];
    }
  };

  const legalTargets = selected ? movesFrom(selected).map((move) => move.to) : [];

  const attempt = (from: Square, to: Square): boolean => {
    const options = movesFrom(from).filter((move) => move.to === to);
    if (options.length === 0) return false;

    if (options.some((move) => move.isPromotion())) {
      setPromotion({ from, to });
      setSelected(null);
      return true;
    }

    setSelected(null);
    onMove(`${from}${to}`);
    return true;
  };

  const squareStyles: Record<string, React.CSSProperties> = {};

  // The move just played goes down first, so anything we draw on top of it
  // (the solution, the move the user chose) still reads clearly.
  if (lastMove && lastMove.length >= 4) {
    for (const square of [lastMove.slice(0, 2), lastMove.slice(2, 4)]) {
      squareStyles[square] = { backgroundColor: LAST_MOVE_COLOR };
    }
  }

  for (const mark of marks) {
    squareStyles[mark.square] = {
      ...squareStyles[mark.square],
      ...(mark.style === "fill"
        ? { backgroundColor: mark.color }
        : { boxShadow: `inset 0 0 0 4px ${mark.color}` }),
    };
  }
  if (selected) {
    squareStyles[selected] = {
      ...squareStyles[selected],
      background: "color-mix(in srgb, var(--accent) 35%, transparent)",
    };
    for (const target of legalTargets) {
      const occupied = board.get(target as Square) !== undefined;
      squareStyles[target] = {
        ...squareStyles[target],
        backgroundImage: occupied
          ? "radial-gradient(circle, transparent 54%, color-mix(in srgb, var(--accent) 60%, transparent) 56%)"
          : "radial-gradient(circle, color-mix(in srgb, var(--accent) 65%, transparent) 20%, transparent 22%)",
      };
    }
  }

  return (
    <div className="relative w-full">
      <div className="mx-auto w-full" style={{ maxWidth: 560 }}>
        <Chessboard
          options={{
            position: fen,
            boardOrientation: orientation,
            allowDragging: interactive,
            animationDurationInMs: 180,
            showNotation: true,
            squareStyles,
            arrows,
            darkSquareStyle: { backgroundColor: "var(--dark-square)" },
            lightSquareStyle: { backgroundColor: "var(--light-square)" },
            // `boardStyle` replaces the library default rather than merging
            // with it, and that default carries the grid and the sizing, so it
            // has to be spread back in.
            boardStyle: {
              ...defaultBoardStyle(8),
              borderRadius: "12px",
              overflow: "hidden",
              boxShadow: "0 10px 30px rgba(0,0,0,0.35)",
            },
            onPieceDrop: ({ sourceSquare, targetSquare }) => {
              if (!interactive || !targetSquare) return false;
              return attempt(sourceSquare as Square, targetSquare as Square);
            },
            onSquareClick: ({ square, piece }) => {
              if (!interactive) return;
              const clicked = square as Square;
              if (selected) {
                if (clicked === selected) {
                  setSelected(null);
                  return;
                }
                if (attempt(selected, clicked)) return;
              }
              // Only our own pieces can be picked up.
              const occupant = board.get(clicked);
              if (piece && occupant && occupant.color === board.turn()) {
                setSelected(clicked);
              } else {
                setSelected(null);
              }
            },
          }}
        />
      </div>

      {caption ? (
        <p
          className="mt-3 text-center text-sm font-semibold"
          style={{ color: "var(--muted)" }}
        >
          {caption}
        </p>
      ) : null}

      {promotion ? (
        <div
          className="absolute inset-0 z-20 grid place-items-center rounded-xl"
          style={{ background: "color-mix(in srgb, var(--bg) 75%, transparent)" }}
        >
          <div className="card p-4 text-center rise">
            <p className="mb-3 text-sm font-semibold">Promote to</p>
            <div className="flex gap-2">
              {PROMOTION_PIECES.map((option) => (
                <button
                  key={option.piece}
                  type="button"
                  className="btn"
                  style={{ fontSize: "1.6rem", width: 56, padding: 0 }}
                  aria-label={option.label}
                  onClick={() => {
                    const { from, to } = promotion;
                    setPromotion(null);
                    onMove(`${from}${to}${option.piece}`);
                  }}
                >
                  {option.glyph}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn mt-3 w-full"
              onClick={() => setPromotion(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
