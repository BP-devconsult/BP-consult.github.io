// The page for check S13: twenty picture windows on an arc, and how a minute of frames is judged.
// No SDK import here, so plain Node can test this file.
import { PAUSE_S, SLOW_FRAME_S } from '../frame-meter.js';
import { rotOf } from './pose.js';

/** The id of the test room of the S13 page. */
export const S13_ROOM = 'rm_s130000000';
/** How long a run must last, in seconds. */
export const S13_SECONDS = 60;
/** The frames a second the headset must keep. */
export const S13_FPS = 72;
/** The size of each picture window. */
export const S13_SIZE = Object.freeze([0.5, 0.375]);

const rad = (degrees) => (degrees * Math.PI) / 180;

/**
 * The twenty windows of the test room: 5 columns on an arc 2 m around the middle, 4 rows, each facing the middle.
 * @param {string} openedAt the time the windows were opened, as text
 * @returns {object[]} whole Placement records
 */
export function s13Placements(openedAt) {
  return Array.from({ length: 20 }, (_, i) => {
    const yaw = rad(((i % 5) - 2) * 22);
    const row = Math.floor(i / 5);
    return {
      id: 'pl_s13' + String(i + 1).padStart(7, '0'), roomId: S13_ROOM, what: { type: 'item', id: null },
      pos: [2 * Math.sin(yaw), 0.85 + row * 0.45, -2 * Math.cos(yaw)], rot: rotOf(0 - yaw, 0), size: [...S13_SIZE], scroll: 0, textSize: 1,
      state: 'open', pinned: false, private: false, owner: { type: 'you', id: null }, openedAt,
    };
  });
}

/**
 * Judges one run of frames. A pause of more than PAUSE_S starts the run anew.
 * @param {{ seconds?: number, fps?: number }} [options] the length of the run and the least frames a second
 * @returns {{ frame: (timeS: number) => object|null }} the judge: gives the verdict once, at the first frame the run is long enough
 */
export function createS13Judge({ seconds = S13_SECONDS, fps = S13_FPS } = {}) {
  let last = null;
  let start = 0;
  let frames = 0;
  let slow = 0;
  let done = false;
  return {
    frame(time) {
      if (done || !Number.isFinite(time)) return null;
      if (last === null || time - last > PAUSE_S) { start = time; frames = 0; slow = 0; last = time; return null; }
      if (time - last > SLOW_FRAME_S) slow++;
      frames++;
      last = time;
      if (time - start < seconds) return null;
      done = true;
      const passed = frames >= Math.floor(fps * seconds * 0.995);
      const text = passed
        ? `Check S13 passed: ${frames} frames in ${seconds} seconds and ${slow} slow frames. You can take the headset off.`
        : `Check S13 did not pass: ${frames} frames in ${seconds} seconds, fewer than ${fps} a second, and ${slow} slow frames. Take the headset off and tell Claude these numbers.`;
      return { passed, frames, slow, text, line: `S13 frames ${frames} slow ${slow} ${passed ? 'passed' : 'not passed'}` };
    },
  };
}
