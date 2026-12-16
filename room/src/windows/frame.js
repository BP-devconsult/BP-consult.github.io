// The rules of a window's frame: where the title bar sits, which buttons it has and where, what a grab of the bar makes of the window's pose, and where "bring here" puts it.
// No SDK import and no browser here, so this file can be unit-tested with plain Node.
import { WIDTH_LIMITS } from './model.js';
import { FLOOR_CLEARANCE_M, anglesOf, clampTilt, inFront, rotOf, turn } from './pose.js';

/** The bar's height (meters). */
export const BAR_HEIGHT_M = 0.06;
/** The gap between a window's upper edge and its bar. */
export const BAR_GAP_M = 0.01;
/** From the bar's right end to the first button. */
export const EDGE_M = 0.01;
/** A button is a square of this side. */
export const BUTTON_M = 0.05;
/** The gap between two buttons, and between the title and the first button. */
export const BUTTON_GAP_M = 0.01;
/** From the bar's left end to the title. */
export const TITLE_INSET_M = 0.02;
/** The width the title gives one character. */
export const TITLE_CHAR_M = 0.016;
/** The smallest side a pinch can hit. */
export const MIN_TARGET_M = 0.04;
/** How far in front of the bar the buttons stand, so that a ray meets a button before the bar. */
export const BUTTON_FORWARD_M = 0.005;
/** How far in front of the bar the title stands. */
export const TITLE_FORWARD_M = 0.002;
/** How far ahead of the eyes "bring here" puts a window. */
export const BRING_DISTANCE_M = 1.2;
/** The extra distance for each further window brought in one go. */
export const BRING_STEP_M = 0.1;
/** How far under the eyes the middle of a brought window hangs. */
export const MIDDLE_DROP_M = 0.15;

/** Every name a button may have. */
export const BUTTONS = Object.freeze(['face', 'minimize', 'close']);
/** The resize grip is a square of this side (meters). */
export const GRIP_M = 0.05;

const TITLES = { chat: 'Chat', rooms: 'Rooms', settings: 'Settings', item: 'Item', shelf: 'Shelf', board: 'Board', files: 'Files' };

const rise = [0, 0, 0];   // scratch for the grab, never handed out
const lifted = [0, 0, 0];

/**
 * The way from the bar's middle to the window's middle, in the bar's own directions.
 * @param {number[]} size the body's [width, height]
 * @param {number[]} [out] where the answer goes
 * @returns {number[]} out
 */
export function barRise(size, out = [0, 0, 0]) {
  out[0] = 0;
  out[1] = -(size[1] / 2 + BAR_GAP_M + BAR_HEIGHT_M / 2);
  out[2] = 0;
  return out;
}

/**
 * The buttons a window has, left to right. A chat can be minimized but not closed.
 * @param {{ type: string, id?: string|null }} what the window's content
 * @returns {string[]} a new list
 */
export function buttonsOf(what) {
  return what?.type === 'chat' ? ['face', 'minimize'] : ['face', 'minimize', 'close'];
}

/**
 * Where the parts of the bar are, from the bar's middle. Not for a per-frame path: it allocates.
 * @param {number[]} size the body's [width, height]
 * @param {string[]} buttons the button names, left to right
 * @returns {{ bar: { size: number[] }, title: { center: number[], width: number, chars: number }, buttons: { name: string, center: number[], size: number[] }[] }}
 */
export function barLayout(size, buttons) {
  const w = size[0];
  const n = buttons.length;
  const placed = buttons.map((name, i) => ({
    name,
    center: [w / 2 - EDGE_M - BUTTON_M / 2 - (n - 1 - i) * (BUTTON_M + BUTTON_GAP_M), 0, BUTTON_FORWARD_M],
    size: [BUTTON_M, BUTTON_M],
  }));
  const x0 = -w / 2 + TITLE_INSET_M;
  const x1 = n > 0 ? placed[0].center[0] - BUTTON_M / 2 - BUTTON_GAP_M : w / 2 - EDGE_M;
  const width = x1 - x0;
  return {
    bar: { size: [w, BAR_HEIGHT_M] },
    title: { center: [(x0 + x1) / 2, 0, TITLE_FORWARD_M], width, chars: Math.max(0, Math.floor(width / TITLE_CHAR_M + 1e-9)) },
    buttons: placed,
  };
}

/**
 * The title of a window: its name when it has one, else what its kind is.
 * @param {{ type: string }} what the window's content
 * @param {string} [name] a name; white space is made one space
 * @returns {string}
 */
export function titleOf(what, name) {
  const clean = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
  return clean || TITLES[what?.type] || 'Window';
}

/**
 * A title cut to fit, with three dots when it was cut.
 * @param {string} text the title
 * @param {number} chars how many characters fit
 * @returns {string}
 */
export function fitTitle(text, chars) {
  if (text.length <= chars) return text;
  if (chars >= 4) return `${text.slice(0, chars - 3).trimEnd()}...`;
  return text.slice(0, Math.max(0, chars));
}

/**
 * What a grab of the bar makes of the window's pose. The tilt is held inside its limit. No allocation when `out` is given.
 * @param {number[]} barPos where the bar is
 * @param {number} yaw the turn about the up axis
 * @param {number} pitch the tilt
 * @param {number[]} size the body's [width, height]
 * @param {{ pos: number[], rot: number[] }} [out] where the answer goes
 * @returns {{ pos: number[], rot: number[] }} out
 */
