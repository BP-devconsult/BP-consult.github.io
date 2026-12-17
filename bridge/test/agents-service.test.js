// Tests of the agents service: the room's messages in, agent actions and chat out, cards, voice commands and speech,
// on the hub, the stand-in runtime and a timer that moves only by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createAgentsService, AGENT_TYPES, NOTES, NO_CHAT_TAIL, ROOM_CLOSED, NO_SESSION, UNKNOWN_ACCOUNT, noChatLine,
} from '../agents/service.js';
import { createAgents, SUMMARY_REASONS, SUMMARY_REQUEST, FOLDER_REASONS } from '../agents/agents.js';
import { createSessionStore } from '../agents/sessions.js';
import { createRequests, REASONS } from '../agents/requests.js';
import { createPermissions, LEVEL_REASONS } from '../agents/permissions.js';
import { STOPPED_LINE } from '../agents/states.js';
import { spokenSentences } from '../agents/spoken.js';
import {
  createFakeRuntime, manualTimer, SHORT_ANSWER, HELP_ANSWER, LONG_ANSWER, RISKY_ALLOWED,
} from '../agents/fake-runtime.js';
import { createHub } from '../hub.js';
import { createItemsService } from '../items/service.js';
import { RECORDS } from '../../shared/protocol.js';
import { check } from '../../shared/shape.js';

const ROOM = 'rm_aaaaaaaaaa';
const OTHER = 'rm_bbbbbbbbbb';
const PLACE = 'pl_aaaaaaaaaa';
const PROJECTS = 'C:\\Users\\you\\projects';
const folderRule = {
  check: (p) => (typeof p === 'string' && p.toLowerCase() === PROJECTS.toLowerCase() ? { ok: true, path: PROJECTS } : typeof p === 'string' && p.toLowerCase() === 'd:\\work' ? { ok: true, path: 'D:\\work' } : { ok: false, reason: 'That folder is not on the list of folders agents may work in.' }),
  list: () => [{ path: PROJECTS, name: 'projects' }],
};
const START = { type: 'agent_start', rid: 'r2', name: 'Ada', cwd: PROJECTS, model: 'claude-opus-5-5', permission: 'ask', roomId: ROOM };

