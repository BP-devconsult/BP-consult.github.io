// The rooms service, through a real hub and the real stores in a temp folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHub } from '../hub.js';
import { openRooms } from '../rooms/rooms.js';
import { createAutosave } from '../rooms/autosave.js';
import { createPlacements } from '../rooms/placements.js';
import { openPreferences } from '../store/preferences.js';
import { NO_AGENTS, ROOM_TYPES, SAY, createRoomsService } from '../rooms/service.js';
import { CONTEXT_REASONS } from '../rooms/new-room.js';
import { checkMessage } from '../../shared/protocol.js';

const A = 'rm_aaaaaaaaaa';
const B = 'rm_bbbbbbbbbb';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = '2026-12-16T02:00:00.000Z';
const AGENT = { id: 'ag_aaaaaaaaaa', name: 'Claude', color: 'blue', voice: 'amy', model: 'claude-opus-5-5', permission: 'ask', role: 'lead',
  leadId: null, canStartHelpers: false, cwd: 'C:\\Users\\you\\projects', state: 'active', createdAt: T };
const SESSION = { id: 'ss_aaaaaaaaaa', agentId: AGENT.id, roomId: A, sdkSessionId: null, state: 'idle', stateSince: T, lastLine: '',
  usage: { turns: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 }, createdAt: T, lastActiveAt: T };

const win = (id, over = {}) => ({ id, roomId: A, what: { type: 'item', id: null }, pos: [0, 1.5, -1], rot: [0, 0, 0, 1], size: [0.8, 0.6],
  scroll: 0, textSize: 1, state: 'open', pinned: false, private: false, owner: { type: 'you', id: null }, openedAt: T, ...over });

/** A data folder, the stores of one world on it, a hub and the service. */
async function world(t, { agents = NO_AGENTS, dir, viewer } = {}) {
  if (!dir) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rooms-service-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.mkdirSync(path.join(dir, 'rooms'));
    fs.mkdirSync(path.join(dir, 'trash'));
    fs.writeFileSync(path.join(dir, 'store.json'), JSON.stringify({ schema: 1, homeRoomId: null, rooms: [] }));
  }
  let n = 0;
  const log = [];
  const rooms = await openRooms({ dir, newRoomId: () => 'rm_' + 'abcdefghijklmnopqrstuvwxyz'[n++].repeat(10) });
  const autosave = createAutosave();
  const placements = createPlacements({ roomDir: rooms.roomDir, dataDir: dir, autosave });
  const prefs = await openPreferences({ dir });
  const hub = createHub({ log: (line) => log.push(line) });
  const service = createRoomsService({ out: hub.outFor('real'), rooms, placements, prefs, agents, ...(viewer ? { viewer } : {}), log: (line) => log.push(line) });
  hub.use('real', service);
  t.after(async () => { service.stop(); await autosave.flush(); });
  const join = (who = 'headset') => {
    const sent = [];
    const conn = hub.connect({ device: { id: 'dv_aaaaaaaaaa', kind: who, name: '' }, world: 'real', send: (m) => {
      assert.equal(checkMessage(m, 'bridge'), null, JSON.stringify(m));
      sent.push(m);
    } });
    conn.sent = sent;
    return conn;
  };
  /** Sends an ask and answers what came back for its rid. */
  const ask = async (conn, m) => {
    hub.message(conn, m);
    for (let i = 0; i < 400; i++) {
      const got = conn.sent.find((s) => s.rid === m.rid);
      if (got) return got;
      await sleep(5);
    }
    throw new Error('no answer to ' + m.type + ': ' + JSON.stringify(conn.sent));
  };
  const send = async (conn, m) => { hub.message(conn, m); await sleep(30); };
  return { dir, rooms, placements, prefs, autosave, hub, service, log, join, ask, send };
}
const open = (w, conn, roomId = A, rid = 'o' + roomId) => w.ask(conn, { type: 'room_open', rid, roomId });

test('the home room is listed, and opening it answers its whole state', async (t) => {
  const w = await world(t);
  const c = w.join();
  const list = await w.ask(c, { type: 'rooms_list', rid: 'r1' });
  assert.deepEqual(list, { type: 'rooms', rid: 'r1', rooms: [{ id: A, name: 'Home', home: true, state: 'open', lastUsedAt: w.rooms.get(A).lastUsedAt, agents: 0, waiting: 0 }] });
  const state = await w.ask(c, { type: 'room_open', rid: 'r2', roomId: A });
  assert.equal(state.type, 'room_state');
  assert.equal(state.room.id, A);
  assert.deepEqual([state.placements, state.sessions, state.agents, state.items, state.requests], [[], [], [], [], []]);
  assert.deepEqual(state.preferences, w.prefs.get());
  assert.equal(c.roomId, A);
  assert.ok(ROOM_TYPES.includes('prefs'));
});

