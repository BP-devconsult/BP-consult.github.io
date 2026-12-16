// The rooms of one world: the home room, the list and its actions, the trash. Each test has a data folder of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REASONS, cleanName, openRooms } from '../rooms/rooms.js';
import { check } from '../../shared/shape.js';
import { RECORDS } from '../../shared/protocol.js';

const T0 = Date.parse('2026-12-16T02:00:00.000Z');
const DAY = 86_400_000;
const A = 'rm_aaaaaaaaaa';
const B = 'rm_bbbbbbbbbb';
const C = 'rm_cccccccccc';
const D = 'rm_dddddddddd';

/** A data folder with an empty store.json, and a clock the test moves. */
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rooms-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'rooms'));
  fs.mkdirSync(path.join(dir, 'trash'));
  fs.writeFileSync(path.join(dir, 'store.json'), JSON.stringify({ schema: 1, homeRoomId: null, rooms: [] }));
  const clock = { ms: T0 };
  let n = 0;
  const log = [];
  const options = { dir, now: () => clock.ms, newRoomId: () => 'rm_' + 'abcdefghijklmnopqrstuvwxyz'[n++].repeat(10), log: (line) => log.push(line) };
  const readFile = (rel) => JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'));
  return { dir, clock, options, log, readFile, open: () => openRooms(options) };
}
const iso = (ms) => new Date(ms).toISOString();
const ROOM_GONE = 'The file of one room could not be read and was set aside. That room is not in the list any more. Its folder is still in the data folder.';
const back = (n) => (n === 1 ? '1 room is back' : `${n} rooms are back`);
const rebuilt = (n) => `The list of rooms could not be read and was set aside. It was built again from the rooms' own files: ${back(n)}. You can go on as usual.`;
const missingRebuilt = (n) => `The list of rooms was missing. It was built again from the rooms' own files: ${back(n)}. You can go on as usual.`;
const writeRoom = (dir, id, extra = {}) => {
  fs.mkdirSync(path.join(dir, 'rooms', id), { recursive: true });
  const room = { id, name: 'Room ' + id.slice(3, 4), space: 'dusk', home: false, startedFrom: null, state: 'open', createdAt: iso(T0), lastUsedAt: iso(T0), ...extra };
  fs.writeFileSync(path.join(dir, 'rooms', id, 'room.json'), JSON.stringify({ schema: 1, ...room }));
  return room;
};

test('the first start makes the home room', async (t) => {
  const s = setup(t);
  const rooms = await s.open();
  assert.equal(rooms.homeRoomId(), A);
  const home = { id: A, name: 'Home', space: 'dusk', home: true, startedFrom: null, state: 'open', createdAt: iso(T0), lastUsedAt: iso(T0) };
  assert.deepEqual(rooms.list(), [home]);
  assert.equal(check(rooms.list()[0], RECORDS.Room), null);
  assert.deepEqual(s.readFile('store.json'), { schema: 1, homeRoomId: A, rooms: [A] });
  assert.deepEqual(s.readFile(`rooms/${A}/room.json`), { schema: 1, ...home });
});

test('a restart opens the same home room and the same rooms', async (t) => {
  const s = setup(t);
  const first = await s.open();
  s.clock.ms += 3_600_000;
  await first.create({ name: 'Launch' });
  const second = await s.open();
  assert.equal(second.homeRoomId(), first.homeRoomId());
  assert.deepEqual(second.list(), first.list());
  assert.equal(second.list().length, 2);
  assert.equal(s.options.newRoomId(), C, 'no new id was used by the second start');
});

test('there is always exactly one home room', async (t) => {
  const s = setup(t);
  writeRoom(s.dir, B, { home: true });
  writeRoom(s.dir, C, { home: true });
  fs.writeFileSync(path.join(s.dir, 'store.json'), JSON.stringify({ schema: 1, homeRoomId: 'rm_zzzzzzzzzz', rooms: [B, C] }));
  const rooms = await s.open();
  assert.equal(rooms.homeRoomId(), A);
  assert.deepEqual(rooms.list().map((r) => [r.id, r.home]), [[A, true], [B, false], [C, false]]);
  assert.equal(s.readFile(`rooms/${B}/room.json`).home, false);
  assert.equal(s.readFile(`rooms/${C}/room.json`).home, false);
  assert.deepEqual(s.readFile('store.json').rooms, [A, B, C]);

  const s2 = setup(t);
  writeRoom(s2.dir, B);
  writeRoom(s2.dir, C, { home: true, state: 'archived' });
  fs.writeFileSync(path.join(s2.dir, 'store.json'), JSON.stringify({ schema: 1, homeRoomId: 'rm_zzzzzzzzzz', rooms: [B, C] }));
  const again = await s2.open();
  assert.equal(again.homeRoomId(), C);
  assert.equal(again.get(C).state, 'open');
  assert.equal(again.list().length, 2);
  assert.equal(s2.readFile(`rooms/${C}/room.json`).state, 'open');
});

