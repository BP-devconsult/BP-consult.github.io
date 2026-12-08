import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frame, readFrame, toInt16 } from '../src/voice/pcm.js';

// The same bytes are in bridge/test/pcm.test.js: the room and the bridge must agree on them.
const SAMPLES = [0, 1, -1, 32767, -32768];
const FRAME_7 = '07000000' + '0000' + '0100' + 'ffff' + 'ff7f' + '0080';
const hex = (buffer) => Buffer.from(buffer).toString('hex');
const bytes = (text) => Uint8Array.from(Buffer.from(text, 'hex')).buffer;

test('a frame is the id in four bytes, then the samples, low byte first', () => {
  const made = frame(7, Int16Array.from(SAMPLES));
  assert.ok(made instanceof ArrayBuffer);
  assert.equal(hex(made), FRAME_7);
});

test('a frame made from a part of a larger array holds only that part', () => {
  const whole = Int16Array.from([9, 9, ...SAMPLES, 9]);
  assert.equal(hex(frame(7, whole.subarray(2, 7))), FRAME_7);
});

test('a frame is read back to its id and its samples', () => {
  const got = readFrame(bytes(FRAME_7));
  assert.equal(got.id, 7);
  assert.ok(got.pcm instanceof Int16Array);
  assert.deepEqual(Array.from(got.pcm), SAMPLES);
});

test('the largest id fits', () => {
  assert.equal(readFrame(frame(0xffffffff, Int16Array.from([5]))).id, 0xffffffff);
});

test('what is no frame reads as null', () => {
  for (const n of [0, 3, 4, 5, 7]) assert.equal(readFrame(new ArrayBuffer(n)), null, n + ' bytes');
  assert.equal(readFrame('text'), null);
  assert.equal(readFrame(null), null);
});

test('samples outside -1..1 are held at the edge, and halves round away from the middle', () => {
  assert.deepEqual(Array.from(toInt16(Float32Array.from([2, -2, 0.5, -0.5]))), [32767, -32768, 16384, -16384]);
});

test('something that is no number becomes silence', () => {
  assert.deepEqual(Array.from(toInt16(Float32Array.from([NaN, 0]))), [0, 0]);
});
