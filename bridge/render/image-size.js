// The size of a picture from its header, without decoding it: PNG, JPEG, GIF and WebP. Small pure functions; anything that is not one
// of these, or whose header is cut short, answers null.
import { pngSize } from './png.js';

const isPng = (b) => b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;

function jpegSize(b) {
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) { i += 1; continue; }
    const marker = b[i + 1];
    if (marker === 0xff) { i += 1; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    const length = (b[i + 2] << 8) | b[i + 3];
    const frame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (frame) {
      if (i + 9 > b.length) return null;
      return { width: (b[i + 7] << 8) | b[i + 8], height: (b[i + 5] << 8) | b[i + 6], type: 'jpeg' };
    }
    if (length < 2) return null;
    i += 2 + length;
  }
  return null;
}

function webpSize(b) {
  if (b.length < 30) return null;
  const tag = String.fromCharCode(b[12], b[13], b[14], b[15]);
  if (tag === 'VP8 ') {
    if (b.length < 30 || b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff, type: 'webp' };
  }
  if (tag === 'VP8L') {
    if (b[20] !== 0x2f) return null;
    const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, type: 'webp' };
  }
  if (tag === 'VP8X') return { width: (b[24] | (b[25] << 8) | (b[26] << 16)) + 1, height: (b[27] | (b[28] << 8) | (b[29] << 16)) + 1, type: 'webp' };
  return null;
}

/**
 * @param {Uint8Array} bytes the picture's file, or just its first bytes (a JPEG's size may lie a few thousand bytes in)
 * @returns {{ width: number, height: number, type: 'png' | 'jpeg' | 'gif' | 'webp' } | null}
 */
export function pictureSize(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 10) return null;
  const b = bytes;
  let found = null;
  if (isPng(b)) { try { found = { ...pngSize(Buffer.from(b.buffer, b.byteOffset, Math.min(b.length, 32))), type: 'png' }; } catch { found = null; } }
  else if (b[0] === 0xff && b[1] === 0xd8) found = jpegSize(b);
  else if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) found = { width: b[6] | (b[7] << 8), height: b[8] | (b[9] << 8), type: 'gif' };
  else if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57) found = webpSize(b);
  return found && found.width > 0 && found.height > 0 ? found : null;
}