test('the counts and the state of agents come from the agents service', async (t) => {
  const agents = { roomView: () => ({ agents: [AGENT], sessions: [SESSION], requests: [] }),
    roomCounts: (id) => (id === A ? { agents: 2, waiting: 1, working: 0 } : { agents: 0, waiting: 0, working: 0 }) };
  const w = await world(t, { agents });
  const c = w.join();
  const list = await w.ask(c, { type: 'rooms_list', rid: 'r1' });
  assert.equal(list.rooms[0].agents, 2);
  assert.equal(list.rooms[0].waiting, 1);
  assert.deepEqual(Object.keys(list.rooms[0]).sort(), ['agents', 'home', 'id', 'lastUsedAt', 'name', 'state', 'waiting']);
  const state = await open(w, c);
  assert.deepEqual(state.agents, [AGENT]);
  assert.deepEqual(state.sessions, [SESSION]);
});

test('windows come back as they were placed', async (t) => {
  const w = await world(t);
  const c = w.join();
  await open(w, c);
  const five = [0, 1, 2, 3, 4].map((i) => win('pl_' + String(i).repeat(10), { pos: [i / 7, 1.2 + i / 9, -1 - i / 11], rot: [0, 0.1 * i, 0, Math.sqrt(1 - 0.01 * i * i)],
    size: [0.5 + i / 10, 0.4 + i / 13], scroll: i * 1.5, state: i === 3 ? 'minimized' : 'open' }));
  for (const p of five) hub_send(w, c, p);
  await sleep(50);
  await w.autosave.flush();
  const second = await world(t, { dir: w.dir });
  const d = second.join();
  const state = await open(second, d);
  assert.deepEqual(state.placements, five);
});
function hub_send(w, conn, placement) { w.hub.message(conn, { type: 'place', placement }); }

test('a window placed is sent to the others in the room, not back, and not to other rooms', async (t) => {
  const w = await world(t);
  await w.rooms.create({ name: 'Other' });
  const [a, b, x] = [w.join(), w.join(), w.join()];
  await open(w, a);
  await open(w, b);
  await open(w, x, B);
  const p = win('pl_aaaaaaaaaa');
  await w.send(a, { type: 'place', placement: p });
  assert.deepEqual(b.sent.filter((m) => m.type === 'placement'), [{ type: 'placement', placement: p }]);
  assert.equal(a.sent.filter((m) => m.type === 'placement').length, 0);
  assert.equal(x.sent.filter((m) => m.type === 'placement').length, 0);
  await w.send(a, { type: 'place_remove', placementId: 'pl_aaaaaaaaaa' });
  assert.deepEqual(b.sent.filter((m) => m.type === 'placement_removed'), [{ type: 'placement_removed', placementId: 'pl_aaaaaaaaaa' }]);
  await w.send(a, { type: 'place_remove', placementId: 'pl_aaaaaaaaaa' });
  assert.equal(b.sent.filter((m) => m.type === 'placement_removed').length, 1);
});

test('a window for another room, or before a room is open, is left out', async (t) => {
  const w = await world(t);
  const c = w.join();
  await w.send(c, { type: 'place', placement: win('pl_aaaaaaaaaa') });
  assert.deepEqual(await w.placements.load(A), []);
  assert.ok(w.log.includes('Connection 1 placed a window outside its open room, so the bridge left it out.'), w.log.join('\n'));
  await open(w, c);
  w.log.length = 0;
  await w.send(c, { type: 'place', placement: win('pl_aaaaaaaaaa', { roomId: B }) });
  assert.deepEqual(await w.placements.load(B), []);
  assert.deepEqual(w.log, ['Connection 1 placed a window outside its open room, so the bridge left it out.']);
});

