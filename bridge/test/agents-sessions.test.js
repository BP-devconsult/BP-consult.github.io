// Tests of the sessions of a room and the chat file of a session.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSessionStore, addUsage, ZERO_USAGE, SAVE_MS, PAGE_SIZE } from '../agents/sessions.js';
import { manualTimer, START_MS } from '../agents/fake-runtime.js';
import { readJson } from '../store/json-file.js';
import { RECORDS } from '../../shared/protocol.js';
import { check } from '../../shared/shape.js';
import { isId } from '../../shared/ids.js';

const ROOM = 'rm_aaaaaaaaaa';
const AGENT = 'ag_aaaaaaaaaa';
const STOPPED = 'Stopped. Send a message to go on.';

function setup(t, startMs) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vr-sessions-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const timer = manualTimer(startMs);
  const lines = [];
  const store = createSessionStore({ dataDir, timer, log: (l) => lines.push(l) });
  const file = path.join(dataDir, 'rooms', ROOM, 'sessions.json');
  return { dataDir, timer, lines, store, file };
}

test('constants', () => {
  assert.equal(SAVE_MS, 500);
  assert.equal(PAGE_SIZE, 50);
  assert.ok(Object.isFrozen(ZERO_USAGE));
});

test('a new session is idle, empty and on disk within half a second', async (t) => {
  const { store, timer, file } = setup(t);
  const s = await store.create({ roomId: ROOM, agentId: AGENT });
  assert.equal(check(s, RECORDS.Session), null);
  assert.ok(isId(s.id, 'session'));
  assert.equal(s.state, 'idle');
  assert.equal(s.sdkSessionId, null);
  assert.deepEqual(s.usage, ZERO_USAGE);
  assert.equal(s.createdAt, '2026-12-16T12:00:00.000Z');
  await timer.advance(499);
  await store.idle();
  assert.ok(!fs.existsSync(file));
  await timer.advance(1);
  await store.idle();
  const { value } = await readJson(file);
  assert.equal(value.sessions.length, 1);
  assert.deepEqual(value.sessions[0], s);
});

test('changes within half a second go to disk once, the last one wins', async (t) => {
  const { store, timer, file } = setup(t);
  const s = await store.create({ roomId: ROOM, agentId: AGENT });
  await timer.advance(500);
  await store.idle();
  store.put({ ...s, lastLine: 'a' });
  await timer.advance(200);
  store.put({ ...s, lastLine: 'b' });
  await timer.advance(299);
  await store.idle();
  assert.equal((await readJson(file)).value.sessions[0].lastLine, '');
  await timer.advance(1);
  await store.idle();
  assert.equal((await readJson(file)).value.sessions[0].lastLine, 'b');
});

test('flush writes at once', async (t) => {
  const { store, timer, file } = setup(t);
  const s = await store.create({ roomId: ROOM, agentId: AGENT });
  store.put({ ...s, lastLine: 'change' });
  await store.flush();
  assert.equal((await readJson(file)).value.sessions[0].lastLine, 'change');
  assert.equal(timer.pending(), 0);
});

test('a session read back after a restart is the same, and one stopped in the middle says so', async (t) => {
  const one = setup(t);
  const a = await one.store.create({ roomId: ROOM, agentId: AGENT });
  await one.timer.advance(10);
  const b = await one.store.create({ roomId: ROOM, agentId: AGENT });
  one.store.put({ ...a, state: 'working' });
  const done = { ...b, state: 'done', sdkSessionId: 'fake-session-1' };
  one.store.put(done);
  await one.store.flush();
  const store2 = createSessionStore({ dataDir: one.dataDir, timer: manualTimer(START_MS + 60_000) });
  const loaded = await store2.load(ROOM);
  assert.equal(loaded.length, 2);
  assert.equal(loaded[0].id, a.id);
  assert.deepEqual(loaded[1], done);
  assert.equal(loaded[0].state, 'stopped');
  assert.equal(loaded[0].lastLine, STOPPED);
  assert.equal(loaded[0].stateSince, '2026-12-16T12:01:00.000Z');
  loaded[0].state = 'idle';
  assert.equal(store2.get(a.id).state, 'stopped');
  assert.equal(store2.list(ROOM).length, 2);
  assert.deepEqual(store2.list('rm_bbbbbbbbbb'), []);
});

