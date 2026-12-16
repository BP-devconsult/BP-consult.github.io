// The angles and places of a window: how it turns and tilts, where it faces the head, where it goes in front of the person, and the eased move to a new pose.
// No SDK import here, so this file can be unit-tested with plain Node.

/** A window's tilt is held between minus and plus this many radians: 60 degrees, so it is never edge-on or upside down. */
export const TILT_LIMIT = 1.05;
/** A window is never closer than this to the head (metres): 0.6 m. */
export const MIN_DISTANCE_M = 0.6;
/** A window further than this many radians from straight ahead is behind the person: 100 degrees either way. */
export const HALF_VIEW = (100 * Math.PI) / 180;
/** A move the room makes on its own takes this long (seconds). */
export const EASE_S = 0.4;
/** A window's grab bar (its lowest part) and the orb are never lower than this above the floor (metres): 0.15 m. */
export const FLOOR_CLEARANCE_M = 0.15;
/** Where a grab bar or the orb can be: 10 m out either way, from 0.15 m to 3 m high. The scene file's drag limits say the same. */
export const ROOM_BOX = Object.freeze({ min: Object.freeze([-10, FLOOR_CLEARANCE_M, -10]), max: Object.freeze([10, 3, 10]) });

/**
 * A place held inside ROOM_BOX: each of its three numbers is brought to the nearest edge if it lies outside.
 * @param {number[]} position the place [x, y, z] in metres
 * @param {number[]} [out] where the answer goes; may be `position` itself
 * @returns {number[]} out
 */
export function holdInRoom(position, out = [0, 0, 0]) {
  for (let i = 0; i < 3; i++) out[i] = Math.min(ROOM_BOX.max[i], Math.max(ROOM_BOX.min[i], position[i]));
  return out;
}

/**
 * Holds a tilt inside its limit. What is no finite number is a flat window.
 * @param {number} pitch the tilt in radians, positive when the top leans towards the person
 * @returns {number}
 */
export function clampTilt(pitch) {
  if (!Number.isFinite(pitch)) return 0;
  return Math.min(TILT_LIMIT, Math.max(-TILT_LIMIT, pitch));
}

/**
 * Turns a vector: first tilted about the X axis by `pitch`, then turned about the Y axis (the up axis) by `yaw`.
 * A window never rolls, so there is no third angle.
 * @param {number[]} v the vector [x, y, z]
 * @param {number} yaw the turn about the up axis, in radians
 * @param {number} pitch the tilt about X, in radians, positive when the top comes towards the person
 * @param {number[]} [out] where the answer goes
 * @returns {number[]} out
 */
export function turn(v, yaw, pitch, out = [0, 0, 0]) {
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const y = v[1] * cp - v[2] * sp;
  const z = v[1] * sp + v[2] * cp;
  const x = v[0];
  out[0] = x * cy + z * sy;
  out[1] = y;
  out[2] = -x * sy + z * cy;
  return out;
}

/**
 * The turn and tilt that make the middle of a window look at the head. The window hangs from its grab bar, so
 * the middle moves with the angles: four rounds of correction settle it.
 * @param {number[]} barPos where the grab bar is [x, y, z] in metres
 * @param {number[]} rise the way from the grab bar to the middle of the window, in the bar's own directions
 * @param {number[]} headPos where the head is [x, y, z] in metres
 * @param {{ yaw: number, pitch: number }} [out] where the answer goes
 * @returns {{ yaw: number, pitch: number }} out
 */
export function faceMeAngles(barPos, rise, headPos, out = { yaw: 0, pitch: 0 }) {
  let yaw = 0, pitch = 0;
  for (let round = 0; round < 4; round++) {
    const lifted = turn(rise, yaw, pitch);
    const dx = headPos[0] - (barPos[0] + lifted[0]);
    const dy = headPos[1] - (barPos[1] + lifted[1]);
    const dz = headPos[2] - (barPos[2] + lifted[2]);
    const flat = Math.hypot(dx, dz);
    if (flat > 1e-6) yaw = Math.atan2(dx, dz);
    pitch = clampTilt(-Math.atan2(dy, flat));
  }
  out.yaw = yaw;
  out.pitch = pitch;
  return out;
}

/**
 * The level way the head looks: its forward direction without the up part, made one long. A head that looks
 * straight up or down has no level way, and the way is taken as straight ahead.
 * @param {number[]} headForward the forward direction of the head
 * @returns {{ x: number, z: number, level: boolean }} level is false when the head looks straight up or down
 */
function levelWay(headForward) {
  const length = Math.hypot(headForward[0], headForward[2]);
  if (length > 0.1) return { x: headForward[0] / length, z: headForward[2] / length, level: true };
  return { x: 0, z: -1, level: false };
}

