// Switching rooms and going home: what the room asks the bridge for, and what it tells the person about it.
// No SDK, no browser; it imports nothing. The bridge's `room_state` is loaded by the keeper, not here.

const NOT_OPENED = 'The room did not open';
const NO_STATE = 'The bridge did not send the room. Try again.';
const NOT_CONNECTED = 'The bridge is not connected. Try again when it is connected.';

/**
 * Makes the switcher.
 * @param {{ ask: Function, flush: () => Promise<void>, homeRoomId: () => string|null, currentRoomId: () => string|null,
 *   notice: (title: string, body: string) => void, openRoomsList: () => string|null }} parts
 *   the link's ask, the keeper's flush, the home room, the open room, the chat panel's notice, and the room list's open
 * @returns {object} the switcher: open, home, command, busy, useAsk
 */
export function createSwitcher({ ask, flush, homeRoomId, currentRoomId, notice, openRoomsList }) {
  let busy = false;

  /** Opens a room: what waits is sent first, then the bridge is asked. */
  async function open(roomId) {
    if (roomId === currentRoomId()) return true;
    if (busy) return false;
    busy = true;
    try {
      try { await flush(); } catch { /* a flush that fails counts as done */ }
      const answer = await ask({ type: 'room_open', roomId });
      if (answer.ok && answer.message && answer.message.type === 'room_state') {
        notice('Room opened', 'You are in the room "' + answer.message.room.name + '" now.');
        return true;
      }
      notice(NOT_OPENED, answer.ok ? NO_STATE : answer.reason);
      return false;
    } finally {
      busy = false;
    }
  }

  /** Opens the home room. */
  async function home() {
    const id = homeRoomId();
    if (id === null || id === undefined) { notice(NOT_OPENED, NOT_CONNECTED); return false; }
    if (id === currentRoomId()) { notice('Home room', 'You are in the home room already.'); return true; }
    return open(id);
  }

  return {
    open,
    home,

    /** What the bridge says the person said: only the three names of rooms count. */
    command(message) {
      if (message.name === 'rooms') {
        if (openRoomsList({ chooseNew: true }) === null) notice('The room list did not open', 'Close a window, or wait until the room is connected, then try again.');
      } else if (message.name === 'home') {
        home();
      } else if (message.name === 'room_open' && message.args && typeof message.args.roomId === 'string') {
        open(message.args.roomId);
      }
    },

    get busy() { return busy; },

    /** For the tests: the ask is replaced. */
    useAsk(next) { ask = next; },
  };
}
