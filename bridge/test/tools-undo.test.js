// Undo (A2-15): the newest action that is not undone, by an agent, last 50, newest first. It never touches files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPlacements } from '../rooms/placements.js';
import { createActionsLog } from '../tools/actions-log.js';
import { createRoomActionTools } from '../tools/room-actions.js';
import { createCloseTool } from '../tools/window-close.js';
import { createUndo, UNDO_LIMIT } from '../tools/undo.js';
import { readJsonl } from '../store/jsonl-file.js';

const ROOM = 'rm_aaaaaaaaaa';
const A = 'ag_aaaaaaaaaa';
const B = 'ag_bbbbbbbbbb';
const win = (id, over = {}) => ({ id, roomId: ROOM, what: { type: 'item', id: 'it_aaaaaaaaaa' }, pos: [0, 1.5, -2], rot: [0, 0, 0, 1], size: [0.8, 0.6],
  scroll: 0, textSize: 1, state: 'open', pinned: false, private: false, owner: { type: 'you', id: null }, openedAt: '2026-12-16T02:00:00.000Z', ...over });

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-undo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const roomDir = (id) => path.join(dir, 'rooms', id);
  const placements = createPlacements({ roomDir, dataDir: dir, autosave: { save() {}, drop: async () => {} } });
  const state = { space: 'plain', orb: [0, 1.5, -1], pointed: 0 };
  const room = { getSpace: () => state.space, setSpace: (_r, s) => { state.space = s; }, getOrb: () => state.orb, setOrb: (_a, p) => { state.orb = p; }, point: () => { state.pointed += 1; } };
  let tick = 0;
  const actions = createActionsLog({ roomDir, now: () => Date.parse('2026-12-17T10:00:00Z') + (tick += 1000) });
  const announced = [];
  const make = (agentId) => {
    const tools = createRoomActionTools({ roomId: ROOM, agentId, placements, room, actions });
    const close = createCloseTool({ roomId: ROOM, agentId, placements, actions });
    return (name) => (name === 'close' ? close : tools.find((x) => x.name === name));
  };
  const undo = createUndo({ roomId: ROOM, actions, placements, room, announce: (c) => announced.push(c) });
  const lines = async () => (await readJsonl(path.join(roomDir(ROOM), 'actions.jsonl'))).entries;
  return { dir, placements, state, tool: make(A), toolOf: make, undo, lines, announced };
}

test('a move and a close, then undo twice restores both', async (t) => {
  const s = setup(t);
  await s.placements.put(win('pl_aaaaaaaaaa'));
  await s.placements.put(win('pl_bbbbbbbbbb', { owner: { type: 'agent', id: A } }));
  await s.tool('move').run({ windowId: 'pl_aaaaaaaaaa', pos: [1, 1.5, -2] });
  await s.tool('close').run({ windowId: 'pl_bbbbbbbbbb' });
  assert.equal((await s.placements.load(ROOM)).length, 1);
  const first = await s.undo.undo();
  assert.equal(first.ok, true);
  assert.equal(first.action.tool, 'close');
  assert.equal((await s.placements.load(ROOM)).length, 2);
  const second = await s.undo.undo();
  assert.equal(second.action.tool, 'move');
  const list = await s.placements.load(ROOM);
  assert.deepEqual(list.find((w) => w.id === 'pl_aaaaaaaaaa').pos, [0, 1.5, -2]);
  assert.deepEqual(list.find((w) => w.id === 'pl_bbbbbbbbbb'), win('pl_bbbbbbbbbb', { owner: { type: 'agent', id: A } }));
  const third = await s.undo.undo();
  assert.equal(third.ok, false);
  assert.match(third.reason, /nothing/i);
});

test('undo marks an action undone by a newer line with the same id', async (t) => {
  const s = setup(t);
  await s.placements.put(win('pl_aaaaaaaaaa'));
  await s.tool('resize').run({ windowId: 'pl_aaaaaaaaaa', size: [1, 1] });
  const [one] = await s.lines();
  await s.undo.undo();
  const all = await s.lines();
  assert.equal(all.length, 2);
  assert.equal(all[1].id, one.id);
  assert.equal(all[1].undone, true);
  assert.equal(all[0].undone, false);
  assert.deepEqual((await s.placements.load(ROOM))[0].size, [0.8, 0.6]);
});

