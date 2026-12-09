// How a long sound is cut for Whisper (speech/pieces.js). The engine's own tests (engine.test.js) try the cuts
// through hear(); these try the rule itself, which the bridge also uses while the person is still talking.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOOK_SECONDS, PIECE_SECONDS, TAIL_SECONDS, cutAt, pieces } from '../speech/pieces.js';

const RATE = 1000; // a low rate keeps these tests quick: the cut is counted in seconds
/** A loud sound that is nowhere the same twice, silent in the `quiet` stretches ([from, to] in seconds). */
function sound(seconds, quiet = [], Kind = Float32Array, loud = 0.5) {
  const samples = new Kind(Math.round(seconds * RATE));
  for (let i = 0; i < samples.length; i++) samples[i] = (i % 2 ? loud : -loud) * (0.5 + 0.5 * i / samples.length);
  for (const [from, to] of quiet) samples.fill(0, Math.round(from * RATE), Math.round(to * RATE));
  return samples;
}

test('the rule\'s numbers', () => {
  assert.deepEqual([PIECE_SECONDS, LOOK_SECONDS, TAIL_SECONDS], [25, 5, 2]);
});

test('cutAt finds the quietest moment in the last five seconds of a piece', () => {
  const at = cutAt(sound(40, [[22, 22.4]]), RATE) / RATE;
  assert.ok(at >= 22 && at <= 22.4, 'the cut lies in the quiet stretch: ' + at);
});

test('cutAt looks only in the last five seconds: an earlier quiet stretch is not taken', () => {
  const at = cutAt(sound(40, [[10, 12]]), RATE) / RATE;
  assert.ok(at >= 20 && at <= 25, 'a cut in the window: ' + at);
});

test('cutAt takes a shorter piece and a later start', () => {
  const samples = sound(60, [[12, 12.3], [33, 33.3]]);
  const first = cutAt(samples, RATE, 0, 15) / RATE;
  assert.ok(first >= 12 && first <= 12.3, 'a 15 s piece from the start ends in the quiet at 12 s: ' + first);
  const second = cutAt(samples, RATE, first * RATE, 25) / RATE;
  assert.ok(second >= 33 && second <= 33.3, 'a 25 s piece from there ends in the quiet at 33 s: ' + second);
});

test('cutAt never leaves less than two seconds after the cut', () => {
  const samples = sound(25.3, [[24.7, 24.9]]); // the quietest moment is right at the end
  const at = cutAt(samples, RATE);
  assert.ok(samples.length - at >= TAIL_SECONDS * RATE, 'left after the cut: ' + (samples.length - at) / RATE + ' s');
});

test('cutAt works on the room\'s 16-bit samples as well', () => {
  const at = cutAt(sound(40, [[22, 22.4]], Int16Array, 20000), RATE) / RATE;
  assert.ok(at >= 22 && at <= 22.4, 'the cut lies in the quiet stretch: ' + at);
});

test('pieces cuts a minute into pieces of at most 25 s that together are the whole', () => {
  const samples = sound(60);
  const cut = pieces(samples, RATE);
  assert.equal(cut.length, 3);
  for (const piece of cut) assert.ok(piece.length <= PIECE_SECONDS * RATE, 'a piece of ' + piece.length / RATE + ' s');
  assert.deepEqual(Float32Array.from(cut.flatMap((piece) => Array.from(piece))), samples);
});

test('pieces hands a sound that fits back as it is', () => {
  const samples = sound(25);
  const cut = pieces(samples, RATE);
  assert.equal(cut.length, 1);
  assert.equal(cut[0], samples);
});
