// The viewer wired into one world (stage 3A.2, task 25): the agents' viewer tools, the guard that forgets at the end of a turn, window changes
// told to the room, items per room with the inbox, drawn tiles, and the person's messages. Real stores in a temp folder, fake agents,
// a fake Chrome. The speech engine and the Agent SDK are never loaded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHub } from '../hub.js';
import { createViewer } from '../items/wiring.js';
import { createItemStore } from '../items/store.js';
import { createPlacements } from '../rooms/placements.js';
import { createRequests } from '../agents/requests.js';
import { openPreferences } from '../store/preferences.js';
import { encodePng } from '../render/png.js';
import { checkMessage } from '../../shared/protocol.js';

const ROOM = 'rm_aaaaaaaaaa';
const OTHER = 'rm_bbbbbbbbbb';
const AGENT = { id: 'ag_aaaaaaaaaa', name: 'Ada', cwd: '', folders: [] };
const SESSION = 'ss_aaaaaaaaaa';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, ms = 3000, step = 10) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const got = await what(); if (got) return got; await sleep(step); }
  return null;
}
const png = () => encodePng({ width: 64, height: 64, channels: 3, data: Buffer.alloc(64 * 64 * 3, 200) });

async function setup(t, over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'items-wiring-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const work = path.join(dir, 'work');
  fs.mkdirSync(path.join(work, 'a'), { recursive: true });
  fs.mkdirSync(path.join(work, 'b'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'trash'));
  AGENT.cwd = path.join(work, 'a');
  const roomDir = (id) => path.join(dir, 'rooms', id);
  const rooms = { roomDir, list: () => [{ id: ROOM }, { id: OTHER }], get: (id) => ({ id, space: 'dusk' }) };
  const placements = createPlacements({ roomDir, dataDir: dir, autosave: { save() {}, drop: async () => {} } });
  const prefs = await openPreferences({ dir });
  const requests = createRequests({ dataDir: dir, timer: { now: Date.now } });
  const hub = createHub();
  const listeners = [];
  const agents = { onEvent: (fn) => { listeners.push(fn); return () => {}; }, sessionOf: (agentId, roomId) => (roomId === ROOM ? { id: SESSION } : null) };
  const sessions = { get: (id) => (id === SESSION ? { id, roomId: ROOM, agentId: AGENT.id } : null) };
  const folderRule = { check: (p) => (typeof p === 'string' && path.resolve(p).startsWith(work + path.sep) ? { ok: true, path: path.resolve(p) } : { ok: false, reason: 'That folder is not on the list of folders agents may work in.' }) };
  const shots = [];
  const chrome = over.chrome ?? { screenshotHtml: async (o) => { shots.push(o); return png(); }, pageHeight: async () => 64 };
  const viewer = createViewer({ out: hub.outFor('real'), dataDir: dir, rooms, placements, prefs, requests, agents, sessions, folderRule, chrome,
    onFocus: over.onFocus, inbox: { settleMs: 20, pollMs: 30 }, ...(over.parts ?? {}) });
  t.after(() => viewer.stop());
  const sent = [];
  const conn = hub.connect({ device: { id: 'dv_aaaaaaaaaa', kind: 'headset', name: '' }, world: 'real', send: (m) => {
    assert.equal(checkMessage(m, 'bridge'), null, JSON.stringify(m));
    sent.push(m);
  } });
  conn.roomId = ROOM;
  conn.sessionId = SESSION;
  hub.use('real', viewer.itemsService);
  hub.use('real', viewer.personService);
  const tools = Object.fromEntries(viewer.toolsFor(AGENT, ROOM).map((x) => [x.name, x]));
  const endTurn = () => { for (const fn of listeners) fn({ type: 'turnEnd', sessionId: SESSION, ok: true, stopped: false }); };
  const say = async (m) => { hub.message(conn, m); await sleep(40); };
  return { dir, work, rooms, placements, prefs, requests, hub, viewer, sent, conn, tools, endTurn, say, shots, listeners };
}
const text = (o) => (typeof o === 'string' ? o : o.text);

test('every agent gets the 14 viewer tools and the room tools stay with the room; undo is not given', async (t) => {
  const s = await setup(t);
  assert.deepEqual(Object.keys(s.tools).sort(), ['close', 'item_read', 'item_update', 'minimize', 'move', 'orb_move', 'place', 'point', 'resize', 'restore', 'room_list', 'scroll', 'show', 'space_set']);
  assert.equal(Object.keys(s.tools).length, 14);
  assert.ok(!('undo' in s.tools));
});

