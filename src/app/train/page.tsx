import { Suspense } from "react";
import { Trainer } from "@/components/Trainer";
import { loadFirstPuzzle } from "@/lib/server-data";

export const metadata = { title: "Train" };

/**
 * Generating the first position needs the engine, which can take a few seconds
 * on a Raspberry Pi, so it streams in behind a board shaped skeleton instead
 * of holding up the whole page.
 */
async function FirstPuzzle() {
  const initial = await loadFirstPuzzle();
  return <Trainer initial={initial} />;
}

export default function TrainPage() {
  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Train</h1>
        <p className="text-sm" style={{ color: "var(--muted)" }}>
          One position at a time, at your rating. Every move gets an honest
          score and the reason behind it.
        </p>
      </header>
      <Suspense fallback={<BoardSkeleton />}>
        <FirstPuzzle />
      </Suspense>
    </div>
  );
}

function BoardSkeleton() {
  return (
    <div className="space-y-4" aria-hidden>
      <div className="card h-12 animate-pulse" />
      <div
        className="mx-auto w-full animate-pulse rounded-xl"
        style={{ maxWidth: 560, aspectRatio: "1 / 1", background: "var(--surface)" }}
      />
      <p className="text-center text-sm" style={{ color: "var(--muted)" }}>
        Building a position at your level and checking it with Stockfish…
      </p>
    </div>
  );
}
