// The bubble at the wrist: how it looks in each state of the talk button, where it floats, and the tap on it.
// No SDK import here, so this file can be unit-tested with plain Node.

/** The bubble's radius (metres). */
export const BUBBLE_RADIUS_M = 0.012;
/** How far above the back of the wrist the bubble floats (metres): 6 cm. */
export const BUBBLE_RISE_M = 0.06;
/** A fingertip nearer than this (metres) to the bubble taps it: 3.5 cm. */
export const TAP_NEAR_M = 0.035;
/** A fingertip must first go further away than this (metres) before it can tap again: 7 cm. */
export const TAP_FAR_M = 0.07;

/** The color of the bubble in each state of the talk button. */
export const BUBBLE_COLORS = {
  idle: '#9aa0aa',
  starting: '#fafaf7',
  listening: '#d97757',
  sending: '#fafaf7',
  answer: '#8fb8ff',
};

/**
 * How the bubble looks now: its color and its size (1 is its own size).
 * @param {string} state one of the keys of BUBBLE_COLORS; any other state looks like 'idle'
 * @param {number} level the voice's level, from 0 to 1; not a number counts as 0
 * @param {number} time the time in seconds, for the pulses
 * @param {{ color?: string, scale?: number }} [out] the object to write the look into
 * @returns {{ color: string, scale: number }} `out`
 */
export function bubbleLook(state, level, time, out = {}) {
  const key = Object.hasOwn(BUBBLE_COLORS, state) ? state : 'idle';
  const loud = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
  out.color = BUBBLE_COLORS[key];
  switch (key) {
    case 'listening': out.scale = 1.3 + 0.7 * loud; break;
    case 'starting': out.scale = 1 + 0.15 * Math.sin(2 * Math.PI * time); break;
    case 'sending': out.scale = 1.15 + 0.2 * Math.sin(2 * Math.PI * 3 * time); break;
    case 'answer': out.scale = 1.2 + 0.15 * Math.sin(2 * Math.PI * time); break;
    default: out.scale = 1;
  }
  return out;
}

/**
 * Where the bubble floats: above the back of the wrist, along the way out of the hand.
 * @param {number[]} wrist the wrist's place in the room
 * @param {number[]} up the way out of the back of the hand, one metre long
 * @param {number[]} [out]
 * @returns {number[]} the place, written into `out`
 */
export function bubblePlace(wrist, up, out = [0, 0, 0]) {
  for (let i = 0; i < 3; i++) out[i] = wrist[i] + up[i] * BUBBLE_RISE_M;
  return out;
}

/**
 * The tap on the bubble: a fingertip that comes from far away to near the bubble taps it once.
 * @param {{ near?: number, far?: number }} [limits] the distances in metres
 * @returns {{ step(distance: number): boolean, reset(): void }}
 */
export function createTap({ near = TAP_NEAR_M, far = TAP_FAR_M } = {}) {
  let ready = false;   // the fingertip has been far away since the last tap

  return {
    /**
     * Steps the tap with the fingertip's distance to the bubble.
     * @param {number} distance metres; not a number (such as no hand in view) is not near
     * @returns {boolean} true when the fingertip taps the bubble now
     */
    step(distance) {
      if (!Number.isFinite(distance)) { ready = false; return false; }
      if (distance > far) { ready = true; return false; }
      if (distance < near && ready) { ready = false; return true; }
      return false;
    },
    /** Forgets that the fingertip was far away. */
    reset() { ready = false; },
  };
}
