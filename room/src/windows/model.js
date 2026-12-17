// The window model: the placements of the room that is open, how a place, turn or size is tidied, which window was touched last, the dock, and the changes the person makes.
// No SDK import and no three.js import here, so this file can be unit-tested with plain Node.
import { holdInRoom } from './pose.js';

/** No more than this many windows are held in a room, minimized ones included. */
export const MAX_WINDOWS = 20;
/** A window is between these two widths (meters). */
export const WIDTH_LIMITS = Object.freeze({ min: 0.3, max: 2.4 });

const isNumber = (n) => typeof n === 'number' && Number.isFinite(n);
const isNumbers = (list, count) => Array.isArray(list) && list.length === count && list.every(isNumber);
const isText = (t) => typeof t === 'string' && t.length > 0;
const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);

/** Rounds to a number of decimals; the answer is never minus zero. */
function round(n, decimals) {
  const k = 10 ** decimals;
  return Math.round(n * k) / k + 0;
}

function tidyPos(pos) {
  return holdInRoom(pos).map((n) => round(n, 4));
}

function tidyRot(rot) {
  const length = Math.hypot(rot[0], rot[1], rot[2], rot[3]);
  return rot.map((n) => round(n / length, 6));
}

function tidyWidth(width) {
  return Math.min(WIDTH_LIMITS.max, Math.max(WIDTH_LIMITS.min, width));
}

function tidySize(size) {
  const width = tidyWidth(size[0]);
  return [round(width, 4), round(size[1] * width / size[0], 4)];
}

// A scroll is a number of rows (lines); -1 means "the end" and is kept as it is.
function tidyScroll(rows) {
  if (rows === -1) return -1;
  return isNumber(rows) && rows > 0 ? round(rows, 3) : 0;
}

function copy(placement) {
  return {
    ...placement,
    what: { ...placement.what },
    pos: [...placement.pos],
    rot: [...placement.rot],
    size: [...placement.size],
    owner: { ...placement.owner },
  };
}

/**
 * Makes a made-up window of what a person or the bridge handed in, or says it is not believable.
 * @param {unknown} p the entry
 * @param {string} roomId the room the window must be in
 * @param {() => string} now the time as text, for a window that has none
 * @returns {object|null} a whole placement record, or null
 */
function believe(p, roomId, now) {
  if (!isPlain(p) || !isText(p.id) || p.roomId !== roomId) return null;
  if (!isPlain(p.what) || !isText(p.what.type)) return null;
  if (!isNumbers(p.pos, 3) || !isNumbers(p.rot, 4) || p.rot.every((n) => n === 0)) return null;
  if (!isNumbers(p.size, 2) || p.size[0] <= 0 || p.size[1] <= 0) return null;
  if (p.state !== 'open' && p.state !== 'minimized') return null;
  return {
    id: p.id,
    roomId,
    what: { type: p.what.type, id: typeof p.what.id === 'string' ? p.what.id : null },
    pos: tidyPos(p.pos),
    rot: tidyRot(p.rot),
    size: tidySize(p.size),
    scroll: tidyScroll(p.scroll),
    textSize: isNumber(p.textSize) && p.textSize > 0 ? p.textSize : 1,
    state: p.state,
    pinned: p.pinned === true,
    private: p.private === true,
    owner: isPlain(p.owner) && isText(p.owner.type) ? { type: p.owner.type, id: typeof p.owner.id === 'string' ? p.owner.id : null } : { type: 'you', id: null },
    openedAt: isText(p.openedAt) ? p.openedAt : now(),
  };
}

/**
 * The model of the windows of one open room.
 * @param {{ now: () => string, newId: () => string }} options the clock (a time as text) and the maker of new ids
 * @returns {object} the model: load, roomId, list, get, open, move, resize, scroll, minimize, restore, close, touch, order, dock, apply, remove, onChange
 */