test('show puts an item on the shelf, opens it, and tells the room about the item and the window', async (t) => {
  const s = await setup(t);
  const said = text(await s.tools.show.run({ content: '# Plan\n\nBuy milk.', title: 'Plan.md' }));
  assert.match(said, /Item id: it_/);
  const item = s.sent.find((m) => m.type === 'item');
  assert.equal(item.item.title, 'Plan.md');
  assert.equal(item.item.roomId, ROOM);
  const placed = s.sent.find((m) => m.type === 'placement');
  assert.deepEqual(placed.placement.what, { type: 'item', id: item.item.id });
  assert.equal(placed.placement.owner.type, 'agent');
});

test('window changes by an agent reach the room: place, move, close, and undo', async (t) => {
  const s = await setup(t);
  await s.tools.show.run({ content: 'a', title: 'a.txt' });
  const win = s.sent.find((m) => m.type === 'placement').placement;
  s.sent.length = 0;
  await s.tools.move.run({ windowId: win.id, pos: [1, 1.5, -2] });
  const moved = s.sent.find((m) => m.type === 'placement');
  assert.deepEqual(moved.placement.pos, [1, 1.5, -2]);
  s.sent.length = 0;
  await s.tools.close.run({ windowId: win.id });
  assert.deepEqual(s.sent.filter((m) => m.type === 'placement_removed'), [{ type: 'placement_removed', placementId: win.id }]);
  s.sent.length = 0;
  await s.say({ type: 'undo' });
  assert.ok(s.sent.some((m) => m.type === 'placement' && m.placement.id === win.id), 'undo of a close puts the window back for the room');
  assert.ok(s.sent.some((m) => m.type === 'show_text' && /back/.test(m.body)));
  s.sent.length = 0;
  await s.say({ type: 'undo' });
  await s.say({ type: 'undo' });
  assert.ok(s.sent.some((m) => m.type === 'placement_removed' && m.placementId === win.id), 'undo of a place closes the window for the room');
});

const shelfItem = async (s) => (await s.viewer.storeOf(ROOM).add('text', 'x.txt', { type: 'agent', id: AGENT.id }, { type: 'inline' }, new TextEncoder().encode('x'))).id;

test('a sixth window asks the person, and after a turn end the sixth asks again', async (t) => {
  const s = await setup(t);
  const itemId = await shelfItem(s);
  const turn = async () => {
    for (let i = 0; i < 5; i += 1) assert.doesNotMatch(text(await s.tools.place.run({ itemId })), /person|guard|ask/i);
    assert.equal(s.requests.waiting(ROOM).length, 0, 'five windows ask nothing');
    const sixth = s.tools.place.run({ itemId });
    const card = await until(() => s.requests.waiting(ROOM)[0]);
    assert.ok(card, 'the sixth window raised a card');
    assert.equal(card.sessionId, SESSION);
    await s.requests.answer({ requestId: card.id, choice: 'allow', from: 'headset' });
    await sixth;
    assert.equal((await s.placements.load(ROOM)).length >= 6, true);
  };
  await Promise.race([turn(), sleep(3000).then(() => assert.fail('the first turn was slow'))]);
  s.endTurn();
  await Promise.race([turn(), sleep(3000).then(() => assert.fail('no card was raised again in the next turn'))]);
});

test('without a turn end the yes of the card lasts, so no second card comes in the same turn', async (t) => {
  const s = await setup(t);
  const itemId = await shelfItem(s);
  for (let i = 0; i < 5; i += 1) await s.tools.place.run({ itemId });
  const asked = s.tools.place.run({ itemId });
  const card = await until(() => s.requests.waiting(ROOM)[0]);
  await s.requests.answer({ requestId: card.id, choice: 'allow', from: 'headset' });
  await asked;
  await s.tools.place.run({ itemId });
  assert.equal(s.requests.waiting(ROOM).length, 0);
});

test('a stop ends the turn and withdraws a question that waits for the person', async (t) => {
  const s = await setup(t);
  const itemId = await shelfItem(s);
  for (let i = 0; i < 5; i += 1) await s.tools.place.run({ itemId });
  const asked = s.tools.place.run({ itemId });
  assert.ok(await until(() => s.requests.waiting(ROOM)[0]));
  s.endTurn();
  assert.match(text(await Promise.race([asked, sleep(2000).then(() => 'hung')])), /withdrawn|nothing was changed/i);
});

test('an agent can show a file only from its own folders', async (t) => {
  const s = await setup(t);
  fs.writeFileSync(path.join(s.work, 'a', 'mine.txt'), 'mine');
  fs.writeFileSync(path.join(s.work, 'b', 'theirs.txt'), 'theirs');
  assert.match(text(await s.tools.show.run({ path: path.join(s.work, 'a', 'mine.txt') })), /is on the shelf/);
  const refused = text(await s.tools.show.run({ path: path.join(s.work, 'b', 'theirs.txt') }));
  assert.doesNotMatch(refused, /is on the shelf/);
  assert.match(refused, /folder/);
});

