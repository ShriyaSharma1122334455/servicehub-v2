import { useRef, useState } from "react";
import { Camera } from "lucide-react";
import { photoProblem } from "../lib/pendingPhoto";
import styles from "../pages/Screens.module.css";

interface SnapCardProps {
  title: string;
  text: string;
  onPhoto: (file: File) => void;
  /** Fills the space it's in and shows a bigger title. */
  large?: boolean;
}

/** Yellow viewfinder card: opens the camera or photo library, or takes a dropped photo. */
export const SnapCard = ({ title, text, onPhoto, large }: SnapCardProps) => {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  const choose = (file: File | undefined) => {
    if (!file) return;
    const problem = photoProblem(file);
    setError(problem);
    if (!problem) onPhoto(file);
  };

  return (
    <>
      <button
        type="button"
        className={`${styles.snap} ${large ? styles.snapLarge : ""}`}
        onClick={() => input.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          choose(e.dataTransfer.files[0]);
        }}
      >
        <span className={styles.finder} aria-hidden="true" />
        <span className={styles.shutter} aria-hidden="true"><Camera size={30} /></span>
        <b>{title}</b>
        <span role={error ? "alert" : undefined}>{error ?? text}</span>
      </button>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png"
        hidden
        aria-label={title}
        onChange={(e) => {
          choose(e.target.files?.[0]);
          e.target.value = "";   // so picking the same photo again still counts
        }}
      />
    </>
  );
};