function setup(t, over = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vr-service-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const timer = manualTimer();
  const held = [];
  const sessions = createSessionStore({ dataDir, timer });
  const requests = createRequests({ dataDir, timer });
  const rules = [];
  const preferences = { rules: () => rules.map((r) => ({ ...r })), addRule: async (r) => { const rule = { id: `rule-${rules.length + 1}`, ...r }; rules.push(rule); return rule; } };
  const permissions = createPermissions({ preferences, folderRule });
  const agents = createAgents({
    dataDir, runtime: createFakeRuntime({ timer }), sessions, requests, permissions, folderRule, timer, defaults: { model: 'claude-opus-5-5', effort: 'medium' },
  });
  const hub = createHub({ log: (line) => held.push(line) });
  const spoken = [];
  const placements = new Map();
  const world = { roomNames: [{ id: ROOM, name: 'Home' }, { id: OTHER, name: 'Launch plan' }] };
  const info = over.info ?? { account: async () => ({ kind: 'none', label: 'Stand-in agent' }), models: async () => [{ id: 'claude-opus-5-5', name: 'Opus 5.5' }] };
  const service = createAgentsService({
    out: hub.outFor('tryout'), agents, sessions, requests, permissions, folderRule, info,
    agentOfPlacement: (roomId, placementId) => placements.get(placementId) ?? null,
    roomList: async () => world.roomNames,
    speak: (conn, agent, text) => spoken.push([conn.id, agent, text]),
    ...(over.agentText ? { agentText: over.agentText } : {}),
    ...(over.person ? { person: over.person } : {}),
  });
  const inflight = [];
  hub.use('tryout', { ...service, handle(conn, message) { const p = service.handle(conn, message); inflight.push(p); return p; } });
  const settle = async () => {
    for (let i = 0; i < 3; i += 1) {
      while (inflight.length > 0) await inflight.pop().catch(() => {});
      await timer.advance(0);
      await agents.idle();
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  const advance = async (ms) => { await settle(); await timer.advance(ms); await settle(); };
  const connect = (kind = 'headset', roomId = ROOM) => {
    const sent = [];
    const conn = hub.connect({ device: { id: 'dv_aaaaaaaaaa', kind, name: 'Quest' }, world: 'tryout', send: (m) => sent.push(m) });
    conn.roomId = roomId;
    conn.sent = sent;
    return conn;
  };
  const ask = async (conn, message) => { hub.message(conn, message); await settle(); };
  const heard = async (conn, text) => { const p = service.heard(conn, text); inflight.push(p); await settle(); };
  const start = async (conn) => {
    await ask(conn, { ...START, rid: `s${Math.random().toString(36).slice(2, 8)}` });
    return conn.sent.findLast((m) => m.type === 'ok').result;
  };
  const ready = agents.open([ROOM, OTHER]);
  t.after(() => assert.deepEqual(held, [], 'every message that went out must pass the hub check'));
  return { dir: dataDir, timer, hub, service, agents, sessions, requests, rules, spoken, placements, world, settle, advance, connect, ask, heard, start, ready };
}
const of = (conn, type) => conn.sent.filter((m) => m.type === type);
const lastOf = (list) => list[list.length - 1];

test('the types of the service are the ones the hub gives it', () => {
  assert.deepEqual(AGENT_TYPES, ['setup_get', 'chat', 'chat_more', 'agent_start', 'agent_set', 'agent_stop', 'agent_fresh', 'answer', 'focus', 'room_summary', 'agent_folder_open']);
  assert.ok(Object.isFrozen(AGENT_TYPES));
});

test('setup_get answers the folders, the account and the models', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  await w.ask(conn, { type: 'setup_get', rid: 'r1' });
  assert.deepEqual(lastOf(conn.sent), {
    type: 'ok', rid: 'r1',
    result: { folders: [{ path: PROJECTS, name: 'projects' }], account: { kind: 'none', label: 'Stand-in agent' }, models: [{ id: 'claude-opus-5-5', name: 'Opus 5.5' }] },
  });
  const broken = setup(t, { info: { account: async () => { throw new Error('x'); }, models: async () => { throw new Error('y'); } } });
  await broken.ready;
  const c = broken.connect();
  await broken.ask(c, { type: 'setup_get', rid: 'r1' });
  assert.deepEqual(lastOf(c.sent).result.account, UNKNOWN_ACCOUNT);
  assert.deepEqual(lastOf(c.sent).result.models, []);
});

test('an agent is started from the room and its chat answers', async (t) => {
  const w = setup(t);
  await w.ready;
  const a = w.connect();
  const b = w.connect();
  await w.ask(a, START);
  const ok = lastOf(a.sent);
  assert.deepEqual(Object.keys(ok), ['type', 'rid', 'result']);
  assert.deepEqual(Object.keys(ok.result), ['agentId', 'sessionId']);
  assert.equal(ok.result.agentId, of(a, 'agent')[0].agent.id);
  assert.equal(ok.result.sessionId, of(a, 'session')[0].session.id);
  assert.equal(a.sessionId, ok.result.sessionId);
  await w.ask(a, { type: 'chat', text: 'hello' });
  await w.advance(2_000);
  for (const conn of [a, b]) {
    const mine = of(conn, 'chat_message').map((m) => m.message);
    assert.deepEqual([mine[0].id, mine[0].role, mine[0].text], [1, 'you', 'hello']);
    assert.deepEqual([mine[1].id, mine[1].text], [2, SHORT_ANSWER]);
    const deltas = of(conn, 'chat_delta');
    assert.ok(deltas.length > 1 && deltas.every((d) => d.messageId === 2));
  }
  assert.equal(lastOf(of(a, 'session')).session.state, 'idle');
});

test('an agent start for another room or outside the folders is refused in plain words', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  await w.ask(conn, { ...START, roomId: OTHER });
  assert.deepEqual(lastOf(conn.sent), { type: 'refused', rid: 'r2', reason: ROOM_CLOSED });
  await w.ask(conn, { ...START, cwd: 'C:\\Users\\you\\secret' });
  assert.deepEqual(lastOf(conn.sent), { type: 'refused', rid: 'r2', reason: 'That folder is not on the list of folders agents may work in.' });
});

