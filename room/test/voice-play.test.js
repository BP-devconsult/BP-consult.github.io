// What Settings says when Play is pressed: nothing when the voice can speak, otherwise why it cannot.
import test from 'node:test';
import assert from 'node:assert/strict';
import { NOT_READY, playNote } from '../src/voice/voice-choice.js';

test('a voice that can speak needs no note', () => {
  assert.equal(playNote({ hear: true, speak: true, problem: '' }), '');
});

test('a voice that cannot speak says the bridge\'s problem, trimmed', () => {
  assert.equal(playNote({ hear: true, speak: false, problem: ' The engine is starting. ' }), 'The engine is starting.');
});

test('a voice that cannot speak and gave no problem says it is not ready', () => {
  assert.equal(playNote({ hear: true, speak: false, problem: '' }), NOT_READY);
  assert.equal(NOT_READY, 'The voice is not ready yet. Try again in a moment.');
});