test('create, rename, duplicate and archive are answered with the room', async (t) => {
  const w = await world(t);
  const c = w.join();
  const made = await w.ask(c, { type: 'room_create', rid: 'c1', name: ' Launch ', context: null });
  assert.equal(made.type, 'ok');
  assert.equal(made.result.room.name, 'Launch');
  assert.equal(made.result.room.id, B);
  assert.equal(c.roomId, null);
  const renamed = await w.ask(c, { type: 'room_rename', rid: 'c2', roomId: B, name: 'Launch week' });
  assert.equal(renamed.result.room.name, 'Launch week');
  assert.deepEqual(await w.ask(c, { type: 'room_create', rid: 'c3', name: '', context: null }),
    { type: 'refused', rid: 'c3', reason: 'A room needs a name. Type a name, then try again.' });
  await open(w, c, B);
  await w.send(c, { type: 'place', placement: win('pl_aaaaaaaaaa', { roomId: B }) });
  await w.send(c, { type: 'place', placement: win('pl_bbbbbbbbbb', { roomId: B, what: { type: 'chat', id: AGENT.id } }) });
  const copy = await w.ask(c, { type: 'room_duplicate', rid: 'c4', roomId: B });
  assert.equal(copy.result.room.name, 'Launch week (copy)');
  const state = await open(w, c, copy.result.room.id);
  assert.equal(state.placements.length, 1);
  assert.notEqual(state.placements[0].id, 'pl_aaaaaaaaaa');
  assert.equal(state.placements[0].what.type, 'item');
  const archived = await w.ask(c, { type: 'room_archive', rid: 'c5', roomId: B });
  assert.equal(archived.result.room.state, 'archived');
  assert.deepEqual(await w.ask(c, { type: 'room_archive', rid: 'c6', roomId: A }),
    { type: 'refused', rid: 'c6', reason: 'The home room cannot be archived. You can rename it instead.' });
});

test('a room with context is made from the room list', async (t) => {
  const w = await world(t);
  const c = w.join();
  const context = { fromRoomId: A, summary: 'We planned the launch.', itemIds: [] };
  const made = await w.ask(c, { type: 'room_create', rid: 'c1', name: 'Next', context });
  assert.equal(made.type, 'ok');
  assert.deepEqual(made.result.room.startedFrom, { roomId: A, summary: 'We planned the launch.', itemIds: [] });
  const items = await w.ask(c, { type: 'room_create', rid: 'c2', name: 'Again', context: { ...context, itemIds: ['it_aaaaaaaaaa'] } });
  assert.deepEqual(items, { type: 'refused', rid: 'c2', reason: CONTEXT_REASONS.noItems });
  assert.equal('noContext' in SAY, false);
  assert.equal(w.rooms.list().length, 2);
});

test('delete: the home room, a room in use and a room that is gone are refused; another goes to the trash', async (t) => {
  const w = await world(t);
  await w.rooms.create({ name: 'Other' });
  const [a, b] = [w.join(), w.join()];
  assert.equal((await w.ask(a, { type: 'room_delete', rid: 'd1', roomId: A })).reason, 'The home room cannot be deleted. You can rename it instead.');
  await open(w, b, B);
  assert.equal((await w.ask(a, { type: 'room_delete', rid: 'd2', roomId: B })).reason, 'Someone has this room open right now. Go to another room first, then delete it.');
  await open(w, b, A);
  assert.deepEqual(await w.ask(a, { type: 'room_delete', rid: 'd3', roomId: B }), { type: 'ok', rid: 'd3', result: { roomId: B } });
  assert.ok(fs.existsSync(path.join(w.dir, 'trash', B)));
  assert.deepEqual((await w.ask(a, { type: 'rooms_list', rid: 'd4' })).rooms.map((r) => r.id), [A]);
  const gone = 'That room is not there anymore. Open the room list to see the rooms there are.';
  assert.equal((await w.ask(a, { type: 'room_delete', rid: 'd5', roomId: B })).reason, gone);
  assert.equal((await w.ask(a, { type: 'room_open', rid: 'd6', roomId: B })).reason, gone);
});

test('a room whose agent is working cannot be deleted', async (t) => {
  const counts = { working: 1, waiting: 0 };
  const agents = { ...NO_AGENTS, roomCounts: () => ({ agents: 1, ...counts }) };
  const w = await world(t, { agents });
  await w.rooms.create({ name: 'Other' });
  const c = w.join();
  const busy = 'An agent is still working in this room. Stop it first, then delete the room.';
  assert.deepEqual(await w.ask(c, { type: 'room_delete', rid: 'd1', roomId: B }), { type: 'refused', rid: 'd1', reason: busy });
  counts.working = 0;
  counts.waiting = 1;
  assert.equal((await w.ask(c, { type: 'room_delete', rid: 'd2', roomId: B })).reason, busy);
  counts.waiting = 0;
  assert.equal((await w.ask(c, { type: 'room_delete', rid: 'd3', roomId: B })).type, 'ok');
});

