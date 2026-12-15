// The orb's voice. The bridge sends a spoken text in pieces, each as soon as it is made, which is faster than it
// sounds. Here the pieces are lined up on the audio clock, each where the one before ends, and played through one
// meter (for the orb's pulse) to wherever the voice is to come from.
// No SDK import here, so this file can be unit-tested with plain Node.
import { awake, levelOf } from '../mic.js';

/** A piece starts this far ahead of now at the earliest: the browser needs a moment to get it ready. */
const LEAD_SECONDS = 0.06;
const SAMPLES = 512;

/**
 * @param env
 *   context() -> AudioContext   the page's audio context
 *   output() -> AudioNode       where the voice goes. Asked once, when the first voice begins.
 * @returns {{
 *   speaking: boolean,               // from a voice's start until its last sound has ended, or until stop()
 *   start(id, rate): void,           // a voice begins: its pieces have `rate` samples a second
 *   audio(id, pcm: Int16Array): void,
 *   end(id): void,                   // the bridge has sent all of this voice
 *   finish(): void,                  // no more of the voice that is coming will come: what has arrived plays to its end
   stop(): void,                    // silence, now
 *   level(): number,                 // 0 to 1: how loud the voice is right now
 * * }}
 */
export function createVoicePlayer({ context, output }) {
  const bytes = new Uint8Array(SAMPLES);
  const playing = new Set(); // the pieces that have not ended yet
  let wired = null;          // { ctx, meter }, made when the first voice begins
  let voice = null;          // the voice whose pieces are still coming: { id, rate }
  let speaking = false;
  let nextAt = 0;            // where on the audio clock the next piece belongs

  function wire() {
    if (wired) return wired;
    const ctx = context();
    const meter = ctx.createAnalyser();
    meter.fftSize = SAMPLES;
    meter.connect(output());
    wired = { ctx, meter };
    return wired;
  }

  /** Speaking is over when the bridge has sent everything and the last piece has ended. */
  function settle() {
    if (!speaking || voice || playing.size > 0) return;
    speaking = false;
  }

  const player = {
    get speaking() { return speaking; },

    start(id, rate) {
      awake(wire().ctx);
      // Sound of the voice before may still be playing: the bridge is ahead of the ear. It plays to its end, and
      // this voice follows it.
      voice = { id, rate };
      speaking = true;
    },

    audio(id, pcm) {
      if (!voice || voice.id !== id || pcm.length === 0) return;
      const { ctx, meter } = wired;
      const buffer = ctx.createBuffer(1, pcm.length, voice.rate);
      const samples = buffer.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) samples[i] = pcm[i] / 32768;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(meter);
      const at = Math.max(ctx.currentTime + LEAD_SECONDS, nextAt); // a late piece starts from now, never in the past
      source.start(at);
      nextAt = at + buffer.duration;
      playing.add(source);
      source.onended = () => { playing.delete(source); settle(); };
    },

    end(id) {
      if (!voice || voice.id !== id) return;
      voice = null;
      settle();
    },

    finish() {
      voice = null; // the rest of this voice is dropped; the pieces that are here play out
      settle();
    },

    stop() {
      voice = null;
      for (const source of playing) source.stop();
      playing.clear(); // a stopped piece still tells its end later: by then that is no news
      nextAt = 0;
      settle();
    },

    level() {
      if (!speaking) return 0;
      wired.meter.getByteTimeDomainData(bytes);
      return levelOf(bytes);
    },
  };
  return player;
}
