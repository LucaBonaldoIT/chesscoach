import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createRequire } from "node:module";
import { config } from "../config";

/**
 * A thin UCI client around one stockfish.js process.
 *
 * stockfish.js can be `require()`d straight into this process, but its search
 * then runs on our event loop and blocks every other request. We spawn it as a
 * child process instead and talk UCI over stdio, which keeps the web server
 * responsive and lets the pool cap how much CPU puzzle generation may take.
 */

export type Score =
  | { kind: "cp"; value: number }
  | { kind: "mate"; value: number };

export type PvLine = {
  /** 1 is the engine's preferred move. */
  multipv: number;
  depth: number;
  score: Score;
  /** Principal variation, UCI moves, first entry is the candidate move. */
  moves: string[];
};

export type SearchLimit = {
  depth?: number;
  movetime?: number;
  nodes?: number;
};

export type SearchRequest = SearchLimit & {
  fen: string;
  multipv?: number;
  /** Restrict the search to these UCI moves. */
  searchmoves?: string[];
  /** Strength handicap; omitted means full strength. */
  strength?: Strength;
};

export type Strength = {
  /** Engine Elo as understood by UCI_Elo, or lower via Skill Level. */
  elo: number;
};

export type SearchResult = {
  bestMove: string | null;
  depth: number;
  lines: PvLine[];
  /**
   * The engine's favourite move at each completed depth. A move that only
   * becomes best deep in the search is a harder move for a human to find,
   * which is the backbone of our difficulty estimate.
   */
  bestByDepth: Record<number, string>;
  nodes: number;
  timeMs: number;
};

function enginePath(): string {
  // `createRequire` because stockfish is CommonJS and resolves its engine
  // files relative to its own package directory.
  const require = createRequire(import.meta.url);
  const findEngine = require("stockfish/scripts/findEngine.js") as (
    type?: string,
  ) => string;
  return findEngine(config.engine.flavor);
}

type Pending = {
  resolve: (value: SearchResult) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  lines: Map<number, PvLine>;
  bestByDepth: Record<number, string>;
  depth: number;
  nodes: number;
  timeMs: number;
};

export class Engine {
  private child: ChildProcessWithoutNullStreams;
  private buffer = "";
  private pending: Pending | null = null;
  private readyWaiters: (() => void)[] = [];
  private uciWaiters: (() => void)[] = [];
  private dead = false;
  /** Option values currently set on the process, so we only resend changes. */
  private options = new Map<string, string>();
  lastUsedAt = Date.now();

