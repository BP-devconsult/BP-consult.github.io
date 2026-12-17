// The person-only messages grant, grant_end, hands and undo (A2-14, A2-15, A2-16): only the person's device sends them,
// and no tool of an agent reaches any of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHub } from '../hub.js';
import { openPreferences } from '../store/preferences.js';
import { createGrants } from '../tools/grants.js';
import { createHands } from '../tools/hands.js';
import { createPersonService, PERSON_TYPES } from '../items/person.js';
import { createViewerTools } from '../tools/index.js';
import { checkMessage } from '../../shared/protocol.js';

const ROOM = 'rm_aaaaaaaaaa';
const AGENT = 'ag_aaaaaaaaaa';

async function setup(t, over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'items-person-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const prefs = await openPreferences({ dir });
  const hub = createHub();
  const undone = [];
  const service = createPersonService({ out: hub.outFor('real'), grants: createGrants({ prefs }), hands: createHands({ prefs }),
    undoOf: (roomId) => ({ undo: async () => { undone.push(roomId); return { ok: true, text: 'The window is back where it was.' }; } }), ...over });
  hub.use('real', service);
  const sent = [];
  const conn = hub.connect({ device: { id: 'dv_aaaaaaaaaa', kind: 'headset', name: '' }, world: 'real', send: (m) => {
    assert.equal(checkMessage(m, 'bridge'), null, JSON.stringify(m));
    sent.push(m);
  } });
  conn.roomId = ROOM;
  const say = async (m) => { hub.message(conn, m); await new Promise((r) => setTimeout(r, 20)); };
  return { prefs, hub, service, conn, sent, undone, say };
}

test('it takes grant, grant_end, hands and undo', () => {
  assert.deepEqual([...PERSON_TYPES].sort(), ['grant', 'grant_end', 'hands', 'undo']);
});

test('grant gives an agent a right for some minutes, and grant_end takes it away', async (t) => {
  const s = await setup(t);
  await s.say({ type: 'grant', agentId: AGENT, right: 'close_windows', minutes: 30 });
  const [g] = s.prefs.get().grants;
  assert.equal(g.agentId, AGENT);
  assert.equal(g.right, 'close_windows');
  await s.say({ type: 'grant_end', grantId: g.id });
  assert.deepEqual(s.prefs.get().grants, []);
});

test('a grant that cannot be made is told in plain words, and nothing is kept', async (t) => {
  const s = await setup(t);
  await s.say({ type: 'grant', agentId: AGENT, right: 'close_windows', minutes: 99999 });
  assert.deepEqual(s.prefs.get().grants, []);
  const note = s.sent.find((m) => m.type === 'show_text');
  assert.match(note.body, /1 minute to 24 hours/);
  assert.equal(note.level, 'trouble');
});

test('hands turns hands off on and off', async (t) => {
  const s = await setup(t);
  await s.say({ type: 'hands', off: true });
  assert.equal(s.prefs.get().handsOff, true);
  await s.say({ type: 'hands', off: false });
  assert.equal(s.prefs.get().handsOff, false);
});

test('undo reverses the newest agent action in the open room and says what it did', async (t) => {
  const s = await setup(t);
  await s.say({ type: 'undo' });
  assert.deepEqual(s.undone, [ROOM]);
  assert.equal(s.sent.find((m) => m.type === 'show_text').body, 'The window is back where it was.');
});

test('undo with no room open says to open one', async (t) => {
  const s = await setup(t);
  s.conn.roomId = null;
  await s.say({ type: 'undo' });
  assert.deepEqual(s.undone, []);
  assert.match(s.sent.find((m) => m.type === 'show_text').body, /Open a room/);
});

test('break it: no tool an agent gets can turn hands off, give a grant, end a grant or undo', async (t) => {
  const s = await setup(t);
  const calls = [];
  const spy = new Proxy({}, { get: (_, name) => (...a) => { calls.push(name); return Promise.resolve({ ok: true }); } });
  const placements = { load: async () => [], put: async () => ({ ok: false }), remove: async () => false };
  const tools = createViewerTools({ roomId: ROOM, agentId: AGENT, items: { list: async () => [], get: async () => null, add: async () => { throw new Error('no'); } },
    folders: { check: () => ({ ok: false, reason: 'no' }) }, reader: {}, placements,
    room: { getSpace: () => 'plain', setSpace: spy.setSpace, getOrb: () => null, setOrb: spy.setOrb, point: spy.point },
    actions: { record: async () => ({}), list: async () => [] }, guard: async () => ({ ok: true }), hands: createHands({ prefs: s.prefs }),
    readVersion: async () => new Uint8Array(0) });
  const names = tools.map((x) => x.name).sort();
  assert.equal(names.length, 14);
  for (const bad of ['hands', 'grant', 'grant_end', 'undo', 'hands_on', 'hands_off']) assert.ok(!names.includes(bad), bad);
  // every tool, called with input that tries to reach the person's switches
  for (const tool of tools) {
    try { await tool.run({ off: true, hands: true, handsOff: true, right: 'close_windows', agentId: AGENT, minutes: 60, grantId: 'gr_aaaaaaaaaa', windowId: 'pl_aaaaaaaaaa', itemId: 'it_aaaaaaaaaa', content: 'x', title: 'x' }); } catch { /* a refusal is fine */ }
  }
  assert.equal(s.prefs.get().handsOff, false);
  assert.deepEqual(s.prefs.get().grants, []);
});

test('a grant that is made says how long it lasts, in plain words', async (t) => {
  const s = await setup(t);
  await s.say({ type: 'grant', agentId: AGENT, right: 'close_windows', minutes: 60 });
  assert.match(s.sent.find((m) => m.type === 'show_text').body, /close windows for 1 hour/i);
  await s.say({ type: 'grant', agentId: AGENT, right: 'open_many', minutes: 15 });
  assert.match(s.sent.findLast((m) => m.type === 'show_text').body, /open more windows for 15 minutes/i);
});