/**
 * A place in front of the person: along the level way they look, at the distance given, a little below the eyes if asked.
 * @param {number[]} headPos where the head is [x, y, z] in metres
 * @param {number[]} headForward the forward direction of the head
 * @param {number} distance how far in front, in metres; never less than MIN_DISTANCE_M
 * @param {number} [drop] how far below the eyes, in metres
 * @param {number[]} [out] where the answer goes
 * @returns {number[]} out
 */
export function inFront(headPos, headForward, distance, drop = 0, out = [0, 0, 0]) {
  const way = levelWay(headForward);
  const far = Number.isFinite(distance) ? Math.max(MIN_DISTANCE_M, distance) : MIN_DISTANCE_M;
  out[0] = headPos[0] + way.x * far;
  out[1] = headPos[1] - drop;
  out[2] = headPos[2] + way.z * far;
  return out;
}

/**
 * Whether a window has to be brought back: it is too close to the head, or behind the person.
 * @param {number[]} windowPos where the window is [x, y, z] in metres
 * @param {number[]} headPos where the head is [x, y, z] in metres
 * @param {number[]} headForward the forward direction of the head
 * @returns {boolean}
 */
export function needsRescue(windowPos, headPos, headForward) {
  const dx = windowPos[0] - headPos[0];
  const dy = windowPos[1] - headPos[1];
  const dz = windowPos[2] - headPos[2];
  if (Math.hypot(dx, dy, dz) < MIN_DISTANCE_M) return true;
  const way = levelWay(headForward);
  if (!way.level) return false;
  const level = Math.hypot(dx, dz);
  if (level < 1e-6) return false;
  const cos = Math.min(1, Math.max(-1, (way.x * dx + way.z * dz) / level));
  return Math.acos(cos) > HALF_VIEW;
}

/**
 * The ease of a move: slow at both ends, half way at half time.
 * @param {number} t the time through the move, 0 to 1; what is no finite number counts as the end
 * @returns {number} 0 to 1
 */
export function ease(t) {
  const x = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 1;
  return x * x * (3 - 2 * x);
}

/**
 * One step of a move from a pose to another. The place and the tilt go straight; the turn goes the short way round.
 * @param {{ position: number[], yaw: number, pitch: number }} from the pose at the start
 * @param {{ position: number[], yaw: number, pitch: number }} to the pose at the end
 * @param {number} t the time through the move, 0 to 1
 * @param {{ position: number[], yaw: number, pitch: number }} [out] where the answer goes
 * @returns {{ position: number[], yaw: number, pitch: number }} out
 */
export function easePose(from, to, t, out = { position: [0, 0, 0], yaw: 0, pitch: 0 }) {
  const k = ease(t);
  for (let i = 0; i < 3; i++) out.position[i] = from.position[i] + (to.position[i] - from.position[i]) * k;
  let difference = (to.yaw - from.yaw) % (2 * Math.PI);
  if (difference > Math.PI) difference -= 2 * Math.PI;
  else if (difference < -Math.PI) difference += 2 * Math.PI;
  out.yaw = from.yaw + difference * k;
  out.pitch = from.pitch + (to.pitch - from.pitch) * k;
  return out;
}

/**
 * The turn of a window that is turned by `yaw` about the up axis and then tilted by `pitch`, with no roll.
 * It is the quaternion three.js makes for `rotation.set(pitch, yaw, 0)` with the order 'YXZ'.
 * @param {number} yaw the turn about the up axis, in radians
 * @param {number} pitch the tilt about X, in radians
 * @param {number[]} [out] where the answer goes [x, y, z, w]
 * @returns {number[]} out
 */
export function rotOf(yaw, pitch, out = [0, 0, 0, 1]) {
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2);
  const cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2);
  // The "+ 0" turns a minus zero into a plain zero.
  out[0] = sp * cy + 0;
  out[1] = cp * sy + 0;
  out[2] = -sp * sy + 0;
  out[3] = cp * cy + 0;
  return out;
}

/**
 * The way back from a turn to its two angles. A roll in the turn is dropped. The turn is read from the bar's own
 * right-hand axis, which a tilt does not move, and the tilt is the whole angle about that axis (up to 180 degrees),
 * so a window tipped past upright keeps the way it faced.
 * @param {number[]} rot the turn [x, y, z, w], one long
 * @param {{ yaw: number, pitch: number }} [out] where the answer goes
 * @returns {{ yaw: number, pitch: number }} out
 */
export function anglesOf(rot, out = { yaw: 0, pitch: 0 }) {
  const x = rot[0], y = rot[1], z = rot[2], w = rot[3];
  const yaw = Math.atan2(2 * (w * y - x * z), 1 - 2 * (y * y + z * z));
  const normalX = 2 * (x * z + w * y);
  const normalZ = 1 - 2 * (x * x + y * y);
  out.yaw = yaw;
  out.pitch = Math.atan2(2 * (w * x - y * z), normalX * Math.sin(yaw) + normalZ * Math.cos(yaw));
  return out;
}
