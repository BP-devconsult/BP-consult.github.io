// Smooth scrolling: the right stick glides the chat and lets it rest on a whole row.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStickGlide, stickRate, GLIDE, MAX_STEP, HOLD } from '../src/controls.js';

/** A chat of `most` rows above the newest, moved by a glide the way the panel does it. */
function chat(most = 100, at = 0) {
  const glide = createStickGlide();
  const c = { at, steps: [], most, moved: 0 };
  c.frame = (y, now) => {
    const d = glide(y, now, c.at);
    if (d !== 0) {
      c.steps.push(d);
      let next = Math.min(c.most, Math.max(0, c.at - d));
      if (Math.abs(next - Math.round(next)) < 1e-6) next = Math.round(next);
      if (next !== c.at) c.moved++;
      c.at = next;
    }
    return d;
  };
  /** Runs frames `fps` times a second from `from` to `to` seconds with the stick at `y`. */
  c.run = (y, from, to, fps = 72) => { for (let i = Math.round(from * fps); i < Math.round(to * fps); i++) c.frame(y, 10 + i / fps); };
  return c;
}
const whole = (n) => Math.abs(n - Math.round(n)) < 1e-9;

test('the numbers of the glide', () => {
  assert.equal(GLIDE, 8);
  assert.equal(MAX_STEP, 1 / 3);
  assert.equal(HOLD, 0.4);
  assert.equal(stickRate(1), 20);
  assert.ok(Math.abs(stickRate(0.6) - (2 + 18 * (0.3 / 0.7) ** 2)) < 1e-9, 'a half push scrolls on at about 5.3 rows a second');
});

test('a flick glides exactly one row back and rests there', () => {
  const c = chat();
  c.run(0, -0.1, 0); c.run(-1, 0, 0.1); c.run(0, 0.1, 1);
  assert.equal(c.at, 1);
  assert.ok(c.steps.length >= 8 && c.steps.length <= 10, 'one row takes about an eighth of a second: ' + c.steps.length + ' frames');
  assert.ok(c.steps.every((d) => d < 0 && -d <= GLIDE / 72 + 1e-9), 'every step is a part of a row, back');
});
test('a flick down goes one row forward again', () => {
  const c = chat(100, 3);
  c.run(0, -0.1, 0); c.run(1, 0, 0.1); c.run(0, 0.1, 1);
  assert.equal(c.at, 2);
});
test('a push that is held shorter than HOLD moves one row only', () => {
  const c = chat();
  c.run(0, -0.1, 0); c.run(-1, 0, HOLD - 0.05); c.run(0, HOLD - 0.05, 1.5);
  assert.equal(c.at, 1);
});
test('a half push held for a second: one row, then on at stickRate, and it ends on a whole row', () => {
  const c = chat();
  c.run(0, -0.1, 0); c.run(-0.6, 0, 1); 
  const atRelease = c.at;
  assert.ok(Math.abs(atRelease - (1 + 43 * stickRate(0.6) / 72)) < 0.08, 'one row and 0.6 s at ' + stickRate(0.6).toFixed(2) + ' rows a second: ' + atRelease);
  c.run(0, 1, 2);
  assert.equal(c.at, 5);
  assert.ok(Math.max(...c.steps.map(Math.abs)) <= MAX_STEP + 1e-9);
});
test('a full push held for a second goes further than a half push', () => {
  const c = chat();
  c.run(0, -0.1, 0); c.run(-1, 0, 1); c.run(0, 1, 2);
  assert.equal(c.at, 13);
  assert.ok(Math.max(...c.steps.map(Math.abs)) <= MAX_STEP + 1e-9, 'no step is larger than a third of a row');
});
test('slow frames never make a step larger than a third of a row, and the scroll still ends on a whole row', () => {
  const c = chat();
  c.run(0, -0.2, 0, 14); c.run(-1, 0, 1, 14); c.run(0, 1, 3, 14);
  assert.ok(Math.max(...c.steps.map(Math.abs)) <= MAX_STEP + 1e-9, String(Math.max(...c.steps.map(Math.abs))));
  assert.ok(whole(c.at) && c.at >= 3 && c.at <= 6, 'rows: ' + c.at);
});
test('two flicks in a row before the first has ended make two rows', () => {
  const c = chat();
  c.run(0, -0.1, 0); c.run(-1, 0, 0.04); c.run(0, 0.04, 0.07); c.run(-1, 0.07, 0.11); c.run(0, 0.11, 1);
  assert.equal(c.at, 2);
});
test('a flick the other way during a glide goes back to the row it left', () => {
  const c = chat(100, 4);
  c.run(0, -0.1, 0); c.run(-1, 0, 0.05); c.run(0, 0.05, 0.06);
  assert.ok(c.at > 4 && c.at < 5, 'under way: ' + c.at);
  c.run(1, 0.06, 0.1); c.run(0, 0.1, 1);
  assert.equal(c.at, 4);
});
test('at the first line a held push stops: the chat rests on the last whole row', () => {
  const c = chat(3);
  c.run(0, -0.1, 0); c.run(-1, 0, 2); c.run(0, 2, 3);
  assert.equal(c.at, 3);
});
test('at the newest line a push forward moves nothing', () => {
  const c = chat(10, 0);
  c.run(0, -0.1, 0); c.run(1, 0, 1); c.run(0, 1, 2);
  assert.equal(c.at, 0);
  assert.equal(c.moved, 0, 'the chat never moved');
});
test('a new message during a glide ends the glide where the message put the chat', () => {
  const c = chat(100, 6);
  c.run(0, -0.1, 0); c.run(-1, 0, 0.05);
  c.at = 0; // a message arrived: the chat jumped to the newest
  c.run(0, 0.05, 1);
  assert.equal(c.at, 0);
});
test('a frame that came late counts as a tenth of a second at most', () => {
  const c = chat();
  c.frame(0, 10); c.frame(-1, 10.01); c.frame(-1, 10.02); c.frame(-1, 13);
  assert.ok(c.at <= 1 + 1e-9, 'after a three second stall the chat has moved one row at most: ' + c.at);
});
test('the stick held past LET_GO but under PUSH starts nothing', () => {
  const c = chat();
  c.run(0, -0.1, 0); c.run(-0.45, 0, 1);
  assert.equal(c.at, 0);
});
test('a value that is no number is no push', () => {
  const c = chat();
  c.frame(NaN, 10); c.frame(undefined, 10.1);
  assert.equal(c.at, 0);
});
