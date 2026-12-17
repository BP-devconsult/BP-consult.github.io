// room_list: every window of the room as it is right now, built on each call from the live placements.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPlacements } from '../rooms/placements.js';
import { createRoomList } from '../tools/room-list.js';

const A = 'rm_aaaaaaaaaa';
const win = (id, over = {}) => ({ id, roomId: A, what: { type: 'item', id: null }, pos: [0, 1.5, -1], rot: [0, 0, 0, 1], size: [0.8, 0.6],
  scroll: 0, textSize: 1, state: 'open', pinned: false, private: false, owner: { type: 'you', id: null }, openedAt: '2026-12-16T02:00:00.000Z', ...over });

function setup() {
  const autosave = { save() {}, drop: async () => {} };
  const placements = createPlacements({ roomDir: (id) => `/nowhere/${id}`, dataDir: '/nowhere', autosave });
  const itemList = new Map([['it_aaaaaaaaaa', { id: 'it_aaaaaaaaaa', title: 'Plan', kind: 'markdown', private: false }]]);
  const items = { get: async (id) => itemList.get(id) ?? null };
  let at = 1000;
  const list = createRoomList({ roomId: A, placements, items, now: () => at });
  return { placements, list, tick: (ms) => { at += ms; } };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('every window is listed with id, title, type, kind, place, turn, size, state, owner and pinned', async () => {
  const s = setup();
  await s.placements.put(win('pl_aaaaaaaaaa', { what: { type: 'item', id: 'it_aaaaaaaaaa' }, pinned: true, owner: { type: 'agent', id: 'ag_aaaaaaaaaa' } }));
  await s.placements.put(win('pl_bbbbbbbbbb', { what: { type: 'chat', id: null }, state: 'minimized' }));
  const rows = await s.list.list();
  assert.deepEqual(rows[0], { id: 'pl_aaaaaaaaaa', title: 'Plan', type: 'item', kind: 'markdown', place: [0, 1.5, -1], rot: [0, 0, 0, 1], size: [0.8, 0.6],
    state: 'open', owner: { type: 'agent', id: 'ag_aaaaaaaaaa' }, pinned: true, private: false });
  assert.equal(rows[1].title, 'Chat');
  assert.equal(rows[1].kind, undefined);
  assert.equal(rows[1].state, 'minimized');
});

test('a window moved a moment ago shows its new place half a second later', async () => {
  const s = setup();
  await s.placements.put(win('pl_aaaaaaaaaa'));
  assert.deepEqual((await s.list.list())[0].place, [0, 1.5, -1]);
  await s.placements.put(win('pl_aaaaaaaaaa', { pos: [1, 1.5, -2] }));
  await wait(500);
  assert.deepEqual((await s.list.list())[0].place, [1, 1.5, -2]);
});

test('an item that is gone or private to someone else still lists the window, with a plain title', async () => {
  const s = setup();
  await s.placements.put(win('pl_aaaaaaaaaa', { what: { type: 'item', id: 'it_zzzzzzzzzz' } }));
  assert.equal((await s.list.list())[0].title, 'Item');
});

test('a list is a copy: changing it does not change the room', async () => {
  const s = setup();
  await s.placements.put(win('pl_aaaaaaaaaa'));
  (await s.list.list())[0].place[0] = 99;
  assert.equal((await s.list.list())[0].place[0], 0);
});
