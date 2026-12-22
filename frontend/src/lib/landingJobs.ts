import tap from "../assets/landing/tap.jpg";
import wiring from "../assets/landing/wiring.jpg";
import wasps from "../assets/landing/wasps.jpg";
import workbench from "../assets/landing/workbench.jpg";
import electrician from "../assets/landing/electrician.jpg";
import cleaner from "../assets/landing/cleaner.jpg";

// The three sample jobs on the landing page. Made-up examples (the page says
// so), but each service is a real one from the catalog.

type SamplePro = { name: string; photo: string; focus: string; price: string };

export type SampleJob = {
  name: string;
  photo: string;
  /** Which part of the photo to keep in view (CSS object-position). */
  focus: string;
  /** Where the problem is in the frame, in %: the price tag is pinned there. */
  pin: { x: number; y: number };
  price: string;
  tag: string;
  heading: string;
  explanation: string;
  urgency: string;
  service: string;
  duration: string;
  pros: [SamplePro, SamplePro];
};

const pat = { name: "Pat Rivera", photo: workbench, focus: "58% 20%" };
const sam = { name: "Sam Okafor", photo: electrician, focus: "8% 60%" };
const nina = { name: "Nina Lopez", photo: cleaner, focus: "50% 22%" };

export const SAMPLE_JOBS: SampleJob[] = [
  {
    name: "Dripping tap",
    photo: tap,
    focus: "22% 50%",
    pin: { x: 31, y: 60 },
    price: "$90 to $140",
    tag: "Worn washer",
    heading: "It’s probably a worn washer",
    explanation:
      "The tap drips from the spout even when it’s shut. That usually means the rubber washer inside has worn out. It’s a small job.",
    urgency: "This week",
    service: "Leak repair",
    duration: "About 1 hour",
    pros: [{ ...pat, price: "$110" }, { ...sam, price: "$125" }],
  },
  {
    name: "Exposed wiring",
    photo: wiring,
    focus: "60% 38%",
    pin: { x: 58, y: 30 },
    price: "$120 to $190",
    tag: "Open outlet box",
    heading: "Don’t touch it. This needs an electrician",
    explanation:
      "The outlet box is open and the wires are exposed. Switch it off at the breaker and keep kids and pets away until it’s closed up.",
    urgency: "Today",
    service: "Wiring repair",
    duration: "1 to 2 hours",
    pros: [{ ...sam, price: "$140" }, { ...pat, price: "$155" }],
  },
  {
    name: "Wasp nest",
    photo: wasps,
    focus: "50% 50%",
    pin: { x: 42, y: 34 },
    price: "$130 to $210",
    tag: "Active nest",
    heading: "That’s an active paper wasp nest",
    explanation:
      "There are wasps on it now, so don’t knock it down yourself. A pro can treat and remove it in one visit.",
    urgency: "In a few days",
    service: "Insect treatment",
    duration: "About 1 hour",
    pros: [{ ...nina, price: "$150" }, { ...pat, price: "$165" }],
  },
];
