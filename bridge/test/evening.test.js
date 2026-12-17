// One evening with the stand-in agent, against a real bridge process on a temp data folder: from the first pairing to forgetting the devices. Built last; it changes no product code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { PROTOCOL, checkMessage } from '../../shared/protocol.js';
import { isId, newId } from '../../shared/ids.js';
import {
  SHORT_ANSWER, LONG_ANSWER, APPROVE_ALLOWED, APPROVE_DENIED, RISKY_ALLOWED, REMEMBER_NONE, FOREVER_TEXT,
} from '../agents/fake-runtime.js';
import { STOPPED_LINE } from '../agents/states.js';
import { noChatLine } from '../agents/service.js';
import { CONTEXT_NOTICE } from '../agents/agents.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const got = await what(); if (got) return got; await sleep(10); }
  return null;
}

/** Starts server.js with the config file; `stop(signal)` sends the signal and waits for the process to end. */
async function startBridge(t, configFile) {
  const child = spawn(process.execPath, [path.join(here, '..', 'server.js')], { env: { ...process.env, BRIDGE_CONFIG: configFile, BRIDGE_STOP_ON_STDIN: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const gone = new Promise((done) => child.once('close', done));
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
  assert.ok(await until(() => /Pairing code: [A-Z0-9]{8}/.test(out) && /Claude room bridge on http:\/\/127\.0\.0\.1:\d+/.test(out)), 'the bridge started: ' + out);
  const port = Number(out.match(/Claude room bridge on http:\/\/127\.0\.0\.1:(\d+)/)[1]);
  return {
    port,
    out: () => out,
    code: () => out.match(/Pairing code: ([A-Z0-9]{8})/g).pop().slice(-8),
    stop: async (signal = 'SIGTERM') => { if (signal !== 'SIGKILL' && process.platform === 'win32') child.stdin.write('stop\n'); else child.kill(signal); await gone; },
  };
}

/** A room's end of the socket. Every message it gets is checked against the description (A1-25). */
function connect(t, port, misfits) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: `http://127.0.0.1:${port}` });
  const c = { ws, messages: [], closed: null };
  let n = 0;
  ws.on('message', (raw, isBinary) => {
    if (isBinary) return;
    const m = JSON.parse(raw);
    const why = checkMessage(m, 'bridge');
    if (why !== null) misfits.push(`${m.type}: ${why}`);
    c.messages.push(m);
  });
  ws.on('close', (code) => { c.closed = code; });
  ws.on('error', () => {});
  t.after(() => ws.terminate());
  c.open = new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  c.send = (m) => ws.send(JSON.stringify(m));
  c.until = (fn, ms = 8000) => until(() => fn(c.messages), ms);
  c.find = (fn, ms = 8000) => until(() => c.messages.find(fn), ms);
  c.since = (i) => c.messages.slice(i);
  c.mark = () => c.messages.length;
  c.ask = async (message, ms = 8000) => {
    n += 1;
    const rid = 'r' + n;
    c.send({ ...message, rid });
    const answer = await c.find((m) => m.rid === rid, ms);
    assert.ok(answer, `no answer to ${message.type} within ${ms} ms`);
    return answer;
  };
  /** The state of the newest `session` message of a session. */
  c.stateOf = (sessionId) => c.messages.findLast((m) => m.type === 'session' && m.session.id === sessionId)?.session.state ?? null;
  return c;
}

async function pairWith(t, b, misfits, first) {
  const c = connect(t, b.port, misfits);
  await c.open;
  c.send(first(b));
  assert.ok(await c.find((m) => m.type === 'ready'), 'ready: ' + JSON.stringify(c.messages));
  const ready = c.messages.find((m) => m.type === 'ready');
  const token = c.messages.find((m) => m.type === 'paired')?.token ?? null;
  return { c, ready, token, roomId: ready.roomId };
}
const pairFake = (t, b, misfits) => pairWith(t, b, misfits, () => ({ type: 'pair', protocol: PROTOCOL, code: b.code(), device: { kind: 'headset', name: 'Quest' }, agent: 'fake' }));
const helloFake = (t, b, misfits, token) => pairWith(t, b, misfits, () => ({ type: 'hello', protocol: PROTOCOL, token, agent: 'fake' }));

