// The recorder that runs on the browser's audio thread (public/capture-worklet.js), run here in a sandbox with
// stand-ins for the two things an audio worklet is given: AudioWorkletProcessor and registerProcessor.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, '..', 'public', 'capture-worklet.js'), 'utf8');

/** Loads the worklet and makes one recorder. `posted` holds what it sent to the page. */
function recorder() {
  const posted = [];
  const registered = {};
  class AudioWorkletProcessor { constructor() { this.port = { postMessage: (message) => posted.push(message) }; } }
  // The page's own Float32Array goes in, so that what comes out can be compared with what went in.
  vm.runInNewContext(source, { AudioWorkletProcessor, registerProcessor: (name, made) => { registered[name] = made; }, Float32Array, Math });
  return { posted, registered, node: registered.capture ? new registered.capture() : null };
}
/** What the page sends the recorder arrives there like this. */
function tell(node, message) {
  assert.equal(typeof node.port.onmessage, 'function', 'the recorder listens to the page');
  node.port.onmessage({ data: message });
}
/** `count` samples that go on counting from `from`: every one can be told from every other. */
const counting = (from, count) => Float32Array.from({ length: count }, (_, i) => from + i);
/** Feeds `total` counting samples in blocks of `size`. */
function feed(node, total, size) {
  for (let from = 0; from < total; from += size) assert.equal(node.process([[counting(from, Math.min(size, total - from))]], [[]], {}), true);
}
const joined = (pieces) => {
  const all = new Float32Array(pieces.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of pieces) { all.set(p, at); at += p.length; }
  return all;
};

test('the recorder is registered under the name capture', () => {
  const { registered } = recorder();
  assert.deepEqual(Object.keys(registered), ['capture']);
});

test('128-sample blocks come out as pieces of 2048 with no sample lost or doubled', () => {
  const { node, posted } = recorder();
  feed(node, 128 * 50, 128); // 6400 samples: three pieces and 256 samples that wait
  assert.equal(posted.length, 3);
  for (const piece of posted) { assert.ok(piece instanceof Float32Array); assert.equal(piece.length, 2048); }
  assert.deepEqual(joined(posted), counting(0, 3 * 2048));
  feed(node, 0, 128);
  node.process([[counting(6400, 1792)]], [[]], {}); // the rest of the fourth piece, in one block
  assert.equal(posted.length, 4);
  assert.deepEqual(posted[3], counting(3 * 2048, 2048));
});

test('blocks of any size are taken: smaller than a piece, larger, and not a divisor', () => {
  for (const size of [1, 100, 1000, 2048, 3000, 5000]) {
    const { node, posted } = recorder();
    const total = 2048 * 6;
    feed(node, total, size);
    assert.equal(posted.length, 6, 'block size ' + size);
    assert.deepEqual(joined(posted), counting(0, total), 'block size ' + size);
  }
});

test('a block without a channel is skipped, and the recorder goes on', () => {
  const { node, posted } = recorder();
  feed(node, 1024, 128);
  assert.equal(node.process([[]], [[]], {}), true, 'an input with no channel: the microphone is not connected yet');
  assert.equal(node.process([], [], {}), true, 'no input at all');
  assert.equal(node.process([[new Float32Array(0)]], [[]], {}), true, 'a channel with no samples');
  feed(node, 1024, 128);
  assert.equal(posted.length, 1);
  assert.deepEqual(posted[0], Float32Array.from([...counting(0, 1024), ...counting(0, 1024)]));
});

test('each piece is a copy of its own', () => {
  const { node, posted } = recorder();
  feed(node, 2048 * 2, 128);
  assert.notEqual(posted[0], posted[1]);
  assert.notEqual(posted[0].buffer, posted[1].buffer);
  assert.deepEqual(posted[0], counting(0, 2048), 'the first piece is not written over by the second');
});

test('only the first channel is recorded', () => {
  const { node, posted } = recorder();
  for (let from = 0; from < 2048; from += 128) node.process([[counting(from, 128), new Float32Array(128).fill(9)]], [[]], {});
  assert.deepEqual(posted[0], counting(0, 2048));
});

test('two recorders do not share their sound', () => {
  const posted = [];
  const registered = {};
  class AudioWorkletProcessor { constructor() { this.port = { postMessage: (message) => posted.push([this, message]) }; } }
  vm.runInNewContext(source, { AudioWorkletProcessor, registerProcessor: (name, made) => { registered[name] = made; }, Float32Array, Math });
  const a = new registered.capture(), b = new registered.capture();
  a.process([[counting(0, 2000)]], [[]], {});
  b.process([[counting(5000, 2048)]], [[]], {});
  assert.equal(posted.length, 1);
  assert.equal(posted[0][0], b);
  assert.deepEqual(posted[0][1], counting(5000, 2048));
});

// ---------- the end ----------
// A browser goes on calling a recorder that answers true, also after the page has taken it apart. Each one that is
// never told to end would run on the audio thread for as long as the page lives.

test('a recorder that is told to end answers false from then on and hands over nothing more', () => {
  const { node, posted } = recorder();
  feed(node, 2048 + 1000, 128);
  assert.equal(posted.length, 1);
  tell(node, 'end');
  for (let i = 0; i < 40; i++) assert.equal(node.process([[counting(0, 128)]], [[]], {}), false, 'call ' + i);
  assert.equal(node.process([], [], {}), false, 'also with nothing connected');
  assert.equal(posted.length, 1, 'the 1000 samples that waited and everything after them stay where they are');
});

test('a recorder that is told to end before any sound came answers false at once', () => {
  const { node, posted } = recorder();
  tell(node, 'end');
  assert.equal(node.process([[counting(0, 4096)]], [[]], {}), false);
  assert.deepEqual(posted, []);
});

test('only the word end ends a recorder', () => {
  const { node, posted } = recorder();
  for (const message of ['', 'stop', 'END', 0, null, undefined, { end: true }]) tell(node, message);
  feed(node, 2048, 128); // feed() holds that every call answers true
  assert.equal(posted.length, 1);
});

test('ending one recorder leaves the other running', () => {
  const posted = [];
  const registered = {};
  class AudioWorkletProcessor { constructor() { this.port = { postMessage: (message) => posted.push([this, message]) }; } }
  vm.runInNewContext(source, { AudioWorkletProcessor, registerProcessor: (name, made) => { registered[name] = made; }, Float32Array, Math });
  const a = new registered.capture(), b = new registered.capture();
  tell(a, 'end');
  assert.equal(a.process([[counting(0, 2048)]], [[]], {}), false);
  assert.equal(b.process([[counting(0, 2048)]], [[]], {}), true);
  assert.equal(posted.length, 1);
  assert.equal(posted[0][0], b);
});
