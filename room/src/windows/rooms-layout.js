// Where the room list draws its rows and buttons, in meters from the middle of the window's body, +y up.
// No SDK import here, so plain Node can test this file. It may allocate: it runs only when the view changes.
import { fitTitle } from './frame.js';
import { CARRY_WORDS, CHOOSE_WORDS, LABELS as LIST_LABELS } from './rooms-list.js';

/** The window's size when it opens. */
export const ROOMS_SIZE = Object.freeze([0.9, 0.8]);
export const PAD_M = 0.03;
export const ROW_M = 0.12;
export const HEAD_M = 0.07;
export const FOOT_M = 0.07;
export const BUTTON_W_M = 0.13;
export const BUTTON_H_M = 0.045;
export const NEW_W_M = 0.2;
export const BUTTON_GAP_M = 0.01;
export const NAME_TEXT_M = 0.032;
export const LINE_TEXT_M = 0.024;
/** How wide a character is, against the text's height. */
export const CHAR_RATIO = 0.56;

const LABELS = Object.freeze({ ...LIST_LABELS, up: 'Up', down: 'Down' });
const CARRY_W_M = 0.3;
const CHOOSE_W_M = 0.36;
const MOST_CARRY_LINES = 8;
const BUTTON_Z = 0.005;
const TEXT_Z = 0.002;

/** How many rows fit in a window of this size. */
export function rowsShown(size) {
  return Math.max(1, Math.floor((size[1] - 2 * PAD_M - HEAD_M - FOOT_M) / ROW_M + 1e-9));
}

/** How many characters of this text height fit in this width. */
export function lineChars(width, textM) {
  return Math.floor(width / (textM * CHAR_RATIO) + 1e-9);
}

/** Lines of at most `chars` characters, broken at spaces; a longer word is cut. */
export function wrap(text, chars) {
  const lines = [];
  let line = '';
  for (const word of text.split(' ').filter((w) => w !== '')) {
    let rest = word;
    while (rest.length > chars) {
      if (line !== '') { lines.push(line); line = ''; }
      lines.push(rest.slice(0, chars));
      rest = rest.slice(chars);
    }
    if (line === '') line = rest;
    else if (line.length + 1 + rest.length <= chars) line += ' ' + rest;
    else { lines.push(line); line = rest; }
  }
  if (line !== '') lines.push(line);
  return lines;
}

/**
 * The texts and buttons of the room list.
 * @param {number[]} size the window's [width, height]
 * @param {object} view the list's view: rows, problem, busy, confirm
 * @param {unknown} first the first row shown (held to what can be)
 * @returns {{ first: number, texts: object[], buttons: object[] }}
 */
