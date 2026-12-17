// The items store: the shelf's records, versions kept on disk (last 10), and the trash for 30 days.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createItemStore } from '../items/store.js';
import { check } from '../../shared/shape.js';
import { RECORDS } from '../../shared/protocol.js';

const ROOM = 'rm_aaaaaaaaaa';
const AGENT = { type: 'agent', id: 'ag_aaaaaaaaaa' };
const YOU = { type: 'you', id: null };
const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 17, 12, 0, 0);

function setup(t, over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'items-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = { t: T0 };
  let n = 0;
  const log = [];
  const trashDir = path.join(dir, 'trash');
  const roomDir = path.join(dir, 'rooms', ROOM);
  const make = (extra = {}) => createItemStore({ dir: roomDir, roomId: ROOM, trashDir, now: () => clock.t,
    newId: () => 'it_' + 'abcdefghijklmnopqrstuvwxyz'[n++].repeat(10), log: (line) => log.push(line), ...over, ...extra });
  return { dir, roomDir, trashDir, clock, log, make, index: () => JSON.parse(fs.readFileSync(path.join(roomDir, 'items', 'index.json'), 'utf8')) };
}
const bytes = (text) => Buffer.from(text, 'utf8');

test('add keeps the file in items/<id>/v1/ and the record in index.json, and the record fits the shared description', async (t) => {
  const s = setup(t);
  const store = s.make();
  const item = await store.add('markdown', 'Plan', AGENT, { type: 'copy', path: 'C:\\work\\plan.md' }, bytes('# Plan\n'));
  assert.equal(check(item, RECORDS.Item), null);
  assert.equal(item.id, 'it_aaaaaaaaaa');
  assert.equal(item.roomId, ROOM);
  assert.equal(item.bytes, 7);
  assert.equal(item.current, 1);
  assert.equal(item.trashedAt, null);
  assert.deepEqual(item.versions, [{ n: 1, at: '2026-12-17T12:00:00.000Z', by: AGENT, file: 'plan.md' }]);
  assert.equal(fs.readFileSync(path.join(s.roomDir, 'items', item.id, 'v1', 'plan.md'), 'utf8'), '# Plan\n');
  const disk = s.index();
  assert.equal(disk.schema, 1);
  assert.deepEqual(disk.items, [item]);
});

test('an inline item gets a plain file name from its kind, and a path cannot climb out of the folder', async (t) => {
  const s = setup(t);
  const store = s.make();
  const inline = await store.add('code', 'Snippet', YOU, { type: 'inline' }, bytes('x = 1'), { language: 'python' });
  assert.equal(inline.language, 'python');
  assert.equal(check(inline, RECORDS.Item), null);
  assert.ok(fs.existsSync(path.join(s.roomDir, 'items', inline.id, 'v1', inline.versions[0].file)));
  const sneaky = await store.add('text', 'Sneaky', YOU, { type: 'copy', path: '../../../etc/passwd' }, bytes('hi'));
  assert.equal(sneaky.versions[0].file, 'passwd');
  assert.ok(fs.existsSync(path.join(s.roomDir, 'items', sneaky.id, 'v1', 'passwd')));
});

test('get returns a copy, and list is newest first', async (t) => {
  const s = setup(t);
  const store = s.make();
  const a = await store.add('text', 'A', YOU, { type: 'inline' }, bytes('a'));
  s.clock.t += 1000;
  const b = await store.add('text', 'B', YOU, { type: 'inline' }, bytes('b'));
  s.clock.t += 1000;
  const c = await store.add('text', 'C', YOU, { type: 'inline' }, bytes('c'));
  assert.deepEqual((await store.list()).map((i) => i.id), [c.id, b.id, a.id]);
  const got = await store.get(a.id);
  got.title = 'changed';
  assert.equal((await store.get(a.id)).title, 'A');
  assert.equal(await store.get('it_zzzzzzzzzz'), null);
  assert.equal(await store.get('nonsense'), null);
  // an update moves an item up the shelf? No: the shelf is by when it was made.
  s.clock.t += 1000;
  await store.addVersion(a.id, AGENT, bytes('a2'));
  assert.deepEqual((await store.list()).map((i) => i.id), [c.id, b.id, a.id]);
});

test('a second store on the same folder reads what the first wrote', async (t) => {
  const s = setup(t);
  const first = s.make();
  const item = await first.add('text', 'A', YOU, { type: 'inline' }, bytes('a'));
  const second = s.make();
  assert.deepEqual(await second.get(item.id), item);
});