test('a message with no chat picked tells what was heard and what to do', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  await w.ask(conn, { type: 'chat', text: 'hello there.' });
  const line = `I heard: hello there. ${NO_CHAT_TAIL}`;
  assert.deepEqual(lastOf(conn.sent), { type: 'say', agent: 'bridge', text: line });
  assert.deepEqual(w.spoken, [[conn.id, 'bridge', line]]);
  assert.ok(noChatLine('x'.repeat(600)).startsWith(`I heard: ${'x'.repeat(500)}. `));
  assert.equal(noChatLine('really?'), `I heard: really. ${NO_CHAT_TAIL}`);
  const made = await w.start(conn);
  await w.agents.start({ name: 'Bob', cwd: PROJECTS, model: 'claude-opus-5-5', permission: 'ask', roomId: OTHER, deviceKind: 'headset' });
  const foreign = w.agents.view(OTHER).sessions[0];
  await w.ask(conn, { type: 'chat', sessionId: foreign.id, text: 'hi' });
  assert.deepEqual(lastOf(conn.sent), { type: 'show_text', ...NOTES.notInRoom });
  assert.equal(of(conn, 'chat_message').length, 0);
  assert.equal(conn.sessionId, made.sessionId);
});

test('older messages come with chat_more', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  const { sessionId } = await w.start(conn);
  for (let i = 0; i < 3; i += 1) {
    await w.ask(conn, { type: 'chat', text: 'hello' });
    await w.advance(2_000);
  }
  await w.ask(conn, { type: 'chat_more', rid: 'r3', sessionId, before: null });
  const history = lastOf(conn.sent);
  assert.equal(history.type, 'chat_history');
  assert.equal(history.messages.length, 6);
  assert.equal(history.more, false);
  const foreign = (await w.agents.start({ name: 'Bob', cwd: PROJECTS, model: 'claude-opus-5-5', permission: 'ask', roomId: OTHER, deviceKind: 'headset' })).session;
  await w.ask(conn, { type: 'chat_more', rid: 'r4', sessionId: foreign.id, before: null });
  assert.deepEqual(lastOf(conn.sent), { type: 'refused', rid: 'r4', reason: NO_SESSION });
});

test('a card goes to the room, is answered from it, and closes', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  await w.start(conn);
  await w.ask(conn, { type: 'chat', text: 'approve' });
  await w.advance(2_000);
  const card = of(conn, 'request')[0].request;
  assert.equal(card.state, 'waiting');
  await w.ask(conn, { type: 'answer', requestId: card.id, choice: 'deny', text: 'Use the docs folder.' });
  await w.advance(2_000);
  assert.deepEqual(of(conn, 'request_closed'), [{ type: 'request_closed', requestId: card.id, state: 'denied' }]);
  assert.equal(lastOf(of(conn, 'chat_message')).message.text, 'I did not write notes.txt, as you asked. You told me: Use the docs folder.');
});

test('always allow adds the rule and the next card is not asked', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  const { agentId } = await w.start(conn);
  await w.ask(conn, { type: 'chat', text: 'approve' });
  await w.advance(2_000);
  await w.ask(conn, { type: 'answer', requestId: of(conn, 'request')[0].request.id, choice: 'always' });
  await w.advance(2_000);
  assert.deepEqual(w.rules.map(({ agentId: a, tool, folder }) => ({ agentId: a, tool, folder })), [{ agentId, tool: 'Write', folder: PROJECTS }]);
  await w.ask(conn, { type: 'chat', text: 'approve' });
  await w.advance(2_000);
  assert.equal(of(conn, 'request').length, 1);
});

