import { useState, useEffect, useRef } from "react";
import { MessageCircle, X, Send, Loader2, AlertTriangle, CheckCircle2, Sparkles } from "lucide-react";
import type { User, Provider } from "../../types";
import { API_BASE, authFetch } from "../lib/session";
import { keyFor, type KeyMemo } from "../lib/idempotency";

// The ServiceHub assistant (bottom-right bubble), for signed-in users.
//
// The browser keeps the conversation (in sessionStorage, so it survives a
// reload but not closing the tab) and sends it with each message; the server
// stores nothing. When the assistant drafts a complaint, a card asks the
// customer to confirm, and only that button files it (POST /api/complaints).

type Draft = {
  booking_id: string;
  category: string;
  subject: string;
  description: string;
  booking_label: string;
};

type Msg =
  | { kind: "text"; role: "user" | "assistant"; text: string }
  | { kind: "draft"; draft: Draft; state: "open" | "filing" | "filed" | "cancelled"; reference?: string; error?: string };

const CATEGORY_LABEL: Record<string, string> = {
  no_show: "Provider didn't show up",
  late: "Provider was very late",
  quality: "Poor quality of work",
  damage: "Damage to my home",
  billing: "Price or billing problem",
  safety: "Safety or conduct concern",
  other: "Something else",
};

const SUGGESTIONS = {
  customer: ["When is my next booking?", "Report a problem with a booking", "How much is a deep clean?"],
  provider: ["What jobs do I have coming up?", "Do I have pending requests?", "How do job estimates work?"],
};

interface ChatbotProps {
  user: User | Provider | null;
}

