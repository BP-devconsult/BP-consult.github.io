// What to do with a picture before it is stored and embedded in a page (A2-18, I-7): a PNG over 4,096 pixels on its long side is
// scaled down here (box filter, no package); any other picture over the limit is kept as it is and the page scales it with CSS max
// sizes; a picture over the embed cap that cannot be scaled is refused. All answers are plain sentences.
import { pictureSize } from '../render/image-size.js';
import { decodePng, encodePng, scalePng } from '../render/png.js';
import { checkLimits, LIMITS } from './limits.js';

/** The most bytes of a picture that are put in a page as base64. */
export const EMBED_CAP_BYTES = 20 * 1024 * 1024;
/** A PNG with more pixels than this is not decoded here (it would need hundreds of megabytes); Chrome scales it. */
export const MAX_DECODE_PIXELS = 50e6;

const TOO_BIG = 'This picture is over 20 MB and larger than 4,096 pixels, which is more than the room can draw. Save a smaller copy of it, or ask the agent to scale it down, then add it again.';

/**
 * @param {Uint8Array} bytes the picture file
 * @returns {{ ok: boolean, bytes?: Uint8Array, notice: string, pageScale?: boolean }}
 *   bytes: what to store (scaled when a PNG was too large); pageScale: the page must scale it (CSS max sizes); notice: for the person
 */
export function preparePicture(bytes) {
  const size = pictureSize(bytes);
  const keep = (notice = '', pageScale = false) => ({ ok: true, bytes, notice, pageScale });
  if (!size) return bytes.byteLength > EMBED_CAP_BYTES ? { ok: false, notice: TOO_BIG } : keep();
  const limit = checkLimits({ kind: 'image', bytes: bytes.byteLength, width: size.width, height: size.height });
  if (!limit.ok) return { ok: false, notice: limit.notice };
  if (limit.action !== 'scale') return bytes.byteLength > EMBED_CAP_BYTES ? { ok: false, notice: TOO_BIG } : keep();
  if (size.type === 'png' && size.width * size.height <= MAX_DECODE_PIXELS) {
    try {
      const scaled = encodePng(scalePng(decodePng(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)), LIMITS.pictureSide));
      if (scaled.byteLength <= EMBED_CAP_BYTES) return { ok: true, bytes: new Uint8Array(scaled), notice: limit.notice, pageScale: false };
      return { ok: false, notice: TOO_BIG };
    } catch { /* a form the small PNG reader does not know (16 bits, interlaced): Chrome scales it below */ }
  }
  if (bytes.byteLength > EMBED_CAP_BYTES) return { ok: false, notice: TOO_BIG };
  return keep(`This picture is larger than 4,096 pixels on its long side, so it is drawn smaller in the room. Your original is not changed.`, true);
}
