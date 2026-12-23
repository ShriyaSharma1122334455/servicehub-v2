import React, { useCallback, useEffect, useRef, useState } from "react";
import { Bell } from "lucide-react";
import { API_BASE, authFetch } from "../lib/session";
import { useLiveEvents } from "../lib/liveEvents";

// The background worker writes notifications when bookings change and when a
// visit is coming up (backend/src/queue). The bell hears about new ones live,
// and also checks every 30 seconds in case the live connection is down.

type Notification = {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  booking_id: string | null;
  read_at: string | null;
  created_at: string;
};

const POLL_MS = 30_000;

const timeAgo = (iso: string, now = Date.now()) => {
  const minutes = Math.round((now - new Date(iso).getTime()) / 60_000);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (minutes < 1) return "just now";
  if (minutes < 60) return rtf.format(-minutes, "minute");
  if (minutes < 60 * 24) return rtf.format(-Math.round(minutes / 60), "hour");
  return rtf.format(-Math.round(minutes / (60 * 24)), "day");
};

interface Props {
  /** Where a click on a notification goes (the bookings page for this role). */
  onOpenBookings: () => void;
}

export const NotificationBell: React.FC<Props> = ({ onOpenBookings }) => {
  const [items, setItems] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await authFetch(`${API_BASE}/api/notifications`);
      if (!res.ok) return;
      const body = await res.json();
      setItems(body.data ?? []);
      setUnread(body.unread_count ?? 0);
    } catch {
      // Offline or the API is restarting: keep what we have, try next time.
    }
  }, []);

  // Live: reload as soon as the server says there's something new (and after
  // a reconnect, in case we missed it). The 30 s poll stays as a fallback.
  useLiveEvents((e) => {
    if (e.type === "notification" || e.type === "resync") void load();
  });

  useEffect(() => {
    const first = setTimeout(load, 0);   // right after mount, then every 30 s
    const timer = setInterval(load, POLL_MS);
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  // Close when clicking anywhere outside the panel.
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  const toggle = async () => {
    const opening = !open;
    setOpen(opening);
    // Opening the list counts as reading it. The unread dots stay visible
    // until the next refresh, so you can still see what was new.
    if (opening && unread > 0) {
      setUnread(0);
      await authFetch(`${API_BASE}/api/notifications/read`, { method: "POST" }).catch(() => {});
    }
  };

  return (
    <div className="relative" ref={panelRef}>
      <button
        onClick={toggle}
        className="relative p-2 hover:bg-slate-100 text-slate-600 rounded-full transition-colors"
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        aria-expanded={open}
      >
        <Bell size={18} />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed inset-x-4 top-20 sm:absolute sm:inset-x-auto sm:top-auto sm:right-0 sm:mt-3 sm:w-80 max-h-[26rem] overflow-y-auto bg-white rounded-2xl shadow-xl border border-slate-100 z-50">
          <div className="px-4 py-3 border-b border-slate-100 text-sm font-bold text-slate-900">
            Notifications
          </div>
          {items.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-slate-500">
              Nothing yet. Updates about your bookings will show up here.
            </p>
          ) : (
            <ul>
              {items.map((n) => (
                <li key={n.id}>
                  <button
                    onClick={() => { setOpen(false); onOpenBookings(); }}
                    className="w-full text-left px-4 py-3 hover:bg-slate-50 flex gap-3 border-b border-slate-50"
                  >
                    <span
                      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read_at ? "bg-transparent" : "bg-teal-500"}`}
                      aria-hidden
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-slate-900">{n.title}</span>
                      {n.body && <span className="block text-xs text-slate-600 mt-0.5">{n.body}</span>}
                      <span className="block text-[11px] text-slate-400 mt-1">{timeAgo(n.created_at)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