export function roomsLayout(size, view, first) {
  const [w, h] = size;
  const left = -w / 2 + PAD_M;
  const top = h / 2 - PAD_M;
  const n = rowsShown(size);
  const rows = view.rows;
  const most = Math.max(0, rows.length - n);
  const at = Number.isInteger(first) ? Math.min(Math.max(first, 0), most) : 0;
  const texts = [];
  const buttons = [];
  const button = (action, roomId, x, y, width) => buttons.push({ action, roomId, label: LABELS[action], center: [x, y, BUTTON_Z], size: [width, BUTTON_H_M] });
  const text = (value, y, textM, tone) => texts.push({ text: value, x: left, y, size: textM, tone });
  const rowButtons = (actions, roomId, rowTop) => actions.forEach((action, k) => button(action, roomId, left + BUTTON_W_M / 2 + k * (BUTTON_W_M + BUTTON_GAP_M), rowTop - 0.09, BUTTON_W_M));
  const nameChars = lineChars(w - 2 * PAD_M, NAME_TEXT_M);

  const footY = -h / 2 + PAD_M + BUTTON_H_M / 2;
  if (view.carry) {
    const c = view.carry;
    text(fitTitle('New room: ' + c.name, nameChars), top - HEAD_M - 0.02, NAME_TEXT_M, 'name');
    const chars = lineChars(w - 2 * PAD_M, LINE_TEXT_M);
    let lines = wrap(c.text, chars);
    if (lines.length > MOST_CARRY_LINES) lines = [...lines.slice(0, MOST_CARRY_LINES - 1), fitTitle(lines.slice(MOST_CARRY_LINES - 1).join(' '), chars)];
    lines.forEach((line, i) => text(line, top - HEAD_M - 0.06 - i * LINE_TEXT_M * 1.4, LINE_TEXT_M, 'line'));
    if (c.phase === 'ready') {
      const y = footY + BUTTON_H_M + BUTTON_GAP_M;
      buttons.push({ action: 'tick', roomId: null, label: c.ticked ? LABELS.tick : LABELS.untick, center: [left + BUTTON_W_M / 2, y, BUTTON_Z], size: [BUTTON_W_M, BUTTON_H_M] });
      texts.push({ text: CARRY_WORDS.tickLine, x: left + BUTTON_W_M + BUTTON_GAP_M, y, size: LINE_TEXT_M, tone: 'line' });
    }
    const foot = c.phase === 'waiting' ? ['back'] : c.phase === 'ready' ? ['make', 'back'] : ['again', 'plain', 'back'];
    foot.forEach((action, k) => button(action, null, left + NEW_W_M / 2 + k * (NEW_W_M + BUTTON_GAP_M), footY, NEW_W_M));
    for (const t of texts) t.z = TEXT_Z;
    return { first: at, texts, buttons };
  }
  if (view.choosing) {
    text(CHOOSE_WORDS.title, top - HEAD_M - 0.02, NAME_TEXT_M, 'name');
    const wide = Math.min(CHOOSE_W_M, w - 2 * PAD_M);
    const at = (k) => top - HEAD_M - 0.09 - k * (BUTTON_H_M + BUTTON_GAP_M);
    button('empty', null, left + wide / 2, at(0), wide);
    // The summary button is drawn grey when no agent of the room can write it, with the reason under the buttons.
    buttons.push({ action: 'summary', roomId: null, label: LABELS.summary, center: [left + wide / 2, at(1), BUTTON_Z], size: [wide, BUTTON_H_M], disabled: !view.choosing.summaryOk });
    button('cancelChoose', null, left + wide / 2, at(2), wide);
    if (!view.choosing.summaryOk) wrap(CHOOSE_WORDS.noAgent, lineChars(w - 2 * PAD_M, LINE_TEXT_M)).forEach((line, i) => text(line, at(3) - 0.03 - i * LINE_TEXT_M * 1.4, LINE_TEXT_M, 'line'));
  } else if (view.confirm) {
    const c = view.confirm;
    text(c.title, top - HEAD_M - 0.02, NAME_TEXT_M, 'name');
    const lines = wrap(c.body, lineChars(w - 2 * PAD_M, LINE_TEXT_M));
    lines.forEach((line, i) => text(line, top - HEAD_M - 0.06 - i * LINE_TEXT_M * 1.4, LINE_TEXT_M, 'line'));
    rowButtons(['confirm', 'keep'], c.roomId, top - HEAD_M - 0.06 - lines.length * LINE_TEXT_M * 1.4);
  } else {
    button('create', null, left + NEW_W_M / 2, top - BUTTON_H_M / 2, NEW_W_M);
    if (rows.length === 0 && view.busy) text('Loading the rooms.', top - HEAD_M - 0.02, LINE_TEXT_M, 'line');
    for (let i = 0; i < n && at + i < rows.length; i++) {
      const row = rows[at + i];
      const rowTop = top - HEAD_M - i * ROW_M;
      text(fitTitle(row.name + (row.home && !/^home$/i.test(row.name) ? ' (home)' : '') + (row.current ? ' (you are here)' : ''), nameChars), rowTop - 0.02, NAME_TEXT_M, 'name');
      text(row.line, rowTop - 0.05, LINE_TEXT_M, 'line');
      rowButtons(row.actions, row.id, rowTop);
    }
  }

  const y = footY;
  const upX = w / 2 - PAD_M - BUTTON_W_M / 2 - (BUTTON_W_M + BUTTON_GAP_M);
  const downX = w / 2 - PAD_M - BUTTON_W_M / 2;
  if (view.problem !== '') {
    const room = Math.max(1, lineChars(w - 2 * PAD_M - 2 * (BUTTON_W_M + BUTTON_GAP_M), LINE_TEXT_M));
    texts.push({ text: fitTitle(view.problem, room), x: left, y, size: LINE_TEXT_M, tone: 'problem' });
  }
  if (!view.confirm && !view.choosing) {
    if (at > 0) button('up', null, upX, y, BUTTON_W_M);
    if (at + n < rows.length) button('down', null, downX, y, BUTTON_W_M);
  }
  for (const t of texts) t.z = TEXT_Z;
  return { first: at, texts, buttons };
}