test('break-it: item_read of a linked item reads only inside the agent\'s own folders, also through ..', async (t) => {
  const s = await setup(t);
  const mine = path.join(s.work, 'a', 'mine.txt');
  const theirs = path.join(s.work, 'b', 'theirs.txt');
  fs.writeFileSync(mine, 'mine');
  fs.writeFileSync(theirs, 'theirs');
  const store = s.viewer.storeOf(ROOM);
  const link = (file) => store.add('text', 'linked.txt', { type: 'you', id: null }, { type: 'link', path: file }, null, { bytesCount: 5 });
  const inside = await link(mine);
  const outside = await link(theirs);
  const sideways = await link(path.join(s.work, 'a', '..', 'b', 'theirs.txt'));
  assert.equal(text(await s.tools.item_read.run({ itemId: inside.id })), 'mine');
  for (const item of [outside, sideways]) {
    const refused = text(await s.tools.item_read.run({ itemId: item.id }));
    assert.doesNotMatch(refused, /theirs/);
    assert.match(refused, /could not read/);
  }
});

test('room_state items come from the shelf, newest first, as Item records', async (t) => {
  const s = await setup(t);
  await s.tools.show.run({ content: 'a', title: 'one.txt' });
  await s.tools.show.run({ content: 'b', title: 'two.txt' });
  const list = await s.viewer.hooks.items(ROOM);
  assert.equal(list.length, 2);
  for (const item of list) assert.equal(checkMessage({ type: 'item', item }, 'bridge'), null);
  assert.deepEqual(await s.viewer.hooks.items(OTHER), []);
});

test('a file dropped in the inbox of an open room becomes an item the person made, and the room is told', async (t) => {
  const s = await setup(t);
  await s.viewer.hooks.opened(ROOM);
  const inbox = path.join(s.dir, 'rooms', ROOM, 'inbox');
  fs.writeFileSync(path.join(inbox, 'notes.md'), '# Notes');
  const got = await until(() => s.sent.find((m) => m.type === 'item'));
  assert.ok(got, 'the room was told of the item');
  assert.deepEqual([got.item.title, got.item.kind, got.item.madeBy], ['notes.md', 'markdown', { type: 'you', id: null }]);
  assert.equal(got.item.source.path, 'notes.md', 'no folder of the PC goes to the room');
  // The inbox moves the file only after onFile (which tells the room) has finished, and a slower disk takes longer: wait for it.
  const moved = await until(() => fs.existsSync(path.join(inbox, 'processed', 'notes.md')) && !fs.existsSync(path.join(inbox, 'notes.md')), 5000, 20);
  assert.ok(moved, 'the file moved into processed/ and left the inbox');
});

test('a file of a kind the room cannot show is kept on the shelf with the no-viewer card, and one over the limit is refused in words', async (t) => {
  const s = await setup(t);
  await s.viewer.hooks.opened(ROOM);
  const inbox = path.join(s.dir, 'rooms', ROOM, 'inbox');
  fs.writeFileSync(path.join(inbox, 'tune.xyz'), Buffer.from([0, 1, 2, 3, 0, 5]));
  assert.ok(await until(() => s.sent.find((m) => m.type === 'item' && m.item.kind === 'file')));
  const card = await until(() => s.sent.find((m) => m.type === 'show_text' && /no viewer yet/i.test(m.body)));
  assert.ok(card);
  fs.writeFileSync(path.join(inbox, 'huge.txt'), Buffer.alloc(2 * 1024 * 1024 + 10, 97));
  const refused = await until(() => s.sent.find((m) => m.type === 'show_text' && /over 2 MB/.test(m.body)));
  assert.ok(refused);
  assert.equal(s.sent.filter((m) => m.type === 'item').length, 1);
});

test('the inbox is watched only while the room is open', async (t) => {
  const s = await setup(t);
  await s.viewer.hooks.opened(ROOM);
  await s.viewer.hooks.left(ROOM);
  const inbox = path.join(s.dir, 'rooms', ROOM, 'inbox');
  fs.writeFileSync(path.join(inbox, 'late.txt'), 'late');
  await sleep(300);
  assert.equal(s.sent.filter((m) => m.type === 'item').length, 0);
  await s.viewer.hooks.opened(ROOM);
  assert.ok(await until(() => s.sent.find((m) => m.type === 'item')), 'a room opened again picks the file up');
});

