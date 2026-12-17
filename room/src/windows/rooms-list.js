// The rules of the room list: which rooms it shows and in what order, which buttons each row has, how long ago a room was
// used, and the question that always comes before a delete. It holds no window and no socket: Task 307b draws it.
// No import here, so plain Node can test this file.

/** The longest name a room gets, in characters. */
export const NAME_MAX = 60;

/** How long the room waits for an agent's summary: the bridge gives up after 60 seconds and says so. */
export const SUMMARY_WAIT_MS = 70000;

export const LABELS = Object.freeze({
  open: 'Open', rename: 'Rename', duplicate: 'Duplicate', archive: 'Archive', delete: 'Delete', create: 'New Room', confirm: 'Delete', keep: 'Keep',
  empty: 'A New Empty Room', summary: "This Room's Summary", cancelChoose: 'Cancel',
  carry: 'New room from here', make: 'Create room', back: 'Cancel', again: 'Try again', plain: 'Without context', tick: 'Yes', untick: 'No',
  cancelName: 'Back',
});

/** What the list shows while it waits for a typed name, above its one button, Back. */
export const NAMING_LINE = "Type the name in the chat panel's message box.";

/** The pop-up of the New Room button. */
export const CHOOSE_WORDS = Object.freeze({
  title: 'Start with:',
  noAgent: "This room has no agent that can write its summary. Add an agent to this room first.",
});

/** The words of a new room from here. */
export const CARRY_WORDS = Object.freeze({
  waiting: 'An agent of this room is writing a short summary of it. This can take up to a minute.',
  after: 'You can make the room without context, or try again.',
  tickLine: 'Take this summary into the new room.',
  empty: 'The agent sent back no summary.',
});

const EMPTY_NAME = 'That name is empty. Type a name with at least one letter.';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A name with every run of white space made one space, trimmed and cut to NAME_MAX characters. '' for no text. */
export function cleanName(text) {
  if (typeof text !== 'string') return '';
  return text.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
}

const plural = (n, one, many) => (n === 1 ? one : n + ' ' + many);

/** How long ago a room was used, as a sentence start: "Used 2 hours ago". */
export function usedText(iso, nowMs) {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return 'Not used yet';
  const d = nowMs - then;
  if (d < MINUTE) return 'Used just now';
  if (d < HOUR) return 'Used ' + plural(Math.floor(d / MINUTE), '1 minute', 'minutes') + ' ago';
  if (d < DAY) return 'Used ' + plural(Math.floor(d / HOUR), '1 hour', 'hours') + ' ago';
  if (d < 2 * DAY) return 'Used yesterday';
  if (d < 7 * DAY) return 'Used ' + Math.floor(d / DAY) + ' days ago';
  const at = new Date(then);
  return 'Used on ' + MONTHS[at.getUTCMonth()] + ' ' + at.getUTCDate() + ', ' + at.getUTCFullYear();
}

/** One line of full sentences for a room: when it was used, how many agents it has and how many cards wait. */
export function rowLine(room, nowMs) {
  const agents = room.agents === 0 ? 'No agents.' : room.agents === 1 ? '1 agent.' : room.agents + ' agents.';
  const waiting = room.waiting > 0 ? (room.waiting === 1 ? ' 1 card waits for you.' : ' ' + room.waiting + ' cards wait for you.') : '';
  return usedText(room.lastUsedAt, nowMs) + '. ' + agents + waiting;
}

const used = (room) => { const t = Date.parse(room.lastUsedAt); return Number.isNaN(t) ? 0 : t; };
const newest = (a, b) => used(b) - used(a) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** The buttons of a room's row, left to right. */
function actionsOf(room, current) {
  const names = room.home ? ['open', 'rename', 'duplicate'] : room.state === 'archived' ? ['open', 'delete'] : ['open', 'rename', 'duplicate', 'archive', 'delete'];
  return current ? names.filter((name) => name !== 'open' && name !== 'archive' && name !== 'delete') : names;
}

/**
 * The room list's rules. `ask` is the link's ask (a promise that never rejects); `askText({ title, initial })` asks the person
 * for a name (null when they cancelled); `cancelText()` ends that ask with null; `currentRoomId()` is the room that is open;
 * `onOpen(roomId)` opens a room; `now()` is the clock in milliseconds.
 */
