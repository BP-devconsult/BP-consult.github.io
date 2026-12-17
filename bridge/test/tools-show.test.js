// show and item_read: the tool call makes an Item and a Placement; the read gives back the source bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createItemStore } from '../items/store.js';
import { createFolderRule } from '../agents/folders.js';
import { createShowTool, createFsReader } from '../tools/show.js';
import { createItemReadTool, versionReader } from '../tools/item-read.js';

const ROOM = 'rm_aaaaaaaaaa';
const AGENT = 'ag_aaaaaaaaaa';
const OTHER = 'ag_bbbbbbbbbb';

function setup(t, over = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tools-show-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const work = path.join(root, 'work');
  const data = path.join(root, 'data');
  const code = path.join(root, 'code');
  for (const d of [work, data, code]) fs.mkdirSync(d);
  const roomDir = path.join(data, 'rooms', ROOM);
  const items = createItemStore({ dir: roomDir, roomId: ROOM });
  const folders = createFolderRule({ folders: [work], dataDir: data, checkout: code });
  const opened = [];
  const parts = { agentId: AGENT, items, folders, reader: createFsReader(),
    openWindow: async ({ item, where }) => { opened.push({ item, where }); return { id: 'pl_aaaaaaaaaa' }; }, ...over };
  const show = createShowTool(parts);
  const read = createItemReadTool({ agentId: AGENT, items, readVersion: versionReader(roomDir) });
  return { work, items, show, read, opened, roomDir, parts };
}

test('show with a path: an Item with a copy of the file, a Placement through openWindow, the item id in the answer', async (t) => {
  const s = setup(t);
  fs.writeFileSync(path.join(s.work, 'plan.md'), '# Plan\nCafé');
  const answer = await s.show.run({ path: path.join(s.work, 'plan.md') });
  const [item] = await s.items.list();
  assert.equal(item.kind, 'markdown');
  assert.equal(item.title, 'plan.md');
  assert.deepEqual(item.madeBy, { type: 'agent', id: AGENT });
  assert.equal(item.source.type, 'copy');
  assert.ok(answer.includes(item.id) && answer.includes('pl_aaaaaaaaaa'));
  assert.equal(opened(s).length, 1);
  assert.equal(s.show.askFirst, false);
  assert.ok(!answer.includes(s.work), 'the full path must not be given to the agent');
});
const opened = (s) => s.opened;

test('show with content and a title makes an inline item', async (t) => {
  const s = setup(t);
  const answer = await s.show.run({ content: 'a,b\n1,2\n', title: 'numbers.csv' });
  const [item] = await s.items.list();
  assert.equal(item.kind, 'table');
  assert.equal(item.source.type, 'inline');
  assert.ok(answer.includes(item.id));
  assert.equal(s.opened.length, 1);
});

test('show refuses a path outside the agent\'s folders, with the folder rule\'s words, and makes nothing', async (t) => {
  const s = setup(t);
  const outside = path.join(path.dirname(s.work), 'secret.txt');
  fs.writeFileSync(outside, 'no');
  const answer = await s.show.run({ path: outside });
  assert.match(answer, /not on the list of folders/);
  assert.equal((await s.items.list()).length, 0);
  assert.equal(s.opened.length, 0);
});

test('break-it: show refuses a path that leaves the folders through .., through a link, or into the data folder', async (t) => {
  const s = setup(t);
  const outside = path.join(path.dirname(s.work), 'secret.txt');
  fs.writeFileSync(outside, 'no');
  const inData = path.join(path.dirname(s.work), 'data', 'inside.txt');
  fs.writeFileSync(inData, 'no');
  const attempts = [path.join(s.work, '..', 'secret.txt'), path.join(s.work, 'x', '..', '..', 'secret.txt'), inData];
  let linked = false;
  try {
    fs.symlinkSync(outside, path.join(s.work, 'inside-link.txt'));
    attempts.push(path.join(s.work, 'inside-link.txt'));
    linked = true;
  } catch { /* a PC that may not make links: the other ways are still tried */ }
  for (const attempt of attempts) {
    const answer = await s.show.run({ path: attempt });
    assert.doesNotMatch(answer, /is on the shelf/, attempt);
    assert.match(answer, /folder/, attempt);
  }
  assert.equal((await s.items.list()).length, 0);
  assert.equal(s.opened.length, 0);
  // the same file is shown once it is really inside
  fs.writeFileSync(path.join(s.work, 'ok.txt'), 'fine');
  assert.match(await s.show.run({ path: path.join(s.work, 'sub', '..', 'ok.txt') }), /is on the shelf/);
  void linked;
});

