// Text size: five steps, and the rule that a capital letter subtends at least the angle of today's chat text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepOfFactor, STEPS, DEFAULT_STEP, DEFAULT_DISTANCE_M, CHAT_CAPITAL_ANGLE, capitalAngle, sizeFor, stepFactor } from '../render/text-size.js';

test('five steps, the default is the third', () => {
  assert.equal(STEPS, 5);
  assert.equal(DEFAULT_STEP, 3);
});

test('a bigger step is a bigger size, at every distance', () => {
  for (const d of [0.8, 1.2, 2]) {
    const sizes = [1, 2, 3, 4, 5].map((s) => sizeFor(s, d));
    for (let i = 1; i < sizes.length; i++) assert.ok(sizes[i] > sizes[i - 1], `step ${i + 1} at ${d} m`);
  }
});

test('a farther window gets bigger text', () => {
  assert.ok(sizeFor(3, 2) > sizeFor(3, 1.2));
  assert.ok(sizeFor(3, 1.2) > sizeFor(3, 0.8));
});

test('the default step keeps the angle of chat text at 0.8 m, 1.2 m and 2 m; bigger steps keep more', () => {
  for (const d of [0.8, 1.2, 2]) {
    for (const step of [3, 4, 5]) {
      const px = sizeFor(step, d);
      assert.ok(Number.isInteger(px));
      assert.ok(capitalAngle(px, d) >= CHAT_CAPITAL_ANGLE - 1e-12, `step ${step} at ${d} m: ${px} px`);
    }
  }
  assert.ok(capitalAngle(sizeFor(3, 1.2), 1.2) < CHAT_CAPITAL_ANGLE * 1.05, 'not much bigger than needed');
});

test('the chat angle is about 1 degree at the default distance', () => {
  const deg = (CHAT_CAPITAL_ANGLE * 180) / Math.PI;
  assert.ok(deg > 0.9 && deg < 1.1, String(deg));
  assert.equal(DEFAULT_DISTANCE_M, 1.2);
});

test('odd input is made safe', () => {
  assert.equal(sizeFor(0, 1.2), sizeFor(1, 1.2));
  assert.equal(sizeFor(9, 1.2), sizeFor(5, 1.2));
  assert.equal(sizeFor(3.4, 1.2), sizeFor(3, 1.2));
  assert.equal(sizeFor(3, 0), sizeFor(3, 0.3));
  assert.equal(sizeFor('x', NaN), sizeFor(3, 1.2));
  assert.equal(stepFactor(3), 1);
});

test('stepOfFactor is the step whose factor is nearest, and the middle step for anything else', () => {
  assert.deepEqual([0.8, 0.9, 1, 1.2, 1.45].map(stepOfFactor), [1, 2, 3, 4, 5]);
  assert.equal(stepOfFactor(1.3), 4);
  for (const bad of [0, -1, NaN, 'x', undefined]) assert.equal(stepOfFactor(bad), DEFAULT_STEP);
  assert.deepEqual([1, 2, 3, 4, 5].map((s) => sizeFor(s)), [39, 44, 48, 58, 70], 'the font sizes the room keeps (room/src/viewer/controls.js)');
});
