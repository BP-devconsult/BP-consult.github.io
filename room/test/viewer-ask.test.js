// Tests for "ask about this": arming, what is marked, and how the next chat message carries it once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAsk } from '../src/viewer/ask.js';

const sel = { itemId: 'it_aaaaaaaaaa', version: 1, kind: 'lines', lines: { from: 2, to: 3 } };

test('nothing is marked at first and the chat message has no context to add', () => {
  const ask = createAsk();
  assert.equal(ask.armedFor(), null);
  assert.equal(ask.context(), null);
});

test('arming is for one window; arming another moves it; a press of the same control again puts it away', () => {
  const ask = createAsk();
  ask.arm('pl_one');
  assert.equal(ask.armedFor(), 'pl_one');
  ask.arm('pl_two');
  assert.equal(ask.armedFor(), 'pl_two');
  ask.toggle('pl_two');
  assert.equal(ask.armedFor(), null);
  ask.toggle('pl_two');
  assert.equal(ask.armedFor(), 'pl_two');
});

test('a made selection ends the arming, is shown on its window, and rides the next message exactly once', () => {
  const ask = createAsk();
  const changes = [];
  ask.onChange(() => changes.push(ask.armedFor() ?? ask.windowOf() ?? ''));
  ask.arm('pl_one');
  ask.set(sel, 'pl_one');
  assert.equal(ask.armedFor(), null);
  assert.equal(ask.windowOf(), 'pl_one');
  assert.deepEqual(ask.selection(), sel);
  assert.deepEqual(ask.context(), { focus: null, selection: sel });
  assert.deepEqual(ask.context(), { focus: null, selection: sel }); // asking does not spend it
  ask.sent();
  assert.equal(ask.context(), null);
  assert.equal(ask.selection(), null);
  assert.ok(changes.length >= 3);
});

test('a window that goes away takes its arming and its selection with it', () => {
  const ask = createAsk();
  ask.arm('pl_one');
  ask.windowGone('pl_one');
  assert.equal(ask.armedFor(), null);
  ask.set(sel, 'pl_one');
  ask.windowGone('pl_two');
  assert.notEqual(ask.selection(), null);
  ask.windowGone('pl_one');
  assert.equal(ask.selection(), null);
});

test('a selection that is a text, a nothing or a mistake is not kept', () => {
  const ask = createAsk();
  ask.set(null, 'pl_one');
  ask.set(undefined, 'pl_one');
  assert.equal(ask.selection(), null);
});
