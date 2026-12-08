// What the controller buttons do: A or X held is the talk button, B or Y the next space, the right thumbstick
// scrolls the chat. The room is stationary (docs/DESIGN.md, Comfort): no stick walks or turns.
// No SDK import here, so this file can be unit-tested with plain Node.

// The SDK's names for the parts of a Quest controller (InputComponent in @iwsdk/xr-input).
const THUMBSTICK = 'xr-standard-thumbstick';
const TALK_BUTTONS = ['a-button', 'x-button'];
const SPACE_BUTTONS = ['b-button', 'y-button'];

/** A push of the stick counts from here on ... */
export const STICK_ON = 0.7;
/** ... and the next one only after the stick came back to here. */
export const STICK_OFF = 0.3;

/**
 * Turns a thumbstick's up-down value (-1 = pushed away from you, 1 = pulled towards you) into single steps.
 * @returns {(y: number) => -1 | 0 | 1}  -1 once for a push up, 1 once for a push down, 0 otherwise
 */
export function createStickSteps() {
  let held = 0; // the direction of the push that is being held, 0 for none
  return (y) => {
    const dir = y < -STICK_ON ? -1 : y > STICK_ON ? 1 : 0;
    if (dir !== 0 && dir !== held) { held = dir; return dir; }
    if (Math.abs(y) < STICK_OFF) held = 0;
    return 0;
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
 *   scroll(step)  the right stick was pushed: -1 = one entry back (older), 1 = one entry forward
 * @returns {{ poll(pads: {left?: object, right?: object}): void }}  poll: once per frame, with the SDK's `input.gamepads`
 */
export function createControls({ inSession, talk, nextSpace, scroll }) {
  const stickStep = createStickSteps();
  let talking = false;

  function buttons(pad) {
    if (pad && wentDown(pad, SPACE_BUTTONS)) nextSpace();
  }

  return {
    poll(pads) {
      // When a session ends the SDK keeps each controller as it was in its last frame. A button that went down
      // in that frame would count as newly pressed in every frame from then on, and a held one as held for good.
      const live = !!pads && inSession();
      const held = live && (isHeld(pads.left, TALK_BUTTONS) || isHeld(pads.right, TALK_BUTTONS));
      if (held !== talking) { talking = held; talk(held); }
      if (!live) return;
      buttons(pads.left);
      buttons(pads.right);
      const stick = pads.right && pads.right.getAxesValues(THUMBSTICK);
      if (stick) {
        const step = stickStep(stick.y);
        if (step !== 0) scroll(step);
      }
    },
  };
}
