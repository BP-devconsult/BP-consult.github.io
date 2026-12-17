// The room action tools: one test for each; each adds one line to the action log; positions follow rule X-2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPlacements } from '../rooms/placements.js';
import { createActionsLog } from '../tools/actions-log.js';
import { createRoomActionTools, comfortable } from '../tools/room-actions.js';
import { readJsonl } from '../store/jsonl-file.js';

const ROOM = 'rm_aaaaaaaaaa';
const AGENT = 'ag_aaaaaaaaaa';
const win = (id, over = {}) => ({ id, roomId: ROOM, what: { type: 'item', id: 'it_aaaaaaaaaa' }, pos: [0, 1.5, -2], rot: [0, 0, 0, 1], size: [0.8, 0.6],
  scroll: 0, textSize: 1, state: 'open', pinned: false, private: false, owner: { type: 'you', id: null }, openedAt: '2026-12-16T02:00:00.000Z', ...over });

function setup(t, over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-actions-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const roomDir = (id) => path.join(dir, 'rooms', id);
  const placements = createPlacements({ roomDir, dataDir: dir, autosave: { save() {}, drop: async () => {} } });
  const state = { space: 'plain', orb: [0, 1.5, -1], pointed: [] };
  const room = {
    getSpace: () => state.space, setSpace: (_r, s) => { state.space = s; },
    getOrb: () => state.orb, setOrb: (_a, p) => { state.orb = p; },
    point: (o) => { state.pointed.push(o); },
  };
  const actions = createActionsLog({ roomDir });
  const head = { pos: [0, 1.6, 0], forward: [0, 0, -1] };
  const tools = createRoomActionTools({ roomId: ROOM, agentId: AGENT, placements, room, actions, headPose: () => head, ...over });
  const tool = (name) => tools.find((x) => x.name === name);
  const lines = async () => (await readJsonl(path.join(roomDir(ROOM), 'actions.jsonl'))).entries;
  return { placements, state, tool, lines, head };
}

test('place opens an item in front of the person and records one action', async (t) => {
  const s = setup(t);
  const answer = await s.tool('place').run({ itemId: 'it_bbbbbbbbbb' });
  const [w] = await s.placements.load(ROOM);
  assert.deepEqual(w.what, { type: 'item', id: 'it_bbbbbbbbbb' });
  assert.deepEqual(w.owner, { type: 'agent', id: AGENT });
  assert.ok(answer.includes(w.id));
  assert.ok(Math.hypot(w.pos[0], w.pos[2]) >= 0.6 && w.pos[2] < 0);
  const lines = await s.lines();
  assert.equal(lines.length, 1);
  assert.equal(lines[0].tool, 'place');
  assert.equal(lines[0].target, w.id);
  assert.equal(lines[0].before, null);
  assert.equal(lines[0].undone, false);
  assert.match(lines[0].id, /^ac_[a-z0-9]{10}$/);
  assert.equal(lines[0].roomId, ROOM);
  assert.deepEqual(lines[0].by, { type: 'agent', id: AGENT });
});

test('move changes the place and logs before and after', async (t) => {
  const s = setup(t);
  await s.placements.put(win('pl_aaaaaaaaaa'));
  await s.tool('move').run({ windowId: 'pl_aaaaaaaaaa', pos: [1, 1.5, -2] });
  assert.deepEqual((await s.placements.load(ROOM))[0].pos, [1, 1.5, -2]);
  const [line] = await s.lines();
  assert.deepEqual(line.before.pos, [0, 1.5, -2]);
  assert.deepEqual(line.after.pos, [1, 1.5, -2]);
  assert.equal(line.tool, 'move');
});

