// The checks that keep a word repeated in a loop from reaching the person (see speech/loop-guard.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looped, words, tokenCap, ranIntoCap, silenceFor, TOKENS_PER_SECOND, MAX_TOKENS, SILENCE_SECONDS, RETRY_SILENCE_SECONDS, MAX_WAVE_SECONDS } from '../speech/loop-guard.js';

const times = (group, n) => Array(n).fill(group).join(' ');

test('the numbers are the measured ones', () => {
  assert.deepEqual([TOKENS_PER_SECOND, MAX_TOKENS, SILENCE_SECONDS, RETRY_SILENCE_SECONDS, MAX_WAVE_SECONDS], [12, 224, 2.5, 5, 29]);
});

test('words: lower case, no punctuation, nothing gives an empty list', () => {
  assert.deepEqual(words("Hey, Claude! It's 5."), ['hey', 'claude', "it's", '5']);
  assert.deepEqual(words(''), []);
  assert.deepEqual(words('...'), []);
  assert.deepEqual(words(undefined), []);
});

test('looped: ordinary speech is not a loop', () => {
  for (const text of ['Hey Claude, are you there?', 'Testing, one, two, three.', 'no no no', 'Hello.', '']) assert.equal(looped(text), false, text);
});

test('looped: a word or a group of words 4 times in a row is, whatever the punctuation and case', () => {
  assert.equal(looped('Hey Hey Hey Hey'), true);
  assert.equal(looped('hey, hey. Hey hey!'), true);
  assert.equal(looped('are you are you are you are you'), true);
  assert.equal(looped('well ' + times('a b c d e f', 4)), true);
  assert.equal(looped(times('a b c d e f', 3)), false);
  assert.equal(looped(times('a b c d e f g', 4)), false);
});

test('looped: an answer that ran into the cap is one, whatever it says', () => {
  assert.equal(looped('Hello there.', true), true);
  assert.equal(looped('', true), true);
});

test('tokenCap is the decoder\'s own cap', () => {
  assert.equal(tokenCap(1, 6), 6);
  assert.equal(tokenCap(2.5), 30);
  assert.equal(tokenCap(100), 224);
  assert.equal(tokenCap(0), 0);
});

test('ranIntoCap: only when the tokens reach the cap', () => {
  assert.equal(ranIntoCap(16, 2.7, 6), true); // "Hey" 16 times: 2.7 s gives a cap of 16
  assert.equal(ranIntoCap(5, 2.7, 6), false);
  assert.equal(ranIntoCap(0, 0), false);
  assert.equal(ranIntoCap(-1, 3), false);
  assert.equal(ranIntoCap(1.5, 3), false);
  assert.equal(ranIntoCap('36', 3), false);
  assert.equal(ranIntoCap(35, 3), true, 'one under the cap counts');
  assert.equal(ranIntoCap(224, 27.5), true, 'a long wave has the cap of 224');
  assert.equal(ranIntoCap(223, 27.5), true);
  assert.equal(ranIntoCap(222, 27.5), false);
});

test('silenceFor keeps the wave at 29 s or less', () => {
  assert.equal(silenceFor(3, 2.5), 2.5);
  assert.equal(silenceFor(25, 5), 4);
  assert.equal(silenceFor(29.5, 2.5), 0);
});
