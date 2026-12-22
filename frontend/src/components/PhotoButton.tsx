import React, { useRef, useState } from "react";
import { Camera } from "lucide-react";
import { photoProblem } from "../lib/pendingPhoto";
import styles from "../pages/Home.module.css";

// The big camera button on the landing page. Phones offer the camera or the
// photo library; on a computer a photo can also be dropped onto it.

export const PhotoButton: React.FC<{ onPhoto: (file: File) => void }> = ({ onPhoto }) => {
  const input = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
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
        className={`${styles.snap} ${dropping ? styles.dropping : ""}`}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDropping(true);
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDropping(false);
          choose(e.dataTransfer.files[0]);
        }}
      >
        <span className={styles.finder} aria-hidden="true" />
        <span className={styles.shutter} aria-hidden="true">
          <Camera size={34} />
        </span>
        <span className={styles.snapText}>
          <b>{dropping ? "Drop it here" : "Show us what’s broken"}</b>
          <span role={error ? "alert" : undefined}>{error ?? "Snap a photo, get a price"}</span>
        </span>
        <span className={styles.ticket} aria-hidden="true">
          <i>$?</i>
          <i>$90 to $140</i>
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png"
        hidden
        aria-label="Photo of what’s broken"
        onChange={(e) => {
          choose(e.target.files?.[0]);
          e.target.value = ""; // so picking the same photo again still counts
        }}
      />
    </>
  );
};
