// What the controller buttons do: A or X held is the talk button, B or Y opens Settings, the right thumbstick
// glides the chat. The room is stationary (docs/DESIGN.md, Comfort): no stick walks or turns.
// No SDK import here, so this file can be unit-tested with plain Node.

import { buttonsFor } from './controls-list.js';

// The SDK's names for the parts of a Quest controller (InputComponent in @iwsdk/xr-input).
const THUMBSTICK = 'xr-standard-thumbstick';
const TALK_BUTTONS = buttonsFor('talk');
const SETTINGS_BUTTONS = buttonsFor('settings');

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

/** A flick moves the chat one row at this speed (rows a second), and every scroll ends at least this fast. */
export const GLIDE = 8;
/** No frame moves the chat further than this part of a row, so the text never jumps. */
export const MAX_STEP = 1 / 3;
const EPS = 1e-6;

/**
 * Turns a thumbstick's up-down value (-1 = pushed away from you, 1 = pulled towards you) into a smooth scroll:
 * a push glides the chat one row at GLIDE rows a second; while the push is held longer than HOLD the chat scrolls
 * on at stickRate(y) rows a second; when the stick is let go the chat glides on to the next whole row and rests.
 * @returns {(y: number, now: number, at: number) => number}  called once a frame with the stick's value, the time in
 *   seconds and the chat's offset (rows back from the newest, with parts of a row); answers the rows to move in this
 *   frame, with parts of a row: negative = back (older), positive = forward, 0 = none
 */
export function createStickGlide() {
  let dir = 0;     // the direction of the push that is held: -1 up, 1 down, 0 none
  let since = 0;   // when that push began
  let last = 0;    // the time of the previous frame
  let way = 0;     // the direction the chat is moving: -1 back, 1 forward, 0 at rest
  let goal = null; // the whole row the move ends on; null while a held push scrolls on
  let rate = GLIDE;
  let gave = 0;    // what the frame before answered ...
  let was = 0;     // ... and where the chat was then
  const stop = () => { way = 0; goal = null; rate = GLIDE; };
  // The whole row one push away: a row further when the chat rests on a row, else the row it is passing.
  const target = (at, w) => (Math.abs(at - Math.round(at)) < EPS ? Math.round(at) - w : w < 0 ? Math.ceil(at) : Math.floor(at));

  return (y, now, at) => {
    const dt = Math.min(Math.max(now - last, 0), LONGEST_FRAME);
    last = now;
    // The chat is not where the last answer should have put it: it is at an end, or a new message moved it.
    if (gave !== 0 && Math.abs(at - (was - gave)) > EPS) stop();
    const v = Number.isFinite(y) ? y : 0;
    const push = v < -PUSH ? -1 : v > PUSH ? 1 : 0;
    if (push !== 0 && push !== dir) {
      // A new push: one row. A second one the same way before the first has ended makes it two.
      goal = way === push && goal !== null ? goal - push : target(at, push);
      dir = push; since = now; way = push; rate = GLIDE;
    } else if (dir !== 0 && (Math.abs(v) < LET_GO || Math.sign(v) !== dir)) {
      dir = 0; // let go: a scroll that ran on ends on the next whole row
      if (way !== 0 && goal === null) { goal = way < 0 ? Math.ceil(at - EPS) : Math.floor(at + EPS); rate = Math.max(rate, GLIDE); }
    }
    if (dir !== 0 && now - since >= HOLD) { way = dir; goal = null; rate = stickRate(v); }
    gave = 0; was = at;
    if (way === 0) return 0;
    let step = Math.min(rate * dt, MAX_STEP);
    if (goal !== null) {
      const left = (at - goal) * way;
      if (left <= step + EPS) { step = Math.max(0, left); gave = step * way; stop(); return gave; }
    }
    gave = step * way;
    return gave;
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
 *   settings()    B or Y was pressed
 *   scroll(rows)  the right stick moves the chat: a negative part of a row back (older), a positive one forward
 *                 (createStickGlide)
 *   offset()      the chat's offset: how many rows it is moved back, with parts of a row
 * @returns {{ poll(pads: {left?: object, right?: object}, now?: number): void }}  poll: once per frame, with the
 *   SDK's `input.gamepads` and the time in seconds
 */
export function createControls({ inSession, talk, settings, scroll, offset }) {
  const stickGlide = createStickGlide();
  let talking = false;

  function buttons(pad) {
    if (pad && wentDown(pad, SETTINGS_BUTTONS)) settings();
  }

  return {
    poll(pads, now = performance.now() / 1000) {
      // When a session ends the SDK keeps each controller as it was in its last frame. A button that went down
      // in that frame would count as newly pressed in every frame from then on, and a held one as held for good.
      const live = !!pads && inSession();
      const held = live && (isHeld(pads.left, TALK_BUTTONS) || isHeld(pads.right, TALK_BUTTONS));
      if (held !== talking) { talking = held; talk(held); }
      // The glide is asked in every frame, also outside a session: one that was under way when the session ended
      // still comes to rest on a whole row. Buttons are read in a session only.
      const stick = live && pads.right && pads.right.getAxesValues(THUMBSTICK);
      const rows = stickGlide(stick ? stick.y : 0, now, offset());
      if (rows !== 0) scroll(rows);
      if (!live) return;
      buttons(pads.left);
      buttons(pads.right);
    },
  };
}
