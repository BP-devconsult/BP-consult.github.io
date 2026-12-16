// A new room with context: where it came from and the summary are kept, and what is not right is refused in plain words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openRooms } from '../rooms/rooms.js';
import { CONTEXT_REASONS, SUMMARY_MAX, newRoomWithContext } from '../rooms/new-room.js';
import { hasRawShape } from '../plain.js';
import { check } from '../../shared/shape.js';
import { RECORDS } from '../../shared/protocol.js';

const A = 'rm_aaaaaaaaaa';
const B = 'rm_bbbbbbbbbb';

async function world(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'new-room-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'rooms'));
  fs.mkdirSync(path.join(dir, 'trash'));
  fs.writeFileSync(path.join(dir, 'store.json'), JSON.stringify({ schema: 1, homeRoomId: null, rooms: [] }));
  let n = 0;
  const options = { dir, newRoomId: () => 'rm_' + 'abcdefghijklmnopqrstuvwxyz'[n++].repeat(10) };
  return { dir, options, rooms: await openRooms(options) };
}
const start = (over = {}) => ({ name: 'Launch', fromRoomId: A, summary: 'We planned the launch for May.', itemIds: [], ...over });

test('a new room with context records where it came from and the summary', async (t) => {
  const w = await world(t);
  const made = await newRoomWithContext(w.rooms, start({ summary: '  We planned the launch for May.  ' }));
  assert.equal(made.ok, true);
  assert.equal(made.room.id, B);
  const from = { roomId: A, summary: 'We planned the launch for May.', itemIds: [] };
  assert.deepEqual(made.room.startedFrom, from);
  assert.equal(check(made.room, RECORDS.Room), null);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(w.dir, 'rooms', B, 'room.json'), 'utf8')).startedFrom, from);
  assert.deepEqual((await openRooms(w.options)).get(B).startedFrom, from);
});

test('what is not right is refused in plain words, and no room is made', async (t) => {
  const w = await world(t);
  await w.rooms.create({ name: 'Old' }); // rm_bbbbbbbbbb
  await w.rooms.remove(B);
  const refused = async (over, reason) => {
    assert.deepEqual(await newRoomWithContext(w.rooms, start(over)), { ok: false, reason });
    assert.equal(w.rooms.list().length, 1);
  };
  await refused({ fromRoomId: 'rm_zzzzzzzzzz' }, CONTEXT_REASONS.fromGone);
  await refused({ fromRoomId: B }, CONTEXT_REASONS.fromGone);
  await refused({ summary: '   ' }, CONTEXT_REASONS.noSummary);
  await refused({ summary: 5 }, CONTEXT_REASONS.noSummary);
  await refused({ summary: 'x'.repeat(SUMMARY_MAX + 1) }, CONTEXT_REASONS.longSummary);
  await refused({ itemIds: ['it_aaaaaaaaaa'] }, CONTEXT_REASONS.noItems);
  await refused({ itemIds: 'none' }, CONTEXT_REASONS.noItems);
  await refused({ name: '' }, 'A room needs a name. Type a name, then try again.');
  await refused({ name: '', summary: '' }, 'A room needs a name. Type a name, then try again.');
  assert.equal((await newRoomWithContext(w.rooms, start({ summary: 'x'.repeat(SUMMARY_MAX) }))).ok, true);
});

test('every sentence reads as plain words', () => {
  for (const sentence of Object.values(CONTEXT_REASONS)) {
    assert.equal(hasRawShape(sentence), false, sentence);
    assert.ok(!sentence.includes('—'), sentence);
    assert.ok(sentence.endsWith('.'), sentence);
  }
});
