// What the controller buttons do: A or X held is the talk button, B or Y the next space, the right thumbstick
// scrolls the chat. The room is stationary (docs/DESIGN.md, Comfort): no stick walks or turns.
// No SDK import here, so this file can be unit-tested with plain Node.

// The SDK's names for the parts of a Quest controller (InputComponent in @iwsdk/xr-input).
const THUMBSTICK = 'xr-standard-thumbstick';
const TALK_BUTTONS = ['a-button', 'x-button'];
const SPACE_BUTTONS = ['b-button', 'y-button'];

/** A push of the stick counts from here on: one row at once ... */
export const PUSH = 0.5;
/** ... and it lasts until the stick is back under here. */
export const LET_GO = 0.3;
/** Held this long (seconds), a push goes on scrolling ... */
export const HOLD = 0.4;
/** ... at SLOWEST rows a second just over LET_GO, up to FASTEST with the stick pushed all the way. */
export const SLOWEST = 2;
export const FASTEST = 20;
/** A frame that came later than this (seconds) counts as this long, so a stall does not throw the chat on. */
export const LONGEST_FRAME = 0.1;

/** How many rows a second a held push scrolls, for the stick value `y` (which way does not matter). */
export function stickRate(y) {
  const t = Math.min(1, Math.max(0, (Math.abs(y) - LET_GO) / (1 - LET_GO)));
  return SLOWEST + (FASTEST - SLOWEST) * t * t;
}

/**
 * Turns a thumbstick's up-down value (-1 = pushed away from you, 1 = pulled towards you) into rows to scroll:
 * one row at once for a push, and while the push is held longer than HOLD, stickRate(y) rows a second.
 * @returns {(y: number, now: number) => number}  the rows for this frame: negative = back (older), positive =
 *   forward, 0 = none; `now` is the time in seconds
 */
export function createStickScroll() {
  let dir = 0; // the direction of the push that is held: -1 up, 1 down, 0 none
  let since = 0; // when that push began
  let last = 0; // the time of the previous frame
  let owed = 0; // the part of a row that is scrolled but not shown yet
  return (y, now) => {
    const before = last;
    last = now;
    const v = Number.isFinite(y) ? y : 0;
    const push = v < -PUSH ? -1 : v > PUSH ? 1 : 0;
    if (push !== 0 && push !== dir) { dir = push; since = now; owed = 0; return push; }
    if (dir === 0) return 0;
    if (Math.abs(v) < LET_GO || Math.sign(v) !== dir) { dir = 0; owed = 0; return 0; }
    const from = Math.max(before, since + HOLD);
    if (now <= from) return 0;
    owed += stickRate(v) * Math.min(now - from, LONGEST_FRAME);
    const rows = Math.trunc(owed);
    owed -= rows;
    return rows * dir;
  };
}

function wentDown(pad, ids) {
  for (let i = 0; i < ids.length; i++) if (pad.getButtonDown(ids[i])) return true;
  return false;
}

function isHeld(pad, ids) {
  if (!pad) return false;
  for (let i = 0; i < ids.length; i++) if (pad.getButtonPressed(ids[i])) return true;
  return false;
}

/**
 * @param actions
 *   inSession()   whether a VR or passthrough session runs
 *   talk(held)    A or X on either hand is held now (true, told once), or none of them any more (false, told once)
 *   nextSpace()   B or Y was pressed
 *   scroll(rows)  the right stick moves the chat: a negative number of rows back (older), a positive one forward;
 *                 one row at once for a push, and more while it is held (createStickScroll)
 * @returns {{ poll(pads: {left?: object, right?: object}, now?: number): void }}  poll: once per frame, with the
 *   SDK's `input.gamepads` and the time in seconds
 */
export function createControls({ inSession, talk, nextSpace, scroll }) {
  const stickScroll = createStickScroll();
  let talking = false;

  function buttons(pad) {
    if (pad && wentDown(pad, SPACE_BUTTONS)) nextSpace();
  }

  return {
    poll(pads, now = performance.now() / 1000) {
      // When a session ends the SDK keeps each controller as it was in its last frame. A button that went down
      // in that frame would count as newly pressed in every frame from then on, and a held one as held for good.
      const live = !!pads && inSession();
      const held = live && (isHeld(pads.left, TALK_BUTTONS) || isHeld(pads.right, TALK_BUTTONS));
      if (held !== talking) { talking = held; talk(held); }
      if (!live) { stickScroll(0, now); return; } // a push held while the session ended is over
      buttons(pads.left);
      buttons(pads.right);
      const stick = pads.right && pads.right.getAxesValues(THUMBSTICK);
      const rows = stickScroll(stick ? stick.y : 0, now);
      if (rows !== 0) scroll(rows);
    },
  };
}
