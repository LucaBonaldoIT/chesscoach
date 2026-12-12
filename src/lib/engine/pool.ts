import { config } from "../config";
import { Engine, type SearchRequest, type SearchResult } from "./uci";

/**
 * A small pool of engine processes with a FIFO queue in front of it.
 *
 * The Raspberry Pi this runs on has four cores and also serves the pages, so
 * the pool size is the one number that decides how much of the machine puzzle
 * generation is allowed to eat.
 */

type Waiter = {
  resolve: (engine: Engine) => void;
  reject: (error: Error) => void;
};

class EnginePool {
  private all: Engine[] = [];
  private idle: Engine[] = [];
  private waiting: Waiter[] = [];
  private reaper: NodeJS.Timeout | null = null;

  private async acquire(): Promise<Engine> {
    const ready = this.idle.pop();
    if (ready?.alive) return ready;

    if (this.all.length < config.engine.poolSize) {
      const engine = new Engine();
      this.all.push(engine);
      try {
        await engine.init();
      } catch (error) {
        this.drop(engine);
        throw error;
      }
      this.startReaper();
      return engine;
    }

    return new Promise<Engine>((resolve, reject) => {
      this.waiting.push({ resolve, reject });
    });
  }

  private release(engine: Engine): void {
    if (!engine.alive) {
      this.drop(engine);
      const waiter = this.waiting.shift();
      // Replace the dead process for whoever is next in line.
      if (waiter) {
        this.acquire().then(waiter.resolve).catch(waiter.reject);
      }
      return;
    }
    const waiter = this.waiting.shift();
    if (waiter) waiter.resolve(engine);
    else this.idle.push(engine);
  }

  private drop(engine: Engine): void {
    engine.kill();
    this.all = this.all.filter((candidate) => candidate !== engine);
    this.idle = this.idle.filter((candidate) => candidate !== engine);
  }

  private startReaper(): void {
    if (this.reaper) return;
    this.reaper = setInterval(() => {
      const cutoff = Date.now() - config.engine.idleTtlMs;
      for (const engine of [...this.idle]) {
        if (engine.lastUsedAt < cutoff) this.drop(engine);
      }
      if (this.all.length === 0 && this.reaper) {
        clearInterval(this.reaper);
        this.reaper = null;
      }
    }, Math.max(30_000, config.engine.idleTtlMs / 4));
    this.reaper.unref?.();
  }

  async run(request: SearchRequest): Promise<SearchResult> {
    const engine = await this.acquire();
    try {
      return await engine.search(request);
    } finally {
      this.release(engine);
    }
  }

  get stats() {
    return {
      processes: this.all.length,
      idle: this.idle.length,
      queued: this.waiting.length,
      limit: config.engine.poolSize,
    };
  }
}

const globalCache = globalThis as unknown as { __chesscoachPool?: EnginePool };

export function pool(): EnginePool {
  globalCache.__chesscoachPool ??= new EnginePool();
  return globalCache.__chesscoachPool;
}

export function search(request: SearchRequest): Promise<SearchResult> {
  return pool().run(request);
}
