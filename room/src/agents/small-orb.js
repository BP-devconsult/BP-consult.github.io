// The small orb on a chat window: where it hangs on the window's title bar and which state it shows. The drawing is in
// chat-window-system.js. No SDK import here, so plain Node can test this file.
import { BAR_GAP_M, BAR_HEIGHT_M, TITLE_FORWARD_M } from '../windows/frame.js';

/** The ring across, in meters. */
export const SMALL_ORB_M = 0.05;
/** The icon's side, in the ring's middle. */
export const SMALL_ICON_M = 0.024;
/** From the ring to the bar's left end. */
export const SMALL_ORB_GAP_M = 0.005;

/**
 * The orb's middle in the window body's own directions: just outside the bar's left end, at the bar's height.
 * @param {number[]} size the window's [width, height]
 * @param {number[]} [out] where the answer goes
 * @returns {number[]} out
 */
export function smallOrbPlace(size, out = [0, 0, 0]) {
  out[0] = -size[0] / 2 - SMALL_ORB_GAP_M - SMALL_ORB_M / 2;
  out[1] = size[1] / 2 + BAR_GAP_M + BAR_HEIGHT_M / 2;
  out[2] = TITLE_FORWARD_M;
  return out;
}

/**
 * The state the small orb of an agent shows: that of its newest session in this room, or 'idle'.
 * @param {{ newestOf(agentId: string): string | null, sessionRecord(sessionId: string): ({ state: string } | null) }} roster
 * @param {string} agentId
 * @returns {string}
 */
export function smallOrbState(roster, agentId) {
  return roster.sessionRecord(roster.newestOf(agentId))?.state ?? 'idle';
}
