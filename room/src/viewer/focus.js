// What the room says it looks at (A2-21): the window the head faces, or the window a ray points at, sent to the bridge as `focus` at most
// twice a second, so that "close this" needs no name. Plain functions: no scene, no socket; the clock and the link are handed in.

/** The cone of the head's gaze, in degrees from straight ahead. */
export const GAZE_DEGREES = 25;
/** The least time between two focus messages (milliseconds): two a second. */
export const FOCUS_GAP_MS = 500;
/** The head counts as moved after this many meters, or a turn of about 10 degrees (a smaller shake is the same place). */
const HEAD_STEP = 0.25;
const HEAD_TURN_COS = Math.cos((10 * Math.PI) / 180);
const SAME = 0.02; // a pointer that moved less than this on the window's face is the same pointer

/**
 * The window the head faces most squarely, or null when none is inside the cone in front.
 * @param {{ position: number[], forward: number[] }} head
 * @param {{ id: string, pos: number[] }[]} windows the open windows, with their middles
 */
export function gazeTarget(head, windows, degrees = GAZE_DEGREES) {
  const fl = Math.hypot(head.forward[0], head.forward[1], head.forward[2]);
  if (!(fl > 0)) return null;
  const least = Math.cos((degrees * Math.PI) / 180);
  let best = null;
  let bestCos = least;
  for (const w of windows) {
    const dx = w.pos[0] - head.position[0];
    const dy = w.pos[1] - head.position[1];
    const dz = w.pos[2] - head.position[2];
    const dl = Math.hypot(dx, dy, dz);
    if (!(dl > 0.05)) continue;
    const c = (dx * head.forward[0] + dy * head.forward[1] + dz * head.forward[2]) / (dl * fl);
    if (c > bestCos) { bestCos = c; best = w.id; }
  }
  return best;
}

/**
 * @param {{ send: (message: object) => boolean, now: () => number, gapMs?: number }} parts
 * @returns {{ update(placementId: string | null, pointer: { placementId: string, u: number, v: number } | null, head?: { position: number[], forward: number[] }, space?: string | null): boolean, forget(): void }}
 *   update is called often (every frame); it sends only when what is looked at changed and the gap since the last message is over
 */
export function createFocusSender({ send, now, gapMs = FOCUS_GAP_MS }) {
  let last = null; // what the bridge was told: { placementId, pointer, head }
  let lastAt = -Infinity;
  const sameHead = (a, b) => {
    if (!a || !b) return !a && !b;
    const d = Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1], a.pos[2] - b.pos[2]);
    const la = Math.hypot(...a.forward) || 1;
    const lb = Math.hypot(...b.forward) || 1;
    const dot = (a.forward[0] * b.forward[0] + a.forward[1] * b.forward[1] + a.forward[2] * b.forward[2]) / (la * lb);
    return d < HEAD_STEP && dot > HEAD_TURN_COS;
  };
  const same = (a, b) => {
    if (a.placementId !== b.placementId || a.space !== b.space) return false;
    if (!sameHead(a.head, b.head)) return false;
    if (!a.pointer || !b.pointer) return !a.pointer && !b.pointer;
    return a.pointer.placementId === b.pointer.placementId && Math.abs(a.pointer.u - b.pointer.u) < SAME && Math.abs(a.pointer.v - b.pointer.v) < SAME;
  };
  return {
    update(placementId, pointer, head, space) {
      const next = { placementId, pointer: pointer ?? null, space: typeof space === 'string' && space !== '' ? space : null, head: head && [...head.position, ...head.forward].every(Number.isFinite) ? { pos: [...head.position], forward: [...head.forward] } : null };
      if (last !== null && same(last, next)) return false;
      const t = now();
      if (t - lastAt < gapMs) return false;
      const message = { type: 'focus', placementId, ...(next.pointer ? { pointer: { placementId: next.pointer.placementId, u: next.pointer.u, v: next.pointer.v } } : {}),
        ...(next.head ? { head: next.head } : {}), ...(next.space ? { space: next.space } : {}) };
      if (send(message) !== true) return false; // not taken: the next update tries again
      last = next;
      lastAt = t;
      return true;
    },
    forget() { last = null; lastAt = -Infinity; },
  };
}
