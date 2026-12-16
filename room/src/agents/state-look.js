// How an agent's state reads at a glance: a ring color, a motion and an icon for each of the six states, the sound of a chime,
// the red "No prompts" label, and a watch that says when an agent has just come to need you, finished or gone into trouble.
// No import here, so plain Node can test this file.

/** The six states of an agent, in the order the room shows them. */
export const AGENT_STATES = Object.freeze(['idle', 'working', 'blocked', 'done', 'trouble', 'stopped']);

/**
 * How each state looks: a ring color, a motion ('steady', 'turning' or 'pulse'), an icon, the words beside it and whether it chimes.
 * The icon and the motion tell the states apart as well as the color does.
 */
export const STATE_LOOK = Object.freeze({
  idle: Object.freeze({ ring: '#9aa0aa', motion: 'steady', icon: 'none', words: '', chime: false }),
  working: Object.freeze({ ring: '#8fb8ff', motion: 'turning', icon: 'dots', words: 'working', chime: false }),
  blocked: Object.freeze({ ring: '#f2a33a', motion: 'pulse', icon: 'hand', words: 'needs you', chime: true }),
  done: Object.freeze({ ring: '#5fd38d', motion: 'steady', icon: 'check', words: 'done', chime: true }),
  trouble: Object.freeze({ ring: '#e5484d', motion: 'steady', icon: 'exclamation', words: 'trouble', chime: true }),
  stopped: Object.freeze({ ring: '#6b6f78', motion: 'steady', icon: 'square', words: 'stopped', chime: false }),
});

/** The state every value the room does not know counts as. */
const IDLE = 'idle';

/** A turning ring turns this many radians a second. */
export const RING_TURN = 1.6;
/** A pulsing ring swells this many times a second. */
export const PULSE_HZ = 1.2;

const TAU = 2 * Math.PI;

/**
 * The state a value stands for: one of the six, or 'idle' for anything else.
 * @param {unknown} state
 * @returns {string}
 */
function countedState(state) {
  return typeof state === 'string' && Object.hasOwn(STATE_LOOK, state) ? state : IDLE;
}

/**
 * The look of a state. A state the room does not know looks idle.
 * @param {unknown} state
 * @returns {{ ring: string, motion: string, icon: string, words: string, chime: boolean }}
 */
export function lookOf(state) {
  return STATE_LOOK[countedState(state)];
}

/**
 * Where a ring is in its motion at a time. Fills `out` and hands it back, so a system can ask every frame without making anything new.
 * A 'steady' ring, and any motion the room does not know, stands still: turn 0, scale 1, glow 1.
 * @param {string} motion 'steady', 'turning' or 'pulse'
 * @param {number} time seconds
 * @param {{ turn: number, scale: number, glow: number }} out where the answer goes
 * @returns {{ turn: number, scale: number, glow: number }} out
 */
export function ringAt(motion, time, out) {
  if (motion === 'turning') {
    out.turn = (((time * RING_TURN) % TAU) + TAU) % TAU;
    out.scale = 1;
    out.glow = 1;
  } else if (motion === 'pulse') {
    const s = (1 + Math.sin(TAU * PULSE_HZ * time)) / 2;
    out.turn = 0;
    out.scale = 1 + 0.12 * s;
    out.glow = 0.7 + 0.3 * s;
  } else {
    out.turn = 0;
    out.scale = 1;
    out.glow = 1;
  }
  return out;
}

/** The volume of every chime, a little above silence and well below loud: 0.12 of full scale. */
export const CHIME_GAIN = 0.12;

/**
 * The notes of each chime: a frequency in hertz, when the note starts and how long it lasts, in seconds from the start of the chime.
 * A chime is at most 0.6 s long.
 */
export const CHIMES = Object.freeze({
  blocked: Object.freeze([
    Object.freeze({ hz: 659.25, at: 0, seconds: 0.14 }),
    Object.freeze({ hz: 880, at: 0.16, seconds: 0.22 }),
  ]),
  done: Object.freeze([
    Object.freeze({ hz: 523.25, at: 0, seconds: 0.12 }),
    Object.freeze({ hz: 659.25, at: 0.13, seconds: 0.12 }),
    Object.freeze({ hz: 783.99, at: 0.26, seconds: 0.24 }),
  ]),
  trouble: Object.freeze([
    Object.freeze({ hz: 440, at: 0, seconds: 0.2 }),
    Object.freeze({ hz: 329.63, at: 0.22, seconds: 0.3 }),
  ]),
});

/**
 * The red label a session wears when its permission level is 'none' (no prompts). Every other level wears no label.
 * @param {unknown} permission the permission level
 * @returns {{ text: string, color: string } | null}
 */
export function labelOf(permission) {
  return permission === 'none' ? { text: 'No prompts', color: '#e5484d' } : null;
}

/**
 * A watch over the states of many sessions. It remembers the last state of each session and says when a session changes.
 * @returns {{ see: (sessionId: string, state: unknown) => { state: string, changed: boolean, chime: string | null }, forget: (sessionId: string) => void, clear: () => void }}
 */
export function createStateWatch() {
  /** @type {Map<string, string>} */
  const last = new Map();
  return {
    /**
     * Tells the watch what a session's state is now. It chimes only when the session came to blocked, done or trouble from
     * another state the watch had seen; the first sight of a session never chimes.
     * @param {string} sessionId
     * @param {unknown} state
     * @returns {{ state: string, changed: boolean, chime: string | null }}
     */
    see(sessionId, state) {
      const next = countedState(state);
      const before = last.get(sessionId);
      last.set(sessionId, next);
      const changed = before !== next;
      const chime = changed && before !== undefined && STATE_LOOK[next].chime ? next : null;
      return { state: next, changed, chime };
    },
    /**
     * Forgets a session, so that its next sight counts as the first.
     * @param {string} sessionId
     */
    forget(sessionId) {
      last.delete(sessionId);
    },
    /** Forgets every session. */
    clear() {
      last.clear();
    },
  };
}