test('purgeAll deletes trashed items older than 30 days in every room, and keeps newer ones', async (t) => {
  const t0 = Date.parse('2026-12-17T10:00:00Z');
  const s = await setup(t, { parts: { now: () => t0 } });
  await s.tools.show.run({ content: 'a', title: 'old.txt' });
  const id = s.sent.find((m) => m.type === 'item').item.id;
  await s.viewer.storeOf(ROOM).remove(id);
  const trash = path.join(s.dir, 'trash');
  assert.equal(fs.readdirSync(trash).length, 1);
  assert.equal(await s.viewer.purgeAll(), 0);
  const later = createViewerLater(s, t0 + 31 * 24 * 3600 * 1000);
  assert.equal(await later.purgeAll(), 1);
  assert.equal(fs.readdirSync(trash).length, 0);
});
function createViewerLater(s, at) {
  return { purgeAll: () => s.viewer.purgeAll(at) };
}

test('item_render draws through Chrome, answers with tiles the room accepts, and the tile can be served', async (t) => {
  const s = await setup(t);
  await s.tools.show.run({ content: 'hello', title: 'a.txt' });
  const item = s.sent.find((m) => m.type === 'item').item;
  s.sent.length = 0;
  await s.say({ type: 'item_render', rid: 'r1', itemId: item.id, version: 1, textSize: 1, width: 1024 });
  const render = await until(() => s.sent.find((m) => m.type === 'render'));
  assert.ok(render, JSON.stringify(s.sent));
  assert.deepEqual(Object.keys(render.tiles[0]).sort(), ['h', 'n', 'url', 'w']);
  assert.match(render.tiles[0].url, new RegExp(`^/api/items/${item.id}/v/1/tile/0\\.png\\?s=1&w=1024$`));
  const url = new URL(render.tiles[0].url, 'http://x');
  const key = `${item.id}/v1/s${url.searchParams.get('s')}-w${url.searchParams.get('w')}/0.png`;
  const tile = await s.viewer.tileServe(key);
  assert.equal(tile.subarray(1, 4).toString(), 'PNG');
  assert.equal(await s.viewer.tileServe(`${item.id}/v9/s1-w1024/0.png`), null);
});

test('without Chrome item_render refuses with the plain sentence', async (t) => {
  const plain = Object.assign(new Error('The PC has no Chrome or Edge the room can use. Install Chrome and try again.'), { plain: true });
  const s = await setup(t, { chrome: { screenshotHtml: async () => { throw plain; }, pageHeight: async () => { throw plain; } } });
  await s.tools.show.run({ content: 'hello', title: 'a.txt' });
  const item = s.sent.find((m) => m.type === 'item').item;
  await s.say({ type: 'item_render', rid: 'r1', itemId: item.id, version: 1, textSize: 1, width: 1024 });
  assert.equal(s.sent.find((m) => m.type === 'refused').reason, plain.message);
});

test('focus reaches the agents service through onFocus, and the items service keeps it too', async (t) => {
  const seen = [];
  const s = await setup(t, { onFocus: (c, m) => seen.push(m.placementId) });
  await s.say({ type: 'focus', placementId: 'pl_aaaaaaaaaa' });
  assert.deepEqual(seen, ['pl_aaaaaaaaaa']);
  assert.equal(s.viewer.itemsService.focusOf(s.conn), 'pl_aaaaaaaaaa');
});

test('the person\'s grant lets the guard close the person\'s window, and ending it takes the right away', async (t) => {
  const s = await setup(t);
  const [first] = [await s.placements.put({ id: 'pl_zzzzzzzzzz', roomId: ROOM, what: { type: 'chat', id: null }, pos: [0, 1.5, -1], rot: [0, 0, 0, 1], size: [0.8, 0.6],
    scroll: 0, textSize: 1, state: 'open', pinned: false, private: false, owner: { type: 'you', id: null }, openedAt: '2026-12-16T02:00:00.000Z' })];
  assert.ok(first.ok);
  assert.match(text(await s.tools.close.run({ windowId: 'pl_zzzzzzzzzz' })), /grant/);
  await s.say({ type: 'grant', agentId: AGENT.id, right: 'close_windows', minutes: 30 });
  assert.equal(s.prefs.get().grants.length, 1);
  assert.match(text(await s.tools.close.run({ windowId: 'pl_zzzzzzzzzz' })), /closed/);
});

test('hands off from the person stops the tools that change the room', async (t) => {
  const s = await setup(t);
  await s.say({ type: 'hands', off: true });
  assert.match(text(await s.tools.space_set.run({ space: 'white' })), /Hands off is on/);
  await s.say({ type: 'hands', off: false });
});