export function createRoomsList({ ask, askText, cancelText, currentRoomId, onOpen, now }) {
  let rooms = [];
  let problem = '';
  let waiting = 0; // asks of the list that wait for an answer
  let naming = false; // the person is typing a name
  let choosing = false; // the pop-up of New Room is open
  let confirm = null;
  let carry = null; // a new room from here: { name, fromRoomId, phase, summary, reason, ticked, token }
  let carries = 0;  // counts the asks for a summary, so that an answer for an older one counts for nothing
  const listeners = new Set();
  const changed = () => { for (const fn of [...listeners]) fn(); };

  /** Sends one message; returns the answer's reason when it ended badly, else null. */
  async function send(message) {
    waiting++;
    changed();
    const answer = await ask(message);
    waiting--;
    const refused = !answer.ok ? answer.reason : answer.message && answer.message.type === 'refused' ? answer.message.reason : null;
    return { answer, bad: refused === null ? null : String(refused) };
  }

  async function refresh() {
    const { answer, bad } = await send({ type: 'rooms_list' });
    if (bad !== null) problem = bad;
    else if (answer.message && answer.message.type === 'rooms' && Array.isArray(answer.message.rooms)) { rooms = answer.message.rooms; problem = ''; }
    else problem = 'The bridge answered with something the room does not know. Try again.';
    changed();
  }

  /** Sends an action; on a good answer reads the list again. True when the bridge accepted it. */
  async function act(message) {
    const { bad } = await send(message);
    if (bad !== null) { problem = bad; changed(); return false; }
    problem = '';
    await refresh();
    return true;
  }

  const roomById = (id) => rooms.find((room) => room.id === id && room.state !== 'trashed') || null;

  function rows() {
    const current = currentRoomId();
    const shown = rooms.filter((room) => room.state !== 'trashed');
    const group = (room) => (room.home ? 0 : room.state === 'archived' ? 2 : 1);
    return shown.sort((a, b) => group(a) - group(b) || newest(a, b)).map((room) => {
      const here = room.id === current;
      return { id: room.id, name: room.name, home: !!room.home, archived: room.state === 'archived', current: here, line: rowLine(room, now()), actions: actionsOf(room, here) };
    });
  }

  /** Asks the agent of the room for its summary and takes the answer when this carry is still the open one. */
  async function wantSummary() {
    const mine = carry;
    mine.phase = 'waiting';
    mine.token = ++carries;
    const token = mine.token;
    changed();
    const answer = await ask({ type: 'room_summary', roomId: mine.fromRoomId }, { timeoutMs: SUMMARY_WAIT_MS });
    if (carry !== mine || mine.token !== token) return true;
    const refusal = !answer.ok ? answer.reason : answer.message && answer.message.type === 'refused' ? answer.message.reason : null;
    const summary = answer.ok && answer.message && answer.message.result ? answer.message.result.summary : null;
    if (refusal !== null) { mine.phase = 'refused'; mine.reason = String(refusal); }
    else if (typeof summary === 'string' && summary.trim() !== '') { mine.phase = 'ready'; mine.summary = summary.trim(); mine.ticked = true; }
    else { mine.phase = 'refused'; mine.reason = CARRY_WORDS.empty; }
    changed();
    return true;
  }

  /** The buttons of a new room from here, each by its phase. */
  async function pressCarry(action) {
    if (action === 'back') { carry = null; changed(); return true; }
    if (action === 'tick' && carry.phase === 'ready') { carry.ticked = !carry.ticked; changed(); return true; }
    if (action === 'again' && carry.phase === 'refused') return wantSummary();
    const make = action === 'make' && carry.phase === 'ready';
    if (!make && !(action === 'plain' && carry.phase === 'refused')) return false;
    const context = make && carry.ticked ? { fromRoomId: carry.fromRoomId, summary: carry.summary, itemIds: [] } : null;
    const made = { type: 'room_create', name: carry.name, context };
    carry = null;
    changed();
    return act(made);
  }

  /** The summary of this room can be asked for only when the room has an agent. */
  const summaryPossible = () => { const here = rooms.find((room) => room.id === currentRoomId()); return !!here && here.agents > 0; };

  async function press(action, roomId) {
    if (naming) return action === 'cancelName' ? cancelText() !== false : false; // while a name is asked only Back counts
    if (waiting > 0) return false;
    if (carry) return pressCarry(action);
    if (choosing) {
      if (action === 'cancelChoose') { choosing = false; changed(); return true; }
      if (action === 'empty') {
        choosing = false;
        changed();
        return name('Name the new room', '', (text) => act({ type: 'room_create', name: text, context: null }));
      }
      if (action !== 'summary' || !summaryPossible()) return false;
      choosing = false;
      changed();
      action = 'carry';
    }
    if (action === 'create') {
      if (confirm) return false;
      choosing = true;
      problem = '';
      changed();
      return true;
    }
    if (action === 'carry') {
      if (confirm) return false;
      return name('Name the new room', '', (text) => {
        carry = { name: text, fromRoomId: currentRoomId(), phase: 'waiting', summary: '', reason: '', ticked: false, token: 0 };
        problem = '';
        return wantSummary();
      });
    }
    if (action === 'confirm') {
      if (!confirm) return false;
      const target = confirm.roomId;
      confirm = null;
      changed();
      return act({ type: 'room_delete', roomId: target });
    }
    if (action === 'keep') {
      if (!confirm) return false;
      confirm = null;
      changed();
      return true;
    }
    const room = roomById(roomId);
    const row = room && rows().find((made) => made.id === roomId);
    if (!row || !row.actions.includes(action)) return false;
    if (action === 'open') { onOpen(roomId); return true; }
    if (action === 'delete') {
      confirm = { roomId, title: 'Delete this room?', body: 'The room "' + room.name + '" goes to the trash on the PC. It is removed for good after 30 days.' };
      changed();
      return true;
    }
    if (action === 'rename') return name('Rename the room', room.name, (text) => act({ type: 'room_rename', roomId, name: text }));
    if (action === 'duplicate') return act({ type: 'room_duplicate', roomId });
    if (action === 'archive') return act({ type: 'room_archive', roomId });
    return false;
  }

  /** Asks for a name, then runs `then(name)`. A cancel does nothing; an empty name says so. */
  async function name(title, initial, then) {
    naming = true;
    changed();
    let given;
    try { given = await askText({ title, initial }); } finally { naming = false; changed(); }
    if (given === null || given === undefined) return false;
    const text = cleanName(given);
    if (text === '') { problem = EMPTY_NAME; changed(); return false; }
    return then(text);
  }

  const carryView = (c) => ({
    name: c.name, phase: c.phase, ticked: c.phase === 'ready' ? c.ticked : false,
    text: c.phase === 'waiting' ? CARRY_WORDS.waiting : c.phase === 'ready' ? c.summary : c.reason + ' ' + CARRY_WORDS.after,
  });

  return {
    view: () => ({ rows: rows(), problem, busy: waiting > 0, naming, choosing: choosing ? { summaryOk: summaryPossible() } : null, confirm: confirm ? { ...confirm } : null, carry: carry ? carryView(carry) : null }),
    refresh,
    press,
    onChange(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}
