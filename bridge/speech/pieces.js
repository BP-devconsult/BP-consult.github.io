// How a long sound is cut for Whisper. Whisper takes in 30 s at a time, and sherpa-onnx (v2.0.3,
// offline-recognizer-whisper-impl.h) hears the first 29.5 s of a sound and drops the rest, so a longer message is
// handed over in pieces, each cut where the sound is quietest. The engine (engines/sherpa.js) cuts whatever it is
// given this way; the bridge (voice.js) cuts a talk the same way while the person is still talking, so that most of a
// long message is heard before the button is let go.

export const PIECE_SECONDS = 25;   // the longest piece
export const LOOK_SECONDS = 5;     // the cut is looked for in the last seconds of a piece
export const TAIL_SECONDS = 2;     // the sound after a cut is never shorter: Whisper makes words up for scraps
const BLOCK_SECONDS = 0.1;         // loudness is measured over this long

/**
 * Where to end a piece that starts at `from` and may last `seconds`: the middle of the quietest tenth of a second in
 * its last LOOK_SECONDS, never leaving less than TAIL_SECONDS after it. For a sound longer than the piece; the
 * samples may be 16-bit numbers or -1..1.
 */
export function cutAt(samples, rate, from = 0, seconds = PIECE_SECONDS) {
  const look = Math.floor(LOOK_SECONDS * rate);
  const tail = Math.floor(TAIL_SECONDS * rate);
  const block = Math.max(1, Math.floor(BLOCK_SECONDS * rate));
  const last = Math.min(from + Math.floor(seconds * rate), samples.length - tail); // the latest place for this cut
  let at = last, quietest = Infinity;
  for (let b = last - look; b + block <= last; b += block) {
    let energy = 0;
    for (let i = b; i < b + block; i++) energy += samples[i] * samples[i];
    if (energy < quietest) { quietest = energy; at = b + (block >> 1); }
  }
  return at;
}

/** Cuts a sound into pieces of at most 25 s. A sound that fits is answered as it is, not copied. */
export function pieces(samples, rate) {
  const longest = Math.floor(PIECE_SECONDS * rate);
  if (samples.length <= longest) return [samples];
  const cut = [];
  let from = 0;
  while (samples.length - from > longest) {
    const at = cutAt(samples, rate, from);
    cut.push(samples.slice(from, at));
    from = at;
  }
  cut.push(samples.slice(from));
  return cut;
}