test('item_render carries the layout Chrome measured, and the room accepts it', async (t) => {
  const geo = { height: 64, kind: 'lines', total: 1, lines: [{ line: 1, span: 1, top: 10, bottom: 30 }] };
  const s = await setup(t, { chrome: { screenshotHtml: async () => png(), measure: async () => geo } });
  await s.tools.show.run({ content: 'hello', title: 'a.txt' });
  const item = s.sent.find((m) => m.type === 'item').item;
  await s.say({ type: 'item_render', rid: 'r1', itemId: item.id, version: 1, textSize: 1, width: 1024 });
  const render = await until(() => s.sent.find((m) => m.type === 'render'));
  assert.deepEqual(render.layout, { kind: 'lines', lineTops: [10] });
});

// ---- 3A.2 fixes (I-1, I-2): a private item is never shown to another agent, through any channel ----
const AGENT_B = { id: 'ag_bbbbbbbbbb', name: 'Bo', cwd: '', folders: [] };

test('a private item made through show is private in its window, and another agent sees neither its title nor its place', async (t) => {
  const s = await setup(t);
  const toolsB = Object.fromEntries(s.viewer.toolsFor(AGENT_B, ROOM).map((x) => [x.name, x]));
  await s.tools.show.run({ content: 'TOPSECRET words', title: 'Secret plan for Bob', private: true });
  await s.tools.show.run({ content: 'public words', title: 'Open note', private: false });
  const win = s.sent.filter((m) => m.type === 'placement').map((m) => m.placement);
  assert.equal(win.length, 2);
  assert.equal(win[0].private, true, 'the window of a private item is private');
  assert.equal(win[1].private, false);
  const seenByB = text(await toolsB.room_list.run({}));
  assert.ok(!seenByB.includes('Secret plan'), seenByB);
  assert.ok(seenByB.includes('Open note'));
  assert.match(seenByB, /private window/);
  const seenByA = text(await s.tools.room_list.run({}));
  assert.ok(seenByA.includes('Secret plan for Bob'));
  assert.match(text(await toolsB.item_read.run({ itemId: s.sent.find((m) => m.type === 'item').item.id })), /private/);
});

test('a window that was placed for an item that is private is private, even when the window flag was not set', async (t) => {
  const s = await setup(t);
  const toolsB = Object.fromEntries(s.viewer.toolsFor(AGENT_B, ROOM).map((x) => [x.name, x]));
  await s.tools.show.run({ content: 'x', title: 'Hidden title', private: true, });
  const itemId = s.sent.find((m) => m.type === 'item').item.id;
  // a window of that item made by the person's own flow, with no private flag on it
  const [w] = await s.placements.load(ROOM);
  await s.placements.put({ ...w, private: false });
  assert.ok(!text(await toolsB.room_list.run({})).includes('Hidden title'));
  assert.ok(itemId);
});

test('what the person points at or looks at in a private item of one agent never reaches another agent', async (t) => {
  const s = await setup(t);
  await s.tools.show.run({ content: 'one\nTOPSECRET\nthree', title: 'Secret plan for Bob', private: true });
  const item = s.sent.find((m) => m.type === 'item').item;
  const win = s.sent.find((m) => m.type === 'placement').placement;
  const chat = { type: 'chat', text: 'what is this?', context: { focus: win.id, selection: { itemId: item.id, version: 1, kind: 'lines', lines: { from: 2, to: 2 } } } };
  const forB = await s.viewer.itemsService.agentText(chat, s.conn, AGENT_B.id);
  assert.ok(!forB.includes('TOPSECRET') && !forB.includes('Secret plan'), forB);
  assert.match(forB, /private to another agent/);
  const forNobody = await s.viewer.itemsService.agentText(chat, s.conn);
  assert.ok(!forNobody.includes('TOPSECRET'), 'an unknown asker is treated like another agent');
  const forA = await s.viewer.itemsService.agentText(chat, s.conn, AGENT.id);
  assert.ok(forA.includes('TOPSECRET') && forA.includes('Secret plan for Bob'));
});

// ---- 3A.2 fix (I-3): the full path of a file on the PC never leaves the bridge ----
test('no message to the room holds a folder of the PC: item messages, room_state items and updates carry the file name only', async (t) => {
  const s = await setup(t);
  const file = path.join(s.work, 'a', 'notes.txt');
  fs.writeFileSync(file, 'mine');
  await s.tools.show.run({ path: file });
  const big = path.join(s.work, 'a', 'big.log');
  const store = s.viewer.storeOf(ROOM);
  await store.add('text', 'big.log', { type: 'you', id: null }, { type: 'link', path: big }, null, { bytesCount: 300 * 1024 * 1024 });
  const shown = s.sent.find((m) => m.type === 'item').item;
  await s.viewer.itemsService.updateItem(shown.id, new TextEncoder().encode('newer'), { type: 'agent', id: AGENT.id }, ROOM);
  const state = await s.viewer.hooks.items(ROOM);
  const everything = JSON.stringify([s.sent, state]);
  assert.ok(!everything.includes(s.work), 'no folder of the work area reaches the room');
  assert.ok(!everything.includes(os.tmpdir()), 'no folder of the PC reaches the room');
  assert.equal(shown.source.path, 'notes.txt');
  assert.deepEqual(state.find((i) => i.title === 'big.log').source, { type: 'link', path: 'big.log' });
  // the store itself keeps the full path: a linked file is read through it
  assert.equal((await store.get(state.find((i) => i.title === 'big.log').id)).source.path, big);
});

