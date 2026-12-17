// Grants and the guard (A2-13, A2-14): minimize yes, close needs a grant, more than five windows in one turn asks first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openPreferences } from '../store/preferences.js';
import { createGrants, REASONS } from '../tools/grants.js';
import { createGuard, SAY } from '../tools/guard.js';
import { HANDS_OFF } from '../tools/hands.js';
import { createRequests } from '../agents/requests.js';
import { createPlacements } from '../rooms/placements.js';
import { createActionsLog } from '../tools/actions-log.js';
import { createRoomActionTools } from '../tools/room-actions.js';
import { createCloseTool } from '../tools/window-close.js';
import { readJsonl } from '../store/jsonl-file.js';

const ROOM = 'rm_aaaaaaaaaa';
const AGENT = 'ag_aaaaaaaaaa';
const OTHER = 'ag_bbbbbbbbbb';
const SESSION = 'ss_aaaaaaaaaa';
const MIN = 60_000;
// Waits for a card to be raised, polling with a real time limit (two seconds at most), so a slow machine does not make a test flaky.
async function cardRaised(s, limitMs = 2000) {
  const end = Date.now() + limitMs;
  while (s.requests.waiting(ROOM).length === 0) {
    assert.ok(Date.now() < end, 'no card was raised within two seconds');
    await new Promise((r) => setTimeout(r, 5));
  }
}
const win = (id, over = {}) => ({ id, roomId: ROOM, what: { type: 'item', id: 'it_aaaaaaaaaa' }, pos: [0, 1.5, -2], rot: [0, 0, 0, 1], size: [0.8, 0.6],
  scroll: 0, textSize: 1, state: 'open', pinned: false, private: false, owner: { type: 'you', id: null }, openedAt: '2026-12-16T02:00:00.000Z', ...over });

async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-guard-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = { t: Date.parse('2026-12-17T10:00:00Z') };
  const now = () => clock.t;
  const prefs = await openPreferences({ dir, now });
  const roomDir = (id) => path.join(dir, 'rooms', id);
  const placements = createPlacements({ roomDir, dataDir: dir, autosave: { save() {}, drop: async () => {} } });
  const requests = createRequests({ dataDir: dir, timer: { now } });
  const grants = createGrants({ prefs, now });
  const guard = createGuard({ prefs, requests, now, windowsOf: (roomId) => placements.load(roomId), roomId: ROOM, sessionOf: () => SESSION });
  const actions = createActionsLog({ roomDir, now });
  const state = { space: 'plain' };
  const room = { getSpace: () => state.space, setSpace: (_r, s) => { state.space = s; }, getOrb: () => null, setOrb() {}, point() {} };
  const tools = createRoomActionTools({ roomId: ROOM, agentId: AGENT, placements, room, actions, guard });
  const close = createCloseTool({ roomId: ROOM, agentId: AGENT, placements, actions, guard });
  const tool = (name) => (name === 'close' ? close : tools.find((x) => x.name === name));
  return { dir, clock, now, prefs, grants, guard, requests, placements, tool, state, actions: () => readJsonl(path.join(roomDir(ROOM), 'actions.jsonl')).then((r) => r.entries) };
}

test('grants: the time limit is 1 to 1440 minutes, and the right ends on time (59 allowed, 61 refused)', async (t) => {
  const s = await setup(t);
  for (const bad of [0, -5, 1441, 2.5, NaN, '60', undefined, Infinity]) {
    const r = await s.grants.addGrant(AGENT, 'close_windows', bad);
    assert.deepEqual([r.ok, r.reason], [false, REASONS.minutes]);
  }
  assert.equal((await s.grants.addGrant(AGENT, 'fly', 10)).reason, REASONS.right);
  assert.equal((await s.grants.addGrant('nobody', 'close_windows', 10)).ok, false);
  assert.equal(s.grants.listGrants().length, 0);
  const made = await s.grants.addGrant(AGENT, 'close_windows', 60);
  assert.equal(made.ok, true);
  assert.equal(made.grant.until, '2026-12-17T11:00:00.000Z');
  const start = s.clock.t;
  assert.equal(s.grants.isAllowed(AGENT, 'close_windows', start + 59 * MIN), true);
  assert.equal(s.grants.isAllowed(AGENT, 'close_windows', start + 61 * MIN), false);
  assert.equal(s.grants.isAllowed(OTHER, 'close_windows'), false);
  assert.equal(s.grants.isAllowed(AGENT, 'change_space'), false);
  s.clock.t = start + 59 * MIN;
  assert.equal(s.grants.isAllowed(AGENT, 'close_windows'), true);
  assert.equal(s.grants.listGrants().length, 1);
  s.clock.t = start + 61 * MIN;
  assert.equal(s.grants.isAllowed(AGENT, 'close_windows'), false);
  assert.equal(s.grants.listGrants().length, 0);
});