const chatWindow = (roomId, agentId, id, over = {}) => ({
  id, roomId, what: { type: 'chat', id: agentId }, pos: [0.5, 1.4, -1.2], rot: [0, 0, 0, 1], size: [0.6, 0.4], scroll: 0, textSize: 1,
  state: 'open', pinned: false, private: false, owner: { type: 'you', id: null }, openedAt: new Date().toISOString(), ...over,
});

test('one evening with the stand-in agent', { timeout: 180_000 }, async (t) => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'evening-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const dataDir = path.join(base, 'data');
  const projects = path.join(base, 'projects');
  const secret = path.join(base, 'secret');
  fs.mkdirSync(projects);
  fs.mkdirSync(secret);
  fs.symlinkSync(secret, path.join(projects, 'way-out'), 'junction');
  const configFile = path.join(base, 'config.json');
  fs.writeFileSync(configFile, JSON.stringify({ port: 0, dataDir, folders: [projects], speech: { engine: 'none' } }));

  const misfits = [];
  const step = async (name, fn, options = {}) => {
    await t.test(name, options, async () => {
      misfits.length = 0;
      await fn();
      assert.deepEqual(misfits, [], 'every message passes the description');
    });
  };
  const outputs = [];
  let b = await startBridge(t, configFile);
  outputs.push(b.out);
  let main;
  let token;
  let home;
  let agentId;
  let S1;
  let S2;
  let launch;
  let summary;
  const A = newId('placement');
  const B = newId('placement');
  const say = (sessionId, text) => main.send({ type: 'chat', sessionId, text });
  const agentTexts = (list, sessionId) => list.filter((m) => m.type === 'chat_message' && m.sessionId === sessionId && m.message.role === 'agent').map((m) => m.message.text);

  await step('pairing opens the home room first', async () => {
    const p = await pairFake(t, b, misfits);
    main = p.c;
    token = p.token;
    home = p.roomId;
    assert.equal(p.ready.protocol, 2);
    assert.ok(isId(home, 'room'));
    assert.ok(!main.messages.some((m) => m.type === 'upgrade'));
    const opened = await main.ask({ type: 'room_open', roomId: home });
    assert.equal(opened.type, 'room_state');
    assert.equal(opened.room.home, true);
    assert.equal(opened.room.state, 'open');
    for (const key of ['placements', 'agents', 'sessions', 'requests']) assert.deepEqual(opened[key], [], key);
    const listed = await main.ask({ type: 'rooms_list' });
    assert.equal(listed.rooms[0].id, home);
    assert.equal(listed.rooms[0].home, true);
    assert.equal(listed.rooms[0].agents, 0);
    assert.equal(listed.rooms[0].waiting, 0);
  });

  await step('Settings learns the folders and the account, with no secret', async () => {
    const answer = await main.ask({ type: 'setup_get' });
    assert.equal(answer.type, 'ok');
    assert.deepEqual(answer.result.folders, [{ path: projects, name: 'projects' }]);
    assert.ok(['plan', 'key', 'none', 'unknown'].includes(answer.result.account.kind));
    assert.ok(Array.isArray(answer.result.models));
    const text = JSON.stringify(answer.result);
    assert.ok(!text.includes(token));
    assert.ok(!text.includes('secret'));
  });

  await step('an agent starts and its chat answers as it is written', async () => {
    const i = main.mark();
    const made = await main.ask({ type: 'agent_start', name: 'Ada', cwd: projects, model: 'claude-opus-5-5', permission: 'ask', roomId: home });
    assert.equal(made.type, 'ok');
    agentId = made.result.agentId;
    S1 = made.result.sessionId;
    assert.ok(isId(agentId, 'agent'));
    assert.ok(isId(S1, 'session'));
    const agent = main.since(i).find((m) => m.type === 'agent')?.agent;
    assert.equal(agent.name, 'Ada');
    assert.equal(agent.cwd, projects);
    assert.equal(agent.model, 'claude-opus-5-5');
    assert.equal(agent.permission, 'ask');
    assert.equal(main.since(i).find((m) => m.type === 'session' && m.session.id === S1)?.session.state, 'idle');
    main.send({ type: 'place', placement: chatWindow(home, agentId, A) });
    main.send({ type: 'focus', placementId: A });
    const j = main.mark();
    say(S1, 'hello');
    assert.ok(await main.find((m) => m.type === 'chat_message' && m.message.role === 'you' && m.message.text === 'hello', 5000));
    const answer = await main.find((m) => m.type === 'chat_message' && m.sessionId === S1 && m.message.role === 'agent', 5000);
    assert.ok(answer);
    assert.equal(answer.message.text, SHORT_ANSWER);
    assert.ok(await main.until(() => main.stateOf(S1) === 'idle', 5000));
    const turn = main.since(j);
    const deltas = turn.filter((m) => m.type === 'chat_delta');
    assert.ok(deltas.length >= 2);
    assert.ok(deltas.every((d) => d.messageId === answer.message.id));
    assert.equal(deltas.map((d) => d.text).join(''), SHORT_ANSWER);
    assert.ok(turn.indexOf(deltas[0]) < turn.indexOf(answer));
    const states = turn.filter((m) => m.type === 'session' && m.session.id === S1).map((m) => m.session.state);
    assert.ok(states.includes('working'));
    assert.equal(states.at(-1), 'idle');
    assert.ok(states.indexOf('working') < states.lastIndexOf('idle'));
  });

  await step('a card waits for the person, and silence is never a yes', async () => {
    const i = main.mark();
    say(S1, 'approve');
    const asked = await main.find((m) => m.type === 'request' && m.request.sessionId === S1, 5000);
    assert.ok(asked);
    const card = asked.request;
    assert.equal(card.kind, 'approval');
    assert.equal(card.tool, 'Write');
    assert.equal(card.state, 'waiting');
    assert.ok(await main.until(() => main.stateOf(S1) === 'blocked', 5000));
    await sleep(3000);
    assert.ok(!main.since(i).some((m) => m.type === 'request_closed'));
    assert.ok(!main.since(i).some((m) => m.type === 'chat_message' && m.message.text === APPROVE_ALLOWED));
    const j = main.mark();
    main.send({ type: 'answer', requestId: card.id, choice: 'always' });
    assert.ok(await main.find((m) => m.type === 'request_closed' && m.requestId === card.id && m.state === 'allowed', 5000));
    const prefs = await main.find((m) => m.type === 'prefs' && m.preferences.rules.length === 1, 5000);
    assert.ok(prefs);
    const rule = prefs.preferences.rules[0];
    assert.deepEqual(Object.keys(rule).sort(), ['agentId', 'folder', 'id', 'tool']);
    assert.deepEqual({ agentId: rule.agentId, tool: rule.tool, folder: rule.folder }, { agentId, tool: 'Write', folder: projects });
    assert.ok(await main.find((m) => m.type === 'chat_message' && m.message.text === APPROVE_ALLOWED && main.messages.indexOf(m) >= j, 5000));
    assert.ok(await main.until(() => main.stateOf(S1) === 'idle', 5000));
    const k = main.mark();
    say(S1, 'approve');
    assert.ok(await main.find((m) => m.type === 'chat_message' && m.message.text === APPROVE_ALLOWED && main.messages.indexOf(m) >= k, 5000));
    assert.ok(!main.since(k).some((m) => m.type === 'request'), 'the rule spares the next card');
  });

  await step('a stop in the middle of an answer ends it within 2 seconds and the chat stays readable', async () => {
    assert.ok(await main.until(() => main.stateOf(S1) === 'idle', 5000));
    const i = main.mark();
    say(S1, 'forever');
    assert.ok(await main.until(() => main.since(i).filter((m) => m.type === 'chat_delta').length >= 6, 8000));
    const stoppedAt = Date.now();
    main.send({ type: 'agent_stop', sessionId: S1 });
    const notice = await main.find((m) => m.type === 'chat_message' && m.message.role === 'notice' && m.message.text === STOPPED_LINE && main.messages.indexOf(m) >= i, 2000);
    assert.ok(notice, 'the notice came');
    assert.ok(await main.until(() => main.stateOf(S1) === 'stopped', 2000), 'the session says stopped');
    assert.ok(Date.now() - stoppedAt < 2500);
    const written = agentTexts(main.since(i), S1).at(-1);
    assert.ok(written && written.startsWith(FOREVER_TEXT.trim()), written);
    assert.ok(main.messages.indexOf(main.messages.slice(i).find((m) => m.type === 'chat_message' && m.message.role === 'agent')) < main.messages.indexOf(notice), 'the written text comes before the notice');
    const j = main.mark();
    say(S1, 'hello');
    assert.ok(await main.find((m) => m.type === 'chat_message' && m.message.text === SHORT_ANSWER && main.messages.indexOf(m) >= j, 5000));
    assert.ok(await main.until(() => main.stateOf(S1) === 'idle', 5000));
  });

  await step('start fresh gives a new chat and keeps the old one', async () => {
    const i = main.mark();
    main.send({ type: 'agent_fresh', sessionId: S1 });
    const made = await main.find((m) => m.type === 'session' && m.session.id !== S1 && main.messages.indexOf(m) >= i, 3000);
    assert.ok(made);
    S2 = made.session.id;
    assert.equal(made.session.agentId, agentId);
    assert.equal(made.session.roomId, home);
    assert.equal(made.session.sdkSessionId, null);
    assert.equal(made.session.state, 'idle');
    const j = main.mark();
    say(S2, 'remember');
    assert.ok(await main.find((m) => m.type === 'chat_message' && m.sessionId === S2 && m.message.text === REMEMBER_NONE && main.messages.indexOf(m) >= j, 5000));
    const old = await main.ask({ type: 'chat_more', sessionId: S1, before: null });
    assert.equal(old.type, 'chat_history');
    const texts = old.messages.map((m) => m.text);
    assert.ok(texts.includes('hello'));
    assert.ok(texts.includes(STOPPED_LINE));
    assert.ok(await main.until(() => main.stateOf(S2) === 'idle', 5000));
  });

  await step('a card that is never answered does not come back as allowed after a restart', async () => {
    say(S2, 'risky');
    const asked = await main.find((m) => m.type === 'request' && m.request.sessionId === S2 && m.request.risky === true, 5000);
    assert.ok(asked, 'a risky card waits');
    await b.stop('SIGTERM');
    b = await startBridge(t, configFile);
    outputs.push(b.out);
    const again = await helloFake(t, b, misfits, token);
    main = again.c;
    assert.ok(!main.messages.some((m) => m.type === 'auth_failed'), 'the pairing lasts across a restart');
    const opened = await main.ask({ type: 'room_open', roomId: home });
    assert.deepEqual(opened.requests, [], 'the waiting card came back withdrawn, not waiting');
    const ada = opened.sessions.find((s) => s.id === S2);
    assert.ok(ada && ada.state !== 'working' && ada.state !== 'blocked', ada && ada.state);
    const history = await main.ask({ type: 'chat_more', sessionId: S2, before: null });
    assert.ok(!history.messages.some((m) => m.text === RISKY_ALLOWED));
    await sleep(3000);
    assert.ok(!main.messages.some((m) => m.type === 'request_closed' && m.state === 'allowed'));
    assert.ok(!main.messages.some((m) => m.type === 'chat_message' && m.message.text === RISKY_ALLOWED));
    const i = main.mark();
    // After the restart the headset has picked no window yet, but the room remembers the chat it spoke with last: the words go there.
    main.send({ type: 'chat', text: 'hello' });
    assert.ok(await main.find((m) => m.type === 'chat_message' && m.sessionId === S2 && main.messages.indexOf(m) >= i, 5000), 'it reached the agent it spoke with last');
    assert.ok(!main.since(i).some((m) => m.type === 'request'), 'and no card came of it');
    // Taking out the rule that a waiting card comes back withdrawn (Task 205's `load`) leaves the card in `requests`
    // of `room_state`, and the check on `opened.requests` fails there.
  });

  await step('a rule taken back asks again', async () => {
    main.send({ type: 'focus', placementId: A });
    main.send({ type: 'prefs', preferences: { rules: [] } });
    assert.ok(await main.find((m) => m.type === 'prefs' && m.preferences.rules.length === 0, 5000));
    const i = main.mark();
    say(S2, 'approve');
    const asked = await main.find((m) => m.type === 'request' && main.messages.indexOf(m) >= i, 5000);
    assert.ok(asked, 'a card comes again');
    main.send({ type: 'answer', requestId: asked.request.id, choice: 'deny', text: 'Not now.' });
    assert.ok(await main.find((m) => m.type === 'request_closed' && m.requestId === asked.request.id && m.state === 'denied', 5000));
    assert.ok(await main.find((m) => m.type === 'chat_message' && m.message.text === `${APPROVE_DENIED} You told me: Not now.` && main.messages.indexOf(m) >= i, 5000));
    assert.ok(await main.until(() => main.stateOf(S2) === 'idle', 5000));
  });

  await step('a new room with context holds the summary and where it came from', async () => {
    const asked = await main.ask({ type: 'room_summary', roomId: home }, 70_000);
    assert.equal(asked.type, 'ok', JSON.stringify(asked));
    assert.equal(asked.result.summary, SHORT_ANSWER);
    summary = asked.result.summary;
    const made = await main.ask({ type: 'room_create', name: 'Launch', context: { fromRoomId: home, summary, itemIds: [] } });
    assert.equal(made.type, 'ok', JSON.stringify(made));
    assert.equal(made.result.room.name, 'Launch');
    assert.equal(made.result.room.home, false);
    launch = made.result.room.id;
    const opened = await main.ask({ type: 'room_open', roomId: launch });
    assert.equal(opened.type, 'room_state');
    assert.deepEqual(opened.room.startedFrom, { roomId: home, summary, itemIds: [] });
    const bo = await main.ask({ type: 'agent_start', name: 'Bo', cwd: projects, model: 'claude-opus-5-5', permission: 'ask', roomId: launch });
    assert.equal(bo.type, 'ok', JSON.stringify(bo));
    const history = await main.ask({ type: 'chat_more', sessionId: bo.result.sessionId, before: null });
    const first = history.messages[0];
    assert.deepEqual({ id: first.id, role: first.role, text: first.text }, { id: 1, role: 'notice', text: `${CONTEXT_NOTICE}\n\n${summary}` });
  });

  await step('the agent in the room that was left goes on', async () => {
    const back = await main.ask({ type: 'room_open', roomId: home }, 5000);
    assert.equal(back.type, 'room_state');
    main.send({ type: 'focus', placementId: A });
    const i = main.mark();
    say(S2, 'long');
    assert.ok(await main.find((m) => m.type === 'chat_delta' && m.sessionId === S2 && main.messages.indexOf(m) >= i, 5000));
    const away = await main.ask({ type: 'room_open', roomId: launch }, 5000);
    assert.equal(away.type, 'room_state');
    const j = main.mark();
    await sleep(12_000);
    assert.ok(!main.since(j).some((m) => m.type === 'chat_delta' && m.sessionId === S2), 'the deltas go to the room that was left');
    const home2 = await main.ask({ type: 'room_open', roomId: home });
    assert.equal(home2.sessions.find((s) => s.id === S2).state, 'done');
    const history = await main.ask({ type: 'chat_more', sessionId: S2, before: null });
    assert.equal(history.messages.filter((m) => m.role === 'agent').at(-1).text, LONG_ANSWER);
    const listed = await main.ask({ type: 'rooms_list' });
    assert.deepEqual(listed.rooms.map((r) => r.id).sort(), [home, launch].sort());
    assert.equal(listed.rooms.find((r) => r.id === launch).agents, 1);
  });

  await step('a hard stop 2 seconds after a change loses nothing', async () => {
    const spot = chatWindow(home, agentId, B, { pos: [-0.8, 1.2, -1.5], rot: [0, 0.2588, 0, 0.9659], size: [0.9, 0.6], scroll: 12, state: 'minimized' });
    main.send({ type: 'place', placement: spot });
    const wasA = (await main.ask({ type: 'room_open', roomId: home })).placements.find((p) => p.id === A);
    assert.ok(wasA);
    const sessionsBefore = (await main.ask({ type: 'room_open', roomId: home })).sessions;
    const histories = {};
    for (const s of sessionsBefore) histories[s.id] = (await main.ask({ type: 'chat_more', sessionId: s.id, before: null })).messages.map((m) => [m.id, m.role, m.text]);
    await sleep(2000);
    await b.stop('SIGKILL');
    b = await startBridge(t, configFile);
    outputs.push(b.out);
    const again = await helloFake(t, b, misfits, token);
    main = again.c;
    const opened = await main.ask({ type: 'room_open', roomId: home });
    assert.deepEqual(opened.placements.find((p) => p.id === A), wasA);
    assert.deepEqual(opened.placements.find((p) => p.id === B), spot);
    assert.deepEqual(opened.agents.map((a) => a.id), [agentId], 'Ada is in the room and Bo is not');
    assert.deepEqual(opened.sessions.map((s) => s.id).sort(), [S1, S2].sort());
    for (const s of opened.sessions) {
      const history = (await main.ask({ type: 'chat_more', sessionId: s.id, before: null })).messages.map((m) => [m.id, m.role, m.text]);
      assert.deepEqual(history, histories[s.id], 'the chat is as it was');
    }
    const listed = await main.ask({ type: 'rooms_list' });
    assert.deepEqual(listed.rooms.map((r) => r.id).sort(), [home, launch].sort());
  });

  await step('a room is made quiet before it goes to the trash', async () => {
    const removed = await main.ask({ type: 'room_delete', roomId: launch });
    assert.equal(removed.type, 'ok', JSON.stringify(removed));
    assert.deepEqual(removed.result, { roomId: launch });
    const roomFolder = path.join(dataDir, 'tryout', 'rooms', launch);
    assert.equal(fs.existsSync(roomFolder), false);
    assert.ok(fs.existsSync(path.join(dataDir, 'tryout', 'trash', launch, 'room.json')));
    await sleep(1500);
    assert.equal(fs.existsSync(roomFolder), false, 'no save came after the move');
    const listed = await main.ask({ type: 'rooms_list' });
    assert.ok(!listed.rooms.some((r) => r.id === launch));
    // Taking out the await of `agents.roomRemoved` in `room_delete` (Task 107c) or of `sessions.forget` (Task 209) lets a
    // waiting save write rooms/<Launch>/sessions.json after the move, and the check above fails there.
  });

  await step('an older room is told to update, once, and the bridge goes on', async () => {
    const old = connect(t, b.port, misfits);
    await old.open;
    old.send({ type: 'pair', code: b.code() });
    assert.ok(await old.find((m) => m.type === 'upgrade', 5000));
    assert.deepEqual(old.messages[0], { type: 'upgrade', have: 1, want: 2 });
    await sleep(500);
    assert.equal(old.messages.filter((m) => m.type === 'upgrade').length, 1);
    assert.equal((await main.ask({ type: 'rooms_list' })).type, 'rooms');
  });

  await step('a folder outside the list is refused however it is spelled', async () => {
    const i = main.mark();
    for (const cwd of [path.join(projects, '..', 'secret'), path.join(projects, 'way-out'), secret, dataDir, path.join(dataDir, 'tryout')]) {
      const answer = await main.ask({ type: 'agent_start', name: 'Cy', cwd, model: 'claude-opus-5-5', permission: 'ask', roomId: home });
      assert.equal(answer.type, 'refused', cwd);
      assert.equal(typeof answer.reason, 'string');
      assert.ok(!answer.reason.includes(base) && !answer.reason.includes(os.tmpdir()), 'the sentence never repeats the path');
    }
    assert.ok(!main.since(i).some((m) => m.type === 'agent'));
  });
  await step('a folder on another drive letter is refused, and capital letters are the same folder', async () => {
    const same = await main.ask({ type: 'agent_start', name: 'Di', cwd: projects.toUpperCase(), model: 'claude-opus-5-5', permission: 'ask', roomId: home });
    assert.equal(same.type, 'ok');
    const other = await main.ask({ type: 'agent_start', name: 'Ed', cwd: 'Z:\\elsewhere', model: 'claude-opus-5-5', permission: 'ask', roomId: home });
    assert.equal(other.type, 'refused');
  }, { skip: process.platform === 'win32' ? false : 'Only on Windows are upper and lower case and drive letters the same folder.' });

  await step('nothing of the evening is in the bridge\'s window', async () => {
    const all = outputs.map((o) => o()).join('\n');
    for (const secretText of [token, 'Not now.', SHORT_ANSWER, LONG_ANSWER.split('. ')[0], 'Launch', summary, base]) {
      assert.ok(!all.includes(secretText), `the window holds ${secretText === token ? 'the token' : JSON.stringify(secretText).slice(0, 20)}`);
    }
  });

  await step('forget all devices ends the evening', async () => {
    const answer = await main.ask({ type: 'devices_forget' });
    assert.equal(answer.type, 'ok');
    assert.ok(answer.result.forgotten >= 1);
    assert.ok(await until(() => main.closed === 4003, 3000), 'closed with ' + main.closed);
    const late = connect(t, b.port, misfits);
    await late.open;
    late.send({ type: 'hello', protocol: PROTOCOL, token, agent: 'fake' });
    assert.ok(await late.find((m) => m.type === 'auth_failed', 5000));
  });
});

