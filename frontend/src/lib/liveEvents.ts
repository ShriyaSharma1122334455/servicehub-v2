import { useEffect, useRef } from "react";
import { API_BASE, authFetch, getAccessToken, onSessionChange } from "./session";

// ── Live updates ────────────────────────────────────────────────────────────
// One Server-Sent Events stream per tab (GET /api/events), shared by every
// component that wants live updates. The server sends small messages
// ("booking X changed", "you have a notification"); components then reload
// what they show through the normal API.
//
// Read with fetch() rather than the built-in EventSource, because EventSource
// can't send the Authorization header.
//
// Events sent while we were disconnected are lost, so after a reconnect every
// listener gets { type: "resync" } and should reload.

export type LiveEvent =
  | { type: "booking"; booking_id: string; status?: string }
  | { type: "notification" }
  | { type: "resync" };

type Listener = (event: LiveEvent) => void;

const listeners = new Set<Listener>();
let controller: AbortController | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let connectedBefore = false;
let failures = 0;

const emit = (event: LiveEvent) => listeners.forEach((l) => l(event));

function scheduleReconnect(delayMs: number) {
  if (retryTimer || listeners.size === 0) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void connect();
  }, delayMs);
}

/** Parse one SSE block ("event: x\ndata: {...}") and pass it on. */
function handleBlock(block: string) {
  let type = "message";
  let data = "";
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) type = line.slice(6).trim();
    else if (line.startsWith("data:")) data += line.slice(5).trim();
    // ": ping" heartbeats and "retry:" lines need nothing from us
  }
  if (type === "ready") {
    failures = 0;
    if (connectedBefore) emit({ type: "resync" });
    connectedBefore = true;
    return;
  }
  if (!data) return;
  try {
    emit(JSON.parse(data) as LiveEvent);
  } catch {
    /* not ours */
  }
}

async function connect() {
  if (controller || listeners.size === 0) return;
  // Page opened before the session was restored: check again shortly
  // (no request is made until there's a token).
  if (!getAccessToken()) return scheduleReconnect(3_000);
  const ctrl = new AbortController();
  controller = ctrl;
  try {
    const res = await authFetch(`${API_BASE}/api/events`, {
      headers: { Accept: "text/event-stream" },
      signal: ctrl.signal,
    });
    if (res.status === 401 || res.status === 403) return; // signed out: wait for login
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value.replace(/\r\n/g, "\n");
      let end;
      while ((end = buffer.indexOf("\n\n")) !== -1) {
        handleBlock(buffer.slice(0, end));
        buffer = buffer.slice(end + 2);
      }
    }
    // The server closed the stream (deploy, restart): come back soon.
    if (controller === ctrl) {
      controller = null;
      scheduleReconnect(2_000);
    }
  } catch {
    if (ctrl.signal.aborted) return; // we closed it on purpose
    // Back off: 2 s, 4 s, 8 s … up to a minute.
    failures += 1;
    scheduleReconnect(Math.min(2_000 * 2 ** (failures - 1), 60_000));
  } finally {
    if (controller === ctrl) controller = null;
  }
}

function disconnect() {
  controller?.abort();
  controller = null;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
}

// Logged out (or the session expired): close the stream. Pages that need it
// after the next login subscribe again when they mount.
onSessionChange((loggedIn) => {
  if (loggedIn) return;
  disconnect();
  connectedBefore = false;
});

/** Listen for live events. The stream opens with the first listener. */
export function subscribeLive(listener: Listener): () => void {
  listeners.add(listener);
  void connect();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) disconnect();
  };
}

/** React hook: call `handler` for each live event while mounted. */
export function useLiveEvents(handler: Listener) {
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => subscribeLive((e) => ref.current(e)), []);
}