test('grants: listed, ended early, and kept across a restart', async (t) => {
  const s = await setup(t);
  const { grant } = await s.grants.addGrant(AGENT, 'close_windows', 30);
  await s.grants.addGrant(AGENT, 'close_windows', 90); // a new grant of the same right replaces the old one
  assert.equal(s.grants.listGrants().length, 1);
  const again = await openPreferences({ dir: s.dir, now: s.now });
  assert.equal(createGrants({ prefs: again, now: s.now }).isAllowed(AGENT, 'close_windows'), true);
  const [kept] = s.grants.listGrants();
  assert.notEqual(kept.id, grant.id);
  assert.equal(await s.grants.endGrant(kept.id), true);
  assert.equal(await s.grants.endGrant(kept.id), false);
  assert.equal(s.grants.isAllowed(AGENT, 'close_windows'), false);
});

test('an agent may minimize and restore a window you opened', async (t) => {
  const s = await setup(t);
  await s.placements.put(win('pl_aaaaaaaaaa'));
  assert.match(await s.tool('minimize').run({ windowId: 'pl_aaaaaaaaaa' }), /minimized/);
  assert.equal((await s.placements.load(ROOM))[0].state, 'minimized');
  assert.match(await s.tool('restore').run({ windowId: 'pl_aaaaaaaaaa' }), /back/);
  assert.equal((await s.placements.load(ROOM))[0].state, 'open');
});

test('closing a window you opened needs a grant; one an agent opened does not', async (t) => {
  const s = await setup(t);
  await s.placements.put(win('pl_aaaaaaaaaa'));
  await s.placements.put(win('pl_bbbbbbbbbb', { owner: { type: 'agent', id: OTHER } }));
  const no = await s.tool('close').run({ windowId: 'pl_aaaaaaaaaa' });
  assert.match(no, /opened by the person/);
  assert.match(no, /grant/);
  assert.equal((await s.placements.load(ROOM)).length, 2);
  assert.equal((await s.actions()).length, 0);
  await s.grants.addGrant(OTHER, 'close_windows', 60); // another agent's grant does not help
  assert.match(await s.tool('close').run({ windowId: 'pl_aaaaaaaaaa' }), /opened by the person/);
  assert.match(await s.tool('close').run({ windowId: 'pl_bbbbbbbbbb' }), /closed/i);
  await s.grants.addGrant(AGENT, 'close_windows', 60);
  assert.match(await s.tool('close').run({ windowId: 'pl_aaaaaaaaaa' }), /closed/i);
  assert.equal((await s.placements.load(ROOM)).length, 0);
  const lines = await s.actions();
  assert.deepEqual(lines.map((l) => l.tool), ['close', 'close']);
  assert.equal(lines[1].before.id, 'pl_aaaaaaaaaa'); // the whole window is kept, so undo can bring it back
  s.clock.t += 61 * MIN;
  await s.placements.put(win('pl_cccccccccc'));
  assert.match(await s.tool('close').run({ windowId: 'pl_cccccccccc' }), /opened by the person/);
});

test('changing the space needs a grant or the person says yes on a card', async (t) => {
  const s = await setup(t);
  const asked = s.tool('space_set').run({ space: 'night' });
  await cardRaised(s);
  const [card] = s.requests.waiting(ROOM);
  assert.equal(card.kind, 'ask_first');
  assert.equal(card.sessionId, SESSION);
  assert.equal(card.risky, false);
  assert.equal(s.state.space, 'plain');
  await s.requests.answer({ requestId: card.id, choice: 'allow', from: 'headset' });
  assert.match(await asked, /night/);
  assert.equal(s.state.space, 'night');
  // a no keeps the space
  const asked2 = s.tool('space_set').run({ space: 'dawn' });
  await cardRaised(s);
  await s.requests.answer({ requestId: s.requests.waiting(ROOM)[0].id, choice: 'deny', from: 'headset' });
  assert.match(await asked2, /said no/);
  assert.equal(s.state.space, 'night');
  // a grant skips the card
  await s.grants.addGrant(AGENT, 'change_space', 10);
  assert.match(await s.tool('space_set').run({ space: 'dawn' }), /dawn/);
  assert.equal(s.requests.waiting(ROOM).length, 0);
  assert.equal(s.state.space, 'dawn');
});