test('a deleted room tells the agents service', async (t) => {
  const told = [];
  const agents = { ...NO_AGENTS, roomRemoved: (id) => { told.push(id); } };
  const w = await world(t, { agents });
  await w.rooms.create({ name: 'Other' });
  const c = w.join();
  assert.equal((await w.ask(c, { type: 'room_delete', rid: 'd1', roomId: B })).type, 'ok');
  assert.deepEqual(told, [B]);

  const broken = await world(t, { agents: { ...NO_AGENTS, roomRemoved: () => { throw new Error('no'); } } });
  await broken.rooms.create({ name: 'Other' });
  const d = broken.join();
  assert.equal((await broken.ask(d, { type: 'room_delete', rid: 'd2', roomId: B })).type, 'ok');
  assert.ok(broken.log.includes('The bridge could not close the agents of a deleted room.'));
});

test('the agents are told before the room goes to the trash, and the service waits for them', async (t) => {
  let release;
  const calls = [];
  const agents = { ...NO_AGENTS, roomRemoved: (id) => {
    calls.push({ id, roomThere: w.rooms.get(id) !== null });
    return new Promise((resolve) => { release = resolve; });
  } };
  const w = await world(t, { agents });
  await w.rooms.create({ name: 'Other' });
  const c = w.join();
  w.hub.message(c, { type: 'room_delete', rid: 'w1', roomId: B });
  await sleep(60);
  assert.deepEqual(calls, [{ id: B, roomThere: true }]);
  assert.notEqual(w.rooms.get(B), null);
  assert.equal(c.sent.some((s) => s.rid === 'w1'), false);
  release();
  await sleep(100);
  assert.deepEqual(c.sent.find((s) => s.rid === 'w1'), { type: 'ok', rid: 'w1', result: { roomId: B } });
  assert.equal(w.rooms.get(B), null);
  assert.ok(fs.existsSync(path.join(w.dir, 'trash', B)));
});

test('a room that is refused is not told to the agents', async (t) => {
  const told = [];
  const counts = { working: 0, waiting: 0 };
  const agents = { roomCounts: () => ({ agents: 1, ...counts }), roomView: NO_AGENTS.roomView, roomRemoved: (id) => { told.push(id); } };
  const w = await world(t, { agents });
  await w.rooms.create({ name: 'Other' });
  const [a, b] = [w.join(), w.join()];
  await w.ask(a, { type: 'room_delete', rid: 'n1', roomId: 'rm_zzzzzzzzzz' });
  await w.ask(a, { type: 'room_delete', rid: 'n2', roomId: A });
  await open(w, b, B);
  await w.ask(a, { type: 'room_delete', rid: 'n3', roomId: B });
  await open(w, b, A);
  counts.working = 1;
  await w.ask(a, { type: 'room_delete', rid: 'n4', roomId: B });
  assert.deepEqual(told, []);
});

test('agents that reject do not keep a room from being deleted', async (t) => {
  const agents = { ...NO_AGENTS, roomRemoved: () => Promise.reject(new Error('no')) };
  const w = await world(t, { agents });
  await w.rooms.create({ name: 'Other' });
  const c = w.join();
  assert.deepEqual(await w.ask(c, { type: 'room_delete', rid: 'j1', roomId: B }), { type: 'ok', rid: 'j1', result: { roomId: B } });
  assert.equal(w.log.filter((l) => l === 'The bridge could not close the agents of a deleted room.').length, 1);
  assert.ok(fs.existsSync(path.join(w.dir, 'trash', B)));
});

test('switching rooms stops nothing', async (t) => {
  const calls = [];
  const agents = { roomView: (id) => { calls.push('roomView'); return NO_AGENTS.roomView(id); }, roomCounts: (id) => { calls.push('roomCounts'); return NO_AGENTS.roomCounts(id); } };
  const w = await world(t, { agents });
  await w.rooms.create({ name: 'Other' });
  const c = w.join();
  await open(w, c, B);
  assert.equal(c.roomId, B);
  await open(w, c, A);
  assert.equal(c.roomId, A);
  assert.ok(calls.every((name) => name === 'roomView' || name === 'roomCounts'));
});

