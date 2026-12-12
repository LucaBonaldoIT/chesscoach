import { Suspense } from "react";
import { Settings } from "@/components/Settings";
import { loadSettings } from "@/lib/server-data";

export const metadata = { title: "Settings" };

async function SettingsData() {
  const initial = await loadSettings();
  return <Settings initial={initial} />;
}

export default function SettingsPage() {
  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="text-sm" style={{ color: "var(--muted)" }}>
          Everything the app does is a number you can change.
        </p>
      </header>
      <Suspense fallback={<div className="card h-64 animate-pulse" aria-hidden />}>
        <SettingsData />
      </Suspense>
    </div>
  );
}
