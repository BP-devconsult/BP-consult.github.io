// The page for check S13: twenty picture windows, and how a minute of frames is judged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { S13_ROOM, S13_SECONDS, S13_FPS, S13_SIZE, s13Placements, createS13Judge } from '../src/windows/s13.js';
import { createWindowModel } from '../src/windows/model.js';
import { rotOf } from '../src/windows/pose.js';
import { checkMessage } from '../../shared/protocol.js';

const deg = (d) => (d * Math.PI) / 180;
const near = (a, b, msg, tol = 1e-4) => assert.ok(Math.abs(a - b) < tol, `${msg}: ${a} vs ${b}`);
const NOW = '2026-12-16T02:00:00.000Z';

/** Feeds the judge frames at these times; returns what it said, with the index of the call. */
function feed(judge, times) {
  const said = [];
  times.forEach((t, i) => { const v = judge.frame(t); if (v) said.push({ i, v }); });
  return said;
}

test('the numbers', () => {
  assert.equal(S13_ROOM, 'rm_s130000000');
  assert.equal(S13_SECONDS, 60);
  assert.equal(S13_FPS, 72);
  assert.deepEqual([...S13_SIZE], [0.5, 0.375]);
  assert.ok(Object.isFrozen(S13_SIZE));
});

test('twenty windows a model takes whole', () => {
  const list = s13Placements(NOW);
  assert.equal(list.length, 20);
  assert.deepEqual(list.map((p) => p.id), Array.from({ length: 20 }, (_, i) => 'pl_s13' + String(i + 1).padStart(7, '0')));
  let n = 0;
  const model = createWindowModel({ now: () => NOW, newId: () => 'pl_' + String(++n).padStart(10, '0') });
  assert.deepEqual(model.load(S13_ROOM, list), { kept: 20, dropped: 0 });
  for (const placement of list) assert.equal(checkMessage({ type: 'place', placement }, 'room'), null, placement.id);
});

test('they stand on an arc 2 m around the middle, facing it', () => {
  const list = s13Placements(NOW);
  assert.deepEqual(list[2].pos, [0, 0.85, -2]);
  assert.deepEqual(list[2].rot, [0, 0, 0, 1]);
  const w = list[4];
  [2 * Math.sin(deg(44)), 0.85, -2 * Math.cos(deg(44))].forEach((v, i) => near(w.pos[i], v, 'pos ' + i));
  rotOf(deg(-44), 0).forEach((v, i) => near(w.rot[i], v, 'rot ' + i));
  near(list[17].pos[1], 2.2, 'row 3');
  for (const p of list) {
    near(Math.hypot(p.pos[0], p.pos[2]), 2, 'distance', 1e-9);
    assert.ok(p.pos[1] - p.size[1] / 2 >= 0.6, 'lowest edge');
  }
  assert.ok(4 * Math.sin(deg(11)) > 0.5);
});

test('a minute at 72 frames a second passes', () => {
  const judge = createS13Judge();
  const times = Array.from({ length: 4321 }, (_, i) => i / 72);
  const said = feed(judge, times);
  assert.equal(said.length, 1);
  assert.equal(said[0].i, 4320);
  assert.deepEqual(said[0].v, {
    passed: true, frames: 4320, slow: 0,
    text: 'Check S13 passed: 4320 frames in 60 seconds and 0 slow frames. You can take the headset off.', line: 'S13 frames 4320 slow 0 passed',
  });
  assert.equal(judge.frame(61), null);
});

test('a minute at 60 frames a second does not pass', () => {
  const said = feed(createS13Judge(), Array.from({ length: 3601 }, (_, i) => i / 60));
  assert.deepEqual(said.map((s) => s.v), [{
    passed: false, frames: 3600, slow: 0,
    text: 'Check S13 did not pass: 3600 frames in 60 seconds, fewer than 72 a second, and 0 slow frames. Take the headset off and tell Claude these numbers.',
    line: 'S13 frames 3600 slow 0 not passed',
  }]);
});

test('slow frames are counted, and a pause starts the minute anew', () => {
  const times = [0];
  let slowGaps = 0;
  for (let k = 1; times[times.length - 1] < 61; k++) {
    const slow = k % 100 === 0;
    times.push(times[times.length - 1] + (slow ? 0.034 : 1 / 72));
  }
  const said = feed(createS13Judge(), times);
  assert.equal(said.length, 1);
  const end = times[said[0].i];
  for (let k = 1; k <= said[0].i; k++) if (k % 100 === 0) slowGaps++;
  assert.equal(said[0].v.slow, slowGaps);
  assert.ok(end - times[0] >= 60);
  // A pause of 3 s after 10 s starts the run anew.
  const paused = Array.from({ length: 721 }, (_, i) => i / 72);
  const resume = 10 + 3;
  for (let i = 0; i <= 4320; i++) paused.push(resume + i / 72);
  const second = feed(createS13Judge(), paused);
  assert.equal(second.length, 1);
  assert.equal(second[0].i, paused.length - 1);
  assert.equal(second[0].v.frames, 4320);
});

test('the border of passing', () => {
  const run = (n) => feed(createS13Judge(), Array.from({ length: n + 1 }, (_, i) => (i * 60) / n));
  assert.equal(run(4298)[0].v.passed, true);
  assert.equal(run(4297)[0].v.passed, false);
});