test('the sixth window in one turn raises a card and waits; no answer is never a yes', async (t) => {
  const s = await setup(t);
  for (let i = 0; i < 5; i += 1) assert.match(await s.tool('place').run({ itemId: `it_aaaaaaaaa${i}` }), /Window id/);
  assert.equal(s.requests.waiting(ROOM).length, 0);
  let settled = false;
  const sixth = s.tool('place').run({ itemId: 'it_aaaaaaaaa5' }).then((a) => { settled = true; return a; });
  await cardRaised(s);
  const [card] = s.requests.waiting(ROOM);
  assert.equal(card.kind, 'ask_first');
  assert.match(card.summary, /more than five/);
  await new Promise((r) => setTimeout(r, 30));
  s.clock.t += 24 * 60 * MIN; // time passing answers nothing
  assert.equal(settled, false);
  assert.equal((await s.placements.load(ROOM)).length, 5);
  await s.requests.answer({ requestId: card.id, choice: 'deny', from: 'headset' });
  assert.match(await sixth, /said no/);
  assert.equal((await s.placements.load(ROOM)).length, 5);
  // a new turn starts from zero; a yes opens the window and the rest of that turn
  s.guard.endTurn(AGENT);
  assert.match(await s.tool('place').run({ itemId: 'it_aaaaaaaaa6' }), /Window id/);
});

test('a yes on the card lets the rest of the turn open; the open_many grant skips the card', async (t) => {
  const s = await setup(t);
  for (let i = 0; i < 5; i += 1) await s.tool('place').run({ itemId: `it_aaaaaaaaa${i}` });
  const sixth = s.tool('place').run({ itemId: 'it_aaaaaaaaa5' });
  await cardRaised(s);
  await s.requests.answer({ requestId: s.requests.waiting(ROOM)[0].id, choice: 'allow', from: 'headset' });
  assert.match(await sixth, /Window id/);
  assert.match(await s.tool('place').run({ itemId: 'it_aaaaaaaaa7' }), /Window id/);
  assert.equal(s.requests.waiting(ROOM).length, 0);
  s.guard.endTurn(AGENT);
  await s.grants.addGrant(AGENT, 'open_many', 10);
  for (let i = 0; i < 7; i += 1) assert.match(await s.tool('place').run({ itemId: `it_aaaaaaaab${i}` }), /Window id/);
  assert.equal(s.requests.waiting(ROOM).length, 0);
});

test('the turn counter is for each agent', async (t) => {
  const s = await setup(t);
  for (let i = 0; i < 5; i += 1) assert.deepEqual(await s.guard('place', `it_aaaaaaaaa${i}`, AGENT), { ok: true });
  assert.deepEqual(await s.guard('place', 'it_aaaaaaaaa9', OTHER), { ok: true });
  s.guard.endTurn(AGENT);
  assert.deepEqual(await s.guard('place', 'it_aaaaaaaaa8', AGENT), { ok: true });
});

test('a card that cannot be raised is a no, never a yes', async (t) => {
  const s = await setup(t);
  const guard = createGuard({ prefs: s.prefs, requests: { open: async () => { throw new Error('boom'); } }, now: s.now, windowsOf: () => [], roomId: ROOM, sessionOf: () => SESSION });
  const r = await guard('space_set', 'space', AGENT);
  assert.equal(r.ok, false);
  assert.ok(r.reason.length > 0);
  const none = createGuard({ prefs: s.prefs, requests: s.requests, now: s.now, windowsOf: () => [], roomId: ROOM, sessionOf: () => null });
  assert.equal((await none('space_set', 'space', AGENT)).ok, false);
});

// Fixes after review (stage 3A.2)

test('hands off turned on while a card waits: an allow afterwards still changes nothing', async (t) => {
  const s = await setup(t);
  const asked = s.tool('space_set').run({ space: 'night' });
  await cardRaised(s);
  await s.prefs.setHandsOff(true);
  await s.requests.answer({ requestId: s.requests.waiting(ROOM)[0].id, choice: 'allow', from: 'headset' });
  assert.equal(await asked, HANDS_OFF);
  assert.equal(s.state.space, 'plain');
  // the same for the sixth window
  await s.prefs.setHandsOff(false);
  for (let i = 0; i < 5; i += 1) await s.tool('place').run({ itemId: `it_aaaaaaaaa${i}` });
  const sixth = s.tool('place').run({ itemId: 'it_aaaaaaaaa5' });
  await cardRaised(s);
  await s.prefs.setHandsOff(true);
  await s.requests.answer({ requestId: s.requests.waiting(ROOM)[0].id, choice: 'allow', from: 'headset' });
  assert.equal(await sixth, HANDS_OFF);
  assert.equal((await s.placements.load(ROOM)).length, 5);
});

