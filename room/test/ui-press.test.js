// A button on a panel: a press is "went down on it and came up on it", however long it was held.
import test from 'node:test';
import assert from 'node:assert/strict';
import { afterAnyPress, onPress } from '../src/ui/press.js';

/** An element as a panel hands it over: it keeps its listeners, and `fire` sends an event to them. */
function element() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    fire(type, pointerId = 1) { const event = { type, pointerId }; for (const fn of [...(listeners.get(type) || [])]) fn(event); return event; },
    count() { let n = 0; for (const set of listeners.values()) n += set.size; return n; },
  };
}

function setup() {
  const button = element();
  const presses = [];
  const off = onPress(button, (event) => presses.push(event));
  return { button, presses, off };
}

test('down and up on the element is one press, told with the event of the release', () => {
  const { button, presses } = setup();
  button.fire('pointerdown');
  assert.equal(presses.length, 0, 'nothing happens while it is held');
  const up = button.fire('pointerup');
  assert.equal(presses.length, 1);
  assert.equal(presses[0], up);
  button.fire('pointerup');
  assert.equal(presses.length, 1, 'a second release without a press is nothing');
});

test('a release that did not go down on the element is no press', () => {
  const { button, presses } = setup();
  button.fire('pointerup');
  assert.equal(presses.length, 0);
});

test('a pointer that leaves the element before it is let go does not press it', () => {
  const { button, presses } = setup();
  button.fire('pointerdown');
  button.fire('pointerleave');
  button.fire('pointerup');
  assert.equal(presses.length, 0);
  button.fire('pointerdown');
  button.fire('pointercancel');
  button.fire('pointerup');
  assert.equal(presses.length, 0, 'the same when the browser takes the pointer away');
});

test('each hand is a pointer of its own', () => {
  const { button, presses } = setup();
  button.fire('pointerdown', 1);
  button.fire('pointerup', 2);
  assert.equal(presses.length, 0, 'the other hand let go: that hand had not pressed');
  button.fire('pointerleave', 2);
  button.fire('pointerup', 1);
  assert.equal(presses.length, 1, 'the hand that pressed lets go: a press');
  button.fire('pointerdown', 1);
  button.fire('pointerdown', 2);
  button.fire('pointerup', 1);
  button.fire('pointerup', 2);
  assert.equal(presses.length, 3, 'both hands at once are two presses');
});

test('a pointer that went down twice without coming up presses once', () => {
  const { button, presses } = setup();
  button.fire('pointerdown');
  button.fire('pointerdown');
  button.fire('pointerup');
  button.fire('pointerup');
  assert.equal(presses.length, 1);
});

test('the function it answers takes every listener off again', () => {
  const { button, presses, off } = setup();
  assert.equal(button.count(), 4, 'down, up, leave and cancel');
  button.fire('pointerdown');
  off();
  assert.equal(button.count(), 0);
  button.fire('pointerup');
  assert.equal(presses.length, 0);
});

test('afterAnyPress runs after the callback of every press, also when the callback throws, and can be taken off', () => {
  const order = [];
  const one = element();
  const two = element();
  onPress(one, () => order.push('one'));
  onPress(two, () => { order.push('two'); throw new Error('a button broke'); });
  const off = afterAnyPress(() => order.push('after'));
  one.fire('pointerdown');
  assert.deepEqual(order, [], 'nothing on a pointer that only went down');
  one.fire('pointerup');
  assert.deepEqual(order, ['one', 'after']);
  two.fire('pointerdown');
  assert.throws(() => two.fire('pointerup'), /a button broke/);
  assert.deepEqual(order, ['one', 'after', 'two', 'after']);
  one.fire('pointerdown');
  one.fire('pointerleave');
  one.fire('pointerup');
  assert.deepEqual(order, ['one', 'after', 'two', 'after'], 'a release that is no press runs nothing');
  off();
  one.fire('pointerdown');
  one.fire('pointerup');
  assert.deepEqual(order, ['one', 'after', 'two', 'after', 'one']);
});
