// Placements: the windows of a room are on disk within half a second and come back as they were.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAutosave } from '../rooms/autosave.js';
import { MAX_PLACEMENTS, PLACEMENTS_FILE, createPlacements } from '../rooms/placements.js';

const A = 'rm_aaaaaaaaaa';
const B = 'rm_bbbbbbbbbb';

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'placements-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let now = 0;
  let timers = [];
  const clock = {
    setTimer(fn, ms) { const timer = { at: now + ms, fn }; timers.push(timer); return timer; },
    clearTimer(timer) { timers = timers.filter((x) => x !== timer); },
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers = timers.filter((x) => x !== due);
        now = due.at;
        due.fn();
        await new Promise(setImmediate);
      }
      now = end;
    },
  };
  const log = [];
  const autosave = createAutosave({ setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  let n = 0;
  const make = () => createPlacements({ roomDir: (id) => path.join(dir, 'rooms', id), dataDir: dir, autosave, log: (line) => log.push(line),
    newPlacementId: () => 'pl_' + 'abcdefghijklmnopqrstuvwxyz'[n++].repeat(10) });
  const file = (id = A) => path.join(dir, 'rooms', id, PLACEMENTS_FILE);
  return { dir, clock, autosave, log, make, file, read: (id) => JSON.parse(fs.readFileSync(file(id), 'utf8')) };
}

const win = (id, over = {}) => ({ id, roomId: A, what: { type: 'item', id: null }, pos: [0, 1.5, -1], rot: [0, 0, 0, 1], size: [0.8, 0.6],
  scroll: 0, textSize: 1, state: 'open', pinned: false, private: false, owner: { type: 'you', id: null }, openedAt: '2026-12-16T02:00:00.000Z', ...over });

test('a window that is placed is on disk within one second, and comes back as it was', async (t) => {
  const s = setup(t);
  const placements = s.make();
  const sent = win('pl_aaaaaaaaaa', { pos: [0.1234567, 1.5, -1.2], rot: [0, 0.3826834, 0, 0.9238795], size: [1.2, 0.9], scroll: 3.5, state: 'minimized' });
  const answer = await placements.put(sent);
  assert.deepEqual(answer, { ok: true, placement: sent, added: true });
  assert.equal(fs.existsSync(s.file()), false);
  await s.clock.advance(500);
  await s.autosave.flush();
  assert.deepEqual(s.read(A), { schema: 1, placements: [sent] });
  assert.deepEqual(await s.make().load(A), [sent]);
});

test('a placement is replaced in its place, and removed', async (t) => {
  const s = setup(t);
  const placements = s.make();
  for (const id of ['pl_aaaaaaaaaa', 'pl_bbbbbbbbbb', 'pl_cccccccccc']) await placements.put(win(id));
  const again = await placements.put(win('pl_bbbbbbbbbb', { pos: [1, 1, 1] }));
  assert.equal(again.added, false);
  assert.deepEqual((await placements.load(A)).map((p) => p.id), ['pl_aaaaaaaaaa', 'pl_bbbbbbbbbb', 'pl_cccccccccc']);
  assert.deepEqual((await placements.load(A))[1].pos, [1, 1, 1]);
  assert.equal(await placements.remove(A, 'pl_bbbbbbbbbb'), true);
  assert.equal(await placements.remove(A, 'pl_bbbbbbbbbb'), false);
  await s.autosave.flush();
  assert.deepEqual(s.read(A).placements.map((p) => p.id), ['pl_aaaaaaaaaa', 'pl_cccccccccc']);
});

test('a placement that does not fit is not kept', async (t) => {
  const s = setup(t);
  const placements = s.make();
  for (const bad of [{ ...win('pl_aaaaaaaaaa'), pos: [0, 1] }, { ...win('pl_aaaaaaaaaa'), extra: 1 }, null]) {
    assert.deepEqual(await placements.put(bad), { ok: false });
  }
  assert.deepEqual(await placements.load(A), []);
  const id = (i) => 'pl_' + String(i).padStart(10, '0');
  for (let i = 0; i < MAX_PLACEMENTS; i++) assert.equal((await placements.put(win(id(i)))).ok, true);
  assert.deepEqual(await placements.put(win(id(MAX_PLACEMENTS))), { ok: false });
  assert.equal((await placements.put(win(id(MAX_PLACEMENTS - 1), { scroll: 2 }))).ok, true);
});

test('what cannot be read is set aside or dropped, and the rest comes back', async (t) => {
  const s = setup(t);
  fs.mkdirSync(path.dirname(s.file()), { recursive: true });
  fs.writeFileSync(s.file(), '{"placements": [');
  assert.deepEqual(await s.make().load(A), []);
  assert.ok(fs.existsSync(s.file() + '.broken'));
  assert.deepEqual(s.log, ['The bridge could not read rooms/rm_aaaaaaaaaa/placements.json in its data folder. It kept that file as rooms/rm_aaaaaaaaaa/placements.json.broken and started with a fresh one. You can go on as usual.']);

  const good = win('pl_aaaaaaaaaa');
  fs.writeFileSync(s.file(), JSON.stringify({ schema: 1, placements: [good, win('pl_bbbbbbbbbb', { roomId: B }), win('pl_cccccccccc', { scroll: 'x' }), good] }));
  const again = s.make();
  assert.deepEqual(await again.load(A), [good]);
  await s.autosave.flush();
  assert.deepEqual(s.read(A), { schema: 1, placements: [good] });
});

test('a duplicated room gets copies of its windows, but not its chat windows', async (t) => {
  const s = setup(t);
  const placements = s.make();
  const item = win('pl_zzzzzzzzzz', { pos: [0.5, 1.4, -0.9] });
  await placements.put(item);
  await placements.put(win('pl_yyyyyyyyyy', { what: { type: 'chat', id: 'ag_aaaaaaaaaa' } }));
  const copies = await placements.copyTo(A, B);
  assert.equal(copies.length, 1);
  assert.deepEqual(copies[0], { ...item, id: 'pl_aaaaaaaaaa', roomId: B });
  assert.equal((await placements.load(A)).length, 2);
  assert.deepEqual(await placements.load(B), copies);
});

test('a room that goes to the trash writes nothing more', async (t) => {
  const s = setup(t);
  const placements = s.make();
  await placements.put(win('pl_aaaaaaaaaa'));
  await placements.forget(A);
  await s.clock.advance(1000);
  assert.equal(fs.existsSync(s.file()), false);
});
