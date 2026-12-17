// The room keeps its windows with the bridge: what comes in is loaded, what the person changes goes out at most ten a second.
// No SDK, no browser; the clock, the timer and the link are handed in.

/** The least time between two `place` messages: at most ten a second. */
export const PLACE_GAP_MS = 100;

/** How long the keeper waits before it tries again a move that the bridge did not take. */
export const RETRY_MS = 1000;

/** The message types the keeper takes from the bridge. */
export const KEEPER_TYPES = Object.freeze(['room_state', 'placement', 'placement_removed']);

/**
 * Makes the keeper of the windows.
 * @param {{ model: object, frames: { sync: () => void }, send: (message: object) => boolean, later: (ms: number, fn: () => void) => void, now: () => number }} options
 *   the window model, the frames to follow it, the way to the bridge, a timer and a clock in milliseconds
 * @returns {{ types: readonly string[], take: (message: object) => void, flush: () => Promise<void>, stats: () => object }} the keeper
 */
export function createWindowKeeper({ model, frames, send, later, now }) {
  /** @type {Map<string, object>} the waiting records, one per window; the order of the map is the line */
  const line = new Map();
  let lastSentAt = null;
  let timerSet = false;
  let sent = 0;
  let unsent = 0;
  let dropped = 0;

  /** Hands a message to the bridge and counts it; true when it was taken. */
  function out(message) {
    if (send(message)) { sent++; return true; }
    unsent++;
    return false;
  }

  /** Sends a record when its room is the open one, else drops it. */
  function sendPlace(placement) {
    if (placement.roomId !== model.roomId) { dropped++; return false; }
    if (out({ type: 'place', placement })) { lastSentAt = now(); return true; }
    // The bridge did not take it (the link is down): the move is kept and tried again, never lost. A newer record of the window wins.
    if (!line.has(placement.id)) line.set(placement.id, placement);
    arm(RETRY_MS);
    return false;
  }

  function arm(delay) {
    if (timerSet) return;
    timerSet = true;
    later(delay, tick);
  }

  const wait = () => (lastSentAt === null ? 0 : Math.max(0, lastSentAt + PLACE_GAP_MS - now()));

  /** The slot came: sends the head of the line, then waits for the next slot. */
  function tick() {
    timerSet = false;
    if (line.size === 0) return;
    const remaining = wait();
    if (remaining > 0) { arm(remaining); return; }
    while (line.size > 0) {
      const [id, placement] = line.entries().next().value;
      line.delete(id);
      if (placement.roomId !== model.roomId) { dropped++; continue; } // a record of another room is dropped, and gives its slot to the next
      if (sendPlace(placement)) break;
      arm(RETRY_MS); // the link does not take it now: later again
      return;
    }
    if (line.size > 0) arm(wait());
  }

  model.onChange((kind, what) => {
    if (kind === 'place') {
      if (line.size === 0 && wait() === 0) { sendPlace(what); return; }
      line.set(what.id, what);
      arm(wait());
    } else if (kind === 'remove') {
      line.delete(what.id);
      out({ type: 'place_remove', placementId: what.id });
    }
  });

  return {
    types: KEEPER_TYPES,

    /** What the bridge tells: the open room, a window, a window gone. Nothing is sent back. */
    take(message) {
      if (message.type === 'room_state') {
        dropped += model.load(message.room.id, message.placements).dropped;
        // Moves that were not sent yet stand again: the bridge's old place must not undo what the person did last.
        for (const waiting of line.values()) if (waiting.roomId === message.room.id) model.apply(waiting);
        frames.sync();
      } else if (message.type === 'placement') {
        const result = model.apply(message.placement);
        if (result === 'added' || result === 'changed') frames.sync();
        else if (result === 'refused') dropped++;
      } else if (message.type === 'placement_removed') {
        if (model.remove(message.placementId)) frames.sync();
      }
    },

    /** Sends at once every waiting record of the open room, drops the others. */
    flush() {
      const waiting = [...line.values()];
      line.clear();
      for (const placement of waiting) sendPlace(placement);
      return Promise.resolve();
    },

    /** @returns {{ sent: number, unsent: number, waiting: number, dropped: number }} counts over the life of the keeper */
    stats() { return { sent, unsent, waiting: line.size, dropped }; },
  };
}
