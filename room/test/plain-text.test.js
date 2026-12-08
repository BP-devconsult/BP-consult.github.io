import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainText } from '../src/plain-text.js';

test('plain ASCII text is left alone, line breaks too', () => {
  const all = ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[@]^_`abcdefghijklmnopqrstuvwxyz{|}~';
  assert.equal(plainText(all), all);
  assert.equal(plainText('a\nb'), 'a\nb');
});

test('the few other characters the panel font has are kept', () => {
  const kept = '\u00a7 \u00b0 \u00c4 \u00d6 \u00dc \u00df \u00e4 \u00f6 \u00fc';
  assert.equal(plainText(kept), kept);
});

test('typographic punctuation becomes its plain form', () => {
  assert.equal(plainText('\u201cquoted\u201d and \u2018single\u2019'), '"quoted" and \'single\'');
  assert.equal(plainText('a \u2014 b \u2013 c'), 'a - b - c');
  assert.equal(plainText('wait\u2026'), 'wait...');
  assert.equal(plainText('no\u00a0break\u2009thin'), 'no break thin');
  assert.equal(plainText('\u2022 item'), '* item');
  assert.equal(plainText('a \u2192 b \u2190 c'), 'a -> b <- c');
  assert.equal(plainText('2 \u00d7 3'), '2 x 3');
});

test('accented letters lose their accents, except the umlauts the font has', () => {
  assert.equal(plainText('caf\u00e9 na\u00efve se\u00f1or \u00c5ngstr\u00f6m'), 'cafe naive senor Angstr\u00f6m');
});

test('emoji and their joiners are dropped without a trace', () => {
  assert.equal(plainText('ok \ud83d\ude42 fine'), 'ok fine');
  assert.equal(plainText('ok\ud83d\ude42fine'), 'okfine');
  assert.equal(plainText('\ud83d\udc68\u200d\ud83d\udcbb done \u2764\ufe0f'), 'done');
  assert.equal(plainText('first \ud83d\ude42\nsecond'), 'first\nsecond');
});

test('spaces the writer put in are kept', () => {
  assert.equal(plainText('  two  spaces  '), '  two  spaces  ');
});

test('any other character the font lacks becomes a question mark', () => {
  assert.equal(plainText('\u65e5\u672c ok'), '?? ok');
});

test('anything that is not a string is turned into one', () => {
  assert.equal(plainText(42), '42');
  assert.equal(plainText(null), '');
  assert.equal(plainText(undefined), '');
});
