import { Suspense } from "react";
import { Progress } from "@/components/Progress";
import { loadStats } from "@/lib/server-data";

export const metadata = { title: "Progress" };

async function ProgressData() {
  const data = await loadStats();
  return <Progress data={data} />;
}

export default function ProgressPage() {
  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Progress</h1>
        <p className="text-sm" style={{ color: "var(--muted)" }}>
          What has changed, and which part of the game is holding you back.
        </p>
      </header>
      <Suspense fallback={<div className="card h-64 animate-pulse" aria-hidden />}>
        <ProgressData />
      </Suspense>
    </div>
  );
}