test('move into the head is pushed out to 0.6 m in front along the line; behind the person goes in front', async (t) => {
  const s = setup(t);
  await s.placements.put(win('pl_aaaaaaaaaa'));
  await s.tool('move').run({ windowId: 'pl_aaaaaaaaaa', pos: [0, 1.6, -0.2] });
  let [w] = await s.placements.load(ROOM);
  assert.ok(Math.abs(Math.hypot(w.pos[0], w.pos[1] - 1.6, w.pos[2]) - 0.6) < 1e-3, JSON.stringify(w.pos));
  assert.ok(w.pos[2] < 0);
  await s.tool('move').run({ windowId: 'pl_aaaaaaaaaa', pos: [0.5, 1.6, 2] });
  [w] = await s.placements.load(ROOM);
  assert.ok(w.pos[2] < 0, 'still behind the person');
  assert.ok(Math.hypot(w.pos[0], w.pos[2]) >= 0.6);
});

test('comfortable: sample head poses', () => {
  const head = { pos: [1, 1.6, 1], forward: [1, 0, 0] };
  assert.equal(comfortable([3, 1.5, 1], head).moved, false);
  const near = comfortable([1.2, 1.6, 1.2], head);
  assert.ok(near.moved && Math.hypot(near.pos[0] - 1, near.pos[2] - 1) >= 0.6 - 1e-6 && near.pos[0] >= 1);
  const behind = comfortable([-1, 1.5, 1], head);
  assert.ok(behind.moved && behind.pos[0] > 1);
  assert.deepEqual(comfortable([0, 0, 0], null), { pos: [0, 0, 0], moved: false });
});

test('resize, minimize, restore and scroll change the window and log one line each', async (t) => {
  const s = setup(t);
  await s.placements.put(win('pl_aaaaaaaaaa'));
  await s.tool('resize').run({ windowId: 'pl_aaaaaaaaaa', size: [1.2, 0.9] });
  assert.deepEqual((await s.placements.load(ROOM))[0].size, [1.2, 0.9]);
  assert.equal((await s.lines()).length, 1);
  await s.tool('minimize').run({ windowId: 'pl_aaaaaaaaaa' });
  assert.equal((await s.placements.load(ROOM))[0].state, 'minimized');
  assert.equal((await s.lines()).length, 2);
  await s.tool('restore').run({ windowId: 'pl_aaaaaaaaaa' });
  assert.equal((await s.placements.load(ROOM))[0].state, 'open');
  assert.equal((await s.lines()).length, 3);
  await s.tool('scroll').run({ windowId: 'pl_aaaaaaaaaa', to: 40 });
  assert.equal((await s.placements.load(ROOM))[0].scroll, 40);
  await s.tool('scroll').run({ windowId: 'pl_aaaaaaaaaa', to: 'top' });
  assert.equal((await s.placements.load(ROOM))[0].scroll, 0);
  const lines = await s.lines();
  assert.deepEqual(lines.map((l) => l.tool), ['resize', 'minimize', 'restore', 'scroll', 'scroll']);
  assert.equal(lines[1].before.state, 'open');
  assert.equal(lines[1].after.state, 'minimized');
});

test('point shows a pointer through the room part and logs one line', async (t) => {
  const s = setup(t);
  await s.placements.put(win('pl_aaaaaaaaaa'));
  await s.tool('point').run({ windowId: 'pl_aaaaaaaaaa', at: 12, seconds: 4 });
  assert.equal(s.state.pointed.length, 1);
  assert.equal(s.state.pointed[0].seconds, 4);
  const lines = await s.lines();
  assert.equal(lines.length, 1);
  assert.equal(lines[0].tool, 'point');
});

test('orb_move moves the agent\'s own orb (kept off the head) and logs before and after', async (t) => {
  const s = setup(t);
  await s.tool('orb_move').run({ pos: [0, 1.6, -0.1] });
  assert.ok(Math.hypot(s.state.orb[0], s.state.orb[1] - 1.6, s.state.orb[2]) >= 0.6 - 1e-3);
  const [line] = await s.lines();
  assert.deepEqual(line.before.pos, [0, 1.5, -1]);
  assert.deepEqual(line.after.pos, s.state.orb);
});

