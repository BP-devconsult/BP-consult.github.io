// An agent's chat as the room holds it: messages by id for each session, text as it is written, older pages.
// No import here, so this file can be unit-tested with plain Node.

export const FRESH_CHAT = 'A fresh chat starts here. The agent does not remember what came before.';

const isId = (id) => Number.isInteger(id) && id >= 0;
const AUTHORS = { you: 'You', notice: 'Room' };

/**
 * @returns {{
 *   delta(sessionId: string, messageId: number, text: string): boolean,
 *   message(sessionId: string, message: object): boolean,
 *   history(sessionId: string, messages: object[], more: boolean): boolean,
 *   nextPage(sessionIds: string[]): {sessionId: string, before: number | null} | null,
 *   pageFailed(sessionId: string): void,
 *   relinked(): void,
 *   hasMore(sessionIds: string[]): boolean,
 *   rows(sessionIds: string[], agentName: string): object[],
 *   forget(sessionId: string): void,
 *   clear(): void,
 *   onChange(fn: (sessionId: string) => void): () => void,
 * }}
 */
export function createChatStore() {
  const sessions = new Map(); // sessionId -> { messages: Map<id, message>, more, awaited, owed }
  const listeners = new Set();
  const told = (sessionId) => { for (const fn of [...listeners]) fn(sessionId); };
  const known = (sessionId) => sessions.get(sessionId) ?? null;
  const open = (sessionId) => {
    let s = sessions.get(sessionId);
    if (!s) sessions.set(sessionId, s = { messages: new Map(), more: true, awaited: false, owed: false });
    return s;
  };

  return {
    /** Adds a piece to the message being written; a message that is whole already takes none. */
    delta(sessionId, messageId, text) {
      if (!isId(messageId)) return false;
      const s = open(sessionId);
      let m = s.messages.get(messageId);
      if (m && !m.writing) return false;
      if (!m) s.messages.set(messageId, m = { id: messageId, role: 'agent', text: '', requestId: null, writing: true });
      m.text += String(text);
      told(sessionId);
      return true;
    },

    /** Puts a whole message in place of what is held under its id. */
    message(sessionId, message) {
      if (!message || !isId(message.id)) return false;
      const s = open(sessionId);
      const old = s.messages.get(message.id);
      const requestId = message.requestId ?? null;
      if (old && !old.writing && old.role === message.role && old.text === message.text && old.at === message.at && old.requestId === requestId) return false;
      s.messages.set(message.id, { id: message.id, role: message.role, text: message.text, at: message.at, requestId, writing: false });
      told(sessionId);
      return true;
    },

    /** Takes a page: a whole message already held stays as it is; one still being written is replaced by the page's. */
    history(sessionId, messages, more) {
      const s = open(sessionId);
      let changed = false;
      for (const m of messages) {
        if (!isId(m?.id) || (s.messages.has(m.id) && !s.messages.get(m.id).writing)) continue;
        s.messages.set(m.id, { id: m.id, role: m.role, text: m.text, at: m.at, requestId: m.requestId ?? null, writing: false });
        changed = true;
      }
      s.awaited = false;
      if (s.more !== !!more) { s.more = !!more; changed = true; }
      if (changed) told(sessionId);
      return changed;
    },

    /**
     * What to ask next with `chat_more`: after `relinked`, the newest page of the newest session of the list, once; else the
     * newest session that has more and is not awaited yet (then it is awaited).
     */
    nextPage(sessionIds) {
      const newest = sessionIds.length ? known(sessionIds[sessionIds.length - 1]) : null;
      if (newest && newest.owed) {
        for (const id of sessionIds) { const s = known(id); if (s) s.owed = false; }
        newest.awaited = true;
        return { sessionId: sessionIds[sessionIds.length - 1], before: null };
      }
      for (let i = sessionIds.length - 1; i >= 0; i--) {
        const s = open(sessionIds[i]);
        if (!s.more || s.awaited) continue;
        s.awaited = true;
        const ids = [...s.messages.keys()];
        return { sessionId: sessionIds[i], before: ids.length ? Math.min(...ids) : null };
      }
      return null;
    },

    /** The ask was refused or never answered: it can be made again. */
    pageFailed(sessionId) {
      const s = known(sessionId);
      if (s) s.awaited = false;
    },

    /**
     * The link came back to the same room: what was being written is dropped (its whole form may never come), and every
     * session held owes its newest page again, so what was sent while the link was down is asked for. Tells no change.
     */
    relinked() {
      for (const s of sessions.values()) {
        for (const [id, m] of s.messages) if (m.writing) s.messages.delete(id);
        s.owed = true;
      }
    },

    hasMore(sessionIds) {
      return sessionIds.some((id) => (known(id)?.more ?? true));
    },

    /** The one chat of an agent: its sessions oldest first, a fresh-chat row between a session and the next. */
    rows(sessionIds, agentName) {
      const out = [];
      let shown = false;
      for (const sessionId of sessionIds) {
        const s = known(sessionId);
        if (!s || s.messages.size === 0) continue;
        if (shown) out.push({ sessionId, id: null, author: 'Room', text: FRESH_CHAT, writing: false, requestId: null });
        shown = true;
        for (const id of [...s.messages.keys()].sort((a, b) => a - b)) {
          const m = s.messages.get(id);
          out.push({ sessionId, id, author: AUTHORS[m.role] ?? agentName, text: m.text, writing: m.writing, requestId: m.requestId });
        }
      }
      return out;
    },

    forget(sessionId) { sessions.delete(sessionId); },
    clear() { sessions.clear(); },

    /** Calls `fn(sessionId)` after each change. Returns a function that stops it. */
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
