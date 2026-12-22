import { Camera } from "lucide-react";

// Floating shortcut to the photo check, just above the chat button. It sits
// one layer lower (z-40), so the open chat window covers it.
export const PhotoCheckButton = ({ onClick }: { onClick: () => void }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label="Check a photo and get a price"
    className="group fixed bottom-24 right-5 z-40 h-14 w-14 rounded-full bg-butter text-plum shadow-lg shadow-plum/20 flex items-center justify-center hover:brightness-95 active:scale-95 transition"
  >
    <Camera size={24} aria-hidden />
    <span
      aria-hidden
      className="pointer-events-none absolute right-full mr-3 whitespace-nowrap rounded-full bg-plum px-3 py-1.5 text-sm font-semibold text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
    >
      Photo to price
    </span>
  </button>
);