test('a name is trimmed and checked', async (t) => {
  assert.deepEqual(cleanName('  Launch   plan '), { name: 'Launch plan' });
  for (const bad of ['', '   ', 5]) assert.deepEqual(cleanName(bad), { reason: 'A room needs a name. Type a name, then try again.' });
  assert.deepEqual(cleanName('x'.repeat(60)), { name: 'x'.repeat(60) });
  assert.deepEqual(cleanName('x'.repeat(61)), { reason: 'A room name can be at most 60 characters long. Type a shorter name, then try again.' });
  const s = setup(t);
  const rooms = await s.open();
  const before = fs.readFileSync(path.join(s.dir, 'store.json'), 'utf8');
  assert.deepEqual(await rooms.create({ name: '' }), { ok: false, reason: REASONS.noName });
  assert.equal(fs.readFileSync(path.join(s.dir, 'store.json'), 'utf8'), before);
  assert.deepEqual(fs.readdirSync(path.join(s.dir, 'rooms')), [A]);
});

test('create, rename, duplicate', async (t) => {
  const s = setup(t);
  const rooms = await s.open();
  const made = await rooms.create({ name: 'Launch' });
  assert.equal(made.ok, true);
  assert.equal(made.room.id, B);
  assert.equal(made.room.home, false);
  assert.equal(made.room.space, 'dusk');
  assert.equal(made.room.startedFrom, null);
  assert.deepEqual(s.readFile('store.json').rooms, [A, B]);
  const renamed = await rooms.rename(B, 'Launch week');
  assert.equal(renamed.room.name, 'Launch week');
  assert.equal(s.readFile(`rooms/${B}/room.json`).name, 'Launch week');
  assert.equal((await rooms.rename(A, 'My place')).room.name, 'My place');
  const copy = await rooms.duplicate(B);
  assert.equal(copy.room.id, C);
  assert.equal(copy.room.name, 'Launch week (copy)');
  assert.equal((await rooms.duplicate(B, 'Other')).room.name, 'Other');
  const long = (await rooms.create({ name: 'y'.repeat(60) })).room;
  const cut = (await rooms.duplicate(long.id)).room.name;
  assert.equal(cut, 'y'.repeat(53) + ' (copy)');
  assert.equal(cut.length, 60);
  for (const answer of [await rooms.rename('rm_zzzzzzzzzz', 'x'), await rooms.duplicate('rm_zzzzzzzzzz')]) {
    assert.deepEqual(answer, { ok: false, reason: REASONS.gone });
  }
});

test('the list: home first, then open rooms newest first, then archived ones', async (t) => {
  const s = setup(t);
  const rooms = await s.open();
  for (const name of ['B', 'C', 'D']) {
    s.clock.ms += 60_000;
    await rooms.create({ name });
  }
  s.clock.ms = T0 + 5 * 60_000;
  await rooms.touch(B);
  await rooms.archive(C);
  assert.deepEqual(rooms.list().map((r) => r.id), [A, B, D, C]);
  assert.deepEqual(await rooms.archive(A), { ok: false, reason: REASONS.homeArchive });
  s.clock.ms += 60_000;
  const back = await rooms.touch(C);
  assert.equal(back.room.state, 'open');
  assert.equal(back.room.lastUsedAt, iso(s.clock.ms));
});

test('a deleted room goes to the trash, and the home room cannot be deleted', async (t) => {
  const s = setup(t);
  const rooms = await s.open();
  assert.deepEqual(await rooms.remove(A), { ok: false, reason: 'The home room cannot be deleted. You can rename it instead.' });
  await rooms.create({ name: 'Launch' });
  fs.writeFileSync(path.join(s.dir, 'rooms', B, 'placements.json'), '{}');
  s.clock.ms += 1000;
  const gone = await rooms.remove(B);
  assert.equal(gone.ok, true);
  assert.equal(gone.room.state, 'trashed');
  assert.equal(fs.existsSync(path.join(s.dir, 'rooms', B)), false);
  const kept = s.readFile(`trash/${B}/room.json`);
  assert.equal(kept.state, 'trashed');
  assert.equal(kept.lastUsedAt, iso(s.clock.ms));
  assert.ok(fs.existsSync(path.join(s.dir, 'trash', B, 'placements.json')));
  assert.equal(rooms.get(B), null);
  assert.deepEqual(s.readFile('store.json').rooms, [A]);
  assert.deepEqual(await rooms.remove(B), { ok: false, reason: REASONS.gone });
});

