// The frame meter (?fps=1): frames a second, the slowest frame, the longest run of slow frames.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFrameMeter, PAUSE_S, SLOW_FRAME_S, WINDOW_S } from '../src/frame-meter.js';

/** Feeds `seconds` of frames at `rate` frames a second, the first one at `from`. Returns the time of the last frame. */
function run(meter, rate, seconds, from = 0) {
  const frames = Math.round(rate * seconds);
  for (let i = 0; i <= frames; i++) meter.frame(from + i / rate);
  return from + frames / rate;
}
const near = (a, b, by) => Math.abs(a - b) <= by;

test('the numbers the meter goes by', () => {
  assert.equal(SLOW_FRAME_S, 0.02);
  assert.equal(WINDOW_S, 1);
  assert.equal(PAUSE_S, 1);
});

test('before a whole second is over the meter shows no rate', () => {
  const meter = createFrameMeter();
  assert.equal(meter.fps, 0);
  run(meter, 72, 0.5);
  assert.equal(meter.fps, 0);
  assert.equal(meter.slowestMs, 14);
});

test('a steady headset: 72 frames a second, the slowest takes 14 ms, and no frame is slow', () => {
  const meter = createFrameMeter();
  run(meter, 72, 3);
  assert.equal(meter.fps, 72);
  assert.equal(meter.slowestMs, 14);
  assert.equal(meter.slowRunS, 0);
  assert.equal(meter.text(), '72 fps, slowest 14 ms');
  assert.equal(meter.line(), 'frames: 72 a second, slowest 14 ms, longest slow run 0.00 s');
});

test('other rates are counted the same way', () => {
  for (const rate of [90, 120, 60, 36]) {
    const meter = createFrameMeter();
    run(meter, rate, 2.5);
    assert.equal(meter.fps, rate, rate + ' frames a second');
  }
});

test('the rate follows the room: after a second at half the rate the meter shows it', () => {
  const meter = createFrameMeter();
  const at = run(meter, 72, 2);
  run(meter, 36, 2, at);
  assert.equal(meter.fps, 36);
});

test('one late frame is the slowest frame, and a slow run of its own length', () => {
  const meter = createFrameMeter();
  const at = run(meter, 72, 1);
  meter.frame(at + 2 / 72); // one frame was left out
  run(meter, 72, 1, at + 2 / 72);
  assert.equal(meter.slowestMs, 28);
  assert.ok(near(meter.slowRunS, 2 / 72, 1e-9), String(meter.slowRunS));
});

test('slow frames one after the other add up to a run, and the longest run is kept', () => {
  const meter = createFrameMeter();
  let at = run(meter, 72, 1);
  at = run(meter, 30, 0.6, at);   // 18 slow frames: 0.6 s
  assert.ok(near(meter.slowRunS, 0.6, 1e-6), String(meter.slowRunS));
  at = run(meter, 72, 1, at);     // quick frames end the run
  at = run(meter, 30, 0.2, at);   // a shorter run does not count over the longer one
  assert.ok(near(meter.slowRunS, 0.6, 1e-6), String(meter.slowRunS));
  assert.equal(meter.slowestMs, 33);
  assert.equal(meter.line().endsWith('slowest 33 ms, longest slow run 0.60 s'), true, meter.line());
});

test('a frame of a sixtieth of a second is not slow, one that left a frame out at 90 a second is', () => {
  const meter = createFrameMeter();
  run(meter, 60, 2);
  assert.equal(meter.slowRunS, 0, 'a screen at 60 frames a second has no slow frame');
  const late = createFrameMeter();
  late.frame(10);
  late.frame(10 + 2 / 90);
  assert.ok(near(late.slowRunS, 2 / 90, 1e-9), String(late.slowRunS));
});

test('a pause is no frame: the headset was off the head, or its menu was up', () => {
  const meter = createFrameMeter();
  const at = run(meter, 72, 2);
  meter.frame(at + 5); // five seconds later
  assert.equal(meter.slowestMs, 14, 'the pause is not the slowest frame');
  assert.equal(meter.slowRunS, 0, 'and it is no slow run');
  run(meter, 90, 2, at + 5);
  assert.equal(meter.fps, 90, 'counting begins again after it');
  const exact = createFrameMeter();
  exact.frame(1); exact.frame(1 + PAUSE_S);
  assert.equal(exact.slowestMs, 1000, 'a frame of exactly one second still counts');
});

test('a time that is no number, or one that goes back, is no frame', () => {
  const meter = createFrameMeter();
  run(meter, 72, 2);
  for (const odd of [NaN, undefined, Infinity, 'soon']) meter.frame(odd);
  assert.equal(meter.fps, 72);
  assert.equal(meter.slowestMs, 14);
  meter.frame(0.5); // the clock went back: counting begins again
  assert.equal(meter.slowestMs, 14);
  run(meter, 60, 2, 0.5);
  assert.equal(meter.fps, 60);
});

test('reset forgets everything', () => {
  const meter = createFrameMeter();
  const at = run(meter, 30, 2);
  assert.equal(meter.fps, 30);
  meter.reset();
  assert.equal(meter.fps, 0);
  assert.equal(meter.slowestMs, 0);
  assert.equal(meter.slowRunS, 0);
  assert.equal(meter.text(), '0 fps, slowest 0 ms');
  run(meter, 72, 2, at + 0.001);
  assert.equal(meter.fps, 72);
  assert.equal(meter.slowestMs, 14);
});
