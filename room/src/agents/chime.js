// The chime of an agent that needs you, finished or is in trouble: a few soft sine notes on the audio clock, never over
// the person's talking, never two at once. No import here, so plain Node can test this file.

const LEAD = 0.02;   // seconds between "now" and the first note, so that the clock has time to take it
const ATTACK = 0.01; // seconds a note takes to come up
const FLOOR = 0.0001;
const APART = 0.6;   // seconds that must pass between two chimes

/**
 * Plays one chime on the context's own clock.
 * @param {AudioContext} context
 * @param {AudioNode} output where the sound goes
 * @param {{hz: number, at: number, seconds: number}[]} notes
 * @param {number} gain the loudest a note gets
 * @returns {number} how many notes were set up
 */
export function playChime(context, output, notes, gain) {
  for (const { hz, at, seconds } of notes) {
    const t0 = context.currentTime + LEAD + at;
    const oscillator = context.createOscillator();
    const volume = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = hz;
    volume.gain.setValueAtTime(0, t0);
    volume.gain.linearRampToValueAtTime(gain, t0 + ATTACK);
    volume.gain.exponentialRampToValueAtTime(FLOOR, t0 + seconds);
    oscillator.connect(volume);
    volume.connect(output);
    oscillator.start(t0);
    oscillator.stop(t0 + seconds + LEAD);
  }
  return notes.length;
}

/**
 * The one chimer of the room.
 * @param {{context: () => AudioContext, output: () => AudioNode, talking: () => boolean, now: () => number, chimes: object, gain: number}} options
 *   `context` and `output` are asked at the first played chime only; `now` is in seconds
 * @returns {{chime(name: string): 'played' | 'talking' | 'busy' | 'unknown'}}
 */
export function createChimer({ context, output, talking, now, chimes, gain }) {
  let last = -Infinity;
  let ctx = null;
  let out = null;
  return {
    chime(name) {
      if (typeof name !== 'string' || !Object.hasOwn(chimes, name)) return 'unknown';
      if (talking()) return 'talking';
      const t = now();
      if (t - last < APART) return 'busy';
      if (!ctx) { ctx = context(); out = output(); }
      last = t; // only once the context is had, so a chime that could not get it does not hold back the next one
      playChime(ctx, out, chimes[name], gain);
      return 'played';
    },
  };
}
