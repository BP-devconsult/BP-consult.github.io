// The rules of the dock: a row of tiles, one for each minimized window, hanging in front of the person below the eyes.
// No SDK import and no browser here, so this file can be unit-tested with plain Node.
import { TITLE_CHAR_M } from './frame.js';
import { faceMeAngles, holdInRoom, inFront } from './pose.js';

/** Tiles in one row. */
export const DOCK_COLUMNS = 5;
/** A tile's width (meters). */
export const TILE_W_M = 0.2;
/** A tile's height (meters). */
export const TILE_H_M = 0.06;
/** The gap between two tiles. */
export const TILE_GAP_M = 0.01;
/** How far ahead of the eyes the dock hangs. */
export const DOCK_DISTANCE_M = 0.8;
/** How far under the eyes the dock hangs. */
export const DOCK_DROP_M = 0.45;
/** The characters of a title that fit on a tile. */
export const TILE_CHARS = Math.floor((TILE_W_M - 2 * 0.01) / TITLE_CHAR_M + 1e-9);

const MOST_TILES = 20;
const NO_RISE = [0, 0, 0];
const face = { yaw: 0, pitch: 0 };

/**
 * The middles of the tiles in the dock's own directions, left to right in rows of DOCK_COLUMNS from the top down, each row centered.
 * @param {number} n how many tiles; at most 20 are laid out
 * @returns {number[][]} a new list of [x, y, 0]; empty when n is no whole number of 1 or more
 */
export function dockLayout(n) {
  if (!Number.isInteger(n) || n < 1) return [];
  const count = Math.min(n, MOST_TILES);
  const tiles = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / DOCK_COLUMNS);
    const inRow = Math.min(DOCK_COLUMNS, count - row * DOCK_COLUMNS);
    const column = i - row * DOCK_COLUMNS;
    tiles.push([(column - (inRow - 1) / 2) * (TILE_W_M + TILE_GAP_M), -row * (TILE_H_M + TILE_GAP_M), 0]);
  }
  return tiles;
}

/**
 * Where the dock hangs: ahead of the head and under the eyes, held in the room, its middle looking at the head.
 * @param {number[]} headPos where the head is
 * @param {number[]} headForward the head's forward direction
 * @param {{ position: number[], yaw: number, pitch: number }} [out] where the answer goes
 * @returns {{ position: number[], yaw: number, pitch: number }} out
 */
export function dockPlace(headPos, headForward, out = { position: [0, 0, 0], yaw: 0, pitch: 0 }) {
  inFront(headPos, headForward, DOCK_DISTANCE_M, DOCK_DROP_M, out.position);
  holdInRoom(out.position, out.position);
  faceMeAngles(out.position, NO_RISE, headPos, face);
  out.yaw = face.yaw;
  out.pitch = face.pitch;
  return out;
}
