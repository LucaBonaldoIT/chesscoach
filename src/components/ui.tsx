"use client";

import type { ReactNode } from "react";

/** The small shared pieces: tiles, meters, chips, loading and error states. */

export const VERDICT_COLOR: Record<string, string> = {
  best: "var(--accent)",
  excellent: "var(--accent)",
  good: "var(--good)",
  inaccuracy: "var(--warn)",
  mistake: "var(--warn)",
  blunder: "var(--bad)",
};

export const PHASE_LABEL: Record<string, string> = {
  opening: "Opening",
  middlegame: "Middlegame",
  endgame: "Endgame",
};

export function Card({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <section className={`card p-4 ${className}`}>{children}</section>;
}

export function StatTile({
  label,
  value,
  hint,
  accent,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  accent?: string;
}) {
  return (
    <div className="card p-3">
      <p
        className="text-[11px] font-semibold uppercase tracking-wide"
        style={{ color: "var(--muted)" }}
      >
        {label}
      </p>
      <p
        className="mono mt-1 text-2xl font-bold leading-none"
        style={{ color: accent ?? "var(--text)" }}
      >
        {value}
      </p>
      {hint ? (
        <p className="mt-1 text-xs" style={{ color: "var(--muted)" }}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** Accuracy as a bar, because a bare percentage is hard to feel. */
export function AccuracyBar({
  accuracy,
  color,
}: {
  accuracy: number;
  color: string;
}) {
  const width = Math.max(2, Math.min(100, accuracy));
  return (
    <div
      className="h-2 w-full overflow-hidden rounded-full"
      style={{ background: "var(--surface-2)" }}
      role="img"
      aria-label={`${Math.round(accuracy)} percent accurate`}
    >
      <div
        className="h-full rounded-full transition-[width] duration-500"
        style={{ width: `${width}%`, background: color }}
      />
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 py-6" style={{ color: "var(--muted)" }}>
      <svg className="h-5 w-5 animate-spin" viewBox="0 0 24 24" aria-hidden>
        <circle
          cx="12"
          cy="12"
          r="9"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeDasharray="42 14"
          strokeLinecap="round"
        />
      </svg>
      <span className="text-sm font-medium">{label}</span>
    </div>
  );
}

export function Notice({
  tone = "info",
  children,
}: {
  tone?: "info" | "bad";
  children: ReactNode;
}) {
  const color = tone === "bad" ? "var(--bad)" : "var(--muted)";
  return (
    <p
      className="rounded-lg border px-3 py-2 text-sm"
      style={{
        borderColor: tone === "bad" ? "color-mix(in srgb, var(--bad) 45%, transparent)" : "var(--border)",
        color,
        background: "var(--surface)",
      }}
      role={tone === "bad" ? "alert" : undefined}
    >
      {children}
    </p>
  );
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div
      className="flex gap-1 rounded-xl p-1"
      style={{ background: "var(--surface-2)" }}
      role="group"
      aria-label={label}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={active}
            className="flex-1 rounded-lg px-2 py-2 text-sm font-semibold transition-colors"
            style={{
              background: active ? "var(--surface)" : "transparent",
              color: active ? "var(--text)" : "var(--muted)",
              boxShadow: active ? "0 1px 3px rgba(0,0,0,0.25)" : "none",
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** A rating number with the delta that produced it. */
export function RatingDelta({ from, to }: { from: number; to: number }) {
  const delta = to - from;
  if (delta === 0) {
    return (
      <span className="mono text-sm" style={{ color: "var(--muted)" }}>
        {to} (no change)
      </span>
    );
  }
  return (
    <span className="mono text-sm">
      {to}{" "}
      <span style={{ color: delta > 0 ? "var(--accent)" : "var(--bad)" }}>
        ({delta > 0 ? "+" : ""}
        {delta})
      </span>
    </span>
  );
}