export function windowFromBar(barPos, yaw, pitch, size, out = { pos: [0, 0, 0], rot: [0, 0, 0, 1] }) {
  const tilt = clampTilt(pitch);
  turn(barRise(size, rise), yaw, tilt, lifted);
  for (let i = 0; i < 3; i++) out.pos[i] = barPos[i] + lifted[i];
  rotOf(yaw, tilt, out.rot);
  return out;
}

const angles = { yaw: 0, pitch: 0 };

/**
 * The way back from a window's pose to its bar. No allocation when `out` is given.
 * @param {number[]} pos the window's middle
 * @param {number[]} rot the window's turn
 * @param {number[]} size the body's [width, height]
 * @param {{ position: number[], yaw: number, pitch: number }} [out] where the answer goes
 * @returns {{ position: number[], yaw: number, pitch: number }} out
 */
export function barFromWindow(pos, rot, size, out = { position: [0, 0, 0], yaw: 0, pitch: 0 }) {
  anglesOf(rot, angles);
  const pitch = clampTilt(angles.pitch);
  turn(barRise(size, rise), angles.yaw, pitch, lifted);
  for (let i = 0; i < 3; i++) out.position[i] = pos[i] - lifted[i];
  out.yaw = angles.yaw;
  out.pitch = pitch;
  return out;
}

/**
 * Where "bring here" puts the bar, so that the middle of a level window hangs 0.15 m under the eyes.
 * @param {number[]} headPos where the head is
 * @param {number[]} headForward the head's forward direction
 * @param {number[]} size the body's [width, height]
 * @param {number} [k] how many windows were brought before this one in one go
 * @param {number[]} [out] where the answer goes
 * @returns {number[]} out
 */
export function bringPlace(headPos, headForward, size, k = 0, out = [0, 0, 0]) {
  return inFront(headPos, headForward, BRING_DISTANCE_M + k * BRING_STEP_M, MIDDLE_DROP_M - (size[1] / 2 + BAR_GAP_M + BAR_HEIGHT_M / 2), out);
}

/**
 * How far a window must rise so that its lowest edge is FLOOR_CLEARANCE_M above the floor.
 * @param {number[]} pos the window's middle
 * @param {number[]} rot the window's turn
 * @param {number[]} size the body's [width, height]
 * @returns {number} 0 or more
 */
export function floorLift(pos, rot, size) {
  anglesOf(rot, angles);
  return Math.max(0, FLOOR_CLEARANCE_M - (pos[1] - (size[1] / 2) * Math.abs(Math.cos(angles.pitch))));
}

/**
 * The middle of the resize grip, from the window's middle, in the window's own directions: on the lower right corner of the body.
 * @param {number[]} size the body's [width, height]
 * @param {number[]} [out] where the answer goes
 * @returns {number[]} out
 */
export function gripCenter(size, out = [0, 0, 0]) {
  out[0] = size[0] / 2;
  out[1] = -size[1] / 2;
  out[2] = BUTTON_FORWARD_M;
  return out;
}

/**
 * The width a grip dragged to `offset` gives. The window keeps its shape: the offset is projected on the diagonal.
 * @param {number[]} offset the grip's place minus the body's upper left corner, in the window's own directions
 * @param {number[]} size the body's [width, height]
 * @returns {number} a width within WIDTH_LIMITS; the present width when the offset is no two finite numbers
 */
export function widthFromGrip(offset, size) {
  const dx = offset?.[0];
  const dy = offset?.[1];
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return size[0];
  const [w, h] = size;
  const width = ((dx * w + -dy * h) / (w * w + h * h)) * w;
  return Math.min(WIDTH_LIMITS.max, Math.max(WIDTH_LIMITS.min, width));
}

const cornerShift = [0, 0, 0];
const cornerTurned = [0, 0, 0];
const cornerAngles = { yaw: 0, pitch: 0 };

/**
 * The window `width` wide with its middle moved so that the upper left corner of the body stays where it was. No allocation when `out` is given.
 * @param {number[]} pos the window's middle
 * @param {number[]} rot the window's turn
 * @param {number[]} size the body's [width, height]
 * @param {number} width the new width, held within WIDTH_LIMITS
 * @param {{ pos: number[], size: number[] }} [out] where the answer goes
 * @returns {{ pos: number[], size: number[] }} out
 */
export function resizeKeepingCorner(pos, rot, size, width, out = { pos: [0, 0, 0], size: [0, 0] }) {
  const w2 = Math.min(WIDTH_LIMITS.max, Math.max(WIDTH_LIMITS.min, width));
  const h2 = (w2 * size[1]) / size[0];
  anglesOf(rot, cornerAngles);
  cornerShift[0] = (w2 - size[0]) / 2;
  cornerShift[1] = -(h2 - size[1]) / 2;
  cornerShift[2] = 0;
  turn(cornerShift, cornerAngles.yaw, cornerAngles.pitch, cornerTurned);
  for (let i = 0; i < 3; i++) out.pos[i] = pos[i] + cornerTurned[i];
  out.size[0] = w2;
  out.size[1] = h2;
  return out;
}
