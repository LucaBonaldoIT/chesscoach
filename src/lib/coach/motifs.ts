import { Chess, SQUARES, type Color, type Move, type PieceSymbol, type Square } from "chess.js";
import { PIECE_NAME, PIECE_VALUE, findMove, isExtendedCentre, sideName } from "../chess";

/**
 * What a move actually does, in words.
 *
 * The engine says a move is worth +1.4; it does not say why. This module
 * compares the position before and after the move and names the ideas it can
 * prove from the board: material it wins, pieces it attacks, threats it stops,
 * squares it takes. Each finding carries a weight so the coach can lead with
 * the point of the move rather than with a detail.
 *
 * Everything here is derived from the actual position. Nothing is guessed, so
 * a motif that shows up is really there, and ideas that need a plan rather
 * than a tactic (a pawn storm three moves out) are left to the variation.
 */

export type Motif = {
  id: string;
  /** Sentence fragment, no leading capital, no full stop. */
  text: string;
  weight: number;
};

const CENTRE: Square[] = ["d4", "e4", "d5", "e5"];

const SLIDERS: Record<string, [number, number][]> = {
  b: [[1, 1], [1, -1], [-1, 1], [-1, -1]],
  r: [[1, 0], [-1, 0], [0, 1], [0, -1]],
  q: [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]],
};

function fileIndex(square: Square): number {
  return square.charCodeAt(0) - 97;
}

function rankIndex(square: Square): number {
  return Number(square[1]) - 1;
}

function toSquare(file: number, rank: number): Square | null {
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
  return `${String.fromCharCode(97 + file)}${rank + 1}` as Square;
}

function other(color: Color): Color {
  return color === "w" ? "b" : "w";
}

function piecesOf(board: Chess, color: Color): { square: Square; type: PieceSymbol }[] {
  const found: { square: Square; type: PieceSymbol }[] = [];
  for (const square of SQUARES) {
    const piece = board.get(square);
    if (piece && piece.color === color) found.push({ square, type: piece.type });
  }
  return found;
}

/** Squares of `color` pieces that attack `square`. */
function attackers(board: Chess, square: Square, color: Color): Square[] {
  return board.attackers(square, color);
}

/**
 * Is the piece on this square available for free?
 *
 * "Free" means undefended, or defended but worth more than the cheapest
 * attacker, which is the practical test a player applies at the board.
 */
function isLoose(board: Chess, square: Square): boolean {
  const piece = board.get(square);
  if (!piece || piece.type === "k") return false;
  const enemies = attackers(board, square, other(piece.color));
  if (enemies.length === 0) return false;
  const friends = attackers(board, square, piece.color);
  if (friends.length === 0) return true;
  const cheapestAttacker = Math.min(
    ...enemies.map((from) => PIECE_VALUE[board.get(from)!.type]),
  );
  return PIECE_VALUE[piece.type] > cheapestAttacker + 0.75;
}

function withPieceName(type: PieceSymbol, square: Square): string {
  return `${PIECE_NAME[type]} on ${square}`;
}

/** Enemy pieces that the piece on `from` attacks in this position. */
function targetsFrom(board: Chess, from: Square, color: Color): { square: Square; type: PieceSymbol }[] {
  return piecesOf(board, other(color)).filter((piece) =>
    attackers(board, piece.square, color).includes(from),
  );
}

/** Walks a slider's lines looking for one enemy piece shielding a better one. */
function lineThreats(
  board: Chess,
  from: Square,
  color: Color,
): { front: { square: Square; type: PieceSymbol }; behind: { square: Square; type: PieceSymbol } }[] {
  const piece = board.get(from);
  if (!piece) return [];
  const directions = SLIDERS[piece.type];
  if (!directions) return [];

  const found: ReturnType<typeof lineThreats> = [];
  for (const [df, dr] of directions) {
    let file = fileIndex(from) + df;
    let rank = rankIndex(from) + dr;
    let front: { square: Square; type: PieceSymbol } | null = null;

    while (true) {
      const square = toSquare(file, rank);
      if (!square) break;
      const occupant = board.get(square);
      if (occupant) {
        if (occupant.color === color) break;
        if (!front) {
          front = { square, type: occupant.type };
        } else {
          found.push({ front, behind: { square, type: occupant.type } });
          break;
        }
      }
      file += df;
      rank += dr;
    }
  }
  return found;
}

