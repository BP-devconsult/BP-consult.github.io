// Where the person left each window, kept in the headset's browser, so that the windows stay where they were after a reload.
// No SDK import here, so this file can be unit-tested with plain Node.

import { ROOM_BOX, clampTilt, holdInRoom } from './pose.js';

/** The browser key that keeps the windows' poses. */
export const WINDOWS_KEY = 'claudeRoomWindows';

const VERSION = 1;

/** @param {unknown} v @returns {boolean} a plain object, not an array and not null */
function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Rounds to four decimals: a tenth of a millimetre, far closer than a degree. */
function round4(n) {
  return Math.round(n * 1e4) / 1e4;
}

/**
 * The pose tidied for keeping, or null when no window can have it: the place must be three finite numbers in
 * reach of the room (out past ROOM_BOX on x or z, over its top or under the floor is no place), and the two angles
 * finite numbers. A place between the floor and ROOM_BOX's low edge is lifted to it. The turn is brought into -π..π
 * and the tilt into its limit.
 * @param {unknown} pose a pose as it is kept: { position, yaw, pitch }
 * @returns {{ position: number[], yaw: number, pitch: number } | null}
 */
function tidy(pose) {
  if (!isObject(pose) || !Array.isArray(pose.position) || pose.position.length !== 3) return null;
  const [x, y, z] = pose.position;
  const numbers = [x, y, z, pose.yaw, pose.pitch];
  if (!numbers.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  if (x < ROOM_BOX.min[0] || x > ROOM_BOX.max[0] || z < ROOM_BOX.min[2] || z > ROOM_BOX.max[2] || y < 0 || y > ROOM_BOX.max[1]) return null;
  const [hx, hy, hz] = holdInRoom([x, y, z]);
  const yaw = Math.atan2(Math.sin(pose.yaw), Math.cos(pose.yaw));
  return { position: [round4(hx), round4(hy), round4(hz)], yaw: round4(yaw), pitch: round4(clampTilt(pose.pitch)) };
}

/**
 * What is kept under WINDOWS_KEY, as its windows, or null when what is kept is no such text (or the browser keeps nothing).
 * @param {{ getItem(key: string): string | null }} storage
 * @returns {Record<string, unknown> | null}
 */
function readKept(storage) {
  try {
    const kept = JSON.parse(storage.getItem(WINDOWS_KEY));
    if (!isObject(kept) || kept.v !== VERSION || !isObject(kept.windows)) return null;
    return kept.windows;
  } catch {
    return null;
  }
}

/**
 * The pose that was kept for a window.
 * @param {{ getItem(key: string): string | null }} storage the browser's storage
 * @param {string} id the window's name
 * @returns {{ position: number[], yaw: number, pitch: number } | null} null when nothing believable is kept
 */
export function loadPose(storage, id) {
  const windows = readKept(storage);
  if (!windows || !Object.hasOwn(windows, id)) return null;
  return tidy(windows[id]);
}

/**
 * Keeps the pose of a window, and leaves the poses of the other windows as they are.
 * @param {{ getItem(key: string): string | null, setItem(key: string, value: string): void }} storage the browser's storage
 * @param {string} id the window's name
 * @param {{ position: number[], yaw: number, pitch: number }} pose where the window is and how it turns and tilts
 * @returns {boolean} false for a pose that no window can have, and when the browser keeps nothing
 */
export function savePose(storage, id, pose) {
  const next = tidy(pose);
  if (!next) return false;
  try {
    const windows = readKept(storage) ?? {};
    windows[id] = next;
    storage.setItem(WINDOWS_KEY, JSON.stringify({ v: VERSION, windows }));
    return true;
  } catch {
    return false;
  }
}
