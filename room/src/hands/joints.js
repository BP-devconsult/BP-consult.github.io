// Reading a tracked hand: where its joints are in the room, and what the talk pinch needs to know of it.
// No SDK import here, so this file can be unit-tested with plain Node.

/** The WebXR names of the joints the room uses. */
export const JOINT_NAMES = {
  wrist: 'wrist',
  thumbTip: 'thumb-tip',
  indexTip: 'index-finger-tip',
  middleKnuckle: 'middle-finger-phalanx-proximal',
  middleMid: 'middle-finger-phalanx-intermediate',
  middleFar: 'middle-finger-phalanx-distal',
  middleTip: 'middle-finger-tip',
};

/**
 * The place of each joint the room uses in a list of joint names, or null when the list is no array or a name is missing.
 * @param {string[]} names
 * @returns {Record<keyof typeof JOINT_NAMES, number> | null}
 */
export function jointIndex(names) {
  if (!Array.isArray(names)) return null;
  const index = {};
  for (const key of Object.keys(JOINT_NAMES)) {
    const at = names.indexOf(JOINT_NAMES[key]);
    if (at < 0) return null;
    index[key] = at;
  }
  return index;
}

/**
 * The straight distance between two points.
 * @param {number[]} a
 * @param {number[]} b
 * @returns {number}
 */
export function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/**
 * Where a joint is in the room.
 * @param {ArrayLike<number>} grip the 16 numbers of the grip space's matrix in the room, column by column
 * @param {ArrayLike<number>} transforms 16 numbers for each joint, column by column, in the grip space
 * @param {number} joint the joint's place in the list
 * @param {number[]} [out]
 * @returns {number[]} the point, written into `out`
 */
export function jointPoint(grip, transforms, joint, out = [0, 0, 0]) {
  const at = joint * 16;
  const x = transforms[at + 12];
  const y = transforms[at + 13];
  const z = transforms[at + 14];
  out[0] = grip[0] * x + grip[4] * y + grip[8] * z + grip[12];
  out[1] = grip[1] * x + grip[5] * y + grip[9] * z + grip[13];
  out[2] = grip[2] * x + grip[6] * y + grip[10] * z + grip[14];
  return out;
}

/**
 * The joint's own up direction in the room, one metre long. Moving the grip does not turn it.
 * @param {ArrayLike<number>} grip
 * @param {ArrayLike<number>} transforms
 * @param {number} joint
 * @param {number[]} [out]
 * @returns {number[]} the direction, written into `out`
 */
export function jointUp(grip, transforms, joint, out = [0, 0, 0]) {
  const at = joint * 16 + 4;
  const x = transforms[at];
  const y = transforms[at + 1];
  const z = transforms[at + 2];
  out[0] = grip[0] * x + grip[4] * y + grip[8] * z;
  out[1] = grip[1] * x + grip[5] * y + grip[9] * z;
  out[2] = grip[2] * x + grip[6] * y + grip[10] * z;
  const length = Math.hypot(out[0], out[1], out[2]);
  if (length > 0) {
    out[0] /= length;
    out[1] /= length;
    out[2] /= length;
  }
  return out;
}

/**
 * What the talk pinch and the bubble need to know of one hand, in room places and metres.
 * @returns {{
 *   thumbMiddle: number,
 *   thumbIndex: number,
 *   straight: number,
 *   wrist: number[],
 *   up: number[],
 *   indexTip: number[],
 * }}
 */
export function createReading() {
  return { thumbMiddle: 0, thumbIndex: 0, straight: 0, wrist: [0, 0, 0], up: [0, 0, 1], indexTip: [0, 0, 0] };
}

/** Scratch places for readHand, so that a reading handed in makes no new arrays. */
const scratch = { thumb: [0, 0, 0], middleTip: [0, 0, 0], knuckle: [0, 0, 0], mid: [0, 0, 0], far: [0, 0, 0] };

/**
 * Fills a reading from a hand's joints.
 * @param {ArrayLike<number>} grip
 * @param {ArrayLike<number>} transforms
 * @param {Record<keyof typeof JOINT_NAMES, number>} index the places from jointIndex
 * @param {ReturnType<typeof createReading>} [out] a reading to fill; it makes no new arrays
 * @returns {ReturnType<typeof createReading>} the reading `out`
 */
export function readHand(grip, transforms, index, out = createReading()) {
  const thumb = jointPoint(grip, transforms, index.thumbTip, scratch.thumb);
  const middleTip = jointPoint(grip, transforms, index.middleTip, scratch.middleTip);
  const knuckle = jointPoint(grip, transforms, index.middleKnuckle, scratch.knuckle);
  const mid = jointPoint(grip, transforms, index.middleMid, scratch.mid);
  const far = jointPoint(grip, transforms, index.middleFar, scratch.far);
  jointPoint(grip, transforms, index.indexTip, out.indexTip);
  const bones = distance(knuckle, mid) + distance(mid, far) + distance(far, middleTip);
  out.thumbMiddle = distance(thumb, middleTip);
  out.thumbIndex = distance(thumb, out.indexTip);
  out.straight = bones > 0 ? distance(knuckle, middleTip) / bones : 0;
  jointPoint(grip, transforms, index.wrist, out.wrist);
  jointUp(grip, transforms, index.wrist, out.up);
  return out;
}