  constructor() {
    this.child = spawn(process.execPath, [enginePath()], { stdio: "pipe" });
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => this.onData(chunk));
    this.child.on("exit", () => this.onExit());
    this.child.on("error", () => this.onExit());
  }

  private onExit(): void {
    this.dead = true;
    this.pending?.reject(new Error("engine exited during search"));
    this.clearPending();
  }

  private clearPending(): void {
    if (this.pending) clearTimeout(this.pending.timer);
    this.pending = null;
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    let index: number;
    while ((index = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (line) this.onLine(line);
    }
  }

  private onLine(line: string): void {
    if (line === "uciok") {
      for (const waiter of this.uciWaiters.splice(0)) waiter();
      return;
    }
    if (line === "readyok") {
      for (const waiter of this.readyWaiters.splice(0)) waiter();
      return;
    }
    if (!this.pending) return;

    if (line.startsWith("info ")) {
      this.onInfo(line);
      return;
    }
    if (line.startsWith("bestmove")) {
      const match = /^bestmove (\S+)/.exec(line);
      const raw = match?.[1];
      const pending = this.pending;
      this.clearPending();
      pending.resolve({
        bestMove: raw && raw !== "(none)" ? raw : null,
        depth: pending.depth,
        lines: [...pending.lines.values()].sort((a, b) => a.multipv - b.multipv),
        bestByDepth: pending.bestByDepth,
        nodes: pending.nodes,
        timeMs: pending.timeMs,
      });
    }
  }

  private onInfo(line: string): void {
    const pending = this.pending;
    if (!pending) return;
    // Lower bound and upper bound lines carry a score the engine does not
    // trust yet; keeping them would corrupt the move evaluations.
    if (/\b(lowerbound|upperbound)\b/.test(line)) return;

    const depth = numberAfter(line, "depth");
    const multipv = numberAfter(line, "multipv") ?? 1;
    const pvIndex = line.indexOf(" pv ");
    if (depth === undefined || pvIndex < 0) {
      const nodes = numberAfter(line, "nodes");
      if (nodes !== undefined) pending.nodes = nodes;
      return;
    }

    const score = parseScore(line);
    if (!score) return;
    const moves = line.slice(pvIndex + 4).trim().split(/\s+/);

    pending.lines.set(multipv, { multipv, depth, score, moves });
    pending.depth = Math.max(pending.depth, depth);
    const nodes = numberAfter(line, "nodes");
    if (nodes !== undefined) pending.nodes = nodes;
    const time = numberAfter(line, "time");
    if (time !== undefined) pending.timeMs = time;
    if (multipv === 1) pending.bestByDepth[depth] = moves[0];
  }

  private send(command: string): void {
    if (this.dead) throw new Error("engine is not running");
    this.child.stdin.write(`${command}\n`);
  }

  private setOption(name: string, value: string): void {
    if (this.options.get(name) === value) return;
    this.send(`setoption name ${name} value ${value}`);
    this.options.set(name, value);
  }

  private waitFor(list: (() => void)[], command: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`engine did not answer "${command}"`)),
        30_000,
      );
      list.push(() => {
        clearTimeout(timer);
        resolve();
      });
      this.send(command);
    });
  }

  async init(): Promise<void> {
    await this.waitFor(this.uciWaiters, "uci");
    this.setOption("Hash", String(config.engine.hashMb));
    this.setOption("Threads", String(config.engine.threads));
    await this.ready();
  }

  ready(): Promise<void> {
    return this.waitFor(this.readyWaiters, "isready");
  }

  async search(request: SearchRequest): Promise<SearchResult> {
    if (this.pending) throw new Error("engine is already searching");
    this.lastUsedAt = Date.now();

    const strength = request.strength
      ? resolveStrength(request.strength.elo)
      : null;

    this.setOption("MultiPV", String(Math.max(1, request.multipv ?? 1)));
    this.setOption("UCI_LimitStrength", strength?.uciElo ? "true" : "false");
    if (strength?.uciElo) this.setOption("UCI_Elo", String(strength.uciElo));
    this.setOption("Skill Level", String(strength?.skill ?? 20));

    // A fresh hash per position keeps repeated generation runs independent and
    // makes the depth-by-depth difficulty signal meaningful.
    this.send("ucinewgame");
    await this.ready();
    this.send(`position fen ${request.fen}`);

    const parts: string[] = ["go"];
    const nodes = request.nodes ?? strength?.nodes;
    if (request.depth !== undefined) parts.push(`depth ${request.depth}`);
    if (request.movetime !== undefined) parts.push(`movetime ${request.movetime}`);
    if (nodes !== undefined) parts.push(`nodes ${nodes}`);
    if (parts.length === 1) parts.push(`depth ${config.analysis.puzzleDepth}`);
    if (request.searchmoves?.length) {
      parts.push(`searchmoves ${request.searchmoves.join(" ")}`);
    }

    return new Promise<SearchResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.clearPending();
        this.kill();
        reject(new Error("engine search timed out"));
      }, config.engine.timeoutMs);

      this.pending = {
        resolve,
        reject,
        timer,
        lines: new Map(),
        bestByDepth: {},
        depth: 0,
        nodes: 0,
        timeMs: 0,
      };
      this.send(parts.join(" "));
    });
  }

  get alive(): boolean {
    return !this.dead;
  }

  get busy(): boolean {
    return this.pending !== null;
  }

  kill(): void {
    this.dead = true;
    this.child.kill("SIGKILL");
  }
}

function numberAfter(line: string, token: string): number | undefined {
  const match = new RegExp(`\\b${token} (-?\\d+)`).exec(line);
  return match ? Number.parseInt(match[1], 10) : undefined;
}

function parseScore(line: string): Score | null {
  const cp = /\bscore cp (-?\d+)/.exec(line);
  if (cp) return { kind: "cp", value: Number.parseInt(cp[1], 10) };
  const mate = /\bscore mate (-?\d+)/.exec(line);
  if (mate) return { kind: "mate", value: Number.parseInt(mate[1], 10) };
  return null;
}

/**
 * Stockfish only accepts UCI_Elo down to 1320, so weaker opponents are built
 * from Skill Level plus a node cap. The numbers are a deliberate approximation:
 * they produce an opponent that blunders roughly like a beginner, which is all
 * the assessment needs from the bottom of the range.
 */
export function resolveStrength(elo: number): {
  uciElo: number | null;
  skill: number;
  nodes?: number;
} {
  if (elo >= 1320) return { uciElo: Math.min(3190, Math.round(elo)), skill: 20 };
  const ladder: { elo: number; skill: number; nodes: number }[] = [
    { elo: 400, skill: 0, nodes: 1_000 },
    { elo: 600, skill: 0, nodes: 3_000 },
    { elo: 800, skill: 1, nodes: 8_000 },
    { elo: 1000, skill: 3, nodes: 20_000 },
    { elo: 1150, skill: 5, nodes: 50_000 },
    { elo: 1320, skill: 7, nodes: 120_000 },
  ];
  let chosen = ladder[0];
  for (const rung of ladder) if (elo >= rung.elo) chosen = rung;
  return { uciElo: null, skill: chosen.skill, nodes: chosen.nodes };
}