test('undo of place closes the window; minimize, restore and scroll go back', async (t) => {
  const s = setup(t);
  await s.tool('place').run({ itemId: 'it_cccccccccc' });
  const [placed] = await s.placements.load(ROOM);
  await s.tool('scroll').run({ windowId: placed.id, to: 40 });
  await s.tool('minimize').run({ windowId: placed.id });
  assert.equal((await s.undo.undo()).action.tool, 'minimize');
  assert.equal((await s.placements.load(ROOM))[0].state, 'open');
  assert.equal((await s.undo.undo()).action.tool, 'scroll');
  assert.equal((await s.placements.load(ROOM))[0].scroll, 0);
  assert.equal((await s.undo.undo()).action.tool, 'place');
  assert.deepEqual(await s.placements.load(ROOM), []);
  assert.deepEqual(s.announced.map((c) => Object.keys(c)[0]), ['placement', 'placement', 'placementId']);
});

test('point and an orb move with no before are no-ops, marked undone and skipped; a real orb move goes back', async (t) => {
  const s = setup(t);
  await s.placements.put(win('pl_aaaaaaaaaa'));
  await s.tool('move').run({ windowId: 'pl_aaaaaaaaaa', pos: [1, 1.5, -2] });
  await s.tool('point').run({ windowId: 'pl_aaaaaaaaaa', at: 3 });
  const reply = await s.undo.undo();
  assert.equal(reply.action.tool, 'move');
  assert.equal(reply.skipped, 1);
  const lines = await s.lines();
  assert.equal(lines.filter((l) => l.undone).length, 2);
  s.state.orb = null; // an orb that had no place before
  await s.tool('orb_move').run({ pos: [1, 1.5, -1] });
  assert.equal((await s.undo.undo()).ok, false);
  s.state.orb = [0, 1.5, -1];
  await s.tool('orb_move').run({ pos: [1, 1.5, -1] });
  assert.equal((await s.undo.undo()).action.tool, 'orb_move');
  assert.deepEqual(s.state.orb, [0, 1.5, -1]);
});

test('space_set goes back', async (t) => {
  const s = setup(t);
  await s.tool('space_set').run({ space: 'night' });
  assert.equal((await s.undo.undo()).action.tool, 'space_set');
  assert.equal(s.state.space, 'plain');
});

test('undo takes the newest action of the agent asked for, or of any agent', async (t) => {
  const s = setup(t);
  await s.placements.put(win('pl_aaaaaaaaaa'));
  await s.placements.put(win('pl_bbbbbbbbbb'));
  await s.tool('move').run({ windowId: 'pl_aaaaaaaaaa', pos: [1, 1.5, -2] });
  await s.toolOf(B)('move').run({ windowId: 'pl_bbbbbbbbbb', pos: [2, 1.5, -2] });
  const r = await s.undo.undo({ agentId: A });
  assert.equal(r.action.target, 'pl_aaaaaaaaaa');
  assert.deepEqual((await s.placements.load(ROOM)).find((w) => w.id === 'pl_bbbbbbbbbb').pos, [2, 1.5, -2]);
  assert.equal((await s.undo.undo()).action.by.id, B);
});

test('only the last 50 actions can be undone, newest first', async (t) => {
  const s = setup(t);
  assert.equal(UNDO_LIMIT, 50);
  await s.placements.put(win('pl_aaaaaaaaaa'));
  for (let i = 1; i <= 52; i += 1) await s.tool('move').run({ windowId: 'pl_aaaaaaaaaa', pos: [i, 1.5, -2] });
  let n = 0;
  for (;;) {
    const r = await s.undo.undo();
    if (!r.ok) break;
    n += 1;
    if (n === 1) assert.deepEqual((await s.placements.load(ROOM))[0].pos, [51, 1.5, -2]);
  }
  assert.equal(n, 50);
  assert.deepEqual((await s.placements.load(ROOM))[0].pos, [2, 1.5, -2]);
});