export function createWindowModel({ now, newId }) {
  /** @type {Map<string, object>} the records, in the order they were loaded or opened */
  const records = new Map();
  let touched = [];   // ids of the open windows, the one touched last at the end
  let docked = [];    // ids of the minimized windows, the one minimized last at the end
  let roomId = null;
  const listeners = new Set();

  const tell = (kind, what) => { for (const fn of [...listeners]) fn(kind, kind === 'place' ? copy(what) : what); };
  const without = (list, id) => list.filter((x) => x !== id);
  const touchLast = (id) => { touched = [...without(touched, id), id]; };
  const place = (record) => { (record.state === 'open' ? touched : docked).push(record.id); };

  /** Sets fields of a record; true and told when something really changed. */
  function change(id, fields) {
    const record = records.get(id);
    if (!record) return null;
    let changed = false;
    for (const key of Object.keys(fields)) {
      if (JSON.stringify(record[key]) !== JSON.stringify(fields[key])) { record[key] = fields[key]; changed = true; }
    }
    if (record.state === 'open') touchLast(id);
    if (changed) tell('place', record);
    return copy(record);
  }

  const model = {
    /** The room of the last load, or null before any. */
    get roomId() { return roomId; },

    /**
     * Forgets what it held and takes the believable entries, at most MAX_WINDOWS. Tells no change.
     * @param {string} room the room that is open
     * @param {unknown[]} placements what the bridge sent
     * @returns {{ kept: number, dropped: number }}
     */
    load(room, placements) {
      records.clear();
      touched = [];
      docked = [];
      roomId = room;
      let dropped = 0;
      for (const entry of Array.isArray(placements) ? placements : []) {
        const record = believe(entry, room, now);
        if (!record || records.has(record.id) || records.size >= MAX_WINDOWS) { dropped++; continue; }
        records.set(record.id, record);
        place(record);
      }
      return { kept: records.size, dropped };
    },

    /** @returns {object[]} copies of all placements, in the order they were loaded or opened */
    list() { return [...records.values()].map(copy); },

    /**
     * @param {string} id a window's id
     * @returns {object|null} a copy of its placement
     */
    get(id) { const record = records.get(id); return record ? copy(record) : null; },

    /**
     * Opens a window.
     * @param {{ what: { type: string, id?: string|null }, pos: number[], rot: number[], size: number[], owner?: object }} spec
     * @returns {{ placement: object } | { refused: 'no room' | 'full' }}
     */
    open(spec) {
      if (roomId === null) return { refused: 'no room' };
      if (records.size >= MAX_WINDOWS) return { refused: 'full' };
      const record = believe({
        id: newId(), roomId, what: { type: spec.what?.type, id: spec.what?.id ?? null }, pos: spec.pos, rot: spec.rot, size: spec.size,
        state: 'open', owner: spec.owner ?? { type: 'you', id: null },
      }, roomId, now);
      if (!record) throw new TypeError('A window needs a kind, a place, a turn and a size.');
      records.set(record.id, record);
      place(record);
      tell('place', record);
      return { placement: copy(record) };
    },

    /**
     * Moves and turns a window.
     * @param {string} id the window
     * @param {number[]} pos the place [x, y, z]
     * @param {number[]} rot the turn [x, y, z, w]
     * @returns {object|null} the placement after the change, or null for an unknown window or a value that cannot be
     */
    move(id, pos, rot) {
      if (!records.has(id) || !isNumbers(pos, 3) || !isNumbers(rot, 4) || rot.every((n) => n === 0)) return null;
      return change(id, { pos: tidyPos(pos), rot: tidyRot(rot) });
    },

    /**
     * Sets a window's width; the shape stays.
     * @param {string} id the window
     * @param {number} width the new width in meters, held between WIDTH_LIMITS
     * @returns {object|null} the placement after the change, or null
     */
    resize(id, width) {
      const record = records.get(id);
      if (!record || !isNumber(width) || width <= 0) return null;
      return change(id, { size: tidySize([width, record.size[1] * width / record.size[0]]) });
    },

    /**
     * Sets how far a window is scrolled.
     * @param {string} id the window
     * @param {number} rows the rows scrolled
     * @returns {object|null} the placement after the change, or null
     */
    scroll(id, rows) {
      if (!records.has(id) || !isNumber(rows)) return null;
      return change(id, { scroll: tidyScroll(rows) });
    },

    /**
     * Pins or unpins a window.
     * @param {string} id the window
     * @param {boolean} on whether it is pinned
     * @returns {object|null} the placement after the change, or null for an unknown window
     */
    pin(id, on) {
      if (!records.has(id) || typeof on !== 'boolean') return null;
      return change(id, { pinned: on });
    },

    /**
     * Sets a window's text size, a factor of the usual letters (1 is the usual).
     * @param {string} id the window
     * @param {number} factor above 0
     * @returns {object|null} the placement after the change, or null
     */
    setTextSize(id, factor) {
      if (!records.has(id) || !isNumber(factor) || factor <= 0) return null;
      return change(id, { textSize: factor });
    },

    /**
     * @param {string} id the window
     * @returns {object|null} the placement after the change, or null for an unknown window
     */
    minimize(id) {
      const record = records.get(id);
      if (!record) return null;
      if (record.state === 'open') {
        touched = without(touched, id);
        docked.push(id);
        record.state = 'minimized';
        tell('place', record);
      }
      return copy(record);
    },

    /**
     * @param {string} id the window
     * @returns {object|null} the placement after the change, or null for an unknown window
     */
    restore(id) {
      const record = records.get(id);
      if (!record) return null;
      if (record.state === 'minimized') {
        docked = without(docked, id);
        touched.push(id);
        record.state = 'open';
        tell('place', record);
      }
      return copy(record);
    },

    /**
     * Closes a window. A chat window cannot be closed.
     * @param {string} id the window
     * @returns {boolean} whether it was closed
     */
    close(id) {
      const record = records.get(id);
      if (!record || record.what.type === 'chat') return false;
      forget(id);
      tell('remove', { id });
      return true;
    },

    /**
     * The person picked a window: it comes last in the order.
     * @param {string} id the window
     * @returns {boolean} true when the window is known and open
     */
    touch(id) {
      const record = records.get(id);
      if (!record || record.state !== 'open') return false;
      touchLast(id);
      return true;
    },

    /** @returns {string[]} the ids of the open windows, the one touched last at the end */
    order() { return [...touched]; },

    /** @returns {object[]} the minimized windows, in the order they were minimized */
    dock() { return docked.map((id) => copy(records.get(id))); },

    /**
     * Takes a placement the bridge told about. Tells no change.
     * @param {unknown} placement the record
     * @returns {'added'|'changed'|'same'|'refused'}
     */
    apply(placement) {
      const record = believe(placement, roomId, now);
      if (!record) return 'refused';
      const old = records.get(record.id);
      if (!old) {
        if (records.size >= MAX_WINDOWS) return 'refused';
        records.set(record.id, record);
        place(record);
        return 'added';
      }
      if (JSON.stringify(old) === JSON.stringify(record)) return 'same';
      if (old.state !== record.state) {
        touched = without(touched, record.id);
        docked = without(docked, record.id);
        place(record);
      }
      records.set(record.id, record);
      return 'changed';
    },

    /**
     * Takes away a window the bridge told about, a chat too. Tells no change.
     * @param {string} id the window
     * @returns {boolean} whether it was held
     */
    remove(id) {
      if (!records.has(id)) return false;
      forget(id);
      return true;
    },

    /**
     * Listens for the changes the person makes.
     * @param {(kind: 'place'|'remove', what: object) => void} fn gets 'place' and a placement, or 'remove' and { id }
     * @returns {() => void} takes the listener off again
     */
    onChange(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };

  function forget(id) {
    records.delete(id);
    touched = without(touched, id);
    docked = without(docked, id);
  }

  return model;
}