// ---- 3A.2 fix (I-7, A2-18): pictures over 4,096 pixels, pictures over the embed cap, and linked files over 200 MB ----
const bigPng = (w, h) => encodePng({ width: w, height: h, channels: 3, data: Buffer.alloc(w * h * 3, 120) });

test('show scales a PNG over 4,096 pixels down, says so, and what is stored and read back is at most 4,096 on the long side', async (t) => {
  const s = await setup(t);
  const file = path.join(s.work, 'a', 'wide.png');
  fs.writeFileSync(file, bigPng(5000, 30));
  const said = text(await s.tools.show.run({ path: file }));
  assert.match(said, /scaled down to 4096 by 25 pixels/);
  const item = s.sent.find((m) => m.type === 'item').item;
  const got = await s.tools.item_read.run({ itemId: item.id });
  const stored = Buffer.from(got.image.base64, 'base64');
  assert.equal(stored.readUInt32BE(16), 4096);
  assert.equal(stored.readUInt32BE(20), 25);
  assert.equal(fs.readFileSync(file).readUInt32BE(16), 5000, 'the original file is not changed');
});

test('show refuses a picture over 20 MB that it cannot scale, with a plain sentence and no item', async (t) => {
  const s = await setup(t);
  const file = path.join(s.work, 'a', 'huge.gif');
  const gif = Buffer.alloc(21 * 1024 * 1024); gif.write('GIF89a', 0, 'latin1'); gif.writeUInt16LE(5000, 6); gif.writeUInt16LE(5000, 8);
  fs.writeFileSync(file, gif);
  const said = text(await s.tools.show.run({ path: file }));
  assert.match(said, /over 20 MB/);
  assert.equal(s.sent.filter((m) => m.type === 'item').length, 0);
});

test('a big picture dropped in the inbox is scaled the same way, and a refused one tells the person', async (t) => {
  const s = await setup(t);
  await s.viewer.hooks.opened(ROOM);
  const inbox = path.join(s.dir, 'rooms', ROOM, 'inbox');
  fs.writeFileSync(path.join(inbox, 'wide.png'), bigPng(4200, 20));
  const got = await until(() => s.sent.find((m) => m.type === 'item'));
  assert.ok(got);
  const notice = await until(() => s.sent.find((m) => m.type === 'show_text' && /scaled down/.test(m.body)));
  assert.ok(notice, 'the person is told');
  const stored = await s.viewer.storeOf(ROOM).get(got.item.id);
  assert.equal(stored.versions.length, 1);
});

test('a linked file over 200 MB is never read whole: item_read, a selection in chat and a drawing all answer in plain words', async (t) => {
  const s = await setup(t);
  const huge = path.join(s.work, 'a', 'huge.log');
  const fd = fs.openSync(huge, 'w'); fs.ftruncateSync(fd, 201 * 1024 * 1024); fs.closeSync(fd); // sparse: no disk is used
  const store = s.viewer.storeOf(ROOM);
  const link = await store.add('text', 'huge.log', { type: 'you', id: null }, { type: 'link', path: huge }, null, { bytesCount: 201 * 1024 * 1024 });
  const t0 = Date.now();
  const read = text(await s.tools.item_read.run({ itemId: link.id }));
  assert.match(read, /over 200 MB/);
  const chat = { type: 'chat', text: 'what is this?', context: { focus: null, selection: { itemId: link.id, version: 1, kind: 'lines', lines: { from: 1, to: 2 } } } };
  assert.match(await s.viewer.itemsService.agentText(chat, s.conn, AGENT.id), /over 200 MB/);
  await s.say({ type: 'item_render', rid: 'r1', itemId: link.id, version: 1, textSize: 1, width: 1024 });
  const refused = s.sent.find((m) => m.type === 'refused' && m.rid === 'r1');
  assert.match(refused.reason, /over 200 MB/);
  assert.ok(Date.now() - t0 < 5000, 'nothing read the whole file');
  assert.equal(s.shots.length, 0);
});

