// Dates the way people say them, in the viewer's own time zone.

const DAY_MS = 24 * 60 * 60 * 1000;
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "2:00 pm" */
export const timeText = (iso: string): string =>
  new Date(iso)
    .toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    .replace(/\s/, "\u00a0") // keeps "9:00 am" on one line
    .replace("AM", "am")
    .replace("PM", "pm");

/** "today", "tomorrow", "on Thursday", or "on January 4". */
export const dayText = (iso: string, now = new Date()): string => {
  const date = new Date(iso);
  // Rounded, because a day is 23 or 25 hours when the clocks change.
  const days = Math.round((midnight(date) - midnight(now)) / DAY_MS);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days > 1 && days < 7) return `on ${date.toLocaleDateString("en-US", { weekday: "long" })}`;
  return `on ${date.toLocaleDateString("en-US", { month: "long", day: "numeric" })}`;
};

/** "tomorrow at 2:00 pm" */
export const whenText = (iso: string): string => `${dayText(iso)} at ${timeText(iso)}`;
