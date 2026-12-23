// "Add to calendar", made in the browser: a file that Apple Calendar and
// Outlook open, or a link that fills in a new event in Google Calendar.

export interface CalendarEvent {
  /** The booking id: adding the same visit twice updates it, not doubles it. */
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  place: string;
  details: string;
}

/** 2026-12-24T19:00:00.000Z → 20261224T190000Z */
const utc = (date: string | Date) => new Date(date).toISOString().replace(/[-:]|\.\d{3}/g, "");

// The format (RFC 5545) gives , ; \ and line breaks a meaning of their own.
const escape = (text: string) => text.replace(/[\\;,]/g, "\\$&").replace(/\r\n|\r|\n/g, "\\n");

/** Lines may be 75 bytes at most; a longer one continues after a space. */
const fold = (line: string) => {
  const encoder = new TextEncoder();
  let out = "";
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > 75) {
      out += "\r\n ";
      bytes = 1;
    }
    out += char;
    bytes += size;
  }
  return out;
};

export const icsFile = (e: CalendarEvent, now = new Date()): string =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ServiceHub//Visits//EN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${e.id}@servicehub`,
    `DTSTAMP:${utc(now)}`,
    `DTSTART:${utc(e.startsAt)}`,
    `DTEND:${utc(e.endsAt)}`,
    `SUMMARY:${escape(e.title)}`,
    `LOCATION:${escape(e.place)}`,
    `DESCRIPTION:${escape(e.details)}`,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escape(e.title)}`,
    "TRIGGER:-PT1H",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].map(fold).join("\r\n");

export const googleCalendarUrl = (e: CalendarEvent): string =>
  `https://calendar.google.com/calendar/render?${new URLSearchParams({
    action: "TEMPLATE",
    text: e.title,
    dates: `${utc(e.startsAt)}/${utc(e.endsAt)}`,
    location: e.place,
    details: e.details,
  })}`;

export function downloadIcs(e: CalendarEvent) {
  const url = URL.createObjectURL(new Blob([icsFile(e)], { type: "text/calendar;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "servicehub-visit.ics";
  document.body.append(link);
  link.click();
  link.remove();
  // Later, because some phones open the file only after the click is over.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