test('a window or an owner the guard does not know is never closed', async (t) => {
  const s = await setup(t);
  assert.equal((await s.guard('close', 'pl_zzzzzzzzzz', AGENT)).ok, false);
  const odd = createGuard({ prefs: s.prefs, requests: s.requests, now: s.now, roomId: ROOM, sessionOf: () => SESSION,
    windowsOf: () => [{ id: 'pl_aaaaaaaaaa' }, { id: 'pl_bbbbbbbbbb', owner: { type: 'robot', id: null } }] });
  assert.equal((await odd('close', 'pl_aaaaaaaaaa', AGENT)).ok, false);
  assert.equal((await odd('close', 'pl_bbbbbbbbbb', AGENT)).ok, false);
  const broken = createGuard({ prefs: s.prefs, requests: s.requests, now: s.now, roomId: ROOM, sessionOf: () => SESSION, windowsOf: () => { throw new Error('gone'); } });
  assert.equal((await broken('close', 'pl_aaaaaaaaaa', AGENT)).ok, false);
});

test('endTurn takes back the yes of the turn, without any open_many grant: six more windows raise a new card', async (t) => {
  // Task 25 must call guard.endTurn(agentId) at the end of every agent turn, or the yes of one turn would carry into the next.
  const s = await setup(t);
  for (let i = 0; i < 5; i += 1) await s.tool('place').run({ itemId: `it_aaaaaaaaa${i}` });
  const sixth = s.tool('place').run({ itemId: 'it_aaaaaaaaa5' });
  await cardRaised(s);
  await s.requests.answer({ requestId: s.requests.waiting(ROOM)[0].id, choice: 'allow', from: 'headset' });
  assert.match(await sixth, /Window id/);
  s.guard.endTurn(AGENT);
  assert.equal(s.grants.listGrants().length, 0);
  for (let i = 0; i < 5; i += 1) assert.match(await s.tool('place').run({ itemId: `it_aaaaaaaab${i}` }), /Window id/);
  assert.equal(s.requests.waiting(ROOM).length, 0);
  const again = s.tool('place').run({ itemId: 'it_aaaaaaaab5' });
  await cardRaised(s);
  assert.equal(s.requests.waiting(ROOM).length, 1);
  await s.requests.answer({ requestId: s.requests.waiting(ROOM)[0].id, choice: 'deny', from: 'headset' });
  assert.match(await again, /said no/);
});

// Anything but a clear allow is a no. The card store is a stand-in that gives each answer.
for (const [name, answer] of [['empty', {}], ['undefined', undefined], ['maybe', { choice: 'maybe' }], ['deny', { choice: 'deny' }]]) {
  test(`an answer that is ${name} refuses, for space_set and for the sixth window`, async (t) => {
    const s = await setup(t);
    const guard = createGuard({ prefs: s.prefs, requests: { open: async () => ({ answer: Promise.resolve(answer) }) }, now: s.now, windowsOf: () => [], roomId: ROOM, sessionOf: () => SESSION });
    assert.equal((await guard('space_set', 'space', AGENT)).ok, false);
    for (let i = 0; i < 5; i += 1) assert.equal((await guard('place', `it_aaaaaaaaa${i}`, AGENT)).ok, true);
    const sixth = await guard('place', 'it_aaaaaaaaa5', AGENT);
    assert.equal(sixth.ok, false);
    assert.ok(sixth.reason.length > 0);
    assert.equal((await guard('place', 'it_aaaaaaaaa6', AGENT)).ok, false); // the no does not count as a yes for the next one
  });
}

test('a card withdrawn while waiting refuses', async (t) => {
  const s = await setup(t);
  const control = new AbortController();
  const guard = createGuard({ prefs: s.prefs, requests: { open: async () => ({ answer: new Promise(() => {}) }) }, now: s.now, windowsOf: () => [], roomId: ROOM,
    sessionOf: () => SESSION, signalOf: () => control.signal });
  const asked = guard('space_set', 'space', AGENT);
  setTimeout(() => control.abort(), 10);
  assert.deepEqual(await asked, { ok: false, reason: SAY.withdrawn });
  // the real card store: the stop of the turn withdraws the card, and that is a no
  const stop = new AbortController();
  const real = createGuard({ prefs: s.prefs, requests: s.requests, now: s.now, windowsOf: () => [], roomId: ROOM, sessionOf: () => SESSION, signalOf: () => stop.signal });
  const second = real('space_set', 'space', AGENT);
  await cardRaised(s);
  stop.abort();
  assert.deepEqual(await second, { ok: false, reason: SAY.withdrawn });
});

test('a grant ends exactly at its time: one millisecond before is allowed, the time itself is not', async (t) => {
  const s = await setup(t);
  await s.grants.addGrant(AGENT, 'close_windows', 60);
  const start = s.clock.t;
  assert.equal(s.grants.isAllowed(AGENT, 'close_windows', start + 60 * MIN - 1), true);
  assert.equal(s.grants.isAllowed(AGENT, 'close_windows', start + 60 * MIN), false);
  s.clock.t = start + 60 * MIN - 1;
  assert.equal(s.grants.listGrants().length, 1);
  s.clock.t = start + 60 * MIN;
  assert.equal(s.grants.listGrants().length, 0);
});
