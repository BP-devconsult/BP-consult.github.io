// The frame meter (?fps=1): frames a second, the slowest frame, and the longest run of slow frames.
// No SDK import here, so this file can be unit-tested with plain Node.

/** A gap between two frames longer than this (seconds) is a slow frame: at 72 frames a second a frame takes 13.9 ms. */
export const SLOW_FRAME_S = 0.02;
/** The frames are counted over this many seconds. */
export const WINDOW_S = 1;
/** A gap longer than this (seconds) is a pause, not a frame: the headset was off the head, or its menu was up. */
export const PAUSE_S = 1;

/**
 * @returns {{
 *   frame(time: number): void,
 *   readonly fps: number,
 *   readonly slowestMs: number,
 *   readonly slowRunS: number,
 *   text(): string,
 *   line(): string,
 *   logged(): void,
 *   reset(): void,
 * }}
 */
export function createFrameMeter() {
  let last = null;     // the time of the frame before, or null before the first frame
  let start = 0;       // the start of the second being counted
  let count = 0;       // the frames counted in that second
  let rate = 0;        // frames a second, from the last whole second
  let slowestS = 0;    // the largest gap between two frames, in seconds
  let run = 0;         // the slow frames in a row that are going on now, in seconds
  let longestS = 0;    // the longest run of slow frames so far, in seconds

  /** Starts the count again from `time`; the slowest frame and the longest run are kept. */
  function restart(time) {
    last = time;
    start = time;
    count = 0;
    run = 0;
  }

  return {
    /** Tells the meter that a frame came at `time` (seconds). A time that is no number is ignored. */
    frame(time) {
      if (!Number.isFinite(time)) return;
      if (last === null) { restart(time); return; }
      const gap = time - last;
      if (gap <= 0 || gap > PAUSE_S) { restart(time); return; }
      last = time;
      count++;
      slowestS = Math.max(slowestS, gap);
      if (gap > SLOW_FRAME_S) {
        run += gap;
        longestS = Math.max(longestS, run);
      } else {
        run = 0;
      }
      if (time - start >= WINDOW_S) {
        rate = Math.round(count / (time - start));
        start = time;
        count = 0;
      }
    },
    /** Frames a second; 0 until a whole second is over. */
    get fps() { return rate; },
    /** The slowest frame, in whole milliseconds. */
    get slowestMs() { return Math.round(slowestS * 1000); },
    /** The longest run of slow frames, in seconds. */
    get slowRunS() { return longestS; },
    /** A short line for the screen, such as "72 fps, slowest 14 ms". */
    text() {
      return `${rate} fps, slowest ${Math.round(slowestS * 1000)} ms`;
    },
    /** The line for the log, such as "frames: 72 a second, slowest 14 ms, longest slow run 0.00 s". */
    line() {
      return `frames: ${rate} a second, slowest ${Math.round(slowestS * 1000)} ms, longest slow run ${longestS.toFixed(2)} s`;
    },
    /** After a log line: forgets the slowest frame and the longest run of slow frames; the count, the last frame and a run of slow frames still going on are kept. */
    logged() {
      slowestS = 0;
      longestS = 0;
    },
    /** Forgets everything, as at the start. */
    reset() {
      last = null;
      start = 0;
      count = 0;
      rate = 0;
      slowestS = 0;
      run = 0;
      longestS = 0;
    },
  };
}
