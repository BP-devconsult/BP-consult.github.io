// Problems told to the room are plain sentences: the system's own error texts are swapped for one of ours.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LONGEST_PROBLEM, hasRawShape, looksRaw, plainProblem } from '../plain.js';

const OURS = 'The speech engine had a problem. Try again.';

test('a plain sentence stays as it is', () => {
  for (const text of [
    'The speech engine took too long.',
    'The speech engine stopped. It is starting again.',
    'The bridge cannot take sound at this rate.',
    "Voice is switched off in the bridge's config.json.",
    'Voice is not set up on this computer. In the bridge folder run: npm install, then npm run voice-setup',
    'The speech package sherpa-onnx-node is not installed. In the bridge folder run: npm install',
  ]) {
    assert.equal(looksRaw(text), false, text);
    assert.equal(plainProblem(text, OURS), text);
  }
});

test('the system\'s own error texts are swapped for our sentence', () => {
  for (const text of [
    "ENOENT: no such file or directory, open 'voice.onnx'",
    'listen EADDRINUSE: address already in use',
    "TypeError: Cannot read properties of undefined (reading 'lang')",
    'Cannot read properties of null',
    'the level is NaN',
    'it answered [object Object]',
    'ERR_MODULE_NOT_FOUND',
    'The engine ended with code 0xC0000005',
    '    at Object.<anonymous> (worker.js:10:5)',
    'RangeError: Invalid typed array length',
    'Error: spawn failed',
    'Ort::Exception: the model could not be read',
    'an unhandled exception in the native part',
    'here is the stack trace',
    'fatal: out of memory',
  ]) {
    assert.equal(looksRaw(text), true, text);
    assert.equal(plainProblem(text, OURS), OURS, text);
  }
});

test('a text of several lines, or a very long one, is no sentence for the headset', () => {
  assert.equal(plainProblem('The engine stopped.\nIt printed more.', OURS), OURS);
  assert.equal(plainProblem('The engine stopped.\r\n', OURS), OURS);
  assert.equal(plainProblem('a'.repeat(LONGEST_PROBLEM), OURS), 'a'.repeat(LONGEST_PROBLEM));
  assert.equal(plainProblem('a'.repeat(LONGEST_PROBLEM + 1), OURS), OURS);
  assert.equal(LONGEST_PROBLEM, 300);
});

test('what is no text at all, or an empty one, becomes our sentence', () => {
  for (const value of [undefined, null, '', '   ', 5, {}, new Error('x')]) assert.equal(plainProblem(value, OURS), OURS);
});

test('words that only look a little like codes are left alone', () => {
  for (const text of ['Press Enter to send.', 'EMPTY the folder and try again.', 'The voice Ryan is not installed.', 'No answer after 60 s.']) {
    assert.equal(looksRaw(text), false, text);
  }
});

test('hasRawShape looks at the shapes only: a long text of several lines without one passes', () => {
  assert.equal(hasRawShape('First line.\nSecond line.\n' + 'word '.repeat(200)), false);
  assert.equal(hasRawShape('First line.\nTypeError: it broke'), true);
  assert.equal(hasRawShape(undefined), true, 'what is no text reads "undefined"');
});