test('an answer that does not fit, or to a card of another room, is not taken', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  await w.start(conn);
  await w.ask(conn, { type: 'chat', text: 'approve' });
  await w.advance(2_000);
  const card = of(conn, 'request')[0].request;
  await w.ask(conn, { type: 'answer', requestId: card.id, choice: 5 });
  assert.deepEqual(lastOf(conn.sent), { type: 'show_text', ...NOTES.notAnswered(REASONS.misfit) });
  assert.equal(w.requests.get(card.id).state, 'waiting');
  await w.ask(conn, { type: 'answer', requestId: 'rq_zzzzzzzzzz', choice: 'allow' });
  assert.deepEqual(lastOf(conn.sent), { type: 'show_text', ...NOTES.notAnswered(REASONS.unknown) });
  const elsewhere = w.connect('headset', OTHER);
  await w.ask(elsewhere, { type: 'answer', requestId: card.id, choice: 'allow' });
  assert.deepEqual(lastOf(elsewhere.sent), { type: 'show_text', ...NOTES.notAnswered(REASONS.unknown) });
  assert.equal(w.requests.get(card.id).state, 'waiting');
});

test('a risky card is answered only from the headset', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  const p = w.connect('phone');
  await w.start(conn);
  await w.ask(conn, { type: 'chat', text: 'risky' });
  await w.advance(2_000);
  const card = of(conn, 'request')[0].request;
  assert.equal(card.risky, true);
  await w.ask(p, { type: 'answer', requestId: card.id, choice: 'allow' });
  assert.deepEqual(lastOf(p.sent), { type: 'show_text', ...NOTES.notAnswered(REASONS.riskyPhone) });
  await w.heard(p, 'allow');
  assert.deepEqual(lastOf(p.sent), { type: 'show_text', ...NOTES.notAnswered(REASONS.riskyPhone) });
  assert.equal(w.requests.get(card.id).state, 'waiting');
  assert.equal(of(conn, 'request_closed').length, 0);
  await w.ask(conn, { type: 'answer', requestId: card.id, choice: 'allow' });
  await w.advance(2_000);
  assert.equal(of(conn, 'request_closed')[0].state, 'allowed');
  assert.equal(lastOf(of(conn, 'chat_message')).message.text, RISKY_ALLOWED);
});

test('voice commands act on the chat the person is with', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  const { agentId, sessionId } = await w.start(conn);
  conn.sessionId = null;
  w.placements.set(PLACE, agentId);
  await w.ask(conn, { type: 'focus', placementId: PLACE });
  assert.equal(conn.sessionId, sessionId);
  await w.heard(conn, 'forever');
  await w.advance(1_000);
  await w.heard(conn, 'Stop.');
  assert.equal(w.sessions.get(sessionId).state, 'stopped');
  assert.equal(lastOf(of(conn, 'chat_message')).message.text, STOPPED_LINE);
  await w.heard(conn, 'approve');
  await w.advance(2_000);
  const card = of(conn, 'request')[0].request;
  await w.heard(conn, 'allow');
  await w.advance(2_000);
  assert.equal(w.requests.get(card.id).state, 'allowed');
  await w.heard(conn, 'deny');
  assert.deepEqual(lastOf(conn.sent), { type: 'show_text', ...NOTES.noCard });
  await w.heard(conn, 'use sonnet');
  assert.equal(lastOf(of(conn, 'agent')).agent.model, 'claude-sonnet-5-5');
  await w.heard(conn, 'new room');
  assert.deepEqual(lastOf(conn.sent), { type: 'command', name: 'rooms', args: {} });
  await w.heard(conn, 'go home');
  assert.deepEqual(lastOf(conn.sent), { type: 'command', name: 'home', args: {} });
  await w.heard(conn, 'start fresh');
  const made = lastOf(of(conn, 'session')).session;
  assert.notEqual(made.id, sessionId);
  assert.equal(conn.sessionId, made.id);
});

