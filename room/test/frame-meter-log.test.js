// The frame meter after a log line: it counts on, so a run of slow frames is measured whole.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SLOW_FRAME_S, createFrameMeter } from '../src/frame-meter.js';

const SLOW = SLOW_FRAME_S * 1.5; // a gap that counts as a slow frame
const FAST = 1 / 72;

/** Feeds `count` frames, each `gap` seconds after the one before, from `from`; returns the time of the last one. */
function feed(meter, from, count, gap) {
  let time = from;
  for (let i = 0; i < count; i++) { time += gap; meter.frame(time); }
  return time;
}

test('a run of slow frames that goes on across logged() is reported whole', () => {
  const meter = createFrameMeter();
  meter.frame(0);
  let time = feed(meter, 0, 6, SLOW);
  meter.logged();
  time = feed(meter, time, 6, SLOW);
  assert.ok(Math.abs(meter.slowRunS - 12 * SLOW) < 1e-9, String(meter.slowRunS));
});

test('the first frame after logged() is measured', () => {
  const meter = createFrameMeter();
  meter.frame(0);
  const time = feed(meter, 0, 5, FAST);
  meter.logged();
  meter.frame(time + 0.3);
  assert.equal(meter.slowestMs, 300);
});

test('right after logged() the slowest frame and the slow run are 0 and the frame rate is kept', () => {
  const meter = createFrameMeter();
  meter.frame(0);
  let time = feed(meter, 0, 72, FAST);
  time = feed(meter, time, 3, SLOW);
  assert.ok(meter.fps > 0 && meter.slowestMs > 0 && meter.slowRunS > 0);
  const fps = meter.fps;
  meter.logged();
  assert.equal(meter.slowestMs, 0);
  assert.equal(meter.slowRunS, 0);
  assert.equal(meter.fps, fps);
});
