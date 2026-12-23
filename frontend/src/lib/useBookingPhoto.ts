import { useEffect, useState } from "react";
import { API_BASE, authFetch } from "./session";

/**
 * The customer's photo of a booking, as a URL for <img>. It needs the login
 * token, which an <img src> can't send: fetch it and show it from memory.
 */
export function useBookingPhoto(bookingId: string, hasPhoto = true): string | null {
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!hasPhoto) return;
    let url: string | null = null;
    let cancelled = false;
    authFetch(`${API_BASE}/api/bookings/${bookingId}/photo`)
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob || cancelled) return;
        url = URL.createObjectURL(blob);
        setPhotoUrl(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);   // free the memory
    };
  }, [bookingId, hasPhoto]);

  return photoUrl;
}