test('addVersion writes v2, moves current and updatedAt, and keeps the older file', async (t) => {
  const s = setup(t);
  const store = s.make();
  const item = await store.add('text', 'Notes', YOU, { type: 'copy', path: 'notes.txt' }, bytes('one'));
  s.clock.t += 5000;
  const next = await store.addVersion(item.id, AGENT, bytes('three'));
  assert.equal(next.current, 2);
  assert.equal(next.bytes, 5);
  assert.equal(next.createdAt, item.createdAt);
  assert.equal(next.updatedAt, '2026-12-17T12:00:05.000Z');
  assert.equal(next.versions.length, 2);
  assert.deepEqual(next.versions[1], { n: 2, at: '2026-12-17T12:00:05.000Z', by: AGENT, file: 'notes.txt' });
  assert.equal(check(next, RECORDS.Item), null);
  assert.equal(fs.readFileSync(path.join(s.roomDir, 'items', item.id, 'v1', 'notes.txt'), 'utf8'), 'one');
  assert.equal(fs.readFileSync(path.join(s.roomDir, 'items', item.id, 'v2', 'notes.txt'), 'utf8'), 'three');
  assert.equal(await store.addVersion('it_zzzzzzzzzz', AGENT, bytes('x')), null);
});

test('only the last 10 versions stay; older version folders are deleted but the numbers keep counting', async (t) => {
  const s = setup(t);
  const store = s.make();
  const item = await store.add('text', 'Log', YOU, { type: 'inline' }, bytes('v1'));
  let last = item;
  for (let n = 2; n <= 12; n++) last = await store.addVersion(item.id, AGENT, bytes('v' + n));
  assert.equal(last.current, 12);
  assert.deepEqual(last.versions.map((v) => v.n), [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const folders = fs.readdirSync(path.join(s.roomDir, 'items', item.id)).sort();
  assert.deepEqual(folders, ['v10', 'v11', 'v12', 'v3', 'v4', 'v5', 'v6', 'v7', 'v8', 'v9']);
  assert.deepEqual((await store.get(item.id)).versions.map((v) => v.n), [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
});

test('the render folder is not a version and is kept when old versions go', async (t) => {
  const s = setup(t);
  const store = s.make();
  const item = await store.add('text', 'Log', YOU, { type: 'inline' }, bytes('v1'));
  const render = path.join(s.roomDir, 'items', item.id, 'render');
  fs.mkdirSync(render, { recursive: true });
  fs.writeFileSync(path.join(render, 't.png'), 'x');
  for (let n = 2; n <= 11; n++) await store.addVersion(item.id, AGENT, bytes('v' + n));
  assert.ok(fs.existsSync(path.join(render, 't.png')));
  assert.ok(!fs.existsSync(path.join(s.roomDir, 'items', item.id, 'v1')));
});

test('remove takes the item off the shelf and into the trash; the files move with it', async (t) => {
  const s = setup(t);
  const store = s.make();
  const keep = await store.add('text', 'Keep', YOU, { type: 'inline' }, bytes('k'));
  const gone = await store.add('text', 'Gone', YOU, { type: 'copy', path: 'gone.txt' }, bytes('g'));
  s.clock.t += 1000;
  const removed = await store.remove(gone.id);
  assert.equal(removed.id, gone.id);
  assert.equal(removed.trashedAt, '2026-12-17T12:00:01.000Z');
  assert.equal(check(removed, RECORDS.Item), null);
  assert.deepEqual((await store.list()).map((i) => i.id), [keep.id]);
  assert.equal(await store.get(gone.id), null);
  assert.deepEqual(s.index().items.map((i) => i.id), [keep.id]);
  assert.ok(!fs.existsSync(path.join(s.roomDir, 'items', gone.id)));
  const inTrash = fs.readdirSync(s.trashDir);
  assert.equal(inTrash.length, 1);
  assert.equal(fs.readFileSync(path.join(s.trashDir, inTrash[0], 'v1', 'gone.txt'), 'utf8'), 'g');
  assert.equal(await store.remove(gone.id), null);
});

test('purgeExpired deletes trashed items after 30 days and not before', async (t) => {
  const s = setup(t);
  const store = s.make();
  const a = await store.add('text', 'A', YOU, { type: 'inline' }, bytes('a'));
  const b = await store.add('text', 'B', YOU, { type: 'inline' }, bytes('b'));
  await store.remove(a.id);
  s.clock.t += 10 * DAY;
  await store.remove(b.id);
  assert.equal(await store.purgeExpired(s.clock.t), 0);
  assert.equal(fs.readdirSync(s.trashDir).length, 2);
  assert.equal(await store.purgeExpired(T0 + 30 * DAY - 1), 0);
  assert.equal(await store.purgeExpired(T0 + 30 * DAY), 1); // A is exactly 30 days old
  assert.equal(fs.readdirSync(s.trashDir).length, 1);
  assert.equal(await store.purgeExpired(T0 + 40 * DAY - 1), 0);
  assert.equal(await store.purgeExpired(T0 + 40 * DAY + 1), 1);
  assert.equal(fs.readdirSync(s.trashDir).length, 0);
});

test('purgeExpired leaves other rooms\' trash and unreadable entries alone', async (t) => {
  const s = setup(t);
  const store = s.make();
  fs.mkdirSync(path.join(s.trashDir, 'stranger'), { recursive: true });
  fs.writeFileSync(path.join(s.trashDir, 'stranger', 'note.txt'), 'x');
  const other = createItemStore({ dir: path.join(s.dir, 'rooms', 'rm_bbbbbbbbbb'), roomId: 'rm_bbbbbbbbbb', trashDir: s.trashDir, now: () => T0,
    newId: () => 'it_qqqqqqqqqq' });
  const o = await other.add('text', 'Other', YOU, { type: 'inline' }, bytes('o'));
  await other.remove(o.id);
  assert.equal(await store.purgeExpired(T0 + 100 * DAY), 0);
  assert.equal(fs.readdirSync(s.trashDir).length, 2);
});

test('a broken index is set aside by readJson and the shelf starts empty; the next add works', async (t) => {
  const s = setup(t);
  fs.mkdirSync(path.join(s.roomDir, 'items'), { recursive: true });
  fs.writeFileSync(path.join(s.roomDir, 'items', 'index.json'), '{ not json');
  const store = s.make();
  assert.deepEqual(await store.list(), []);
  assert.ok(fs.existsSync(path.join(s.roomDir, 'items', 'index.json.broken')));
  assert.ok(s.log.length >= 1);
  await store.add('text', 'A', YOU, { type: 'inline' }, bytes('a'));
  assert.equal((await store.list()).length, 1);
});

test('records that do not fit the description are dropped when the index is read', async (t) => {
  const s = setup(t);
  const first = s.make();
  const item = await first.add('text', 'A', YOU, { type: 'inline' }, bytes('a'));
  const disk = s.index();
  disk.items.push({ id: 'it_zzzzzzzzzz', title: 'broken' });
  fs.writeFileSync(path.join(s.roomDir, 'items', 'index.json'), JSON.stringify(disk));
  const second = s.make();
  assert.deepEqual((await second.list()).map((i) => i.id), [item.id]);
});

test('add refuses what it cannot keep, in plain words', async (t) => {
  const s = setup(t);
  const store = s.make();
  await assert.rejects(store.add('poem', 'A', YOU, { type: 'inline' }, bytes('a')), /kind/);
  await assert.rejects(store.add('text', '', YOU, { type: 'inline' }, bytes('a')), /title/);
  await assert.rejects(store.add('text', 'A', YOU, { type: 'inline' }, 'not bytes'), /bytes/);
  assert.deepEqual(await store.list(), []);
});

test('a link item keeps no copy: the file is recorded by path and has no folder of bytes', async (t) => {
  const s = setup(t);
  const store = s.make();
  const item = await store.add('file', 'Big video', YOU, { type: 'link', path: 'D:\\movies\\big.mp4' }, null, { bytesCount: 300 * 1024 * 1024 });
  assert.equal(item.bytes, 300 * 1024 * 1024);
  assert.equal(item.source.type, 'link');
  assert.equal(check(item, RECORDS.Item), null);
  assert.ok(!fs.existsSync(path.join(s.roomDir, 'items', item.id, 'v1', 'big.mp4')));
});

// ---- 3A.2 fix (I-11 in part): a file name that Windows treats as a device, or that ends in a dot or a space, is never the stored name ----
test('the stored file name is never a Windows device name, has no reserved character, and never ends in a dot or a space', async (t) => {
  const s = setup(t);
  const store = s.make();
  const stored = async (from) => (await store.add('text', 'x', AGENT, { type: 'copy', path: from }, bytes('a'))).versions[0].file;
  for (const name of ['CON', 'con.txt', 'NUL.log', 'Aux', 'PRN.md', 'COM1', 'com9.txt', 'LPT3.txt', 'CLOCK$']) {
    const file = await stored('C:\\Work\\' + name);
    assert.match(file, /^_/, name);
    assert.ok(file.toLowerCase().includes(name.toLowerCase().split('.')[0]), name);
  }
  assert.equal(await stored('C:\\Work\\notes.txt. '), 'notes.txt');
  assert.equal(await stored('/home/x/report...'), 'report');
  assert.equal(await stored('a<b>c:d"e|fg*h.txt'), 'a_b_c_d_e_fg_h.txt');
  assert.equal(await stored('CONSOLE.txt'), 'CONSOLE.txt', 'a name that only starts like a device is fine');
  assert.equal(await stored('COM10.txt'), 'COM10.txt');
  assert.equal(await stored('...'), 'item.txt');
  const first = await stored('C:\\Work\\con.txt');
  assert.ok(!/[<>:"|?*\\/]/.test(first));
});
