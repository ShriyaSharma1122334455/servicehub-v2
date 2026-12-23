// The ZIP code where the customer needs help. Kept in this browser, so they
// type it once and every page uses it.
const KEY = "servicehub:zip";

export const isZip = (text: string): boolean => /^[0-9]{5}$/.test(text);

export function savedZip(): string | null {
  try {
    const zip = localStorage.getItem(KEY);
    return zip && isZip(zip) ? zip : null;
  } catch {
    return null;   // storage blocked: we ask again on each page
  }
}

export function saveZip(zip: string): void {
  try {
    localStorage.setItem(KEY, zip);
  } catch { /* storage blocked */ }
}

/** "6 miles away"; ZIP to ZIP, so 0 means the same or the next neighborhood. */
export const milesAway = (miles: number): string =>
  miles < 1 ? "Less than a mile away" : `${miles} ${miles === 1 ? "mile" : "miles"} away`;
