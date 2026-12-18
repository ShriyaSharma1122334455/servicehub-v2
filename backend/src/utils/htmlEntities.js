/**
 * Decode the small, known-safe set of HTML entities that vdaResponseValidator
 * escapes, so people see natural punctuation ("it's", "&") in the app.
 * @param {string} text
 * @returns {string}
 */
export function decodeHtmlEntities(text) {
  if (typeof text !== 'string' || text.length === 0) return '';
  // &amp; first: the validator escapes in an order that needs it (its tests
  // pin this; moved here unchanged from assessmentController).
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");
}
