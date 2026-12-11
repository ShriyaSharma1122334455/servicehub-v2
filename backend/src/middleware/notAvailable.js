// ── Features not on the rebuilt stack yet ─────────────────────────────────
// These endpoints still have their original Supabase code, which no longer
// works now that the data lives in PostgreSQL. Instead of failing with a
// confusing 500, they answer 501 Not Implemented with a clear message.
// The old controllers are kept in the repo so each feature can be moved over
// later; see docs/roadmap.md.

export const notAvailable = (_req, res) => {
  res.status(501).json({
    success: false,
    error:   'NOT_AVAILABLE',
    message: "This feature isn't available yet.",
  });
};
