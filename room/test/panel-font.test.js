import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textWidth } from '../src/panel-font.js';

test('an empty text has no width', () => {
  assert.equal(textWidth(''), 0);
});

test('a wide letter measures more than a narrow one', () => {
  assert.ok(textWidth('W') > 3 * textWidth('i'));
});

test('the width of a text is the sum of its letters', () => {
  assert.ok(Math.abs(textWidth('Claude room') - [...'Claude room'].reduce((sum, ch) => sum + textWidth(ch), 0)) < 1e-9);
});

test('a line of ordinary words is about half its font size per letter', () => {
  const line = 'A long answer that does not fit on one line of the panel';
  const perLetter = textWidth(line) / line.length;
  assert.ok(perLetter > 0.42 && perLetter < 0.6, String(perLetter));
});

test('a character the font lacks is counted like a wide letter', () => {
  assert.ok(textWidth('?') < textWidth('\u65e5'));
  assert.ok(textWidth('\u65e5') >= textWidth('M'));
});
