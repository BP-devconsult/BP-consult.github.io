import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanTranscript, frame, levelOf, loudest, readFrame, toFloat32, toInt16 } from '../speech/pcm.js';

// The same bytes are in room/test/voice-pcm.test.js: the room and the bridge must agree on them.
const SAMPLES = [0, 1, -1, 32767, -32768];
const FRAME_7 = '07000000' + '0000' + '0100' + 'ffff' + 'ff7f' + '0080';

test('a frame is the id in four bytes, then the samples, low byte first', () => {
  assert.equal(frame(7, Int16Array.from(SAMPLES)).toString('hex'), FRAME_7);
});

test('a frame made from a part of a larger array holds only that part', () => {
  const whole = Int16Array.from([9, 9, ...SAMPLES, 9]);
  assert.equal(frame(7, whole.subarray(2, 7)).toString('hex'), FRAME_7);
});

test('a frame is read back to its id and its samples', () => {
  const got = readFrame(Buffer.from(FRAME_7, 'hex'));
  assert.equal(got.id, 7);
  assert.deepEqual(Array.from(got.pcm), SAMPLES);
});

test('a frame is read the same wherever it lies in memory', () => {
  // A socket hands out frames as parts of a larger block, which may begin at an odd byte.
  const block = Buffer.concat([Buffer.from([0xaa]), Buffer.from(FRAME_7, 'hex')]);
  const got = readFrame(block.subarray(1));
  assert.equal(got.id, 7);
  assert.deepEqual(Array.from(got.pcm), SAMPLES);
});

test('the largest id fits', () => {
  const got = readFrame(frame(0xffffffff, Int16Array.from([5])));
  assert.equal(got.id, 0xffffffff);
});

test('what is no frame reads as null', () => {
  for (const bytes of [0, 3, 4, 5, 7]) assert.equal(readFrame(Buffer.alloc(bytes)), null, bytes + ' bytes');
});

test('samples outside -1..1 are held at the edge, and halves round away from the middle', () => {
  assert.deepEqual(Array.from(toInt16(Float32Array.from([2, -2, 0.5, -0.5]))), [32767, -32768, 16384, -16384]);
});

test('something that is no number becomes silence', () => {
  assert.deepEqual(Array.from(toInt16(Float32Array.from([NaN, 0]))), [0, 0]);
});

test('every 16-bit value survives the way to the engine and back', () => {
  const all = new Int16Array(65536);
  for (let i = 0; i < 65536; i++) all[i] = i - 32768;
  const back = toInt16(toFloat32(all));
  for (let i = 0; i < 65536; i++) if (back[i] !== all[i]) assert.fail(`${all[i]} came back as ${back[i]}`);
  const floats = toFloat32(all);
  assert.equal(floats[0], -1);
  assert.equal(floats[65535], 1);
});

test('the level of silence is 0 and of the loudest sound 1', () => {
  assert.equal(levelOf(new Int16Array(100)), 0);
  assert.equal(levelOf(new Int16Array(0)), 0);
  const square = Int16Array.from({ length: 1000 }, (_, i) => (i % 2 ? 32767 : -32768));
  assert.ok(Math.abs(levelOf(square) - 1) < 0.001, String(levelOf(square)));
  const sine = Int16Array.from({ length: 48000 }, (_, i) => Math.round(32767 * Math.sin(2 * Math.PI * 440 * i / 48000)));
  assert.ok(Math.abs(levelOf(sine) - Math.SQRT1_2) < 0.001, String(levelOf(sine)));
});

test('a transcript is trimmed and its spaces are single', () => {
  assert.equal(cleanTranscript(' Hello   there. '), 'Hello there.');
  assert.equal(cleanTranscript('two\nlines'), 'two lines');
});

test('a transcript that only names a noise is nothing', () => {
  assert.equal(cleanTranscript('  [BLANK_AUDIO] '), '');
  assert.equal(cleanTranscript('(silence)'), '');
  assert.equal(cleanTranscript('[Music] (wind blowing)'), '');
  assert.equal(cleanTranscript(''), '');
  assert.equal(cleanTranscript(undefined), '');
});

test('brackets inside a sentence stay', () => {
  assert.equal(cleanTranscript('I said (quietly) yes'), 'I said (quietly) yes');
});

test('the loudest half second of a sound', () => {
  const rate = 16000;
  const long = new Int16Array(20 * rate);
  for (let i = 0; i < 0.4 * rate; i++) long[10 * rate + i] = Math.round(900 * Math.sin(2 * Math.PI * 440 * i / rate));
  assert.ok(levelOf(long) < 0.003, 'the whole message looks quiet: ' + levelOf(long));
  assert.ok(loudest(long, rate) > 0.015, 'its loudest half second does not: ' + loudest(long, rate));
  assert.equal(loudest(new Int16Array(20 * rate), rate), 0);
  assert.equal(loudest(new Int16Array(0), rate), 0);
  const short = Int16Array.from({ length: 0.2 * rate }, (_, i) => (i % 2 ? 3000 : -3000));
  assert.equal(loudest(short, rate), levelOf(short));
});