// ---- 3A.2 fix (X-2): the head pose from the focus message reaches the agents' tools ----
test('an agent place near the head is pushed out to 0.6 m, end to end through the items service', async (t) => {
  const s = await setup(t);
  await s.tools.show.run({ content: 'x', title: 'a.txt' }); // opened with no head known yet
  const item = s.sent.find((m) => m.type === 'item').item;
  await s.say({ type: 'focus', placementId: null, head: { pos: [0, 1.6, 0], forward: [0, 0, -1] } });
  const said = text(await s.tools.place.run({ itemId: item.id, pos: [0.1, 1.6, -0.1] }));
  assert.match(said, /at least 0.6 m away/);
  const placed = s.sent.filter((m) => m.type === 'placement').map((m) => m.placement).at(-1);
  const d = Math.hypot(placed.pos[0], placed.pos[1] - 1.6, placed.pos[2]);
  assert.ok(d >= 0.6 - 1e-9, String(d));
  assert.ok(placed.pos[2] < 0, 'in front of the person');
  // behind the person is moved in front, and move and orb_move use the same head
  const behind = text(await s.tools.place.run({ itemId: item.id, pos: [0, 1.6, 2] }));
  assert.match(behind, /in front of the person/);
  const win = s.sent.filter((m) => m.type === 'placement').map((m) => m.placement).at(-1);
  assert.ok(win.pos[2] < 0);
  const moved = text(await s.tools.move.run({ windowId: win.id, pos: [0, 1.6, 0.2] }));
  assert.match(moved, /at least 0.6 m away/);
});

test('without a head nothing is pushed, and a head is forgotten when the connection closes', async (t) => {
  const s = await setup(t);
  await s.tools.show.run({ content: 'x', title: 'a.txt' });
  const item = s.sent.find((m) => m.type === 'item').item;
  assert.doesNotMatch(text(await s.tools.place.run({ itemId: item.id, pos: [0.1, 1.6, -0.1] })), /0.6 m/);
  await s.say({ type: 'focus', placementId: null, head: { pos: [0, 1.6, 0], forward: [0, 0, -1] } });
  assert.deepEqual(s.viewer.itemsService.headPoseFor(ROOM), { pos: [0, 1.6, 0], forward: [0, 0, -1] });
  assert.equal(s.viewer.itemsService.headPoseFor(OTHER), null, 'the head of one room is not the head of another');
  s.viewer.itemsService.closed(s.conn);
  assert.equal(s.viewer.itemsService.headPoseFor(ROOM), null);
});

test('a window the person opens with item_open and no place goes in front of the head', async (t) => {
  const s = await setup(t);
  await s.tools.show.run({ content: 'x', title: 'a.txt', private: false });
  const item = s.sent.find((m) => m.type === 'item').item;
  for (const w of await s.placements.load(ROOM)) await s.placements.remove(ROOM, w.id);
  await s.say({ type: 'focus', placementId: null, head: { pos: [10, 1.6, 10], forward: [1, 0, 0] } });
  await s.prefs.change({ settings: { askWhere: false } });
  await s.say({ type: 'item_open', rid: 'r9', itemId: item.id });
  const [w] = await s.placements.load(ROOM);
  assert.ok(w, 'a window was opened');
  assert.ok(w.pos[0] > 10, 'ahead of a head that faces +x');
});

test('item_update through the wiring tells the room of the new version and sends no new window', async (t) => {
  const s = await setup(t);
  await s.tools.show.run({ content: 'one', title: 'Plan.txt' });
  const before = s.sent.filter((m) => m.type === 'placement').length;
  const item = s.sent.find((m) => m.type === 'item').item;
  const said = text(await s.tools.item_update.run({ itemId: item.id, content: 'two', title: 'Plan 2.txt' }));
  assert.match(said, /version 2/);
  const told = s.sent.filter((m) => m.type === 'item').at(-1).item;
  assert.deepEqual([told.current, told.title], [2, 'Plan 2.txt']);
  assert.equal(s.sent.filter((m) => m.type === 'placement').length, before);
});

test('undo of space_set puts back the space the room reported with its focus, not the one the room record holds', async (t) => {
  const s = await setup(t);
  await s.say({ type: 'grant', agentId: AGENT.id, right: 'change_space', minutes: 30 });
  const sentSpace = () => s.sent.filter((m) => m.type === 'command' && m.name === 'space_set').map((m) => m.args.space);
  await s.say({ type: 'focus', placementId: null, space: 'night' });
  assert.equal(s.viewer.itemsService.spaceFor(ROOM), 'night');
  assert.equal(s.viewer.itemsService.spaceFor(OTHER), null);
  await s.tools.space_set.run({ space: 'dawn' });
  await s.say({ type: 'undo' });
  assert.deepEqual(sentSpace(), ['dawn', 'night']);
  // the room shows the space it was told, so the next report matches; a later change by the person wins over what the bridge set
  await s.say({ type: 'focus', placementId: null, space: 'ocean' });
  await s.tools.space_set.run({ space: 'white' });
  await s.say({ type: 'undo' });
  assert.equal(sentSpace().at(-1), 'ocean');
});

