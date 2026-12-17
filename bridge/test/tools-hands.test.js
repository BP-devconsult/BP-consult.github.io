// Hands off and hands on (A2-16): every room tool answers the same plain sentence while it is on; show only adds to the shelf.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openPreferences } from '../store/preferences.js';
import { createHands, HANDS_OFF } from '../tools/hands.js';
import { createGuard } from '../tools/guard.js';
import { createPlacements } from '../rooms/placements.js';
import { createActionsLog } from '../tools/actions-log.js';
import { createRoomActionTools } from '../tools/room-actions.js';
import { createCloseTool } from '../tools/window-close.js';
import { createShowTool } from '../tools/show.js';
import { createItemStore } from '../items/store.js';
import { readJsonl } from '../store/jsonl-file.js';

const ROOM = 'rm_aaaaaaaaaa';
const AGENT = 'ag_aaaaaaaaaa';
const win = (id) => ({ id, roomId: ROOM, what: { type: 'item', id: 'it_aaaaaaaaaa' }, pos: [0, 1.5, -2], rot: [0, 0, 0, 1], size: [0.8, 0.6],
  scroll: 0, textSize: 1, state: 'open', pinned: false, private: false, owner: { type: 'agent', id: AGENT }, openedAt: '2026-12-16T02:00:00.000Z' });

async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-hands-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const prefs = await openPreferences({ dir });
  const hands = createHands({ prefs });
  const roomDir = (id) => path.join(dir, 'rooms', id);
  const placements = createPlacements({ roomDir, dataDir: dir, autosave: { save() {}, drop: async () => {} } });
  const guard = createGuard({ prefs, requests: { open: async () => { throw new Error('no card'); } }, windowsOf: (r) => placements.load(r), roomId: ROOM, sessionOf: () => null });
  const state = { space: 'plain', orb: [0, 1.5, -1], pointed: 0 };
  const room = { getSpace: () => state.space, setSpace: (_r, s) => { state.space = s; }, getOrb: () => state.orb, setOrb: (_a, p) => { state.orb = p; }, point: () => { state.pointed += 1; } };
  const actions = createActionsLog({ roomDir });
  const tools = [...createRoomActionTools({ roomId: ROOM, agentId: AGENT, placements, room, actions, guard }), createCloseTool({ roomId: ROOM, agentId: AGENT, placements, actions, guard })];
  const items = createItemStore({ dir: roomDir(ROOM), roomId: ROOM });
  const opened = [];
  const show = createShowTool({ agentId: AGENT, items, folders: { check: () => ({ ok: false, reason: 'no' }) }, reader: {},
    openWindow: async ({ item }) => { opened.push(item.id); return { id: 'pl_aaaaaaaaaa' }; }, handsOff: hands.isOff, beforeOpen: ({ agentId, itemId }) => guard('place', itemId, agentId) });
  return { dir, prefs, hands, placements, tools, show, items, state, opened, actions: () => readJsonl(path.join(roomDir(ROOM), 'actions.jsonl')).then((r) => r.entries) };
}

const INPUTS = {
  place: { itemId: 'it_bbbbbbbbbb' }, move: { windowId: 'pl_aaaaaaaaaa', pos: [1, 1.5, -2] }, resize: { windowId: 'pl_aaaaaaaaaa', size: [1, 1] },
  minimize: { windowId: 'pl_aaaaaaaaaa' }, restore: { windowId: 'pl_aaaaaaaaaa' }, scroll: { windowId: 'pl_aaaaaaaaaa', to: 4 },
  point: { windowId: 'pl_aaaaaaaaaa', at: 2 }, orb_move: { pos: [1, 1.5, -1] }, space_set: { space: 'night' }, close: { windowId: 'pl_aaaaaaaaaa' },
};

test('the words are plain and fixed', () => {
  assert.equal(HANDS_OFF, 'Hands off is on. Wait for hands on.');
});

test('hands off is kept in the preferences and survives a restart', async (t) => {
  const s = await setup(t);
  assert.equal(s.hands.isOff(), false);
  assert.equal(await s.hands.set(true), true);
  assert.equal(s.hands.isOff(), true);
  assert.equal(createHands({ prefs: await openPreferences({ dir: s.dir }) }).isOff(), true);
  assert.equal(await s.hands.set(false), false);
  assert.equal(s.hands.isOff(), false);
});

test('while hands off is on, every room tool refuses and changes nothing', async (t) => {
  const s = await setup(t);
  await s.placements.put(win('pl_aaaaaaaaaa'));
  await s.hands.set(true);
  assert.deepEqual(s.tools.map((x) => x.name).sort(), Object.keys(INPUTS).sort());
  for (const tool of s.tools) assert.equal(await tool.run(INPUTS[tool.name]), HANDS_OFF, tool.name);
  assert.deepEqual(await s.placements.load(ROOM), [win('pl_aaaaaaaaaa')]);
  assert.deepEqual(s.state, { space: 'plain', orb: [0, 1.5, -1], pointed: 0 });
  assert.deepEqual(await s.actions(), []);
  await s.hands.set(false);
  assert.match(await s.tools.find((x) => x.name === 'move').run(INPUTS.move), /moved/);
});

test('show adds to the shelf and opens no window while hands off is on; agents can still talk', async (t) => {
  const s = await setup(t);
  await s.hands.set(true);
  const said = await s.show.run({ content: '# Notes', title: 'Notes.md' });
  assert.match(said, /on the shelf/);
  assert.match(said, /Hands off is on/);
  assert.equal(s.opened.length, 0);
  assert.equal((await s.items.list()).length, 1);
  assert.equal((await s.placements.load(ROOM)).length, 0);
  await s.hands.set(false);
  assert.match(await s.show.run({ content: 'more', title: 'More.txt' }), /Window id/);
  assert.equal(s.opened.length, 1);
});