test('open a room by its name', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  await w.heard(conn, 'open the launch plan room');
  assert.deepEqual(lastOf(conn.sent), { type: 'command', name: 'room_open', args: { roomId: OTHER } });
  assert.equal(of(conn, 'chat_message').length, 0);
});

test('a sentence that ends in room but names no room goes to the agent', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  await w.start(conn);
  await w.heard(conn, 'open the garden room');
  await w.advance(2_000);
  assert.equal(of(conn, 'command').length, 0);
  const mine = of(conn, 'chat_message').map((m) => m.message);
  assert.deepEqual([mine[0].role, mine[0].text], ['you', 'open the garden room']);
  assert.equal(mine[1].text, SHORT_ANSWER);
  w.world.roomNames = [{ id: ROOM, name: 'Lunch' }, { id: OTHER, name: 'Bunch' }];
  await w.heard(conn, 'open the munch room');
  assert.equal(of(conn, 'command').length, 0);
  const again = of(conn, 'chat_message').map((m) => m.message).filter((m) => m.role === 'you');
  assert.equal(lastOf(again).text, 'open the munch room');
});

test('what is spoken goes only to the connection with that chat', async (t) => {
  const w = setup(t);
  await w.ready;
  const a = w.connect();
  const b = w.connect();
  const { sessionId } = await w.start(a);
  await w.ask(a, { type: 'chat', text: 'help' });
  await w.advance(5_000);
  assert.ok(w.spoken.length > 0);
  assert.ok(w.spoken.every(([id, agent]) => id === a.id && agent === 'Ada'));
  assert.ok(of(a, 'say').length > 0 && of(a, 'say').every((m) => m.agent === 'Ada' && m.sessionId === sessionId));
  assert.equal(of(b, 'say').length, 0);
  assert.equal(w.spoken.map(([, , text]) => text).join(' '), spokenSentences(HELP_ANSWER).join(' '));
  w.spoken.length = 0;
  await w.ask(a, { type: 'chat', text: 'long' });
  await w.advance(10_000);
  assert.equal(w.spoken.map(([, , text]) => text).join(' '), LONG_ANSWER, 'a long answer is spoken to its end');
});

test('a silenced answer stays silent while it is still written, and the next one is spoken', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  const beside = w.connect();
  const { sessionId } = await w.start(conn);
  beside.sessionId = sessionId;
  await w.ask(conn, { type: 'chat', text: 'long' });
  for (let i = 0; i < 100 && w.spoken.length === 0; i += 1) await w.advance(50);
  const mine = () => w.spoken.filter(([id]) => id === conn.id).map(([, , text]) => text);
  const before = mine().length;
  assert.ok(before > 0 && before < spokenSentences(LONG_ANSWER).length, 'the answer is being written: ' + before);
  w.service.silenced(conn);
  await w.advance(10_000);
  assert.equal(mine().length, before, 'nothing more of it is spoken');
  assert.equal(w.spoken.filter(([id]) => id === beside.id).map(([, , text]) => text).join(' '), LONG_ANSWER, 'the other headset hears all of it');
  assert.equal(of(conn, 'say').map((m) => m.text).join(' '), LONG_ANSWER, 'its text still comes');
  w.spoken.length = 0;
  await w.ask(conn, { type: 'chat', text: 'help' });
  await w.advance(5_000);
  assert.equal(mine().join(' '), spokenSentences(HELP_ANSWER).join(' '));
});

test('a lost connection leaves the agent working and the chat whole', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  const other = w.connect();
  const { sessionId } = await w.start(conn);
  await w.ask(conn, { type: 'chat', text: 'long' });
  await w.advance(500);
  w.hub.close(conn);
  await w.advance(10_000);
  assert.equal(w.sessions.get(sessionId).state, 'done');
  await w.ask(other, { type: 'chat_more', rid: 'r9', sessionId, before: null });
  assert.equal(lastOf(lastOf(other.sent).messages).text, LONG_ANSWER);
});