test('the real world never uses the stand-in', {
  timeout: 60_000,
  skip: fs.existsSync(path.join(here, '..', 'agents', 'sdk', 'node_modules')) ? 'the Agent SDK is installed here' : false,
}, async (t) => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'evening-real-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const projects = path.join(base, 'projects');
  fs.mkdirSync(projects);
  const configFile = path.join(base, 'config.json');
  fs.writeFileSync(configFile, JSON.stringify({ port: 0, dataDir: path.join(base, 'data'), folders: [projects], speech: { engine: 'none' } }));
  const misfits = [];
  const b = await startBridge(t, configFile);
  const p = await pairWith(t, b, misfits, () => ({ type: 'pair', protocol: PROTOCOL, code: b.code(), device: { kind: 'headset', name: 'Quest' } }));
  const c = p.c;
  const opened = await c.ask({ type: 'room_open', roomId: p.roomId });
  assert.equal(opened.type, 'room_state');
  const listed = await c.ask({ type: 'rooms_list' });
  assert.deepEqual(listed.rooms.map((r) => r.id), [p.roomId], 'only the real world\'s home room');
  const made = await c.ask({ type: 'agent_start', name: 'Ada', cwd: projects, model: 'claude-opus-5-5', permission: 'ask', roomId: p.roomId });
  assert.ok(made.type === 'ok' || (made.type === 'refused' && typeof made.reason === 'string'));
  if (made.type === 'ok') {
    c.send({ type: 'chat', sessionId: made.result.sessionId, text: 'hello' });
    assert.ok(await c.find((m) => m.type === 'chat_message' && m.message.role === 'notice', 10_000));
    assert.ok(await c.find((m) => m.type === 'session' && m.session.state === 'trouble', 10_000));
    assert.ok(!c.messages.some((m) => m.type === 'chat_message' && m.message.text === SHORT_ANSWER));
  }
  assert.deepEqual(misfits, []);
});
