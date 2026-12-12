import { Suspense } from "react";
import { Dashboard } from "@/components/Dashboard";
import { loadDashboard } from "@/lib/server-data";

/**
 * The dashboard reads the database, which Next.js treats as dynamic thanks to
 * `connection()`, so it streams in behind a skeleton while the shell and the
 * navigation are served from the prerendered page.
 */
async function DashboardData() {
  const data = await loadDashboard();
  return <Dashboard data={data} />;
}

export default function HomePage() {
  return (
    <div className="space-y-4">
      <Suspense fallback={<Skeleton />}>
        <DashboardData />
      </Suspense>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="space-y-4" aria-hidden>
      <div className="card h-48 animate-pulse" />
      <div className="grid grid-cols-3 gap-2">
        <div className="card h-20 animate-pulse" />
        <div className="card h-20 animate-pulse" />
        <div className="card h-20 animate-pulse" />
      </div>
    </div>
  );
}