test('Automatic cannot be set from the phone', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  const p = w.connect('phone');
  const { agentId } = await w.start(conn);
  const before = of(p, 'agent').length;
  await w.ask(p, { type: 'agent_set', agentId, permission: 'none' });
  assert.deepEqual(lastOf(p.sent), { type: 'show_text', ...NOTES.notChanged(LEVEL_REASONS.headsetOnly) });
  assert.equal(of(p, 'agent').length, before);
  await w.ask(conn, { type: 'agent_set', agentId, permission: 'none' });
  assert.equal(lastOf(of(conn, 'agent')).agent.permission, 'none');
});

test('the room list asks for a summary of a room', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  await w.ask(conn, { type: 'room_summary', rid: 's1', roomId: ROOM });
  assert.deepEqual(lastOf(conn.sent), { type: 'refused', rid: 's1', reason: SUMMARY_REASONS.noAgent });
  await w.start(conn);
  w.ask(conn, { type: 'room_summary', rid: 's2', roomId: ROOM });
  await w.advance(5_000);
  assert.deepEqual(of(conn, 'ok').find((m) => m.rid === 's2'), { type: 'ok', rid: 's2', result: { summary: SHORT_ANSWER } });
  const lines = of(conn, 'chat_message').map((m) => [m.message.role, m.message.text]);
  assert.ok(lines.some(([role, text]) => role === 'you' && text === SUMMARY_REQUEST));
  assert.ok(lines.some(([role, text]) => role === 'agent' && text === SHORT_ANSWER));
  await w.ask(conn, { type: 'chat', text: 'forever' });
  await w.advance(1_000);
  await w.ask(conn, { type: 'room_summary', rid: 's3', roomId: ROOM });
  assert.deepEqual(lastOf(conn.sent), { type: 'refused', rid: 's3', reason: SUMMARY_REASONS.busy });
});

test('the rooms service reads the counts and the records here', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  await w.start(conn);
  await w.ask(conn, { type: 'chat', text: 'approve' });
  await w.advance(2_000);
  assert.deepEqual(w.service.roomCounts(ROOM), { agents: 1, waiting: 1, working: 0 });
  const view = w.service.roomView(ROOM);
  assert.equal(view.agents.length, 1);
  assert.equal(view.sessions.length, 1);
  assert.equal(view.requests.length, 1);
  assert.equal(check(view.agents[0], RECORDS.Agent), null);
  assert.equal(check(view.sessions[0], RECORDS.Session), null);
  assert.equal(check(view.requests[0], RECORDS.Request), null);
  assert.deepEqual(w.service.roomCounts(OTHER), { agents: 0, waiting: 0, working: 0 });
  assert.equal(typeof w.service.roomCounts(ROOM).then, 'undefined');
  assert.equal(typeof w.service.roomView(ROOM).then, 'undefined');
});

// Two rooms, a headset connection and an agent in each: Ada in ROOM, Bo in OTHER. The connection ends in ROOM with Ada's chat.
async function twoRooms(t) {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  const ada = await w.start(conn);
  conn.roomId = OTHER;
  await w.ask(conn, { ...START, rid: 'bo1', name: 'Bo', roomId: OTHER });
  const bo = lastOf(of(conn, 'ok')).result;
  conn.roomId = ROOM;
  conn.sessionId = ada.sessionId;
  return { w, conn, ada, bo };
}

test('a heard allow answers the card of the open room, not one left behind in another room', async (t) => {
  const { w, conn, ada, bo } = await twoRooms(t);
  await w.ask(conn, { type: 'chat', text: 'approve' });
  await w.advance(2_000);
  const adaCard = w.requests.waiting(ROOM)[0];
  assert.ok(adaCard);
  conn.roomId = OTHER;
  await w.ask(conn, { type: 'chat', text: 'approve', sessionId: bo.sessionId });
  await w.advance(2_000);
  conn.sessionId = ada.sessionId; // the left-over case
  const boCard = w.requests.waiting(OTHER)[0];
  assert.ok(boCard);
  const notes = of(conn, 'show_text').length;
  await w.heard(conn, 'allow');
  await w.advance(2_000);
  assert.equal(w.requests.get(boCard.id).state, 'allowed');
  assert.equal(w.requests.get(adaCard.id).state, 'waiting');
  assert.equal(of(conn, 'show_text').length, notes);
});

