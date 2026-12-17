// The rules of an agent's chat window: where things sit on its canvas, what it shows, what it sends and whom it asks for older
// pages. It draws nothing and imports no SDK; a thin system draws what it says.
import { plainText } from '../plain-text.js';

/** The words of a chat window. */
export const CHAT_WORDS = Object.freeze({
  invite: 'Pull the trigger here to type.',
  noChatTitle: 'Not sent',
  noChatBody: 'This agent has no chat in this room yet. Wait a moment, then try again.',
  notSentTitle: 'Not sent',
  notSentBody: (text) => 'You typed: ' + text + '\n\nThe bridge is not connected, so it was not sent. To connect, pair on the page outside VR.',
});

/** The characters of typed text the message line shows. */
export const INPUT_ROOM = 40;

const WIDTH = 1024;
const PAD = 24;
const ROW = 46;
const FONT = 30;
/** The speaker's name: a small line at the top of the first row of a message, the words under it. */
export const NAME_FONT = 16;
const INPUT_HEIGHT = 80;
/** A window of this width (meters) is WIDTH pixels wide; a wider one gets more pixels, never bigger letters. */
export const DEFAULT_WIDTH_M = 0.6;
const PX_PER_M = WIDTH / DEFAULT_WIDTH_M;
const MAX_CANVAS_W = 3072;

/**
 * Where things are on a chat window's canvas, in canvas pixels. It depends only on the window's shape and the text size: a
 * bigger window has a bigger canvas with the same letters, so it shows more lines and longer lines.
 * @param {[number, number]} size the window's width and height in meters
 * @param {number} [textSize] 1 = the usual letters; the text-size control moves it
 */
export function chatLayout(size, textSize = 1) {
  const w = Math.max(512, Math.min(MAX_CANVAS_W, Math.round(size[0] * PX_PER_M)));
  const h = Math.max(256, Math.round((w * size[1]) / size[0]));
  const fontPx = Math.round(FONT * textSize);
  const rowPx = Math.round(ROW * textSize);
  const logTop = 96;
  const logBottom = h - PAD - INPUT_HEIGHT - 16;
  // The two scroll buttons stand one over the other at the top of the log's right edge (a card or a trouble notice grows from
  // the bottom), a row high each, or less when the log is lower than two rows; the text ends a gap left of them.
  const arrowW = 72;
  const arrowGap = 8;
  const arrowH = Math.max(1, Math.min(Math.max(rowPx, 56), Math.floor((logBottom - logTop - arrowGap) / 2)));
  const arrowX = w - PAD - arrowW;
  return {
    w, h, pad: PAD, fontPx, rowPx, authorW: arrowX - 16 - PAD, textX: PAD, textW: arrowX - 16 - PAD,
    tools: { x: PAD, y: 20, w: w - 2 * PAD, h: 60 },
    logTop, logBottom,
    rows: Math.max(1, Math.floor((logBottom - logTop) / rowPx)),
    regions: [
      { name: 'input', x: PAD, y: h - PAD - INPUT_HEIGHT, w: w - 2 * PAD, h: INPUT_HEIGHT },
      { name: 'scroll:up', x: arrowX, y: logTop, w: arrowW, h: arrowH },
      { name: 'scroll:down', x: arrowX, y: logTop + arrowH + arrowGap, w: arrowW, h: arrowH },
    ],
  };
}

/**
 * How many rows a press on a scroll button moves the log: one row fewer than the window shows, so the row at the edge stays in view; at least 1.
 * @param {number} shown the rows the log shows now
 */
export function scrollStep(shown) {
  return Math.max(1, Math.floor(shown) - 1);
}

/**
 * The name of the first region that holds a point of the window (three.js uv: v = 0 at the bottom), else 'log'.
 * @param {ReturnType<typeof chatLayout>} layout
 * @param {number} u
 * @param {number} v
 */
export function regionAt(layout, u, v) {
  const x = u * layout.w;
  const y = (1 - v) * layout.h;
  for (const r of layout.regions) {
    if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return r.name;
  }
  return 'log';
}

/**
 * @param {{store: object, roster: object, send: (m: object) => boolean, ask: (m: object) => Promise<any>, makeLog: (id: string) => object,
 *   notice: (title: string, body: string) => void, picked: (agentId: string) => void, drawInput: (id: string) => void,
 *   title: (id: string, name: string) => void}} env
 */
