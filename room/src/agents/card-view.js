// Where a card stands on its agent's chat window: its lines and its buttons laid out in canvas pixels, above the message line.
// It draws nothing; Task 406b's system draws what this says. No SDK import here, so plain Node can test this file.
import { CARD_WORDS } from './cards.js';
import { splitText } from '../chat-log.js';
import { plainText } from '../plain-text.js';

/** How a card looks, in canvas pixels and colors. */
export const CARD_LOOK = Object.freeze({
  fontPx: 36, linePx: 48, pad: 20, gap: 16, buttonH: 64, buttonPad: 24,
  ground: '#2f323a', border: '#f2a33a', text: '#fafaf7', quiet: '#9aa0aa', warn: '#f2a33a', button: '#3a3f4b', buttonHigh: '#d97757',
});

/** The line that says more cards wait. */
export const CARD_MORE = 'More cards wait after this one.';

const PRESSES = new Set(['allow', 'deny', 'always', 'own']);

// The lines of one text: split to the width, at most `most` of them (a cut last one ends in '...'), none for an empty text.
function linesOf(text, width, measure, most = Infinity) {
  const plain = plainText(text);
  if (plain.trim() === '') return [];
  const lines = splitText(plain, width, (line) => measure(line, false));
  if (lines.length <= most) return lines;
  const kept = lines.slice(0, most);
  kept[most - 1] = kept[most - 1].slice(0, -3) + '...';
  return kept;
}

/**
 * Lays a card out on a chat window's canvas.
 * @param {{w: number, pad: number, logTop: number, logBottom: number}} layout the window's `chatLayout`
 * @param {object} card a `Card` of cards.js
 * @param {boolean} more other cards wait after this one
 * @param {(text: string, bold: boolean) => number} measure the width of a text in canvas pixels
 * @returns {{top: number, height: number, lines: {text: string, y: number, color: string, bold: boolean}[],
 *   buttons: {press: string | number, text: string, x: number, y: number, w: number, h: number, highlighted: boolean}[]}}
 */
export function cardLayout(layout, card, more, measure) {
  const { pad, gap, linePx, buttonH, buttonPad } = CARD_LOOK;
  const x0 = layout.pad;
  const width = layout.w - 2 * layout.pad - 2 * pad;
  const left = x0 + pad;

  // The buttons, left to right, a new row where one would run past the box.
  const wanted = card.own ? [...card.buttons, { press: 'own', text: CARD_WORDS.own, highlighted: false }] : card.buttons;
  let row = 0;
  let x = left;
  const placed = wanted.map((b) => {
    const w = Math.min(width, measure(b.text, true) + 2 * buttonPad);
    if (x > left && x + w > left + width) { row++; x = left; }
    const out = { press: b.press, text: b.text, x, row, w, h: buttonH, highlighted: b.highlighted };
    x += w + gap;
    return out;
  });
  const rows = wanted.length ? row + 1 : 0;
  const rowsHeight = rows ? rows * buttonH + (rows - 1) * gap : 0;

  // The lines, with the part each belongs to, so that the ones that do not fit can be dropped in order.
  const warned = card.risky && !card.sent;
  const lines = [];
  const add = (part, texts, color, bold = false) => { for (const text of texts) lines.push({ part, text, color, bold }); };
  add('title', [card.title], CARD_LOOK.text, true);
  add('summary', linesOf(card.summary, width, measure, 2), CARD_LOOK.text);
  add('detail', linesOf(card.detail, width, measure, 2), CARD_LOOK.quiet);
  add('note', linesOf(card.note, width, measure), warned ? CARD_LOOK.warn : CARD_LOOK.quiet);
  if (more) add('more', [CARD_MORE], CARD_LOOK.quiet);
  add('hint', linesOf(card.hint, width, measure), CARD_LOOK.quiet);

  const maxLines = Math.floor((layout.logBottom - layout.logTop - rowsHeight - 2 * pad - gap) / linePx);
  const drop = (test) => {
    for (let i = lines.length - 1; i >= 0 && lines.length > maxLines; i--) if (test(lines[i], i)) lines.splice(i, 1);
  };
  drop((l) => l.part === 'hint');
  drop((l) => l.part === 'more');
  drop((l) => l.part === 'detail');
  drop((l, i) => l.part === 'summary' && lines[i - 1]?.part === 'summary');
  if (!warned) drop((l) => l.part === 'note');

  const height = 2 * pad + lines.length * linePx + gap + rowsHeight;
  const top = layout.logBottom - height;
  const firstRow = top + pad + lines.length * linePx + gap;
  return {
    top,
    height,
    lines: lines.map((l, i) => ({ text: l.text, y: top + pad + i * linePx, color: l.color, bold: l.bold })),
    buttons: placed.map(({ row: r, ...b }) => ({ ...b, y: firstRow + r * (buttonH + gap) })),
  };
}

/**
 * One touch region for each button of a placed card, named 'card:' and its press.
 * @param {{buttons: {press: string | number, x: number, y: number, w: number, h: number}[]}} placed
 */
export function cardRegions(placed) {
  return placed.buttons.map((b) => ({ name: 'card:' + b.press, x: b.x, y: b.y, w: b.w, h: b.h }));
}

/**
 * The press a region name stands for: 'allow', 'deny', 'always', 'own', a choice's number, or null.
 * @param {string} region
 * @returns {'allow' | 'deny' | 'always' | 'own' | number | null}
 */
export function pressOf(region) {
  if (typeof region !== 'string' || !region.startsWith('card:')) return null;
  const rest = region.slice(5);
  if (PRESSES.has(rest)) return rest;
  return /^\d+$/.test(rest) ? Number(rest) : null;
}
