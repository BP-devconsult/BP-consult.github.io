// Switching rooms and going home.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSwitcher } from '../src/windows/switcher.js';
import { GOOD } from '../../shared/cases.js';

const STATE = (id, name) => {
  const m = structuredClone(GOOD.find((c) => c.message.type === 'room_state').message);
  m.room.id = id;
  m.room.name = name;
  return m;
};
const tick = () => new Promise((r) => setImmediate(r));

/** A switcher whose ask answers from a queue of functions; an answer may be held back. */
function setup() {
  const env = { log: [], asked: [], notices: [], current: 'rm_home000000', home: 'rm_home000000', opened: 0, list: 'pl_aaaaaaaaaa', answers: [], flushHold: null, flushFails: false };
  const ask = async (message) => {
    env.log.push('ask');
    env.asked.push(structuredClone(message));
    const next = env.answers.shift();
    return typeof next === 'function' ? next() : next;
  };
  const flush = async () => {
    env.log.push('flush');
    if (env.flushHold) await env.flushHold;
    if (env.flushFails) throw new Error('no');
  };
  env.sw = createSwitcher({
    ask, flush, homeRoomId: () => env.home, currentRoomId: () => env.current,
    notice: (title, body) => env.notices.push(title + ' | ' + body), openRoomsList: () => { env.opened++; return env.list; },
  });
  return env;
}

test('a room opens through room_open, and the person is told where they are', async () => {
  const e = setup();
  e.answers.push({ ok: true, message: STATE('rm_aaaaaaaaaa', 'Launch') });
  assert.equal(await e.sw.open('rm_aaaaaaaaaa'), true);
  assert.deepEqual(e.asked, [{ type: 'room_open', roomId: 'rm_aaaaaaaaaa' }]);
  assert.deepEqual(e.notices, ['Room opened | You are in the room "Launch" now.']);
});

test('the room that is open is not opened again', async () => {
  const e = setup();
  assert.equal(await e.sw.open('rm_home000000'), true);
  assert.deepEqual(e.asked, []);
  assert.deepEqual(e.notices, []);
});

test('a room that does not open leaves the room as it was, and says why', async () => {
  const e = setup();
  e.answers.push({ ok: false, reason: 'The bridge did not answer in time. Try again.' });
  assert.equal(await e.sw.open('rm_aaaaaaaaaa'), false);
  const trash = 'That room is in the trash. Open the room list to bring it back.';
  e.answers.push({ ok: false, reason: trash, message: { type: 'refused', rid: 'r1', reason: trash } });
  assert.equal(await e.sw.open('rm_aaaaaaaaaa'), false);
  e.answers.push({ ok: true, message: { type: 'ok', rid: 'r1' } });
  assert.equal(await e.sw.open('rm_aaaaaaaaaa'), false);
  assert.deepEqual(e.notices, [
    'The room did not open | The bridge did not answer in time. Try again.',
    'The room did not open | ' + trash,
    'The room did not open | The bridge did not send the room. Try again.',
  ]);
});

test('one switch at a time', async () => {
  const e = setup();
  let release;
  e.answers.push(() => new Promise((r) => { release = () => r({ ok: true, message: STATE('rm_aaaaaaaaaa', 'Launch') }); }));
  const first = e.sw.open('rm_aaaaaaaaaa');
  await tick();
  assert.equal(e.sw.busy, true);
  assert.equal(await e.sw.open('rm_bbbbbbbbbb'), false);
  assert.equal(e.asked.length, 1);
  release();
  assert.equal(await first, true);
  assert.equal(e.sw.busy, false);
});

test('go home', async () => {
  const e = setup();
  e.current = 'rm_aaaaaaaaaa';
  e.answers.push({ ok: true, message: STATE('rm_home000000', 'Home') });
  assert.equal(await e.sw.home(), true);
  assert.deepEqual(e.asked, [{ type: 'room_open', roomId: 'rm_home000000' }]);
  const f = setup();
  assert.equal(await f.sw.home(), true);
  assert.deepEqual(f.notices, ['Home room | You are in the home room already.']);
  assert.deepEqual(f.asked, []);
  const g = setup();
  g.home = null;
  assert.equal(await g.sw.home(), false);
  assert.deepEqual(g.notices, ['The room did not open | The bridge is not connected. Try again when it is connected.']);
});

test('what waits is sent before the room is asked', async () => {
  const e = setup();
  let go;
  e.flushHold = new Promise((r) => { go = r; });
  e.answers.push({ ok: true, message: STATE('rm_aaaaaaaaaa', 'Launch') });
  const first = e.sw.open('rm_aaaaaaaaaa');
  await tick();
  assert.deepEqual(e.log, ['flush']);
  assert.equal(await e.sw.open('rm_bbbbbbbbbb'), false);
  assert.equal(await e.sw.open('rm_home000000'), true);
  assert.deepEqual(e.log, ['flush']);
  go();
  await first;
  assert.deepEqual(e.log, ['flush', 'ask']);
  const f = setup();
  f.flushFails = true;
  f.answers.push({ ok: true, message: STATE('rm_aaaaaaaaaa', 'Launch') });
  assert.equal(await f.sw.open('rm_aaaaaaaaaa'), true);
  assert.deepEqual(f.log, ['flush', 'ask']);
});

test('the voice commands of rooms', async () => {
  const e = setup();
  e.sw.command({ type: 'command', name: 'rooms', args: {} });
  assert.equal(e.opened, 1);
  e.list = null;
  e.sw.command({ type: 'command', name: 'rooms', args: {} });
  assert.deepEqual(e.notices, ['The room list did not open | Close a window, or wait until the room is connected, then try again.']);
  e.notices.length = 0;
  e.current = 'rm_aaaaaaaaaa';
  e.answers.push({ ok: true, message: STATE('rm_home000000', 'Home') }, { ok: true, message: STATE('rm_bbbbbbbbbb', 'Notes') });
  e.sw.command({ type: 'command', name: 'home', args: {} });
  await tick(); await tick();
  assert.deepEqual(e.asked, [{ type: 'room_open', roomId: 'rm_home000000' }]);
  e.sw.command({ type: 'command', name: 'room_open', args: { roomId: 'rm_bbbbbbbbbb' } });
  await tick(); await tick();
  assert.deepEqual(e.asked[1], { type: 'room_open', roomId: 'rm_bbbbbbbbbb' });
  const n = e.asked.length;
  const notes = e.notices.length;
  e.sw.command({ type: 'command', name: 'room_open', args: { name: 'launch' } });
  e.sw.command({ type: 'command', name: 'stop', args: {} });
  e.sw.command({ type: 'command', name: 'model', args: { model: 'claude-haiku-5-5' } });
  await tick();
  assert.equal(e.asked.length, n);
  assert.equal(e.notices.length, notes);
});
