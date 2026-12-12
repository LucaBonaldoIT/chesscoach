import { Suspense } from "react";
import { Assessment } from "@/components/Assessment";
import { loadAssessment } from "@/lib/server-data";

export const metadata = { title: "Assessment" };

/**
 * Resuming an assessment may have to build its next position, so the same
 * streaming treatment as the training page.
 */
async function AssessmentData() {
  const initial = await loadAssessment();
  return <Assessment initial={initial} />;
}

export default function AssessmentPage() {
  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Assessment</h1>
        <p className="text-sm" style={{ color: "var(--muted)" }}>
          Work out where you actually are, so the training can meet you there.
        </p>
      </header>
      <Suspense fallback={<div className="card h-64 animate-pulse" aria-hidden />}>
        <AssessmentData />
      </Suspense>
    </div>
  );
}
