/**
 * Shared presentation constants.
 *
 * These live outside the components on purpose. `components/ui.tsx` is a
 * client module, and a plain value imported from a client module into a server
 * component comes back as a client reference rather than the object itself, so
 * the label silently renders as nothing. Keeping them in an ordinary module
 * means both sides get the real value.
 */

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
