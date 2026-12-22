import cleaner from "../assets/landing/cleaner.jpg";
import cleaners from "../assets/landing/cleaners.jpg";
import electrician from "../assets/landing/electrician.jpg";
import sink from "../assets/landing/sink.jpg";
import tap from "../assets/landing/tap.jpg";
import wasps from "../assets/landing/wasps.jpg";
import wiring from "../assets/landing/wiring.jpg";

// A picture for each type of work. A service without its own photo shows its
// category's. `focus` is the part to keep in view when the photo is cropped.
export type ServicePhoto = { src: string; focus: string };

const BY_SERVICE: Record<string, ServicePhoto> = {
  "leak-repair": { src: tap, focus: "50% 50%" },
  "drain-cleaning": { src: sink, focus: "50% 50%" },
  "outlet-installation": { src: electrician, focus: "10% 50%" },
  "wiring-repair": { src: wiring, focus: "50% 40%" },
  "standard-cleaning": { src: cleaners, focus: "60% 50%" },
  "deep-cleaning": { src: cleaner, focus: "50% 30%" },
  "insect-treatment": { src: wasps, focus: "50% 50%" },
};

const BY_CATEGORY: Record<string, ServicePhoto> = {
  plumbing: BY_SERVICE["drain-cleaning"],
  electrical: BY_SERVICE["outlet-installation"],
  cleaning: BY_SERVICE["standard-cleaning"],
  "pest-control": BY_SERVICE["insect-treatment"],
};

export const servicePhoto = (serviceSlug: string, categorySlug: string): ServicePhoto =>
  BY_SERVICE[serviceSlug] ?? BY_CATEGORY[categorySlug] ?? BY_CATEGORY.plumbing;
