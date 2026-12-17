// The rules of "ask about this" (A2-10): what the person points at becomes a selection object that the shared protocol accepts in the
// `context.selection` of a chat message, and a pointer on a window becomes a line, a cell or a pixel. Plain functions: no window, no
// socket. Builders answer null for anything that is not a good selection, so a bad one is never sent.
//   fromLines  lines counted from 1, as the bridge counts them (a range is from..to, both included)
//   fromCell   row 0 is the header line of the table, the first data row is row 1; column 0 is the first column
//   fromBox    pixels of the picture itself, kept inside it
// A pointer is { u, v }: u from the left edge to the right edge, v from the TOP edge to the bottom edge, both 0 to 1 over the face of
// the window. (A three.js uv has v upward: the wiring turns it with 1 - v.) A layout says what the window shows; lengths of a page (scroll,
// heights, widths) all use one unit, the one the tiles were drawn in.
import { isId } from '../../../shared/ids.js';

const whole = (n) => typeof n === 'number' && Number.isFinite(n);
const good = (itemId, version) => isId(itemId, 'item') && Number.isInteger(version) && version >= 1;

/** Lines `fromLine` to `toLine` of version `version` of an item. Dragged upwards is fine; the first line is line 1. */
export function fromLines(itemId, version, fromLine, toLine) {
  if (!good(itemId, version) || !whole(fromLine) || !whole(toLine)) return null;
  const a = Math.max(1, Math.floor(Math.min(fromLine, toLine)));
  const b = Math.max(1, Math.floor(Math.max(fromLine, toLine)));
  if (Math.max(fromLine, toLine) < 1) return null;
  return { itemId, version, kind: 'lines', lines: { from: a, to: b } };
}

/** One cell of a table: `row` 0 is the header line, `col` 0 the first column. */
export function fromCell(itemId, version, row, col) {
  if (!good(itemId, version) || !Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0) return null;
  return { itemId, version, kind: 'cell', cell: { row, col } };
}

/**
 * A box on a picture, in pixels of the picture. A box dragged up or left is turned round; the part outside the picture is cut off.
 * @param {{ w: number, h: number }} picture the size of the picture in pixels
 * @param {string} [cropped] the cropped picture of the box (base64), when the room made one
 */
export function fromBox(itemId, version, x, y, w, h, picture, cropped) {
  if (!good(itemId, version) || ![x, y, w, h].every(whole) || !picture || !(picture.w > 0) || !(picture.h > 0)) return null;
  const x0 = Math.max(0, Math.min(x, x + w));
  const y0 = Math.max(0, Math.min(y, y + h));
  const x1 = Math.min(picture.w, Math.max(x, x + w));
  const y1 = Math.min(picture.h, Math.max(y, y + h));
  if (x1 - x0 <= 0 || y1 - y0 <= 0) return null;
  return { itemId, version, kind: 'box', box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, ...(typeof cropped === 'string' && cropped !== '' ? { picture: cropped } : {}) };
}

const onFace = (uv) => uv !== null && typeof uv === 'object' && whole(uv.u) && whole(uv.v) && uv.u >= 0 && uv.u <= 1 && uv.v >= 0 && uv.v <= 1;
const lengthOk = (n) => whole(n) && n > 0;
const atLeast0 = (n) => n === undefined || (whole(n) && n >= 0);

// Index of the last top that is at or above y (tops sorted from the top of the page); -1 when y is above the first.
function indexIn(tops, y) {
  let found = -1;
  for (let i = 0; i < tops.length && tops[i] <= y; i += 1) found = i;
  return found;
}

/**
 * The line a pointer is on, counted from 1; null in a margin, below the last line, or when there is nothing to say.
 * @param {{ u: number, v: number }} uv
 * @param {{ windowHeight: number, scroll?: number, topMargin?: number, lineHeight?: number, lineCount?: number, lineTops?: number[], pageHeight?: number }} layout
 *   lines are all `lineHeight` high (with `lineCount` of them), or `lineTops` gives the top of each line (a wrapped line is taller)
 */