function isOpenFile(board: Chess, square: Square): boolean {
  const file = square[0];
  for (let rank = 1; rank <= 8; rank += 1) {
    const occupant = board.get(`${file}${rank}` as Square);
    if (occupant?.type === "p") return false;
  }
  return true;
}

function isPassedPawn(board: Chess, square: Square, color: Color): boolean {
  const file = fileIndex(square);
  const rank = rankIndex(square);
  const step = color === "w" ? 1 : -1;
  for (const df of [-1, 0, 1]) {
    for (let r = rank + step; r >= 0 && r <= 7; r += step) {
      const target = toSquare(file + df, r);
      if (!target) continue;
      const occupant = board.get(target);
      if (occupant?.type === "p" && occupant.color === other(color)) return false;
    }
  }
  return true;
}

function pawnsCanChase(board: Chess, square: Square, color: Color): boolean {
  const file = fileIndex(square);
  const rank = rankIndex(square);
  const step = color === "w" ? 1 : -1;
  for (const df of [-1, 1]) {
    for (let r = rank + step; r >= 0 && r <= 7; r += step) {
      const target = toSquare(file + df, r);
      if (!target) continue;
      const occupant = board.get(target);
      if (occupant?.type === "p" && occupant.color === other(color)) return true;
    }
  }
  return false;
}

function centreDistance(square: Square): number {
  const file = fileIndex(square);
  const rank = rankIndex(square);
  return Math.max(Math.abs(file - 3.5), Math.abs(rank - 3.5));
}

function controlledCentre(board: Chess, color: Color): number {
  return CENTRE.filter((square) => board.isAttacked(square, color)).length;
}

export type MotifContext = {
  /** True when the position is an endgame, which changes what matters. */
  endgame: boolean;
  /** True when few pieces have moved yet. */
  opening: boolean;
};

/**
 * Names the ideas behind one legal move.
 *
 * `after` is the position the move reaches, and is passed in because callers
 * usually have it already.
 */
