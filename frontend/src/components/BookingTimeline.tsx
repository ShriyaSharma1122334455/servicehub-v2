import { timeText } from "../lib/when";

// What has happened to a booking so far, oldest first (booking_events).

export type TimelineEntry = { status: string; at: string };

const LABEL: Record<string, string> = {
  pending: "Requested",
  confirmed: "Accepted",
  on_the_way: "On the way",
  in_progress: "Started",
  completed: "Finished",
  declined: "Declined",
  cancelled: "Cancelled",
};

export const BookingTimeline = ({ timeline, className }: { timeline: TimelineEntry[]; className?: string }) => (
  <dl className={className}>
    {timeline.map((e) => (
      <div key={`${e.status}-${e.at}`}>
        <dt>{LABEL[e.status] ?? e.status}</dt>
        <dd>{new Date(e.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}, {timeText(e.at)}</dd>
      </div>
    ))}
  </dl>
);