test('the trash is emptied after 30 days, and nothing is deleted that cannot be dated', async (t) => {
  const s = setup(t);
  const rooms = await s.open();
  await rooms.create({ name: 'Launch' });
  await rooms.remove(B);
  fs.mkdirSync(path.join(s.dir, 'trash', 'rm_yyyyyyyyyy'));
  s.clock.ms = T0 + 30 * DAY - 1;
  assert.equal(await rooms.purgeTrash(), 0);
  s.clock.ms = T0 + 30 * DAY;
  assert.equal(await rooms.purgeTrash(), 1);
  assert.equal(fs.existsSync(path.join(s.dir, 'trash', B)), false);
  assert.ok(fs.existsSync(path.join(s.dir, 'trash', 'rm_yyyyyyyyyy')));

  await rooms.create({ name: 'Third' }); // rm_cccccccccc
  fs.mkdirSync(path.join(s.dir, 'trash', C));
  await rooms.remove(C);
  assert.ok(fs.existsSync(path.join(s.dir, 'trash', `${C}-2`, 'room.json')));

  await rooms.create({ name: 'Old' }); // rm_dddddddddd
  await rooms.remove(D);
  s.clock.ms += 31 * DAY;
  await s.open();
  assert.equal(fs.existsSync(path.join(s.dir, 'trash', D)), false);
});

test('a broken room file or store.json is set aside and named, and the rest comes up', async (t) => {
  const s = setup(t);
  writeRoom(s.dir, A, { home: true, name: 'Home' });
  writeRoom(s.dir, B);
  fs.writeFileSync(path.join(s.dir, 'rooms', B, 'room.json'), '{"id": ');
  fs.writeFileSync(path.join(s.dir, 'store.json'), JSON.stringify({ schema: 1, homeRoomId: A, rooms: [A, B] }));
  const rooms = await s.open();
  assert.deepEqual(rooms.list().map((r) => r.id), [A]);
  assert.ok(fs.existsSync(path.join(s.dir, 'rooms', B, 'room.json.broken')));
  assert.deepEqual(s.log, [ROOM_GONE]);

  const s2 = setup(t);
  writeRoom(s2.dir, A, { home: true, name: 'Home' });
  writeRoom(s2.dir, B, { createdAt: iso(T0 + DAY) });
  fs.writeFileSync(path.join(s2.dir, 'store.json'), 'not json');
  const again = await s2.open();
  assert.deepEqual(s2.log, [rebuilt(2)]);
  assert.ok(fs.existsSync(path.join(s2.dir, 'store.json.broken')));
  assert.deepEqual(again.list().map((r) => [r.id, r.home]), [[A, true], [B, false]]);
});

test('a broken store.json with no room folder beside it: a new home room is made, and the sentence says so', async (t) => {
  const s = setup(t);
  fs.writeFileSync(path.join(s.dir, 'store.json'), 'not json');
  const rooms = await s.open();
  assert.deepEqual(s.log, ['The bridge could not read store.json in its data folder. It kept that file as store.json.broken and started with a fresh one. You can go on as usual.']);
  assert.equal(rooms.list().length, 1);
  assert.equal(rooms.list()[0].home, true);
});