test('space_set changes the space and logs before and after', async (t) => {
  const s = setup(t);
  await s.tool('space_set').run({ space: 'dawn' });
  assert.equal(s.state.space, 'dawn');
  const [line] = await s.lines();
  assert.deepEqual([line.before, line.after], [{ space: 'plain' }, { space: 'dawn' }]);
});

test('a refusal from guard is a plain answer: nothing changes and nothing is logged', async (t) => {
  const seen = [];
  const s = setup(t, { guard: (tool, target, agent) => { seen.push([tool, target, agent]); return { ok: false, reason: 'Hands off is on.' }; } });
  await s.placements.put(win('pl_aaaaaaaaaa'));
  assert.equal(await s.tool('move').run({ windowId: 'pl_aaaaaaaaaa', pos: [5, 1.5, -2] }), 'Hands off is on.');
  assert.equal(await s.tool('space_set').run({ space: 'night' }), 'Hands off is on.');
  assert.deepEqual((await s.placements.load(ROOM))[0].pos, [0, 1.5, -2]);
  assert.equal(s.state.space, 'plain');
  assert.equal((await s.lines()).length, 0);
  assert.deepEqual(seen[0], ['move', 'pl_aaaaaaaaaa', AGENT]);
});

test('bad input and a missing window are plain answers and log nothing', async (t) => {
  const s = setup(t);
  assert.match(await s.tool('move').run({ windowId: 'pl_zzzzzzzzzz', pos: [0, 1, -1] }), /no such window/);
  assert.match(await s.tool('move').run({ windowId: 'pl_zzzzzzzzzz', pos: [0, 1] }), /three numbers/);
  assert.match(await s.tool('resize').run({ windowId: 'x', size: [0, 1] }), /two numbers/);
  assert.match(await s.tool('place').run({ itemId: 'nope' }), /item id/);
  assert.match(await s.tool('space_set').run({}), /Name the space/);
  assert.equal((await s.lines()).length, 0);
});

// ---- 3A.2 fixes (M-1, M-2, I-9 in part): place needs an item, point takes only what the room can draw ----
test('place of an item that is not on the shelf is refused, and no window is made', async (t) => {
  const s = setup(t, { items: { get: async (id) => (id === 'it_aaaaaaaaaa' ? { id, private: false } : null) } });
  const refused = await s.tool('place').run({ itemId: 'it_zzzzzzzzzz' });
  assert.match(refused, /not on the shelf/);
  assert.equal((await s.placements.load(ROOM)).length, 0);
  assert.equal((await s.lines()).length, 0);
  assert.match(await s.tool('place').run({ itemId: 'it_aaaaaaaaaa' }), /The window is open/);
  assert.equal((await s.placements.load(ROOM)).length, 1);
});

