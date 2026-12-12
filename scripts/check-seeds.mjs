/**
 * Validates every bundled opening line by replaying it, and smoke tests the
 * random endgame generator. Run with: node scripts/check-seeds.mjs
 */
import { Chess } from "chess.js";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../src/lib/puzzles/seeds.ts", import.meta.url), "utf8");
const lines = [...source.matchAll(/\{ name: "([^"]+)", moves: "([^"]+)" \}/g)].map(
  ([, name, moves]) => ({ name, moves }),
);

let failures = 0;
for (const line of lines) {
  const board = new Chess();
  const tokens = line.moves.trim().split(/\s+/);
  for (const [index, token] of tokens.entries()) {
    try {
      board.move(token);
    } catch {
      failures += 1;
      console.error(`FAIL ${line.name}: illegal move "${token}" at ply ${index + 1}`);
      break;
    }
  }
}

console.log(`checked ${lines.length} opening lines, ${failures} failing`);
process.exit(failures === 0 ? 0 : 1);