test('a room may take back a rule, and every connection hears the result', async (t) => {
  const w = await world(t);
  const [a, b] = [w.join(), w.join()];
  await w.prefs.addRule({ agentId: AGENT.id, tool: 'Bash', folder: 'C:\\Users\\you\\projects' });
  const heard = (conn) => conn.sent.filter((m) => m.type === 'prefs');
  assert.deepEqual(heard(a), [{ type: 'prefs', preferences: w.prefs.get() }]);
  assert.deepEqual(heard(b), [{ type: 'prefs', preferences: w.prefs.get() }]);
  await w.send(a, { type: 'prefs', preferences: { ...w.prefs.get(), rules: [] } });
  assert.equal(heard(a).length, 2);
  assert.equal(heard(b).length, 2);
  assert.deepEqual(heard(b)[1].preferences.rules, []);
  await w.send(a, { type: 'prefs', preferences: { rules: [{ id: 'ru_zzzzzzzzzz', agentId: AGENT.id, tool: 'Bash', folder: 'C:\\x' }] } });
  assert.equal(heard(a).length, 3);
  assert.deepEqual(heard(a)[2].preferences.rules, []);
  assert.equal(heard(b).length, 2);
  w.service.stop();
  await w.prefs.addRule({ agentId: AGENT.id, tool: 'Write', folder: 'C:\\Users\\you\\projects' });
  assert.equal(heard(a).length, 3);
});

test('an answer that does not fit is replaced by a refusal, so every ask is answered', async (t) => {
  const agents = { roomView: () => ({ agents: [{ id: 'bad' }], sessions: [], requests: [] }), roomCounts: NO_AGENTS.roomCounts };
  const w = await world(t, { agents });
  const c = w.join();
  const answer = await w.ask(c, { type: 'room_open', rid: 'r1', roomId: A });
  assert.deepEqual(answer, { type: 'refused', rid: 'r1', reason: 'The bridge could not open that room. Try again, and restart the bridge on the PC if it keeps happening.' });
});

test('no log line holds a name or a text', async (t) => {
  const w = await world(t);
  const c = w.join();
  await w.ask(c, { type: 'room_create', rid: 'c1', name: 'Launch', context: null });
  await w.ask(c, { type: 'room_rename', rid: 'c2', roomId: B, name: 'Launch week' });
  await w.send(c, { type: 'place', placement: win('pl_aaaaaaaaaa', { roomId: B }) });
  await w.ask(c, { type: 'room_duplicate', rid: 'c3', roomId: B });
  await w.ask(c, { type: 'room_delete', rid: 'c4', roomId: B });
  assert.ok(w.log.length > 0);
  assert.ok(w.log.every((line) => !line.includes('Launch')), w.log.join('\n'));
});

test('room_state carries the items of the room from the viewer, and the viewer is told when a room is opened and left', async (t) => {
  const events = [];
  const ITEM = { id: 'it_aaaaaaaaaa', title: 'Notes.txt' };
  const viewer = { items: async (id) => (id === A ? [ITEM] : []), opened: (id) => events.push(['opened', id]), left: (id) => events.push(['left', id]) };
  const w = await world(t, { viewer });
  const made = await w.ask(w.join(), { type: 'room_create', rid: 'c1', name: 'Second', context: null });
  const B2 = made.result.room.id;
  const c = w.join();
  const state = await open(w, c);
  assert.deepEqual(state.items, [ITEM]);
  assert.deepEqual(events, [['opened', A]]);
  await open(w, c, A, 'again');
  assert.deepEqual(events, [['opened', A], ['opened', A]], 'opening the same room again is told again, the viewer ignores it');
  events.length = 0;
  await open(w, c, B2, 'b');
  assert.deepEqual(events, [['opened', B2], ['left', A]]);
});

test('the viewer hears that a room is left only when its last connection goes', async (t) => {
  const events = [];
  const viewer = { items: async () => [], opened: (id) => events.push(['opened', id]), left: (id) => events.push(['left', id]) };
  const w = await world(t, { viewer });
  const one = w.join();
  const two = w.join();
  await open(w, one);
  await open(w, two);
  events.length = 0;
  w.hub.close(one);
  assert.deepEqual(events, []);
  w.hub.close(two);
  assert.deepEqual(events, [['left', A]]);
});
