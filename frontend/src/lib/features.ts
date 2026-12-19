// ── Feature switches ──────────────────────────────────────────────────────
// Features whose backend hasn't moved to PostgreSQL yet. Their API answers
// 501, so the UI hides them instead of showing broken screens. Flip a switch
// to true once its backend is rebuilt (see docs/roadmap.md).
export const features = {
  /** AI chat assistant (bottom-right bubble). */
  chatbot: false,
  /** Editing your own profile (/profile/edit). */
  editProfile: false,
} as const;
