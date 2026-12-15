// What the bridge writes to its log about an engine's failure: one line, and none of the text the engine was given.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LONGEST_LOG, forLog } from '../plain.js';

test('the given text is replaced and only the first line is kept', () => {
  assert.equal(forLog('could not speak "hello there"\n  at line 2', 'hello there'), 'could not speak "…"');
});

test('a text that does not occur leaves the words as they are', () => {
  assert.equal(forLog('the engine stopped', 'hello there'), 'the engine stopped');
  assert.equal(forLog('the engine stopped'), 'the engine stopped');
});

test('every occurrence of every text goes, and an empty text changes nothing', () => {
  assert.equal(forLog('one two one three', ' one ', 'three', '', '   '), '… two … …');
});

test('a text of several lines goes whole', () => {
  assert.equal(forLog('failed on "first\nsecond" today', 'first\nsecond'), 'failed on "…" today');
});

test('words that are no text become text', () => {
  assert.equal(forLog(undefined), 'undefined');
});

test('words longer than 200 characters are cut to 200', () => {
  assert.equal(LONGEST_LOG, 200);
  assert.equal(forLog('x'.repeat(500)).length, 200);
});
