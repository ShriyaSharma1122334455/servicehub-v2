import { timeText, whenText } from "./when";

// How a visit is described to the customer, on the dashboard and on its own page.

export const STEPS = ["Requested", "Accepted", "On the way", "Working", "Done"];
export const STEP_OF: Record<string, number> = { pending: 0, confirmed: 1, on_the_way: 2, in_progress: 3, completed: 4 };

export const firstName = (name: string) => name.trim().split(/\s+/)[0];

/** "Pat is coming tomorrow at 2:00 pm", or "Pat arrives around 2:20 pm" once they've set out. */
export const visitHeadline = (status: string, proName: string, startsAt: string, arrivesAt?: string | null): string => {
  const pro = firstName(proName);
  switch (status) {
    case "pending": return `Waiting for ${pro} to accept`;
    case "on_the_way":
      // Once that time has passed it's no longer true, so it isn't shown.
      return arrivesAt && new Date(arrivesAt) > new Date()
        ? `${pro} arrives around ${timeText(arrivesAt)}`
        : `${pro} is on the way`;
    case "in_progress": return `${pro} is working on it`;
    case "completed": return "All done";
    case "declined": return `${pro} can’t take this one`;
    case "cancelled": return "This visit is cancelled";
    default: return `${pro} is coming ${whenText(startsAt)}`;
  }
};
