// ── Feature switches ──────────────────────────────────────────────────────
// Turn a feature off here to hide it from the UI (for example, if its
// backend is down or not deployed yet) without removing any code.
export const features = {
  /** AI chat assistant (bottom-right bubble, signed-in users). */
  chatbot: true,
} as const;
