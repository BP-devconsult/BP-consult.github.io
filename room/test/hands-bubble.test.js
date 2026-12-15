// The bubble at the wrist: how it looks in each state of the talk button, where it floats, and the tap on it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BUBBLE_COLORS, BUBBLE_RADIUS_M, BUBBLE_RISE_M, TAP_FAR_M, TAP_NEAR_M, bubbleLook, bubblePlace, createTap } from '../src/hands/bubble.js';

const look = (state, level = 0, time = 0) => bubbleLook(state, level, time, {});
const near = (a, b, by = 1e-9) => Math.abs(a - b) <= by;
const times = Array.from({ length: 121 }, (_, i) => i / 60); // two seconds, sixty looks a second

test('the numbers of the bubble', () => {
  assert.equal(BUBBLE_RADIUS_M, 0.012);
  assert.equal(BUBBLE_RISE_M, 0.06);
  assert.equal(TAP_NEAR_M, 0.035);
  assert.equal(TAP_FAR_M, 0.07);
  assert.deepEqual(BUBBLE_COLORS, { idle: '#9aa0aa', starting: '#fafaf7', listening: '#d97757', sending: '#fafaf7', answer: '#8fb8ff' });
});

test('at rest the bubble is grey and still', () => {
  for (const time of times) assert.deepEqual(look('idle', 0.8, time), { color: '#9aa0aa', scale: 1 });
});

test('while it listens the bubble is orange and grows with the voice: 1.3 times when quiet, twice when loud', () => {
  assert.deepEqual(look('listening', 0, 5), { color: '#d97757', scale: 1.3 });
  assert.ok(near(look('listening', 0.5, 5).scale, 1.65));
  assert.ok(near(look('listening', 1, 5).scale, 2));
  assert.equal(look('listening', 1, 0).scale, look('listening', 1, 0.37).scale, 'the time does not move it');
});

test('a level outside 0 to 1, or one that is no number, is held in', () => {
  assert.ok(near(look('listening', 7).scale, 2));
  assert.ok(near(look('listening', -1).scale, 1.3));
  for (const odd of [NaN, undefined, 'loud', null]) assert.ok(near(look('listening', odd).scale, 1.3), String(odd));
});

test('while the microphone starts the bubble is white and pulses once a second around its own size', () => {
  assert.equal(look('starting').color, '#fafaf7');
  assert.ok(near(look('starting', 0, 0).scale, 1));
  assert.ok(near(look('starting', 0, 0.25).scale, 1.15));
  assert.ok(near(look('starting', 0, 0.75).scale, 0.85));
  assert.ok(near(look('starting', 0, 1.25).scale, 1.15), 'and again a second later');
  assert.equal(look('starting', 1, 0.25).scale, look('starting', 0, 0.25).scale, 'the level does not move it');
});

test('while the message is with the bridge the bubble is white and pulses three times a second, larger', () => {
  assert.equal(look('sending').color, '#fafaf7');
  assert.ok(near(look('sending', 0, 0).scale, 1.15));
  assert.ok(near(look('sending', 0, 1 / 12).scale, 1.35));
  assert.ok(near(look('sending', 0, 3 / 12).scale, 0.95));
  assert.ok(near(look('sending', 0, 5 / 12).scale, 1.35), 'a third of a second later it is at its largest again');
});

test('while the answer is on its way the bubble is blue and pulses once a second', () => {
  assert.equal(look('answer').color, '#8fb8ff');
  assert.ok(near(look('answer', 0, 0).scale, 1.2));
  assert.ok(near(look('answer', 0, 0.25).scale, 1.35));
  assert.ok(near(look('answer', 0, 0.75).scale, 1.05));
});

test('no two states look the same over a second, also without their colours', () => {
  const states = ['idle', 'starting', 'listening', 'sending', 'answer'];
  const sizes = (state) => times.slice(0, 61).map((time) => look(state, 0, time).scale.toFixed(3)).join(' ');
  assert.equal(new Set(states.map(sizes)).size, states.length);
  for (const state of states) for (const time of times) {
    const { scale } = look(state, 0.5, time);
    assert.ok(scale >= 0.85 - 1e-9 && scale <= 2 + 1e-9, `${state} at ${time}: ${scale}`);
  }
});

test('a state the bubble does not know looks like rest', () => {
  for (const odd of ['thinking', '', undefined, null, 'toString', 'constructor']) assert.deepEqual(look(odd, 1, 0.25), { color: '#9aa0aa', scale: 1 }, String(odd));
});

test('the look is written into the object that was handed in', () => {
  const out = { color: 'x', scale: 0, other: 1 };
  assert.equal(bubbleLook('answer', 0, 0, out), out);
  assert.deepEqual(out, { color: '#8fb8ff', scale: 1.2, other: 1 });
});

test('the bubble floats 6 cm above the back of the wrist, whichever way the hand is turned', () => {
  const place = (wrist, up) => bubblePlace(wrist, up).map((n) => Math.round(n * 1000) / 1000);
  assert.deepEqual(place([0.2, 1.1, -0.4], [0, 1, 0]), [0.2, 1.16, -0.4]);
  assert.deepEqual(place([0.2, 1.1, -0.4], [1, 0, 0]), [0.26, 1.1, -0.4]);
  assert.deepEqual(place([0, 1, 0], [0, 0, -1]), [0, 1, -0.06]);
  const out = [0, 0, 0];
  assert.equal(bubblePlace([1, 1, 1], [0, 1, 0], out), out);
});

test('a fingertip that comes from far away and reaches the bubble taps it, once', () => {
  const tap = createTap();
  const told = [0.3, 0.2, 0.1, 0.05, 0.03, 0.02, 0.01, 0.02, 0.03].map((d) => tap.step(d));
  assert.deepEqual(told, [false, false, false, false, true, false, false, false, false]);
});

test('to tap again the fingertip must first go further away than 7 cm', () => {
  const tap = createTap();
  assert.equal(tap.step(0.2), false);
  assert.equal(tap.step(0.03), true);
  assert.equal(tap.step(0.06), false, 'lifted to 6 cm');
  assert.equal(tap.step(0.03), false, 'and down again: no second tap');
  assert.equal(tap.step(0.071), false, 'lifted past 7 cm');
  assert.equal(tap.step(0.034), true, 'now it taps again');
  assert.equal(tap.step(0.035), false, 'exactly 3.5 cm is not near enough');
});

test('a hand that comes into view right at the bubble did not tap it', () => {
  const tap = createTap();
  assert.equal(tap.step(0.02), false, 'the first thing seen of it');
  assert.equal(tap.step(0.2), false);
  assert.equal(tap.step(null), false, 'out of view');
  assert.equal(tap.step(0.02), false, 'back in view at the bubble');
  assert.equal(tap.step(0.2), false);
  assert.equal(tap.step(0.02), true, 'only a way from far to near is a tap');
  for (const odd of [NaN, undefined, Infinity, 'near']) assert.equal(tap.step(odd), false, String(odd));
});

test('reset forgets that the fingertip was far away, and a tap can have limits of its own', () => {
  const tap = createTap();
  tap.step(0.2);
  tap.reset();
  assert.equal(tap.step(0.02), false);
  const wide = createTap({ near: 0.1, far: 0.2 });
  assert.equal(wide.step(0.15), false);
  assert.equal(wide.step(0.25), false);
  assert.equal(wide.step(0.09), true);
});