test('with a chat left behind in another room, stop, start fresh and use reach the one agent of the room that is open, not the one left behind', async (t) => {
  const { w, conn, ada } = await twoRooms(t);
  await w.ask(conn, { type: 'chat', text: 'forever' });
  await w.advance(1_000);
  conn.roomId = OTHER;
  const model = w.agents.agentOf(ada.sessionId).model;
  for (const words of ['stop', 'start fresh', 'use sonnet']) await w.heard(conn, words);
  assert.equal(w.sessions.get(ada.sessionId).state, 'working');
  assert.equal(w.agents.agentOf(ada.sessionId).model, model);
  assert.equal(w.sessions.list(ROOM).length, 1);
});

test('a sentence heard with a chat left behind goes to the one agent of the open room, never to the one left behind', async (t) => {
  const { w, conn, ada, bo } = await twoRooms(t);
  conn.roomId = OTHER;
  await w.heard(conn, 'write the report');
  await w.advance(1_000);
  assert.equal((await w.sessions.page(ada.sessionId, null)).messages.length, 0);
  assert.ok((await w.sessions.page(bo.sessionId, null)).messages.length > 0, 'the only agent of that room got it');
});

test('back in the first room the chat counts again', async (t) => {
  const { w, conn } = await twoRooms(t);
  await w.ask(conn, { type: 'chat', text: 'approve' });
  await w.advance(2_000);
  const card = w.requests.waiting(ROOM)[0];
  conn.roomId = OTHER;
  conn.roomId = ROOM;
  await w.heard(conn, 'deny');
  await w.advance(2_000);
  assert.equal(w.requests.get(card.id).state, 'denied');
});

test('a folder is opened to an agent from the headset, and every connection hears of it', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  const b = w.connect();
  const { agentId } = await w.start(conn);
  await w.ask(conn, { type: 'agent_folder_open', rid: 'f1', agentId, path: 'D:\\work' });
  assert.deepEqual(lastOf(conn.sent), { type: 'ok', rid: 'f1' });
  for (const c of [conn, b]) assert.deepEqual(lastOf(of(c, 'agent')).agent.folders, ['D:\\work']);
});

test('a folder is not opened from the phone, nor for an agent of another room', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  const phone = w.connect('phone');
  const away = w.connect('headset', OTHER);
  const { agentId } = await w.start(conn);
  const asked = of(conn, 'agent').length;
  const askedPhone = of(phone, 'agent').length;
  await w.ask(phone, { type: 'agent_folder_open', rid: 'f2', agentId, path: 'D:\\work' });
  assert.deepEqual(lastOf(phone.sent), { type: 'refused', rid: 'f2', reason: FOLDER_REASONS.headsetOnly });
  await w.ask(away, { type: 'agent_folder_open', rid: 'f3', agentId, path: 'D:\\work' });
  assert.deepEqual(lastOf(away.sent), { type: 'refused', rid: 'f3', reason: NO_SESSION });
  assert.equal(of(conn, 'agent').length, asked);
  assert.equal(of(phone, 'agent').length, askedPhone);
});

test('after a stop nothing more is spoken', async (t) => {
  const w = setup(t);
  await w.ready;
  const a = w.connect();
  await w.start(a);
  await w.ask(a, { type: 'chat', text: 'forever' });
  await w.advance(360); // a few words of a sentence that has not ended yet: they are held back
  const said = w.spoken.length;
  await w.ask(a, { type: 'agent_stop' });
  await w.advance(5_000);
  assert.ok(of(a, 'chat_message').some((m) => m.message.text === STOPPED_LINE));
  assert.equal(w.spoken.length, said);
});