test('a broken sessions file is set aside and the room starts with none', async (t) => {
  const { store, file, lines, dataDir } = setup(t);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{ not json');
  assert.deepEqual(await store.load(ROOM), []);
  assert.ok(fs.existsSync(file + '.broken'));
  assert.deepEqual(lines, ['The sessions of room rm_aaaaaaaaaa could not be read and were set aside.']);

  const two = setup(t);
  const good = await two.store.create({ roomId: ROOM, agentId: AGENT });
  await two.store.flush();
  const { value } = await readJson(two.file);
  fs.writeFileSync(two.file, JSON.stringify({ ...value, sessions: [good, { id: 'ss_bad' }] }));
  const again = createSessionStore({ dataDir: two.dataDir, timer: manualTimer(), log: (l) => two.lines.push(l) });
  const loaded = await again.load(ROOM);
  assert.deepEqual(loaded, [good]);
  assert.deepEqual(two.lines, ['A session of room rm_aaaaaaaaaa did not fit and was left out.']);
  void dataDir;
});

test('put refuses what it does not know or what does not fit', async (t) => {
  const { store } = setup(t);
  const s = await store.create({ roomId: ROOM, agentId: AGENT });
  assert.throws(() => store.put({ ...s, id: 'ss_zzzzzzzzzz' }), { message: 'The session is not known.' });
  assert.throws(() => store.put({ ...s, state: 'sleeping' }), { name: 'TypeError', message: 'The session does not fit its description.' });
});

test('chat messages count up and keep their order', async (t) => {
  const { store, timer, dataDir } = setup(t);
  const s = await store.create({ roomId: ROOM, agentId: AGENT });
  assert.deepEqual(await store.append(s.id, { role: 'you', text: 'hello' }), { id: 1, role: 'you', text: 'hello', at: '2026-12-16T12:00:00.000Z' });
  assert.equal(await store.reserveId(s.id), 2);
  await timer.advance(1000);
  assert.equal((await store.append(s.id, { role: 'you', text: 'second' })).id, 3);
  assert.equal((await store.append(s.id, { id: 2, role: 'agent', text: 'answer' })).id, 2);
  const { messages, more } = await store.page(s.id, null);
  assert.deepEqual(messages.map((m) => m.id), [1, 2, 3]);
  assert.equal(more, false);
  for (const m of messages) assert.ok(!('t' in m));
  const lines = fs.readFileSync(path.join(dataDir, 'rooms', ROOM, 'chat', `${s.id}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 3);
  for (const l of lines) assert.equal(l.t, l.at);
  assert.equal(store.get(s.id).lastActiveAt, '2026-12-16T12:00:01.000Z');
});

test('a card message carries its request id, and a misfit is not written', async (t) => {
  const { store, dataDir } = setup(t);
  const s = await store.create({ roomId: ROOM, agentId: AGENT });
  const m = await store.append(s.id, { role: 'notice', text: 'x', requestId: 'rq_aaaaaaaaaa' });
  assert.equal(m.requestId, 'rq_aaaaaaaaaa');
  const file = path.join(dataDir, 'rooms', ROOM, 'chat', `${s.id}.jsonl`);
  const before = fs.readFileSync(file, 'utf8');
  await assert.rejects(store.append(s.id, { role: 'robot', text: 'x' }), { name: 'TypeError', message: 'The chat message does not fit its description.' });
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal(await store.reserveId(s.id), 2);
});

test('older messages come a page at a time', async (t) => {
  const { store } = setup(t);
  const s = await store.create({ roomId: ROOM, agentId: AGENT });
  for (let i = 1; i <= 120; i++) await store.append(s.id, { role: 'you', text: `m${i}` });
  const ids = (page) => [page.messages[0].id, page.messages.at(-1).id, page.messages.length];
  const p1 = await store.page(s.id, null);
  assert.deepEqual(ids(p1), [71, 120, 50]);
  assert.equal(p1.more, true);
  const p2 = await store.page(s.id, 71);
  assert.deepEqual(ids(p2), [21, 70, 50]);
  assert.equal(p2.more, true);
  const p3 = await store.page(s.id, 21);
  assert.deepEqual(ids(p3), [1, 20, 20]);
  assert.equal(p3.more, false);
  const empty = await store.create({ roomId: ROOM, agentId: AGENT });
  assert.deepEqual(await store.page(empty.id, null), { messages: [], more: false });
});

test('the ids go on after a restart, and a torn last line is skipped', async (t) => {
  const one = setup(t);
  const s = await one.store.create({ roomId: ROOM, agentId: AGENT });
  for (const text of ['a', 'b', 'c']) await one.store.append(s.id, { role: 'you', text });
  await one.store.flush();
  fs.appendFileSync(path.join(one.dataDir, 'rooms', ROOM, 'chat', `${s.id}.jsonl`), '{"t":"2026-12-16T12:00:0');
  const again = createSessionStore({ dataDir: one.dataDir, timer: manualTimer() });
  await again.load(ROOM);
  assert.equal(await again.reserveId(s.id), 4);
  assert.deepEqual((await again.page(s.id, null)).messages.map((m) => m.id), [1, 2, 3]);
});

test('usage adds up', () => {
  const first = addUsage(ZERO_USAGE, { turns: 1, inputTokens: 10, outputTokens: 20, costUsd: 0.1 });
  const total = addUsage(first, { turns: 1, inputTokens: 5, outputTokens: 5, costUsd: 0.2 });
  assert.deepEqual(total, { turns: 2, inputTokens: 15, outputTokens: 25, costUsd: 0.3 });
  const same = addUsage(total, null);
  assert.deepEqual(same, total);
  assert.notEqual(same, total);
  assert.deepEqual(addUsage(total, { turns: 1 }), total);
});

test('no log line holds a chat text', async (t) => {
  const { store, lines, file } = setup(t);
  const s = await store.create({ roomId: ROOM, agentId: AGENT });
  await store.append(s.id, { role: 'you', text: 'hello' });
  await store.append(s.id, { role: 'agent', text: 'answer' });
  await store.flush();
  fs.writeFileSync(file, '{ broken');
  const other = createSessionStore({ dataDir: path.dirname(path.dirname(path.dirname(file))), timer: manualTimer(), log: (l) => lines.push(l) });
  await other.load(ROOM);
  assert.ok(lines.length > 0);
  assert.ok(!JSON.stringify(lines).includes('hello'));
  assert.ok(!JSON.stringify(lines).includes('answer'));
});

test('a forgotten room is saved once more and then left alone', async (t) => {
  const { store, timer, file, dataDir } = setup(t);
  const s = await store.create({ roomId: ROOM, agentId: AGENT });
  store.put({ ...s, lastLine: 'last change' });
  await store.forget(ROOM);
  assert.equal((await readJson(file)).value.sessions[0].lastLine, 'last change');
  assert.deepEqual(store.list(ROOM), []);
  assert.equal(store.get(s.id), null);
  fs.rmSync(path.join(dataDir, 'rooms', ROOM), { recursive: true, force: true });
  await timer.advance(10 * SAVE_MS);
  await store.idle();
  assert.equal(fs.existsSync(path.join(dataDir, 'rooms', ROOM)), false);
  assert.equal(timer.pending(), 0);
  await store.forget('rm_bbbbbbbbbb');
  assert.equal(fs.existsSync(path.join(dataDir, 'rooms', 'rm_bbbbbbbbbb')), false);
  assert.deepEqual(await store.load(ROOM), []);
});
