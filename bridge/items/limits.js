// The limits of A2-18 and the "no viewer yet" card of A2-5. Every answer is a plain notice, never an error:
// text up to 2 MB, pictures up to 4,096 pixels on the long side (larger ones are scaled down), files over 200 MB are
// linked and not copied. A megabyte is 1,048,576 bytes.
const MB = 1024 * 1024;
// Deliberate: text between 2 MB and 200 MB is refused (the room cannot show it), while anything over 200 MB is linked and not
// copied, whatever its kind. The link rule is checked first on purpose, so a huge log is linked rather than refused.

/** The numbers behind the limits. */
export const LIMITS = Object.freeze({ textBytes: 2 * MB, pictureSide: 4096, linkBytes: 200 * MB });
const TEXT_KINDS = new Set(['text', 'markdown', 'code', 'table', 'diff']);

const ok = (action, notice = '', more = {}) => ({ ok: true, action, notice, ...more });
const refuse = (notice) => ({ ok: false, action: 'refuse', notice });

/**
 * What to do with a file that is about to become an item.
 * @param {{ kind: string, bytes: number, width?: number, height?: number }} file
 * @returns {{ ok: boolean, action: 'accept' | 'scale' | 'link' | 'refuse', notice: string, scaleTo?: { width: number, height: number } }}
 *   notice is empty when there is nothing to say; scaleTo is the new size when the action is scale
 */
export function checkLimits(file) {
  const { kind, bytes, width, height } = file ?? {};
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return refuse('The room could not tell the size of this file. Try adding it again, or check that the file still exists.');
  }
  if (bytes > LIMITS.linkBytes) {
    return ok('link', 'This file is over 200 MB, so it is linked and not copied. It stays where it is on your PC. If you move or delete it, the shelf entry stops working.');
  }
  if (TEXT_KINDS.has(kind)) {
    if (bytes > LIMITS.textBytes) {
      return refuse('This text is over 2 MB, which is more than the room can show. Split it into smaller parts, or ask the agent to show only the part you need.');
    }
    return ok('accept');
  }
  if (kind === 'image' && width !== undefined && height !== undefined) {
    if (![width, height].every((n) => typeof n === 'number' && Number.isFinite(n) && n > 0)) {
      return refuse('The room could not read the size of this picture. Try another copy of it.');
    }
    const long = Math.max(width, height);
    if (long > LIMITS.pictureSide) {
      const scale = LIMITS.pictureSide / long;
      const scaleTo = { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
      return ok('scale', `This picture is larger than 4,096 pixels on its long side, so it was scaled down to ${scaleTo.width} by ${scaleTo.height} pixels. Your original is not changed.`, { scaleTo });
    }
  }
  return ok('accept');
}

function sizeWords(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '';
  const trim = (n) => String(Math.round(n * 10) / 10);
  if (bytes < 1024) return bytes === 1 ? '1 byte' : `${bytes} bytes`;
  if (bytes < MB) return `${trim(bytes / 1024)} KB`;
  if (bytes < 1024 * MB) return `${trim(bytes / MB)} MB`;
  return `${trim(bytes / (1024 * MB))} GB`;
}

/**
 * The text of the card for a file the room has no viewer for: its name, type and size, and the words "no viewer yet".
 * @param {{ name: string, type?: string, bytes?: number }} file
 * @returns {string} the name on the first line, the type and size on the second, then what to do next
 */
export function noViewerCard({ name, type, bytes } = {}) {
  let clean = String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean === '') clean = 'This file';
  if (clean.length > 80) clean = clean.slice(0, 79) + '\u2026';
  const second = [String(type ?? '').trim() || 'File', sizeWords(bytes)].filter(Boolean).join(', ');
  return `${clean}\n${second}\nThere is no viewer yet for this kind of file. It is on the shelf, and you can open it on your PC.`;
}