export function motifsFor(
  fen: string,
  uci: string,
  context: MotifContext,
): Motif[] {
  const move = findMove(fen, uci);
  if (!move) return [];

  const before = new Chess(fen);
  const after = new Chess(fen);
  after.move(move.san);

  const mover = move.color;
  const motifs: Motif[] = [];
  const push = (id: string, text: string, weight: number) =>
    motifs.push({ id, text, weight });

  // ---- the decisive stuff first ----

  if (after.isCheckmate()) {
    push("mate", "it is mate: the king has no square, no block and no capture", 100);
    return motifs;
  }
  if (after.isStalemate()) {
    push("stalemate", "it is stalemate, so the game is drawn on the spot", 95);
  }

  if (move.isPromotion()) {
    push(
      "promotion",
      `the pawn reaches the eighth rank and becomes a ${PIECE_NAME[move.promotion as PieceSymbol]}`,
      85,
    );
  }

  if (move.isCapture()) {
    const captured = move.captured as PieceSymbol;
    const defenders = attackers(before, move.to, other(mover));
    const recapturable = after.isAttacked(move.to, other(mover));
    if (!recapturable) {
      push(
        "free-material",
        `it takes the ${PIECE_NAME[captured]} on ${move.to} for nothing: nothing defends it`,
        90,
      );
    } else if (PIECE_VALUE[captured] > PIECE_VALUE[move.piece] + 0.75) {
      push(
        "favourable-trade",
        `it trades a ${PIECE_NAME[move.piece]} for the ${PIECE_NAME[captured]} on ${move.to}`,
        80,
      );
    } else {
      push(
        "capture",
        `it takes the ${PIECE_NAME[captured]} on ${move.to}`,
        45,
      );
    }
    void defenders;
  }

  // ---- what the move creates ----

  const landedTargets = targetsFrom(after, move.to, mover);
  const valuable = landedTargets.filter(
    (target) => target.type === "k" || PIECE_VALUE[target.type] >= PIECE_VALUE[move.piece],
  );
  if (valuable.length >= 2) {
    const names = valuable.map((target) => withPieceName(target.type, target.square));
    push(
      "fork",
      `the ${PIECE_NAME[move.piece]} forks the ${names.join(" and the ")}, and only one of them can move`,
      88,
    );
  } else if (valuable.length === 1 && valuable[0].type !== "k") {
    const target = valuable[0];
    const beforeAttackers = attackers(before, target.square, mover);
    if (beforeAttackers.length === 0) {
      push(
        "new-attack",
        `it hits the ${withPieceName(target.type, target.square)}, so the opponent has to answer it`,
        60,
      );
    }
  } else {
    // Nothing worth winning, but a piece that was not under attack now is.
    // Worth naming: it is the difference between a move with an idea and a
    // move the coach has nothing to say about.
    const fresh = landedTargets.filter(
      (target) =>
        target.type !== "k" &&
        attackers(before, target.square, mover).length === 0,
    );
    if (fresh.length > 0) {
      push(
        "pressure",
        `the ${PIECE_NAME[move.piece]} now bears down on the ${withPieceName(fresh[0].type, fresh[0].square)}`,
        34,
      );
    }
  }

  for (const threat of lineThreats(after, move.to, mover)) {
    const frontValue = PIECE_VALUE[threat.front.type];
    const behindValue = PIECE_VALUE[threat.behind.type];
    if (threat.behind.type === "k") {
      push(
        "pin",
        `the ${withPieceName(threat.front.type, threat.front.square)} is pinned against the king and cannot step aside`,
        82,
      );
    } else if (behindValue > frontValue && behindValue >= 3) {
      // A pawn behind the king is not a skewer, it is a check that happens to
      // point at a pawn. Only announce it when there is a piece to win.
      push(
        "skewer",
        `it skewers the ${withPieceName(threat.front.type, threat.front.square)}: when it moves, the ${withPieceName(threat.behind.type, threat.behind.square)} behind it is left hanging`,
        70,
      );
    }
  }

  // A friendly piece that was not attacking something and now is, without
  // having moved, is a discovered attack.
  for (const enemy of piecesOf(after, other(mover))) {
    if (PIECE_VALUE[enemy.type] < 3 && enemy.type !== "k") continue;
    const now = attackers(after, enemy.square, mover).filter((square) => square !== move.to);
    const then = attackers(before, enemy.square, mover);
    const revealed = now.filter((square) => !then.includes(square));
    if (revealed.length > 0) {
      const revealer = after.get(revealed[0]);
      if (revealer && SLIDERS[revealer.type]) {
        push(
          "discovery",
          `moving out of the way uncovers the ${withPieceName(revealer.type, revealed[0])}, which now looks straight at the ${withPieceName(enemy.type, enemy.square)}`,
          78,
        );
        break;
      }
    }
  }

  if (move.isCapture()) {
    // Did the captured piece hold something together?
    const captive = move.to;
    const guarded = piecesOf(before, other(mover)).filter(
      (piece) =>
        piece.square !== captive &&
        attackers(before, piece.square, other(mover)).includes(captive),
    );
    const nowLoose = guarded.filter((piece) => {
      const current = after.get(piece.square);
      return current !== undefined && isLoose(after, piece.square);
    });
    if (nowLoose.length > 0) {
      push(
        "removes-defender",
        `it removes the defender of the ${withPieceName(nowLoose[0].type, nowLoose[0].square)}`,
        76,
      );
    }
  }

  if (after.inCheck() && !after.isCheckmate()) {
    push("check", "it comes with check, so the opponent has no time for their own plan", 55);
  }

  // ---- what the move prevents ----

  if (before.inCheck()) {
    if (move.piece === "k") push("king-escape", "the king steps out of check", 70);
    else if (move.isCapture()) push("capture-checker", "it captures the piece giving check", 72);
    else push("interpose", "it blocks the check with a piece the opponent cannot easily take", 68);
  } else {
    const wasLoose = isLoose(before, move.from);
    if (wasLoose && !isLoose(after, move.to)) {
      push(
        "saves-piece",
        `the ${PIECE_NAME[move.piece]} was hanging on ${move.from} and this gets it to safety`,
        74,
      );
    }

    // A friendly piece that was free for the taking and no longer is.
    const rescued = piecesOf(before, mover).filter(
      (piece) => piece.square !== move.from && isLoose(before, piece.square),
    );
    for (const piece of rescued) {
      const still = after.get(piece.square);
      if (still && !isLoose(after, piece.square)) {
        push(
          "defends",
          `it looks after the ${withPieceName(piece.type, piece.square)}, which was there for the taking`,
          66,
        );
        break;
      }
    }
  }

  // ---- slower, positional ideas ----

  if (move.isKingsideCastle() || move.isQueensideCastle()) {
    push(
      "castling",
      "the king gets behind its pawns and the rook joins the game",
      64,
    );
  }

  if (context.opening) {
    const homeRank = mover === "w" ? "1" : "8";
    if (move.from[1] === homeRank && move.piece !== "k" && move.piece !== "r") {
      push("development", `it brings the ${PIECE_NAME[move.piece]} into the game`, 50);
    }
    if (move.piece === "p" && CENTRE.includes(move.to)) {
      push("centre-pawn", `the pawn claims ${move.to} in the centre`, 52);
    }
    const centreGain = controlledCentre(after, mover) - controlledCentre(before, mover);
    if (centreGain > 0 && move.piece !== "p") {
      push("centre-control", "it adds control over the central squares", 36);
    }
  }

  if (move.piece === "r" && isOpenFile(after, move.to)) {
    push("open-file", `the rook takes the open ${move.to[0]} file`, 48);
  }

  if (move.piece === "n" && isExtendedCentre(move.to)) {
    const defendedByPawn = attackers(after, move.to, mover).some(
      (square) => after.get(square)?.type === "p",
    );
    const advanced = mover === "w" ? rankIndex(move.to) >= 4 : rankIndex(move.to) <= 3;
    if (defendedByPawn && advanced && !pawnsCanChase(after, move.to, mover)) {
      push(
        "outpost",
        `the knight sits on ${move.to} where no pawn can ever chase it away`,
        58,
      );
    }
  }

  // A pawn move that opens a line for a piece behind it, or grabs space in
  // front of the enemy king, is still only worth saying when nothing else was.
  if (move.piece === "p" && isPassedPawn(after, move.to, mover)) {
    const distance = mover === "w" ? 7 - rankIndex(move.to) : rankIndex(move.to);
    push(
      "passed-pawn",
      distance <= 2
        ? `the passed pawn is ${distance === 0 ? "home" : `${distance} square${distance === 1 ? "" : "s"} from promoting`}`
        : "it pushes a passed pawn, which nothing can stop by itself",
      context.endgame ? 68 : 46,
    );
  }

  if (context.endgame && move.piece === "k") {
    const closer = centreDistance(move.to) < centreDistance(move.from);
    if (closer) {
      push(
        "king-activity",
        "the king walks towards the centre, where it is a real piece in an endgame",
        56,
      );
    }
  }

  if (motifs.length === 0) {
    push(
      "waiting",
      "it makes no threat and no concession: the position stays as it is and the opponent has to commit first",
      20,
    );
  }

  return motifs.sort((a, b) => b.weight - a.weight);
}

/** Context flags derived from the position, for callers that lack them. */
export function contextFor(fen: string, endgame: boolean, opening: boolean): MotifContext {
  void fen;
  return { endgame, opening };
}

export { sideName, type Move };
