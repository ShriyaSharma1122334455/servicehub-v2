import React, { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import homeowner from "../assets/landing/hero-homeowner.mp4";
import homeownerSmall from "../assets/landing/hero-homeowner-small.mp4";
import kitchen from "../assets/landing/hero-kitchen.mp4";
import cleaning from "../assets/landing/hero-cleaning.mp4";
import styles from "../pages/Home.module.css";

// Three short silent clips that fade into each other behind the headline.
//
// Video is the heaviest thing on the page, so:
//   phones            get one clip, in a smaller size
//   everyone else     gets clip 1 now, and each next clip only once the one
//                     before it is on screen
//   reduced motion    starts paused on the first frame
//   data saver        no video at all, just the plum background

const CLIP_MS = 6_500;

const matches = (query: string) => window.matchMedia(query).matches;
const wantsLessData = () =>
  Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData);

export const HeroVideo: React.FC = () => {
  // Decided once, when the page opens.
  const [clips] = useState<string[]>(() => {
    if (wantsLessData()) return [];
    return matches("(max-width: 900px)") ? [homeownerSmall] : [homeowner, kitchen, cleaning];
  });
  const [current, setCurrent] = useState(0);
  const [loadedUpTo, setLoadedUpTo] = useState(0);
  const [playing, setPlaying] = useState(() => !matches("(prefers-reduced-motion: reduce)"));
  const videos = useRef<(HTMLVideoElement | null)[]>([]);

  // Play the clip on screen. The one fading out keeps going for the length of
  // the fade, then stops, so only one clip is ever decoding.
  useEffect(() => {
    const all = videos.current;
    if (!playing) {
      all.forEach((v) => v?.pause());
      return;
    }
    // play() rejects if the browser blocks it (e.g. low-power mode): the first
    // frame stays up, which is fine.
    all[current]?.play().catch(() => {});
    const stopOthers = setTimeout(
      () => all.forEach((v, i) => i !== current && v?.pause()),
      1_100,
    );
    return () => clearTimeout(stopOthers);
  }, [current, playing]);

  useEffect(() => {
    if (!playing || clips.length < 2) return;
    const timer = setInterval(() => {
      const next = (current + 1) % clips.length;
      // Still downloading: stay on this clip and try again next time.
      if ((videos.current[next]?.readyState ?? 0) < HTMLMediaElement.HAVE_FUTURE_DATA) return;
      setCurrent(next);
    }, CLIP_MS);
    return () => clearInterval(timer);
  }, [clips.length, current, playing]);

  if (clips.length === 0) return null;

  return (
    <>
      {clips.map((src, i) => (
        <video
          key={src}
          ref={(el) => {
            videos.current[i] = el;
          }}
          className={i === current ? styles.on : undefined}
          src={i <= loadedUpTo ? src : undefined}
          preload="auto"
          muted
          loop
          playsInline
          aria-hidden="true"
          tabIndex={-1}
          onPlaying={() => setLoadedUpTo((n) => Math.max(n, i + 1))}
        />
      ))}
      <button
        type="button"
        className={styles.pause}
        onClick={() => setPlaying((p) => !p)}
        aria-label={playing ? "Pause video" : "Play video"}
      >
        {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
      </button>
    </>
  );
};
