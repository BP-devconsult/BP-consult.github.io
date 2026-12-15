// The talk pinch of a hand: thumb and middle finger together, held for a moment. Fed with readings of a hand as
// hands/joints.js makes them, 72 times a second.
// No SDK import here, so this file can be unit-tested with plain Node.

/** The pinch starts when the thumb and middle fingertips are closer than this (metres): 1.5 cm. */
export const START_M = 0.015;
/** A talk ends when the fingertips are further apart than this (metres): 3 cm. */
export const END_M = 0.03;
/** The pinch must be held this long (seconds) before the talk starts: a slip of a tenth of a second starts nothing. */
export const HOLD_S = 0.15;
/** The index fingertip must be further than this (metres) from the thumb, or the hand is pointing, not pinching. */
export const INDEX_CLEAR_M = 0.025;
/** The middle finger must be at least this straight (0 to 1), or the hand is a fist or a rest on a curled finger. */
export const STRAIGHT_MIN = 0.6;
/** A talking hand that is not seen for this long (seconds) has let go. */
export const LOST_S = 1.5;

/** @typedef {{ thumbMiddle: number, thumbIndex: number, straight: number, select?: boolean }} PinchHand */

/** Reads whether a hand is there: a reading with the three numbers that count. */
function seen(hand) {
  return hand != null && Number.isFinite(hand.thumbMiddle) && Number.isFinite(hand.thumbIndex) && Number.isFinite(hand.straight);
}

/**
 * The talk pinch of one hand: it answers 'start' when a talk begins and 'end' when it stops.
 * @returns {{
 *   step(hand: PinchHand | null, now: number): 'start' | 'end' | null,
 *   readonly talking: boolean,
 *   reset(): void,
 * }}
 */
export function createPinch() {
  let state = 'open';  // 'open', 'held' (pinched, not long enough yet) or 'talking'
  let start = 0;       // when the pinch closed, in seconds
  let lastSeen = 0;    // when the hand was last seen talking, in seconds

  return {
    /**
     * Steps the pinch with one frame of the hand.
     * @param {PinchHand | null} hand the hand's reading, or null when it is not in view
     * @param {number} now the time in seconds
     * @returns {'start' | 'end' | null} what changed
     */
    step(hand, now) {
      const here = seen(hand);
      const pinched = here && hand.thumbMiddle < START_M && hand.thumbIndex > INDEX_CLEAR_M
        && hand.straight >= STRAIGHT_MIN && !hand.select;
      if (state === 'talking') {
        if (here) {
          lastSeen = now;
          if (hand.thumbMiddle > END_M) { state = 'open'; return 'end'; }
          return null;
        }
        if (now - lastSeen >= LOST_S) { state = 'open'; return 'end'; }
        return null;
      }
      if (!pinched) { state = 'open'; return null; }
      if (state === 'open') { state = 'held'; start = now; return null; }
      if (now - start >= HOLD_S) { state = 'talking'; lastSeen = now; return 'start'; }
      return null;
    },
    /** Whether a talk is running now. */
    get talking() { return state === 'talking'; },
    /** Opens the hand without a word: a talk that runs is let go, and nothing is told. */
    reset() { state = 'open'; },
  };
}

/**
 * The talk button of both hands: the talk runs while either hand talks.
 * @param {(held: boolean) => void} hold called once each time the talk starts (true) or ends (false)
 * @returns {{
 *   step(hands: { left?: PinchHand | null, right?: PinchHand | null } | null, now: number): void,
 *   readonly talking: boolean,
 *   reset(): void,
 * }}
 */
export function createHandsTalk(hold) {
  const left = createPinch();
  const right = createPinch();
  let talking = false;   // what hold was last told

  /** Tells `hold` when the talk changed. */
  function tell() {
    const now = left.talking || right.talking;
    if (now === talking) return;
    talking = now;
    hold(now);
  }

  return {
    /**
     * Steps both hands with one frame.
     * @param {{ left?: PinchHand | null, right?: PinchHand | null } | null} hands a missing hand counts as not in view
     * @param {number} now the time in seconds
     */
    step(hands, now) {
      left.step(hands?.left ?? null, now);
      right.step(hands?.right ?? null, now);
      tell();
    },
    /** Whether a talk is running now. */
    get talking() { return talking; },
    /** Lets go of both hands; a talk that runs is let go with `hold(false)`. */
    reset() {
      left.reset();
      right.reset();
      tell();
    },
  };
}