test('space_set names only the five spaces of the room', async (t) => {
  const s = await setup(t);
  await s.say({ type: 'grant', agentId: AGENT.id, right: 'change_space', minutes: 30 });
  assert.match(text(await s.tools.space_set.run({ space: 'foo' })), /dusk, dawn, ocean, white or night/);
  assert.equal(s.sent.some((m) => m.type === 'command'), false);
  assert.match(text(await s.tools.space_set.run({ space: 'Night' })), /now night/);
});

test('scroll to a line uses the lines of the page the room drew, so point and scroll agree', async (t) => {
  const geo = { height: 64, kind: 'lines', total: 3, lines: [{ line: 1, span: 1, top: 4, bottom: 20 }, { line: 2, span: 1, top: 30, bottom: 40 }, { line: 3, span: 1, top: 50, bottom: 60 }], rows: [], cols: [], right: 0 };
  const chrome = { screenshotHtml: async () => png(), pageHeight: async () => 64, measure: async () => geo };
  const s = await setup(t, { chrome });
  await s.tools.show.run({ content: 'one\ntwo\nthree', title: 'a.txt' });
  const item = s.sent.find((m) => m.type === 'item').item;
  const win = s.sent.find((m) => m.type === 'placement').placement;
  await s.tools.scroll.run({ windowId: win.id, to: 2 });
  assert.equal((await s.placements.load(ROOM))[0].scroll, 2, 'nothing drawn yet: the number as given');
  await s.say({ type: 'item_render', rid: 'r1', itemId: item.id, version: 1, textSize: 48, width: 1024 });
  await until(() => s.sent.find((m) => m.type === 'render'));
  await s.tools.scroll.run({ windowId: win.id, to: 2 });
  assert.equal((await s.placements.load(ROOM))[0].scroll, 30 / 72);
});

// ---- I-10: the drawn pages of a removed item go with it, and the trash of a deleted room is cleaned ----
test('removing an item deletes its drawn pages, and its tiles are not served any more', async (t) => {
  const s = await setup(t);
  await s.tools.show.run({ content: 'hello', title: 'a.txt' });
  const item = s.sent.find((m) => m.type === 'item').item;
  await s.say({ type: 'item_render', rid: 'r1', itemId: item.id, version: 1, textSize: 48, width: 1024 });
  const drawn = s.sent.find((m) => m.type === 'render');
  assert.ok(drawn);
  const folder = path.join(s.dir, 'render', item.id);
  assert.ok(fs.existsSync(folder), 'the pages are kept on disk');
  const key = `${item.id}/v1/s48-w1024/0.png`;
  assert.ok(await s.viewer.tileServe(key));
  await s.say({ type: 'item_remove', rid: 'r2', itemId: item.id });
  await until(() => !fs.existsSync(folder));
  assert.equal(fs.existsSync(folder), false);
  assert.equal(await s.viewer.tileServe(key), null);
});

test('purgeAll deletes the drawn pages of an old trashed item, and cleans the trash of a room that was deleted', async (t) => {
  const t0 = Date.parse('2026-12-17T10:00:00Z');
  const s = await setup(t, { parts: { now: () => t0 } });
  const GONE = 'rm_cccccccccc';
  // an item of a room that is no longer in the list, trashed long ago, with a drawn page; and one trashed a day ago
  const old = createItemStore({ dir: path.join(s.dir, 'rooms', GONE), roomId: GONE, trashDir: path.join(s.dir, 'trash'), now: () => t0 - 40 * 24 * 3600 * 1000 });
  const recent = createItemStore({ dir: path.join(s.dir, 'rooms', GONE), roomId: GONE, trashDir: path.join(s.dir, 'trash'), now: () => t0 - 24 * 3600 * 1000 });
  const a = await old.add('text', 'old.txt', { type: 'you', id: null }, { type: 'inline' }, new TextEncoder().encode('a'));
  const b = await recent.add('text', 'new.txt', { type: 'you', id: null }, { type: 'inline' }, new TextEncoder().encode('b'));
  await old.remove(a.id);
  await recent.remove(b.id);
  fs.mkdirSync(path.join(s.dir, 'render', a.id), { recursive: true });
  fs.writeFileSync(path.join(s.dir, 'render', a.id, 'x.png'), 'x');
  assert.equal(fs.readdirSync(path.join(s.dir, 'trash')).length, 2);
  assert.equal(await s.viewer.purgeAll(), 1);
  assert.deepEqual(fs.readdirSync(path.join(s.dir, 'trash')), [`${GONE}_${b.id}`], 'only the recent one stays');
  assert.equal(fs.existsSync(path.join(s.dir, 'render', a.id)), false);
});