test('show refuses text over 2 MB with a plain notice and makes nothing; it asks for a path or content', async (t) => {
  const s = setup(t);
  fs.writeFileSync(path.join(s.work, 'big.txt'), Buffer.alloc(2 * 1024 * 1024 + 1, 97));
  assert.match(await s.show.run({ path: path.join(s.work, 'big.txt') }), /over 2 MB/);
  assert.equal((await s.items.list()).length, 0);
  assert.match(await s.show.run({}), /Nothing to show/);
  assert.match(await s.show.run({ content: 'x' }), /needs a title/);
});

test('a file over 200 MB is linked, not copied (stand-in reader)', async (t) => {
  const reader = { stat: async () => ({ size: 300 * 1024 * 1024, isFile: true }), read: async () => new Uint8Array([0x50, 0x4b, 3, 4]) };
  const s = setup(t, { reader });
  fs.writeFileSync(path.join(s.work, 'huge.zip'), 'x');
  const answer = await s.show.run({ path: path.join(s.work, 'huge.zip') });
  const [item] = await s.items.list();
  assert.equal(item.source.type, 'link');
  assert.equal(item.bytes, 300 * 1024 * 1024);
  assert.match(answer, /linked and not copied/);
});

test('hands off: the item goes on the shelf and no window opens', async (t) => {
  const s = setup(t, { handsOff: () => true });
  const answer = await s.show.run({ content: 'hello', title: 'note.txt' });
  assert.equal((await s.items.list()).length, 1);
  assert.equal(s.opened.length, 0);
  assert.match(answer, /Hands off is on/);
});

test('beforeOpen can hold a window back; the item still lands on the shelf', async (t) => {
  const s = setup(t, { beforeOpen: () => ({ ok: false, reason: 'the person has to say yes to a sixth window.' }) });
  const answer = await s.show.run({ content: 'hello', title: 'note.txt' });
  assert.equal(s.opened.length, 0);
  assert.equal((await s.items.list()).length, 1);
  assert.match(answer, /sixth window/);
});

test('item_read: a text item gives back the same bytes as the source, also for an older version', async (t) => {
  const s = setup(t);
  const source = 'line one\nCafé \u2603\n';
  fs.writeFileSync(path.join(s.work, 'a.txt'), source);
  await s.show.run({ path: path.join(s.work, 'a.txt') });
  const [item] = await s.items.list();
  const got = await s.read.run({ itemId: item.id });
  assert.deepEqual(Buffer.from(got.text), fs.readFileSync(path.join(s.work, 'a.txt')));
  await s.items.addVersion(item.id, { type: 'agent', id: AGENT }, new TextEncoder().encode('v2'));
  assert.equal((await s.read.run({ itemId: item.id })).text, 'v2');
  assert.equal((await s.read.run({ itemId: item.id, version: 1 })).text, source);
  assert.match(await s.read.run({ itemId: item.id, version: 9 }), /not kept/);
  assert.match(await s.read.run({ itemId: 'it_zzzzzzzzzz' }), /no such item/);
});

test('item_read: a picture comes back as base64 with its mime', async (t) => {
  const s = setup(t);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  fs.writeFileSync(path.join(s.work, 'p.png'), png);
  await s.show.run({ path: path.join(s.work, 'p.png') });
  const [item] = await s.items.list();
  const got = await s.read.run({ itemId: item.id });
  assert.equal(got.image.mime, 'image/png');
  assert.deepEqual(Buffer.from(got.image.base64, 'base64'), png);
});

test('item_read refuses a private item of another agent, but not your own', async (t) => {
  const s = setup(t);
  const mine = await s.items.add('text', 'mine', { type: 'agent', id: AGENT }, { type: 'inline' }, new TextEncoder().encode('m'), { private: true });
  const theirs = await s.items.add('text', 'theirs', { type: 'agent', id: OTHER }, { type: 'inline' }, new TextEncoder().encode('t'), { private: true });
  const yours = await s.items.add('text', 'yours', { type: 'you', id: null }, { type: 'inline' }, new TextEncoder().encode('y'), { private: true });
  assert.equal((await s.read.run({ itemId: mine.id })).text, 'm');
  assert.match(await s.read.run({ itemId: theirs.id }), /private/);
  assert.match(await s.read.run({ itemId: yours.id }), /private/);
});

test('item_read keeps a byte order mark, so a file with one comes back as the same text', async (t) => {
  const s = setup(t);
  const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('caf\u00e9\r\n', 'utf8')]);
  fs.writeFileSync(path.join(s.work, 'bom.txt'), bytes);
  await s.show.run({ path: path.join(s.work, 'bom.txt') });
  const [item] = await s.items.list();
  const got = await s.read.run({ itemId: item.id });
  assert.deepEqual(Buffer.from(got.text), bytes);
});