export function createChatWindows(env) {
  const { store, roster, send, ask, makeLog, notice, picked, drawInput, title } = env;
  const windows = new Map(); // placement id -> { agentId, rows, log, input, asked }
  let roomBefore = null;
  let target = null;

  const nameOf = (agentId) => roster.agentRecord(agentId)?.name ?? 'Agent';
  const refresh = (id) => {
    const w = windows.get(id);
    if (!w) return;
    const rows = store.rows(roster.sessionsOf(w.agentId), nameOf(w.agentId));
    w.log.replace(rows.map((row) => ({ author: row.author, text: plainText(row.text) })));
  };
  const eachOf = (agentId, fn) => { for (const [id, w] of windows) if (agentId === null || w.agentId === agentId) fn(id, w); };

  store.onChange((sessionId) => {
    const agentId = roster.agentOf(sessionId);
    if (agentId !== null) eachOf(agentId, refresh);
  });
  roster.onChange((kind, agentId) => {
    if (kind === 'room') {
      // Another room: what was held is dropped. The same room again (a lost link or a restarted bridge came back): what was
      // being written is dropped and each window asks its newest page again, so nothing sent meanwhile is missing.
      if (roster.roomId !== roomBefore) store.clear();
      else store.relinked();
      roomBefore = roster.roomId;
      eachOf(null, (id, w) => {
        w.asked = false;
        refresh(id);
      });
      eachOf(null, (id, w) => { if (!w.asked) chats.older(id); });
      return;
    }
    eachOf(agentId, (id, w) => {
      refresh(id);
      if (kind === 'agent') title(id, nameOf(agentId));
      if (!w.asked) chats.older(id);
    });
  });

  const chats = {
    /** Opens the window of an agent: its log is filled, titled, and its newest page asked for (a window that cannot ask yet asks when the roster learns its agent's sessions). */
    /** The window was resized: it shows `rows` rows now. */
    resized(placementId, rows) {
      const w = windows.get(placementId);
      if (w) w.rows = rows;
    },

    open(placementId, agentId, rows) {
      if (windows.has(placementId)) return;
      windows.set(placementId, { agentId, rows, log: makeLog(placementId), input: null, asked: false });
      refresh(placementId);
      if (roster.agentRecord(agentId)) title(placementId, nameOf(agentId));
      chats.older(placementId);
    },

    close(placementId) {
      windows.delete(placementId);
      if (target === placementId) target = null;
    },

    ids() { return [...windows.keys()]; },
    log(placementId) { return windows.get(placementId)?.log ?? null; },
    agentOf(placementId) { return windows.get(placementId)?.agentId ?? null; },

    /** Asks for the next older page of the window's agent; true when a page came, false when none did or the room changed meanwhile. */
    async older(placementId) {
      const w = windows.get(placementId);
      if (!w) return false;
      const page = store.nextPage(roster.sessionsOf(w.agentId));
      if (!page) return false;
      w.asked = true;
      const answer = await ask({ type: 'chat_more', sessionId: page.sessionId, before: page.before });
      if (roster.agentOf(page.sessionId) === null) return false;
      if (answer.ok) {
        store.history(page.sessionId, answer.message.messages, answer.message.more);
        return true;
      }
      store.pageFailed(page.sessionId);
      return false;
    },

    /** Moves the log by a part of a row; asks for older messages when the oldest row is in view. Returns the offset. */
    scroll(placementId, delta) {
      const w = windows.get(placementId);
      if (!w) return 0;
      w.log.glide(delta, w.rows);
      if (w.log.offset >= w.log.entries.length - w.rows && store.hasMore(roster.sessionsOf(w.agentId))) chats.older(placementId);
      return w.log.offset;
    },

    /** The person picked the window: the bridge and the orb are told. */
    pick(placementId) {
      const w = windows.get(placementId);
      if (!w) return false;
      send({ type: 'focus', placementId });
      picked(w.agentId);
      return true;
    },

    get target() { return target; },

    /** Makes a window the typing target (null for none); false, and no target, for an unknown id. */
    select(placementId) {
      if (placementId === null) { target = null; return true; }
      if (!windows.has(placementId)) { target = null; return false; }
      target = placementId;
      return true;
    },

    /** What the keyboard recipe tells while the person types. */
    typing(text, active) {
      const w = target && windows.get(target);
      if (!w) return;
      const before = chats.inputLine(target);
      w.input = active ? String(text) : null;
      if (chats.inputLine(target) !== before) drawInput(target);
    },

    /** The message line of a window. */
    inputLine(placementId) {
      const w = windows.get(placementId);
      if (!w || w.input === null) return CHAT_WORDS.invite;
      const typed = plainText(w.input).replace(/\r\n|\r|\n/g, ' ');
      return (typed.length > INPUT_ROOM ? '...' + typed.slice(3 - INPUT_ROOM) : typed) + '|';
    },

    /** What the keyboard recipe sends: the target window's agent gets it, in its newest session. */
    typed(text) {
      const w = target && windows.get(target);
      if (!w || String(text).trim() === '') return false;
      const sessionId = roster.newestOf(w.agentId);
      if (sessionId === null) {
        notice(CHAT_WORDS.noChatTitle, CHAT_WORDS.noChatBody);
        return false;
      }
      picked(w.agentId);
      const sent = send({ type: 'chat', sessionId, text });
      if (!sent) notice(CHAT_WORDS.notSentTitle, CHAT_WORDS.notSentBody(text));
      return sent;
    },

    /** The inbox: true for the six messages a chat window reads, false for any other. */
    receive(message) {
      switch (message.type) {
        case 'room_state': roster.roomState(message); return true;
        case 'session': roster.session(message); return true;
        case 'agent': roster.agent(message); return true;
        case 'agent_removed': roster.agentRemoved(message); return true;
        case 'chat_delta': store.delta(message.sessionId, message.messageId, message.text); return true;
        case 'chat_message': store.message(message.sessionId, message.message); return true;
        default: return false;
      }
    },
  };
  return chats;
}