test('point takes a line number or a spot, says plainly that a table cell cannot be pointed at yet, and refuses anything else', async (t) => {
  const s = setup(t);
  await s.placements.put(win('pl_aaaaaaaaaa'));
  const cell = await s.tool('point').run({ windowId: 'pl_aaaaaaaaaa', at: { row: 2, col: 1 } });
  assert.match(cell, /cell/);
  assert.match(cell, /line number/);
  assert.doesNotMatch(cell, /You are pointing/);
  for (const bad of ['top', { x: 'a', y: 1 }, { x: 1 }, [1, 2], NaN, -3, 1e9, { x: 1, y: 2, extra: 'x'.repeat(5000) }, true]) {
    const answer = await s.tool('point').run({ windowId: 'pl_aaaaaaaaaa', at: bad });
    assert.doesNotMatch(answer, /You are pointing/, JSON.stringify(bad));
  }
  assert.equal(s.state.pointed.length, 0, 'nothing was sent to the room');
  assert.equal((await s.lines()).length, 0, 'and nothing was logged');
  assert.match(await s.tool('point').run({ windowId: 'pl_aaaaaaaaaa', at: { x: 120, y: 300 } }), /You are pointing/);
  assert.match(await s.tool('point').run({ windowId: 'pl_aaaaaaaaaa', at: 7 }), /You are pointing/);
  assert.equal(s.state.pointed.length, 2);
  assert.ok(!/row, col|\{ row/.test(s.tool('point').description), 'the description no longer promises a cell');
});

// ---- I-9: scroll and point count the same lines ----
test('scroll to a line goes through the measured lines of the drawn page, so that point at the same line agrees', async (t) => {
  const asked = [];
  const layouts = { kind: 'lines', lineTops: [20, 100, 400] };
  const s = setup(t, { items: { get: async (id) => ({ id, kind: 'text', current: 4, versions: [{ n: 4 }] }) },
    layoutOf: async (item, version, textSize) => { asked.push([item.id, version, textSize]); return layouts; } });
  await s.placements.put(win('pl_aaaaaaaaaa'));
  const scrolled = async (to) => { await s.tool('scroll').run({ windowId: 'pl_aaaaaaaaaa', to }); return (await s.placements.load(ROOM))[0].scroll; };
  const step = 48 * 1.5; // the font of the middle text size is 48 px, a line of scroll is one and a half of it
  assert.equal(await scrolled(3), 400 / step);
  assert.equal(await scrolled(2), 100 / step);
  assert.equal(await scrolled(1), 20 / step);
  assert.equal(await scrolled(99), 400 / step, 'beyond the last line: the last');
  assert.equal(await scrolled(0), 0);
  assert.equal(await scrolled(-1), -1);
  assert.equal(await scrolled(2.5), 100 / step, 'a part of a line counts as the line');
  assert.deepEqual(asked[0], ['it_aaaaaaaaaa', 4, 48]);
  // a bigger text size is another font, so another step
  await s.placements.put(win('pl_aaaaaaaaaa', { textSize: 1.45 }));
  assert.equal(await scrolled(3), 400 / (70 * 1.5));
});

test('scroll keeps the old step when there is no layout for the page: none drawn yet, a table, or a failure', async (t) => {
  for (const layoutOf of [async () => null, async () => ({ kind: 'none' }), async () => ({ kind: 'rows', rowTops: [0, 30] }), async () => { throw new Error('no'); }]) {
    const s = setup(t, { items: { get: async (id) => ({ id, current: 1 }) }, layoutOf });
    await s.placements.put(win('pl_aaaaaaaaaa'));
    await s.tool('scroll').run({ windowId: 'pl_aaaaaaaaaa', to: 40 });
    assert.equal((await s.placements.load(ROOM))[0].scroll, 40);
  }
  const plain = setup(t);
  await plain.placements.put(win('pl_aaaaaaaaaa'));
  await plain.tool('scroll').run({ windowId: 'pl_aaaaaaaaaa', to: 7 });
  assert.equal((await plain.placements.load(ROOM))[0].scroll, 7);
});

// ---- M-6: a move by the person while the guard waits is not overwritten ----
test('a change waits for the guard and then works on the window as it is then: the person\'s move in between stays', async (t) => {
  let placements;
  const s = setup(t, { guard: async () => { await placements.put({ ...(await placements.load(ROOM))[0], pos: [3, 1.5, -2] }); return { ok: true }; } });
  placements = s.placements;
  await s.placements.put(win('pl_aaaaaaaaaa'));
  await s.tool('minimize').run({ windowId: 'pl_aaaaaaaaaa' });
  const [w] = await s.placements.load(ROOM);
  assert.equal(w.state, 'minimized');
  assert.deepEqual(w.pos, [3, 1.5, -2], 'the move of the person stays');
  const [line] = await s.lines();
  assert.deepEqual(line.before.pos, [3, 1.5, -2], 'and the log says what the window was when the agent changed it');
});