test('an agent gets the words with what the person looks at; the chat shows only what was said', async (t) => {
  const w = setup(t, { agentText: async (message, conn) => `${message.text} [looking at ${conn.roomId}]` });
  await w.ready;
  const conn = w.connect();
  await w.start(conn);
  const handed = [];
  const send = w.agents.send.bind(w.agents);
  w.agents.send = (o) => { handed.push(o); return send(o); };
  await w.ask(conn, { type: 'chat', text: 'close this' });
  assert.equal(handed[0].text, 'close this');
  assert.equal(handed[0].forAgent, `close this [looking at ${ROOM}]`);
  await w.heard(conn, 'make it bigger');
  assert.equal(handed[1].forAgent, `make it bigger [looking at ${ROOM}]`);
  assert.equal(handed[1].text, 'make it bigger');
});

test('agentText is told which agent the words go to, so a private item of another agent can be left out', async (t) => {
  const asked = [];
  const w = setup(t, { agentText: async (message, conn, agentId) => { asked.push(agentId); return message.text; } });
  await w.ready;
  const conn = w.connect();
  await w.start(conn);
  await w.ask(conn, { type: 'chat', text: 'close this' });
  assert.equal(asked.length, 1);
  assert.match(asked[0], /^ag_[a-z0-9]{10}$/);
});

test('focus has one owner in the hub: the items service takes the type and hands it to the agents service, which keeps its behavior', async (t) => {
  const w = setup(t);
  await w.ready;
  const { agentId, sessionId } = await w.start(w.connect());
  w.placements.set(PLACE, agentId);
  const hub = createHub();
  const kept = [];
  const items = createItemsService({ send: () => {}, itemsOf: () => ({ get: async () => null }), placements: { load: async () => [] }, prefs: { get: () => ({}) },
    onFocus: (conn, message) => w.service.handle(conn, message) });
  const given = { ...w.service, types: w.service.types.filter((type) => type !== 'focus') };
  hub.use('tryout', given);
  hub.use('tryout', items); // no "already has a service" error: only one of them names focus
  const conn = hub.connect({ device: { id: 'dv_bbbbbbbbbb', kind: 'headset', name: '' }, world: 'tryout', send: (m) => kept.push(m) });
  conn.roomId = ROOM;
  hub.message(conn, { type: 'focus', placementId: PLACE });
  await w.settle();
  assert.equal(conn.sessionId, sessionId, 'the agents service still picks the chat of the window looked at');
  assert.equal(items.focusOf(conn), PLACE, 'and the items service still keeps the window for chat context');
});

test('3A.2 voice commands: hands, undo, grants and the shelf', async (t) => {
  const taken = [];
  const person = { handle: async (conn, message) => { taken.push(message); } };
  const w = setup(t, { person });
  await w.ready;
  const conn = w.connect();
  await w.heard(conn, 'hands off');
  await w.heard(conn, 'hands on');
  await w.heard(conn, 'undo that');
  assert.deepEqual(taken, [{ type: 'hands', off: true }, { type: 'hands', off: false }, { type: 'undo' }]);
  assert.match(of(conn, 'show_text')[0].body, /Hands are off/);
  assert.match(of(conn, 'show_text')[1].body, /Hands are on/);
  await w.heard(conn, 'show the shelf');
  assert.deepEqual(lastOf(of(conn, 'command')), { type: 'command', name: 'shelf_open', args: {} });
  // a grant needs the chat the person is with: with none, the person is told, as for any message
  taken.length = 0;
  await w.heard(conn, 'you can close windows for the next hour');
  assert.deepEqual(taken, []);
  assert.match(lastOf(of(conn, 'say')).text, /No agent chat is picked/);
  const { agentId } = await w.start(conn);
  await w.heard(conn, 'you can close windows for the next 30 minutes');
  assert.deepEqual(taken, [{ type: 'grant', agentId, right: 'close_windows', minutes: 30 }]);
});

test('3A.2 voice commands without a person part go to the chat as words', async (t) => {
  const w = setup(t);
  await w.ready;
  const conn = w.connect();
  await w.heard(conn, 'hands off');
  assert.match(lastOf(of(conn, 'say')).text, /^I heard: hands off\./);
});
