// The look of the shelf window (A2-3): where the rows, the remove buttons and the scroll buttons are on its canvas, what a point is on, and the
// words of the note under the rows. Plain functions: no scene, no socket. A point is { u, v } with v from the TOP edge down.
import { ROWS_SHOWN } from './shelf.js';

/** The shelf window's body in meters: [width, height]. Its canvas is 1,024 by 768 pixels. */
export const SHELF_SIZE = Object.freeze([0.8, 0.6]);

/**
 * Where everything is on a canvas of `w` by `h` pixels.
 * @returns {{ w: number, h: number, header: object, rows: { open: object, remove: object, cols: object }[], up: object, down: object, note: object }}
 *   a row's `open` is the part that opens the item, `remove` the button on its right, `cols` where name, by and when are written
 */
export function shelfLayout(w, h, rows = ROWS_SHOWN) {
  const k = h / 768;
  const pad = 20 * (w / 1024);
  const header = { x: pad, y: 8 * k, w: w - 2 * pad, h: 72 * k };
  const side = 96 * (w / 1024); // the column of the scroll buttons
  const listW = w - 2 * pad - side - pad / 2;
  const rowH = 96 * k;
  const gap = 4 * k;
  const top = header.y + header.h + 8 * k;
  const removeW = 130 * (w / 1024);
  const list = [];
  for (let i = 0; i < rows; i += 1) {
    const y = top + i * (rowH + gap);
    const open = { x: pad, y, w: listW - removeW - pad / 2, h: rowH };
    const remove = { x: pad + listW - removeW, y, w: removeW, h: rowH };
    const c = (f) => open.x + open.w * f;
    list.push({ open, remove, cols: { icon: { x: open.x + 8, w: 64 * (w / 1024) }, name: { x: c(0.1), w: open.w * 0.4 }, by: { x: c(0.53), w: open.w * 0.22 }, when: { x: c(0.77), w: open.w * 0.22 } } });
  }
  const bottom = top + rows * (rowH + gap);
  const scrollX = w - pad - side;
  const scrollH = (bottom - top - 2 * gap) / 2;
  return {
    w, h, header, rows: list,
    up: { x: scrollX, y: top, w: side, h: scrollH },
    down: { x: scrollX, y: top + scrollH + 2 * gap, w: side, h: scrollH },
    note: { x: pad, y: bottom + 4 * k, w: w - 2 * pad, h: Math.max(10, h - bottom - 4 * k - 6 * k) },
  };
}

/** The region a point is on: 'row:<i>', 'remove:<i>', 'scroll:up', 'scroll:down', or null. */
export function regionAt(layout, u, v) {
  if (!layout || !Number.isFinite(u) || !Number.isFinite(v) || u < 0 || u > 1 || v < 0 || v > 1) return null;
  const x = u * layout.w;
  const y = v * layout.h;
  const inside = (b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;
  for (let i = 0; i < layout.rows.length; i += 1) {
    if (inside(layout.rows[i].remove)) return `remove:${i}`;
    if (inside(layout.rows[i].open)) return `row:${i}`;
  }
  if (inside(layout.up)) return 'scroll:up';
  if (inside(layout.down)) return 'scroll:down';
  return null;
}

/** `text` cut with three dots so that `measure(text)` is at most `width`; '' when not even the dots fit. */
export function fitText(measure, text, width) {
  if (measure(text) <= width) return text;
  for (let n = text.length - 1; n >= 1; n -= 1) {
    const cut = `${text.slice(0, n).trimEnd()}...`;
    if (measure(cut) <= width) return cut;
  }
  return '';
}

/** Turns the stick's fractions of a row into whole rows and keeps the rest. */
export function createStepper() {
  let carry = 0;
  return {
    push(rows) {
      if (!Number.isFinite(rows)) return 0;
      carry += rows;
      const whole = Math.trunc(carry);
      carry -= whole;
      return whole;
    },
    /** The part of a row held back (it counts as moved already: the stick's glide expects the offset to fall by what it gave). */
    carry: () => carry,
    reset() { carry = 0; },
  };
}

/** The note under the rows: a problem when there is one, else a question that waits in the chat, else where the person is in the list. */
export function shelfNote(position, problem, asked) {
  if (problem) return problem;
  if (asked) return 'A question is waiting in the chat window: where should it go? Answer it there.';
  if (!position || position.total === 0) return 'Nothing is on the shelf yet. Ask an agent to show something, or put a file in the inbox folder.';
  return `Items ${position.first + 1} to ${position.first + position.shown} of ${position.total}. Point at one and pull the trigger to open it.`;
}