test('a missing store.json beside two room folders: the rooms come back', async (t) => {
  const s = setup(t);
  fs.rmSync(path.join(s.dir, 'store.json'));
  writeRoom(s.dir, A, { createdAt: iso(T0 + DAY), name: 'Newer' });
  writeRoom(s.dir, B, { name: 'Older' });
  writeRoom(s.dir, C, { state: 'trashed' });
  fs.mkdirSync(path.join(s.dir, 'rooms', 'not-a-room'));
  const rooms = await s.open();
  // Neither claims home: the oldest room is home, and no other is.
  assert.equal(rooms.homeRoomId(), B);
  assert.deepEqual(rooms.list().map((r) => [r.id, r.home]), [[B, true], [A, false]]);
  assert.deepEqual(s.readFile('store.json'), { schema: 1, homeRoomId: B, rooms: [B, A] });
  assert.equal(s.readFile(`rooms/${B}/room.json`).home, true);
  assert.deepEqual(s.log, [missingRebuilt(2)]);
  assert.equal(s.options.newRoomId(), A, 'no new room was made');

  // Exactly one claims home: it stays home, also when it is not the oldest.
  const s2 = setup(t);
  fs.rmSync(path.join(s2.dir, 'store.json'));
  writeRoom(s2.dir, A, { createdAt: iso(T0 + DAY), home: true });
  writeRoom(s2.dir, B);
  const again = await s2.open();
  assert.equal(again.homeRoomId(), A);
  assert.deepEqual(s2.readFile('store.json'), { schema: 1, homeRoomId: A, rooms: [B, A] });

  // Several claim home: the oldest is home, and no other is.
  const s3 = setup(t);
  fs.rmSync(path.join(s3.dir, 'store.json'));
  writeRoom(s3.dir, A, { createdAt: iso(T0 + DAY), home: true });
  writeRoom(s3.dir, B, { createdAt: iso(T0 + 2 * DAY), home: true });
  writeRoom(s3.dir, C, { home: false });
  const third = await s3.open();
  assert.equal(third.homeRoomId(), C);
  assert.deepEqual(third.list().map((r) => [r.id, r.home]), [[C, true], [A, false], [B, false]]);
  assert.equal(s3.readFile(`rooms/${A}/room.json`).home, false);
  assert.equal(s3.readFile(`rooms/${B}/room.json`).home, false);

  // One room only: the sentence counts one room.
  const s4 = setup(t);
  fs.rmSync(path.join(s4.dir, 'store.json'));
  writeRoom(s4.dir, A, { home: true });
  await s4.open();
  assert.deepEqual(s4.log, [missingRebuilt(1)]);
});

test('a store.json that reads fine and lists no room is believed: a new home room is made', async (t) => {
  const s = setup(t);
  writeRoom(s.dir, B, { home: true });
  const rooms = await s.open();
  assert.equal(rooms.homeRoomId(), A);
  assert.deepEqual(rooms.list().map((r) => r.id), [A]);
  assert.deepEqual(s.readFile('store.json'), { schema: 1, homeRoomId: A, rooms: [A] });
  assert.deepEqual(s.log, []);
});

test('a broken room.json: that room is not listed, the others are, and the sentence says the room is gone', async (t) => {
  const s = setup(t);
  writeRoom(s.dir, A, { home: true });
  writeRoom(s.dir, B);
  writeRoom(s.dir, C);
  fs.writeFileSync(path.join(s.dir, 'rooms', B, 'room.json'), '{"id": ');
  fs.writeFileSync(path.join(s.dir, 'store.json'), JSON.stringify({ schema: 1, homeRoomId: A, rooms: [A, B, C] }));
  const rooms = await s.open();
  assert.deepEqual(rooms.list().map((r) => r.id).sort(), [A, C]);
  assert.deepEqual(s.readFile('store.json').rooms, [A, C]);
  assert.deepEqual(s.log, [ROOM_GONE]);
  assert.ok(fs.existsSync(path.join(s.dir, 'rooms', B)), 'its folder is still there');
  for (const line of s.log) {
    assert.ok(!line.includes('fresh'), line);
    assert.ok(!line.includes(s.dir), line);
  }

  // The same while the list is built again.
  const s2 = setup(t);
  fs.writeFileSync(path.join(s2.dir, 'store.json'), 'not json');
  writeRoom(s2.dir, A, { home: true });
  writeRoom(s2.dir, B);
  fs.writeFileSync(path.join(s2.dir, 'rooms', B, 'room.json'), '{"id": ');
  const again = await s2.open();
  assert.deepEqual(again.list().map((r) => r.id), [A]);
  assert.deepEqual(s2.log, [ROOM_GONE, rebuilt(1)]);
});

test('calls run one after the other', async (t) => {
  const s = setup(t);
  const rooms = await s.open();
  await Promise.all(['One', 'Two', 'Three'].map((name) => rooms.create({ name })));
  assert.deepEqual(s.readFile('store.json').rooms, [A, B, C, D]);
  assert.deepEqual(['One', 'Two', 'Three'].map((_, i) => rooms.get([B, C, D][i]).name), ['One', 'Two', 'Three']);
});
