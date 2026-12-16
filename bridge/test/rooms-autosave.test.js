// Autosave: one timer per file, the last value wins, a stream of changes is still written every half second.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAVE_DELAY_MS, createAutosave } from '../rooms/autosave.js';

/** A clock the test moves by hand, in the shape of setTimeout and clearTimeout. */
function clock() {
  let now = 0;
  let timers = [];
  return {
    now: () => now,
    setTimer(fn, ms) { const timer = { at: now + ms, fn }; timers.push(timer); return timer; },
    clearTimer(timer) { timers = timers.filter((t) => t !== timer); },
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers = timers.filter((t) => t !== due);
        now = due.at;
        due.fn();
        await new Promise(setImmediate);
      }
      now = end;
      await new Promise(setImmediate);
    },
  };
}

/** An autosave whose writes are recorded as [time, file, value] and resolve at once. */
function make(extra = {}) {
  const c = clock();
  const writes = [];
  const log = [];
  const autosave = createAutosave({ write: async (file, value) => { writes.push([c.now(), file, value]); }, setTimer: c.setTimer, clearTimer: c.clearTimer,
    log: (line) => log.push(line), ...extra });
  return { c, writes, log, autosave };
}

test('a change is written 0.5 s after it happened, and the last value wins', async () => {
  assert.equal(SAVE_DELAY_MS, 500);
  const { c, writes, autosave } = make();
  autosave.save('a.json', { n: 1 });
  await c.advance(499);
  assert.equal(writes.length, 0);
  autosave.save('a.json', { n: 2 });
  await c.advance(1);
  assert.deepEqual(writes, [[500, 'a.json', { n: 2 }]]);
});

test('a stream of changes is still written every half second', async () => {
  const { c, writes, autosave } = make();
  for (let i = 0; i <= 12; i++) {
    autosave.save('a.json', { n: i });
    await c.advance(100);
  }
  await c.advance(500);
  assert.deepEqual(writes.map((w) => w[0]), [500, 1000, 1500]);
  assert.deepEqual(writes.at(-1)[2], { n: 12 });
});

test('each file has its own timer', async () => {
  const { c, writes, autosave } = make();
  autosave.save('a.json', { n: 1 });
  await c.advance(300);
  autosave.save('b.json', { n: 1 });
  await c.advance(600);
  assert.deepEqual(writes.map((w) => [w[0], w[1]]), [[500, 'a.json'], [800, 'b.json']]);
});

test('the value is copied when it is saved', async () => {
  const { c, writes, autosave } = make();
  const value = { list: [1] };
  autosave.save('a.json', value);
  value.list.push(2);
  await c.advance(500);
  assert.deepEqual(writes[0][2], { list: [1] });
});

test('flush writes everything at once and waits for it', async () => {
  const { c, writes, autosave } = make();
  autosave.save('a.json', { n: 1 });
  autosave.save('b.json', { n: 2 });
  assert.equal(autosave.pending(), 2);
  await autosave.flush();
  assert.deepEqual(writes.map((w) => w[1]).sort(), ['a.json', 'b.json']);
  assert.equal(autosave.pending(), 0);
  await c.advance(2000);
  assert.equal(writes.length, 2);
});

test('flush waits for a write that is running', async () => {
  const c = clock();
  let release;
  const done = [];
  const autosave = createAutosave({ setTimer: c.setTimer, clearTimer: c.clearTimer,
    write: (file) => new Promise((resolve) => { release = () => { done.push(file); resolve(); }; }) });
  autosave.save('a.json', { n: 1 });
  await c.advance(500); // the write is now open
  let flushed = false;
  const flushing = autosave.flush().then(() => { flushed = true; });
  await new Promise(setImmediate);
  assert.equal(flushed, false);
  release();
  await flushing;
  assert.deepEqual(done, ['a.json']);
});

test('a failed write is tried again and said once', async () => {
  const c = clock();
  const tries = [];
  const log = [];
  let fail = 2;
  const autosave = createAutosave({ setTimer: c.setTimer, clearTimer: c.clearTimer, log: (line) => log.push(line),
    write: async () => { tries.push(c.now()); if (fail > 0) { fail -= 1; throw new Error('disk'); } } });
  autosave.save('a.json', { n: 1 });
  await c.advance(1600);
  assert.deepEqual(tries, [500, 1000, 1500]);
  assert.deepEqual(log, ['The bridge could not save a file in its data folder. It tries again in a moment.']);
  fail = 1;
  autosave.save('a.json', { n: 2 });
  await c.advance(600);
  assert.equal(log.length, 2);
});

test('drop forgets what waits', async () => {
  const { c, writes, autosave } = make();
  autosave.save('a.json', { n: 1 });
  await autosave.drop('a.json');
  await c.advance(1000);
  assert.equal(writes.length, 0);
  assert.equal(autosave.pending(), 0);
});

test('a value saved while its file is being written waits for that write', async () => {
  const c = clock();
  const opened = [];
  const releases = [];
  let open = 0;
  let most = 0;
  const autosave = createAutosave({ setTimer: c.setTimer, clearTimer: c.clearTimer,
    write: (file, value) => new Promise((resolve) => {
      opened.push([c.now(), value]);
      open += 1; most = Math.max(most, open);
      releases.push(() => { open -= 1; resolve(); });
    }) });
  autosave.save('a.json', { n: 1 });
  await c.advance(500);
  assert.deepEqual(opened, [[500, { n: 1 }]]);
  await c.advance(100);
  autosave.save('a.json', { n: 2 });
  await c.advance(500);
  assert.equal(opened.length, 1, 'nothing is written while the first write is open');
  releases[0]();
  await new Promise(setImmediate);
  await c.advance(500);
  assert.deepEqual(opened.map((o) => o[1]), [{ n: 1 }, { n: 2 }]);
  assert.equal(most, 1);
  releases[1]();
});
