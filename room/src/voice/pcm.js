// Sound as it travels between the room and the bridge: 16-bit samples, one channel, in frames that carry the id of
// the talk or the voice they belong to. The bridge's half is bridge/speech/pcm.js; both are tested with the same
// bytes. Every machine this runs on (the Quest, a PC) keeps numbers low byte first, as the frames do.

/**
 * Samples of -1..1 as 16-bit numbers. What lies outside is held at the edge. A negative sample is scaled by 32768
 * and any other by 32767, as on the bridge.
 */
export function toInt16(samples) {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] || 0)); // "|| 0": something that is no number becomes silence
    out[i] = s < 0 ? -Math.round(-s * 32768) : Math.round(s * 32767);
  }
  return out;
}

/** A frame for the socket: four bytes of id, then the samples. */
export function frame(id, pcm) {
  const out = new ArrayBuffer(4 + pcm.byteLength);
  new DataView(out).setUint32(0, id >>> 0, true);
  new Uint8Array(out, 4).set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
  return out;
}

/**
 * Reads a frame. The samples are a copy of their own.
 * @returns {{ id: number, pcm: Int16Array } | null}  null when `buffer` is no frame: under 6 bytes, or half a sample
 */
export function readFrame(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 6 || buffer.byteLength % 2 !== 0) return null;
  return { id: new DataView(buffer).getUint32(0, true), pcm: new Int16Array(buffer.slice(4)) };
}
