// How an orb looks at one moment: the size of its ball, the size of its glow, and how fast the ball turns.
// The orb breathes slowly, grows with sound (0 = silent, 1 = loud), swells a little while it listens, and while it
// thinks its ball turns four times as fast and its glow breathes on its own.
// No SDK import here, so this file can be unit-tested with plain Node.

/** How fast the ball turns, in radians a second. */
const TURN = 0.3;
const THINKING_TURN = TURN * 4;
/** How much larger the ball is while the orb listens. */
const LISTENING_SWELL = 0.08;
/** How far the glow of a thinking orb swings around its size, and how fast. */
const GLOW_SWING = 0.12, GLOW_SPEED = 4;

/**
 * @param state  'idle' | 'listening' | 'thinking' | 'speaking'; anything else looks idle
 * @param level  how loud the sound is that the orb shows: the person while it listens, its own voice while it speaks
 * @param time   seconds since the room started
 * @param out    is filled and handed back, so that a system can ask in every frame without making anything new
 * @returns {{ size: number, glow: number, turn: number }}  size and glow as multiples of the orb's own sizes
 */
export function orbLook(state, level, time, out) {
  const loud = Math.min(1, Math.max(0, Number(level) || 0));
  const size = 1 + loud * 0.8 + Math.sin(time * 2) * 0.03 + (state === 'listening' ? LISTENING_SWELL : 0);
  const thinking = state === 'thinking';
  out.size = size;
  out.glow = thinking ? size * (1 + GLOW_SWING * Math.sin(time * GLOW_SPEED)) : size;
  out.turn = thinking ? THINKING_TURN : TURN;
  return out;
}