export const Chatbot: React.FC<ChatbotProps> = ({ user }) => {
  const isProvider = String(user?.role ?? "").toLowerCase() === "provider";
  const storageKey = user ? `servicehub-chat:${user.id}` : "";

  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  // Pressing "File complaint" again after a network error files it once.
  const complaintKey = useRef<KeyMemo>(null);

  // Load this user's conversation (a different user starts fresh).
  useEffect(() => {
    if (!storageKey) return;
    try {
      setMessages(JSON.parse(sessionStorage.getItem(storageKey) ?? "[]") as Msg[]);
    } catch {
      setMessages([]);
    }
  }, [storageKey]);

  useEffect(() => {
    if (storageKey) sessionStorage.setItem(storageKey, JSON.stringify(messages.slice(-40)));
  }, [messages, storageKey]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, thinking, open]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  if (!user) return null;

  // What the server sees: the text turns only.
  const history = (list: Msg[]) =>
    list.flatMap((m) => (m.kind === "text" ? [{ role: m.role, text: m.text }] : []));

  async function send(text: string) {
    const clean = text.trim();
    if (!clean || thinking) return;
    const next: Msg[] = [...messages, { kind: "text", role: "user", text: clean.slice(0, 1000) }];
    setMessages(next);
    setInput("");
    setError(null);
    setThinking(true);
    try {
      const res = await authFetch(`${API_BASE}/api/chatbot/message`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history(next).slice(-30) }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || "The assistant couldn't answer. Please try again.");
        return;
      }
      const { reply, draft } = json.data as { reply: string; draft: Draft | null };
      setMessages((m) => [
        ...m,
        { kind: "text", role: "assistant", text: reply },
        ...(draft ? [{ kind: "draft", draft, state: "open" } as Msg] : []),
      ]);
    } catch {
      setError("Network error. Check your connection and try again.");
    } finally {
      setThinking(false);
    }
  }

  function updateDraft(index: number, patch: Partial<Extract<Msg, { kind: "draft" }>>) {
    setMessages((list) => list.map((m, i) => (i === index && m.kind === "draft" ? { ...m, ...patch } : m)));
  }

  async function fileDraft(index: number, draft: Draft) {
    updateDraft(index, { state: "filing", error: undefined });
    try {
      const payload = JSON.stringify({
        booking_id: draft.booking_id,
        category: draft.category,
        subject: draft.subject,
        description: draft.description,
      });
      const res = await authFetch(`${API_BASE}/api/complaints`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": keyFor(complaintKey, payload) },
        body: payload,
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        updateDraft(index, { state: "open", error: json.error || "Couldn't file it. Please try again." });
        return;
      }
      const reference = json.data.reference as string;
      updateDraft(index, { state: "filed", reference });
      // Added to the conversation, so the assistant knows it was filed.
      setMessages((m) => [
        ...m,
        {
          kind: "text",
          role: "assistant",
          text: `Your complaint is filed. Your reference is ${reference}. The ServiceHub team will follow up, and you can ask me about its status any time.`,
        },
      ]);
    } catch {
      updateDraft(index, { state: "open", error: "Network error. Please try again." });
    }
  }

  const suggestions = isProvider ? SUGGESTIONS.provider : SUGGESTIONS.customer;
  const firstName = user.name?.split(" ")[0];

  return (
    <>
      {/* Bubble */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={open ? "Close the assistant" : "Open the ServiceHub assistant"}
        aria-expanded={open}
        className="fixed bottom-5 right-5 z-50 h-14 w-14 rounded-full bg-teal-600 text-white shadow-lg shadow-teal-600/30 flex items-center justify-center hover:bg-teal-700 active:scale-95 transition"
      >
        {open ? <X size={22} /> : <MessageCircle size={24} />}
      </button>

      {open && (
        <section
          role="dialog"
          aria-label="ServiceHub assistant"
          className="fixed bottom-24 right-5 z-50 w-[calc(100vw-2.5rem)] max-w-sm h-[min(560px,calc(100vh-8rem))] bg-white rounded-3xl shadow-2xl border border-slate-100 flex flex-col overflow-hidden"
        >
          {/* Header */}
          <header className="flex items-center gap-3 px-5 py-4 bg-slate-900 text-white">
            <div className="h-9 w-9 rounded-full bg-teal-500/20 flex items-center justify-center">
              <Sparkles size={18} className="text-teal-300" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-bold text-sm">ServiceHub assistant</p>
              <p className="text-xs text-slate-400">
                {isProvider ? "Your jobs and how ServiceHub works" : "Bookings, prices and reporting problems"}
              </p>
            </div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="p-1.5 rounded-full hover:bg-white/10">
              <X size={18} />
            </button>
          </header>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 bg-slate-50" aria-live="polite">
            <div className="max-w-[85%] rounded-2xl rounded-tl-md bg-white border border-slate-100 px-3.5 py-2.5 text-sm text-slate-700">
              Hi{firstName ? ` ${firstName}` : ""}! I can look up your bookings
              {isProvider ? " and answer questions about ServiceHub." : ", check prices, and help you report a problem with a booking."}
            </div>

            {messages.length === 0 && (
              <div className="flex flex-wrap gap-2">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => send(s)}
                    className="px-3 py-1.5 rounded-full text-xs font-semibold bg-white border border-teal-200 text-teal-700 hover:bg-teal-50"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}

            {messages.map((m, i) =>
              m.kind === "text" ? (
                <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-sm ${
                      m.role === "user"
                        ? "bg-teal-600 text-white rounded-tr-md"
                        : "bg-white border border-slate-100 text-slate-700 rounded-tl-md"
                    }`}
                  >
                    {m.text}
                  </div>
                </div>
              ) : (
                <DraftCard
                  key={i}
                  msg={m}
                  onFile={() => fileDraft(i, m.draft)}
                  onCancel={() => updateDraft(i, { state: "cancelled" })}
                />
              ),
            )}

            {thinking && (
              <div className="flex items-center gap-2 text-xs text-slate-400 px-1">
                <Loader2 size={14} className="animate-spin" /> Thinking…
              </div>
            )}
            {error && (
              <div role="alert" className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-100 rounded-xl px-3 py-2">
                <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {error}
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Input */}
          <form
            onSubmit={(e) => { e.preventDefault(); send(input); }}
            className="flex items-end gap-2 px-3 py-3 border-t border-slate-100 bg-white"
          >
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              maxLength={1000}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(input); }
              }}
              placeholder="Ask about a booking, a price…"
              aria-label="Message"
              className="flex-1 resize-none max-h-28 px-3.5 py-2.5 rounded-2xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-400"
            />
            <button
              type="submit"
              disabled={!input.trim() || thinking}
              aria-label="Send"
              className="h-10 w-10 shrink-0 rounded-full bg-teal-600 text-white flex items-center justify-center disabled:opacity-40 hover:bg-teal-700"
            >
              <Send size={16} />
            </button>
          </form>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => { setMessages([]); setError(null); }}
              className="text-[11px] text-slate-400 hover:text-slate-600 pb-2"
            >
              Start a new conversation
            </button>
          )}
        </section>
      )}
    </>
  );
};

// ─── A drafted complaint, waiting for the customer's OK ──────────────────────

const DraftCard: React.FC<{
  msg: Extract<Msg, { kind: "draft" }>;
  onFile: () => void;
  onCancel: () => void;
}> = ({ msg, onFile, onCancel }) => {
  const { draft, state } = msg;
  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 text-sm space-y-2">
      <p className="text-[11px] font-bold uppercase tracking-wide text-amber-700">Complaint (not filed yet)</p>
      <dl className="space-y-1 text-xs">
        <div><dt className="inline text-slate-500">Booking: </dt><dd className="inline font-semibold text-slate-800">{draft.booking_label}</dd></div>
        <div><dt className="inline text-slate-500">Problem: </dt><dd className="inline font-semibold text-slate-800">{CATEGORY_LABEL[draft.category] ?? draft.category}</dd></div>
        <div><dt className="inline text-slate-500">Subject: </dt><dd className="inline text-slate-800">{draft.subject}</dd></div>
      </dl>
      <p className="text-xs text-slate-700 bg-white/70 rounded-lg px-2.5 py-2">{draft.description}</p>

      {state === "filed" ? (
        <p className="flex items-center gap-1.5 text-xs font-bold text-emerald-700">
          <CheckCircle2 size={14} /> Filed · {msg.reference}
        </p>
      ) : state === "cancelled" ? (
        <p className="text-xs text-slate-500">Not filed.</p>
      ) : (
        <>
          {msg.error && <p role="alert" className="text-xs text-red-600">{msg.error}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onFile}
              disabled={state === "filing"}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 disabled:opacity-60"
            >
              {state === "filing" && <Loader2 size={12} className="animate-spin" />}
              File complaint
            </button>
            <button
              type="button"
              onClick={onCancel}
              disabled={state === "filing"}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-white"
            >
              Cancel
            </button>
          </div>
        </>
      )}
    </div>
  );
};