export function pointToLine(uv, layout) {
  if (!onFace(uv) || !layout || !lengthOk(layout.windowHeight) || !atLeast0(layout.scroll) || !atLeast0(layout.topMargin)) return null;
  const y = (layout.scroll ?? 0) + uv.v * layout.windowHeight - (layout.topMargin ?? 0);
  if (y < 0) return null;
  if (Array.isArray(layout.lineTops)) {
    if (layout.lineTops.length === 0 || (whole(layout.pageHeight) && y > layout.pageHeight)) return null;
    const i = indexIn(layout.lineTops, y);
    return i < 0 ? null : i + 1;
  }
  if (!lengthOk(layout.lineHeight) || !Number.isInteger(layout.lineCount) || layout.lineCount < 1) return null;
  const line = Math.floor(y / layout.lineHeight) + 1;
  return line > layout.lineCount ? null : line;
}

/**
 * The cell a pointer is on: { row, col } with row 0 the header; null outside the table.
 * @param {{ windowWidth: number, windowHeight: number, scroll?: number, scrollX?: number, rowHeight?: number, rowTops?: number[],
 *   rowBottom?: number, rowCount?: number, colWidths?: number[], colLefts?: number[], colRight?: number }} layout rows are all `rowHeight`
 *   high, or `rowTops` gives the top of each row (and `rowBottom` the end of the last one); columns are `colWidths` wide from the left
 *   edge, or `colLefts` gives the left edge of each (and `colRight` the right edge of the last one)
 */
export function pointToCell(uv, layout) {
  if (!onFace(uv) || !layout || !lengthOk(layout.windowWidth) || !lengthOk(layout.windowHeight) || !atLeast0(layout.scroll) || !atLeast0(layout.scrollX)) return null;
  const byLefts = Array.isArray(layout.colLefts);
  if (byLefts) {
    if (layout.colLefts.length === 0 || !layout.colLefts.every((n) => whole(n) && n >= 0) || !whole(layout.colRight) || layout.colRight <= layout.colLefts[layout.colLefts.length - 1]) return null;
  } else if (!Array.isArray(layout.colWidths) || !layout.colWidths.every(lengthOk)) return null;
  const y = (layout.scroll ?? 0) + uv.v * layout.windowHeight;
  const x = (layout.scrollX ?? 0) + uv.u * layout.windowWidth;
  let row;
  if (Array.isArray(layout.rowTops)) {
    if (whole(layout.rowBottom) && y >= layout.rowBottom) return null;
    row = indexIn(layout.rowTops, y);
  } else if (lengthOk(layout.rowHeight)) row = Math.floor(y / layout.rowHeight);
  else return null;
  const rows = Array.isArray(layout.rowTops) ? (layout.rowCount ?? layout.rowTops.length) : layout.rowCount;
  if (row < 0 || !Number.isInteger(rows) || row >= rows) return null;
  if (byLefts) {
    if (x < layout.colLefts[0] || x >= layout.colRight) return null;
    return { row, col: indexIn(layout.colLefts, x) };
  }
  let edge = 0;
  for (let col = 0; col < layout.colWidths.length; col += 1) {
    edge += layout.colWidths[col];
    if (x < edge) return { row, col };
  }
  return null;
}

/** The pixel of a picture that a pointer is on, when the window shows the whole picture; kept inside the picture. */
export function pointToPixel(uv, layout) {
  if (uv === null || typeof uv !== 'object' || !whole(uv.u) || !whole(uv.v) || !layout || !lengthOk(layout.pictureW) || !lengthOk(layout.pictureH)) return null;
  const clamp = (n) => Math.min(1, Math.max(0, n));
  return { x: clamp(uv.u) * layout.pictureW, y: clamp(uv.v) * layout.pictureH };
}
