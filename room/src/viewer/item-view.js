// The rules of an item window (A2-6, A2-7, A2-10): what a kind of item shows, how far the page is scrolled, which held tile lands where
// on the window's canvas, and what a point or a drag on the window makes of a selection. Plain functions: no scene, no socket.
// Lengths of the page are in picture pixels, the unit the tiles are drawn in (the page is PAGE_PX wide). Scroll is in lines, as the
// bridge's `scroll` is; a line is one and a half letters high. A point is { u, v } with v from the TOP edge down.
// The room holds no copy of the item's text, so where a line or a cell lies comes from the `layout` the PC measured when it drew the page
// (lineTops, or rowTops and colLefts, in picture pixels; bridge/render/layout.js). Only an older PC sends none: then a line is worked out
// from the size of the letters (a line that wraps makes the lines after it drift) and a table's cells are unknown unless the caller gives
// `cells`. A selection that cannot be placed is answered with a plain sentence and never guessed.
import { fromBox, fromCell, fromLines, pointToCell, pointToLine } from './selection.js';
import { PAGE_PX } from './controls.js';
import { holdInRoom } from '../windows/pose.js';

/** Where an agent's orb may go: the place the bridge names, held inside the room as windows are; null when it is no place of three numbers. */
export function orbSpot(pos) {
  if (!Array.isArray(pos) || pos.length !== 3 || !pos.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  return holdInRoom(pos, [0, 0, 0]);
}

const TILED = new Set(['text', 'markdown', 'code', 'image', 'table', 'diff', 'pdf', 'note']);
const LINE_KINDS = { code: 0.9, text: 0.95 }; // the font of a line as a part of the page's font
const MANY = 1e6;
const MIN_DRAG_PX = 12;

/** 'tiles' for an item the PC can draw, 'card' for one with no viewer yet. */
export const showsAs = (item) => (item && TILED.has(item.kind) ? 'tiles' : 'card');

function sizeWords(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '';
  const trim = (n) => String(Math.round(n * 10) / 10);
  if (bytes < 1024) return bytes === 1 ? '1 byte' : `${bytes} bytes`;
  if (bytes < 1048576) return `${trim(bytes / 1024)} KB`;
  if (bytes < 1073741824) return `${trim(bytes / 1048576)} MB`;
  return `${trim(bytes / 1073741824)} GB`;
}

/** The lines of the card of an item that has no viewer yet: its name, its type and size, and what to do next. */
export function cardLines(item) {
  let name = String(item?.title ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (name === '') name = 'This file';
  if (name.length > 80) name = `${name.slice(0, 79)}\u2026`;
  return [name, ['File', sizeWords(item?.bytes)].filter(Boolean).join(', '), 'There is no viewer yet for this kind of file.', 'It is on the shelf, and you can open it on your PC.'];
}

/** How many picture pixels high the window's view of the page is. */
export const viewHeightPx = (size) => Math.round((size[1] / size[0]) * PAGE_PX);
/** One line of scroll, in picture pixels. */
export const lineStepPx = (fontPx) => fontPx * 1.5;
/** The farthest the page scrolls, in picture pixels. */
export const maxScroll = (pageHeight, viewH) => (Number.isFinite(pageHeight) && Number.isFinite(viewH) ? Math.max(0, pageHeight - viewH) : 0);

/** Where a window is scrolled, in picture pixels, from the placement's scroll (lines; -1 is the end). */
export function offsetOf(scroll, { lineStep, pageHeight, viewH }) {
  const max = maxScroll(pageHeight, viewH);
  if (scroll === -1) return max;
  if (!Number.isFinite(scroll) || scroll < 0 || !(lineStep > 0)) return 0;
  return Math.min(max, scroll * lineStep);
}
/** The scroll (lines) of an offset in picture pixels. */
export const scrollOf = (offset, lineStep) => (Number.isFinite(offset) && offset > 0 && lineStep > 0 ? offset / lineStep : 0);

/**
 * Where each held tile lands on the canvas: the tiles whose rows meet the view, with their top (negative when it starts above the view).
 * @param {{ offset: number, viewH: number, tiles: { n: number, w: number, h: number }[], tileHeight: number }} view
 */
export function drawPlan({ offset, viewH, tiles, tileHeight }) {
  const out = [];
  for (const t of tiles) {
    const dy = t.n * tileHeight - offset;
    if (dy + t.h > 0 && dy < viewH) out.push({ n: t.n, dy, w: t.w, h: t.h });
  }
  return out.sort((a, b) => a.n - b.n);
}

const topMarginOf = (fontPx) => Math.round(fontPx * 1.2);
const hasLines = (layout) => layout?.kind === 'lines' && Array.isArray(layout.lineTops) && layout.lineTops.length > 0;
const hasRows = (layout) => layout?.kind === 'rows' && Array.isArray(layout.rowTops) && layout.rowTops.length > 0 && Array.isArray(layout.colLefts) && layout.colLefts.length > 0;
const lineLayout = (kind, fontPx) => (kind in LINE_KINDS ? { lineHeight: fontPx * LINE_KINDS[kind] * 1.5, topMargin: topMarginOf(fontPx) } : null);

/**
 * What a point and a drag on a window select.
 * @param {{ kind: string, itemId: string, version: number, fontPx: number, pageHeight: number, viewH: number, offset: number,
 *   layout?: object, the `layout` of the render message,
 *   cells?: { rowHeight: number, rowCount: number, colWidths: number[] } }} ctx the item as it is drawn now
 * @param {{ u: number, v: number }} from where the press began
 * @param {{ u: number, v: number }} to where it ended
 * @param {string} [cropped] the cropped picture of a box (base64)
 * @returns {{ selection: object } | { problem: string }}
 */
export function selectionFrom(ctx, from, to, cropped) {
  const { kind, itemId, version } = ctx;
  if (kind === 'image') {
    const px = (uv) => ({ x: uv.u * PAGE_PX, y: ctx.offset + uv.v * ctx.viewH });
    const a = px(from);
    const b = px(to);
    if (Math.abs(a.x - b.x) < MIN_DRAG_PX || Math.abs(a.y - b.y) < MIN_DRAG_PX) return { problem: 'Drag a box around the part of the picture, then let go.' };
    const made = fromBox(itemId, version, a.x, a.y, b.x - a.x, b.y - a.y, { w: PAGE_PX, h: Math.max(ctx.pageHeight, 1) }, cropped);
    return made ? { selection: made } : { problem: 'That box is not on the picture. Drag a box on the picture itself.' };
  }
  if (kind === 'table' && hasRows(ctx.layout)) {
    const { rowTops, colLefts, rowBottom, colRight } = ctx.layout;
    const at = pointToCell(from, { windowWidth: PAGE_PX, windowHeight: ctx.viewH, scroll: ctx.offset, rowTops, rowBottom, colLefts, colRight: colRight ?? PAGE_PX });
    const made = at ? fromCell(itemId, version, at.row, at.col) : null;
    return made ? { selection: made } : { problem: 'That is not on a cell. Point at the table itself.' };
  }
  if (kind === 'table') {
    if (!ctx.cells) return { problem: 'I cannot tell which cell you pointed at yet. Tell the agent in words which cell you mean.' };
    const at = pointToCell(from, { windowWidth: PAGE_PX, windowHeight: ctx.viewH, scroll: ctx.offset, ...ctx.cells });
    const made = at ? fromCell(itemId, version, at.row, at.col) : null;
    return made ? { selection: made } : { problem: 'That is not on a cell. Point at the table itself.' };
  }
  if (hasLines(ctx.layout)) {
    const spot = { windowHeight: ctx.viewH, scroll: ctx.offset, lineTops: ctx.layout.lineTops, pageHeight: ctx.pageHeight };
    const first = pointToLine(from, spot);
    const last = pointToLine(to, spot);
    const made = first !== null && last !== null ? fromLines(itemId, version, first, last) : null;
    return made ? { selection: made } : { problem: 'That is not on a line. Point at the text itself.' };
  }
  const layout = lineLayout(kind, ctx.fontPx);
  if (!layout) return { problem: 'Pointing at a part works on text files, code, tables and pictures. For this one, tell the agent in words which part you mean.' };
  const spot = { windowHeight: ctx.viewH, scroll: ctx.offset, lineCount: MANY, pageHeight: ctx.pageHeight, ...layout };
  const first = pointToLine(from, spot);
  const last = pointToLine(to, spot);
  const made = first !== null && last !== null ? fromLines(itemId, version, first, last) : null;
  return made ? { selection: made } : { problem: 'That is not on a line. Point at the text itself.' };
}

/** The rectangles (page pixels) that show a selection on the page. */
export function marksOf(selection, ctx) {
  if (!selection) return [];
  if (selection.kind === 'box' && selection.box) return [{ ...selection.box }];
  if (selection.kind === 'lines' && selection.lines && hasLines(ctx.layout)) {
    const tops = ctx.layout.lineTops;
    const { from, to } = selection.lines;
    if (from > tops.length) return [];
    const y = tops[from - 1];
    const gap = tops.length > 1 ? tops[tops.length - 1] - tops[tops.length - 2] : (ctx.fontPx ?? 28) * 1.5;
    const bottom = to < tops.length ? tops[to] : tops[tops.length - 1] + (gap > 0 ? gap : (ctx.fontPx ?? 28) * 1.5);
    return [{ x: 0, y, w: PAGE_PX, h: Math.max(1, bottom - y) }];
  }
  if (selection.kind === 'lines' && selection.lines) {
    const layout = lineLayout(ctx.kind, ctx.fontPx);
    if (!layout) return [];
    const { from, to } = selection.lines;
    return [{ x: 0, y: layout.topMargin + (from - 1) * layout.lineHeight, w: PAGE_PX, h: (to - from + 1) * layout.lineHeight }];
  }
  if (selection.kind === 'cell' && selection.cell && hasRows(ctx.layout)) {
    const { rowTops, colLefts, rowBottom, colRight } = ctx.layout;
    const { row, col } = selection.cell;
    if (row >= rowTops.length || col >= colLefts.length) return [];
    const x = colLefts[col];
    const right = col + 1 < colLefts.length ? colLefts[col + 1] : (colRight ?? PAGE_PX);
    const bottom = row + 1 < rowTops.length ? rowTops[row + 1] : (rowBottom ?? rowTops[row] + (ctx.fontPx ?? 28) * 1.5);
    return [{ x, y: rowTops[row], w: Math.max(1, right - x), h: Math.max(1, bottom - rowTops[row]) }];
  }
  if (selection.kind === 'cell' && selection.cell && ctx.cells) {
    const { row, col } = selection.cell;
    const { rowHeight, colWidths } = ctx.cells;
    if (col >= colWidths.length) return [];
    const x = colWidths.slice(0, col).reduce((a, b) => a + b, 0);
    return [{ x, y: row * rowHeight, w: colWidths[col], h: rowHeight }];
  }
  return [];
}

/** What the person is told once something is marked. */
export function selectionWords(selection) {
  const tail = ' Your next message carries it. Say what you want to know about it.';
  if (selection?.kind === 'lines') {
    const { from, to } = selection.lines;
    return (from === to ? `Line ${from} is marked.` : `Lines ${from} to ${to} are marked.`) + tail;
  }
  if (selection?.kind === 'cell') {
    const { row, col } = selection.cell;
    return (row === 0 ? `The header of column ${col + 1} is marked.` : `The cell at row ${row}, column ${col + 1} is marked.`) + tail;
  }
  if (selection?.kind === 'box') return `The box you drew is marked.${tail}`;
  return '';
}