test('undo of a window that is gone is skipped, and undo never touches files', async (t) => {
  const s = setup(t);
  await s.placements.put(win('pl_aaaaaaaaaa'));
  await s.tool('move').run({ windowId: 'pl_aaaaaaaaaa', pos: [1, 1.5, -2] });
  await s.placements.remove(ROOM, 'pl_aaaaaaaaaa');
  const r = await s.undo.undo();
  assert.equal(r.ok, false);
  assert.equal((await s.lines())[1].undone, true);
  const src = fs.readFileSync(new URL('../tools/undo.js', import.meta.url), 'utf8');
  assert.ok(!/node:fs|writeFile|unlink|rm\(/.test(src));
});

test('break-it: undoing every action of an agent leaves the files of the person and the item files as they were', async (t) => {
  const s = setup(t);
  const work = path.join(s.dir, 'work');
  const versionDir = path.join(s.dir, 'rooms', ROOM, 'items', 'it_aaaaaaaaaa', 'v1');
  fs.mkdirSync(work, { recursive: true });
  fs.mkdirSync(versionDir, { recursive: true });
  fs.writeFileSync(path.join(work, 'notes.txt'), 'edited by the agent, after the window opened');
  fs.writeFileSync(path.join(versionDir, 'notes.txt'), 'version one');
  const before = [path.join(work, 'notes.txt'), path.join(versionDir, 'notes.txt')].map((f) => [fs.readFileSync(f, 'utf8'), fs.statSync(f).mtimeMs]);
  await s.placements.put(win('pl_aaaaaaaaaa'));
  await s.placements.put(win('pl_bbbbbbbbbb'));
  await s.tool('move').run({ windowId: 'pl_aaaaaaaaaa', pos: [1, 1.5, -2] });
  await s.tool('minimize').run({ windowId: 'pl_aaaaaaaaaa' });
  await s.tool('scroll').run({ windowId: 'pl_aaaaaaaaaa', to: 4 });
  await s.tool('close').run({ windowId: 'pl_bbbbbbbbbb' });
  for (let i = 0; i < 4; i += 1) assert.equal((await s.undo.undo()).ok, true);
  assert.equal((await s.undo.undo()).ok, false);
  const after = [path.join(work, 'notes.txt'), path.join(versionDir, 'notes.txt')].map((f) => [fs.readFileSync(f, 'utf8'), fs.statSync(f).mtimeMs]);
  assert.deepEqual(after, before);
  assert.equal((await s.placements.load(ROOM)).length, 2);
});

// ---- 3A.2 fix (I-4): undo puts back only what the agent's action set, and only while it is still that ----
test('the person moves a window after an agent minimized it: undo restores the state and keeps the person\'s move, and says so', async (t) => {
  const s = setup(t);
  await s.placements.put(win('pl_aaaaaaaaaa'));
  await s.tool('minimize').run({ windowId: 'pl_aaaaaaaaaa' });
  const [w] = await s.placements.load(ROOM);
  await s.placements.put({ ...w, pos: [2, 1.2, -1] }); // the person drags it by hand
  const out = await s.undo.undo();
  assert.equal(out.ok, true);
  const [after] = await s.placements.load(ROOM);
  assert.equal(after.state, 'open', 'what the agent changed is put back');
  assert.deepEqual(after.pos, [2, 1.2, -1], 'the person\'s own move stays');
});

test('the person moved the very field the agent moved: nothing is put back and the answer says the move was kept', async (t) => {
  const s = setup(t);
  await s.placements.put(win('pl_aaaaaaaaaa'));
  await s.tool('move').run({ windowId: 'pl_aaaaaaaaaa', pos: [1, 1.5, -2] });
  const [w] = await s.placements.load(ROOM);
  await s.placements.put({ ...w, pos: [3, 1.5, -2] });
  const out = await s.undo.undo();
  assert.deepEqual((await s.placements.load(ROOM))[0].pos, [3, 1.5, -2]);
  assert.match(out.text, /your own move was kept/);
  assert.equal(out.ok, true);
  assert.equal((await s.undo.undo()).ok, false, 'that action is used up');
});

test('a scroll or resize by the person after an agent move is not undone either; an untouched window goes back fully', async (t) => {
  const s = setup(t);
  await s.placements.put(win('pl_aaaaaaaaaa'));
  await s.tool('move').run({ windowId: 'pl_aaaaaaaaaa', pos: [1, 1.5, -2] });
  const [w] = await s.placements.load(ROOM);
  await s.placements.put({ ...w, scroll: 77, size: [1.2, 0.9] });
  const out = await s.undo.undo();
  const [after] = await s.placements.load(ROOM);
  assert.deepEqual([after.pos, after.scroll, after.size], [[0, 1.5, -2], 77, [1.2, 0.9]]);
  assert.doesNotMatch(out.text, /kept/, 'everything the agent changed was put back, so nothing to say');
});
