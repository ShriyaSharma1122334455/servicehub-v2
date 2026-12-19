import { z } from 'zod';
import { query, withTransaction } from '../config/database.js';
import { runAssistant } from '../chat/assistant.js';
import { isLlmConfigured, LlmError } from '../services/llmService.js';
import { checkComplaint, fileComplaint } from '../services/complaints.js';

// ── POST /api/chatbot/message ─────────────────────────────────────────────
// Body: { messages: [{ role: 'user' | 'assistant', text }] }, last one from
// the user. The browser keeps the conversation and sends it each time (the
// server stores nothing). The history is only text: tools run again as
// needed, always as the signed-in user, so a doctored history gains nothing.
const messagesSchema = z.object({
  messages: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    text: z.string().trim().min(1).max(1000),
  })).min(1).max(30)
    // ?. because zod still runs this when the list is empty (min(1) failed)
    .refine((m) => m.at(-1)?.role === 'user', 'The last message must be from the user'),
});

// Only the most recent turns go to the model: enough context, bounded cost.
const HISTORY_SENT = 12;

export const postChatbotMessage = async (req, res) => {
  const parsed = messagesSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: parsed.error.issues[0]?.message ?? 'Invalid input' });
  }
  if (!isLlmConfigured()) {
    return res.status(503).json({ success: false, error: 'The assistant is not available right now.' });
  }

  try {
    const { rows } = await query('SELECT full_name FROM users WHERE id = $1', [req.user.id]);
    const user = { id: req.user.id, role: req.user.role, name: rows[0]?.full_name?.split(' ')[0] };
    const result = await runAssistant(user, parsed.data.messages.slice(-HISTORY_SENT));
    return res.json({ success: true, data: result });
  } catch (err) {
    if (err instanceof LlmError) {
      console.error('assistant model error:', err.message);
      return res.status(err.retryable ? 503 : 502).json({
        success: false,
        error: err.retryable
          ? 'The assistant is busy right now. Please try again in a minute.'
          : 'The assistant could not answer that. Please try again.',
      });
    }
    console.error('postChatbotMessage error:', err);
    return res.status(500).json({ success: false, error: 'Something went wrong. Please try again.' });
  }
};

// ── POST /api/complaints ──────────────────────────────────────────────────
// Body: { booking_id, category, subject, description } — the draft the
// assistant prepared, sent when the customer presses "File complaint". It is
// checked again here: the browser could send anything.
export const createComplaint = async (req, res) => {
  try {
    const result = await withTransaction(async (client) => {
      const checked = await checkComplaint(client, req.user.id, req.body ?? {});
      if (!checked.ok) return { error: checked.error };
      return { complaint: await fileComplaint(client, req.user.id, checked.draft) };
    }, { actorId: req.user.id });

    if (result.error) return res.status(400).json({ success: false, error: result.error });
    return res.status(201).json({ success: true, data: result.complaint });
  } catch (err) {
    console.error('createComplaint error:', err);
    return res.status(500).json({ success: false, error: 'Failed to file the complaint' });
  }
};
