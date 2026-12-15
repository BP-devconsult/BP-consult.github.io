// Sound as it travels between the room and the bridge: 16-bit samples, one channel, in frames that carry the id of
// the talk or the voice they belong to. The room's half is room/src/voice/pcm.js; both are tested with the same bytes.
import os from 'node:os';

const BIG_ENDIAN = os.endianness() === 'BE';

// A negative sample is scaled by 32768 and any other by 32767, both ways, so every 16-bit value survives the way
// to the engine and back.

/** 16-bit samples as the engine wants them: -1..1. */
export function toFloat32(pcm) {
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] < 0 ? pcm[i] / 32768 : pcm[i] / 32767;
  return out;
}

/** Samples of -1..1 as 16-bit numbers. What lies outside is held at the edge. */
export function toInt16(samples) {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] || 0)); // "|| 0": something that is no number becomes silence
    out[i] = s < 0 ? -Math.round(-s * 32768) : Math.round(s * 32767);
  }
  return out;
}

/** How loud a stretch of sound is: its root mean square, 0 = silence, 1 = as loud as 16 bits go. */
export function levelOf(pcm) {
  if (pcm.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < pcm.length; i++) { const s = pcm[i] / 32768; sum += s * s; }
  return Math.min(1, Math.sqrt(sum / pcm.length));
}

/**
 * The level of the loudest stretch of `seconds` (half a second unless said) in a sound, 0..1. The stretches start a
 * tenth of a second apart, and the last one ends where the sound ends; a sound shorter than one stretch is one stretch.
 */
export function loudest(pcm, rate, seconds = 0.5) {
  const n = pcm.length;
  if (n === 0) return 0;
  const width = Math.max(1, Math.round(seconds * rate));
  const step = Math.max(1, Math.round(rate / 10));
  if (n <= width) return levelOf(pcm);
  const sums = new Float64Array(n + 1); // sums[i]: the squares of the first i samples
  for (let i = 0; i < n; i++) { const s = pcm[i] / 32768; sums[i + 1] = sums[i] + s * s; }
  let most = 0;
  for (let from = 0; ; from += step) {
    from = Math.min(from, n - width);
    most = Math.max(most, sums[from + width] - sums[from]);
    if (from === n - width) break;
  }
  return Math.min(1, Math.sqrt(most / width));
}

/** A frame for the socket: four bytes of id, then the samples, each low byte first. */
export function frame(id, pcm) {
  const out = Buffer.allocUnsafe(4 + pcm.byteLength);
  out.writeUInt32LE(id >>> 0, 0);
  Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).copy(out, 4);
  if (BIG_ENDIAN) out.subarray(4).swap16();
  return out;
}

/**
 * Reads a frame. The samples are a copy, so they do not depend on the socket's memory.
 * @returns {{ id: number, pcm: Int16Array } | null}  null when `data` is no frame: under 6 bytes, or half a sample
 */
export function readFrame(data) {
  if (!Buffer.isBuffer(data) || data.length < 6 || data.length % 2 !== 0) return null;
  const pcm = new Int16Array((data.length - 4) / 2);
  const bytes = Buffer.from(pcm.buffer);
  data.copy(bytes, 0, 4);
  if (BIG_ENDIAN) bytes.swap16();
  return { id: data.readUInt32LE(0), pcm };
}

const ONLY_NOISE = /^(?:\s*(?:\[[^\]]*\]|\([^)]*\)))+\s*$/;

/**
 * What the speech engine wrote, tidied: single spaces, no edges. A transcript that only names a noise,
 * "[BLANK_AUDIO]" or "(silence)", is nothing.
 */
export function cleanTranscript(text) {
  const tidy = String(text ?? '').replace(/\s+/g, ' ').trim();
  return ONLY_NOISE.test(tidy) ? '' : tidy;
}
