// Tests of the agents: start, send, stop, start fresh, set, the cards, crashes, restarts and the room summary, all on the
// scripted stand-in runtime and a timer that moves only by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createAgents, COLORS, START_REASONS, CONTEXT_NOTICE, CONTEXT_BRIEF, SUMMARY_REQUEST, SUMMARY_WAIT_MS, SUMMARY_REASONS,
} from '../agents/agents.js';
import { createSessionStore } from '../agents/sessions.js';
import { createRequests } from '../agents/requests.js';
import { createPermissions, LEVEL_REASONS } from '../agents/permissions.js';
import { checkStartOptions } from '../agents/runtime.js';
import { STOPPED_LINE, NOTICES } from '../agents/states.js';
import {
  createFakeRuntime, manualTimer, SHORT_ANSWER, APPROVE_ALLOWED, REMEMBER_NONE,
} from '../agents/fake-runtime.js';
import { readJson } from '../store/json-file.js';
import { RECORDS } from '../../shared/protocol.js';
import { check } from '../../shared/shape.js';

const ROOM = 'rm_aaaaaaaaaa';
const OTHER = 'rm_bbbbbbbbbb';
const NEVER = 'rm_cccccccccc';
const PLACES = new Map([['c:\\users\\you\\projects', 'C:\\Users\\you\\projects']]);
const NOT_LISTED = 'That folder is not on the list of folders agents may work in.';
const folderRule = { check: (p) => (typeof p === 'string' && PLACES.has(p.toLowerCase()) ? { ok: true, path: PLACES.get(p.toLowerCase()) } : { ok: false, reason: NOT_LISTED }) };

function prefs() {
  const list = [];
  return { rules: () => list.map((r) => ({ ...r })), addRule: async (r) => { const rule = { id: `rule-${list.length + 1}`, ...r }; list.push(rule); return { ...rule }; } };
}

// The runtime of the tests: the stand-in, with every start and every close recorded, a start that can be made to fail,
// and a send of the summary request that a test can replace.
function wrap(inner) {
  const rec = { starts: [], closes: [], sent: [], rejectNext: null, summaryHook: null, hold: null, throwNextSend: false };
  const runtime = {
    name: 'fake',
    async start(options) {
      if (rec.rejectNext) { const error = rec.rejectNext; rec.rejectNext = null; throw error; }
      rec.starts.push(options);
      if (rec.hold instanceof Promise) await rec.hold;
      const run = await inner.start(options);
      return {
        ...run,
        close: async () => { rec.closes.push(options); return run.close(); },
        send: (text) => {
          if (rec.throwNextSend) { rec.throwNextSend = false; throw new Error('The agent program has ended.'); }
          rec.sent.push(text);
          return text === SUMMARY_REQUEST && rec.summaryHook ? rec.summaryHook(run, options, text) : run.send(text);
        },
      };
    },
  };
  return { runtime, rec };
}

function setup(t, { memory = new Map(), dataDir, brief, roomOf, inner } = {}) {
  const made = dataDir === undefined;
  const dir = dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'vr-agents-'));
  if (made) t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const timer = manualTimer();
  const lines = [];
  const log = (l) => lines.push(l);
  const sessions = createSessionStore({ dataDir: dir, timer, log });
  const requests = createRequests({ dataDir: dir, timer, log });
  const preferences = prefs();
  const permissions = createPermissions({ preferences, folderRule });
  const { runtime, rec } = wrap(inner ?? createFakeRuntime({ timer, memory }));
  const agents = createAgents({
    dataDir: dir, runtime, sessions, requests, permissions, folderRule, timer, defaults: { model: 'claude-opus-5-5', effort: 'medium' }, brief, roomOf, log,
  });
  const events = [];
  agents.onEvent((e) => events.push(e));
  const advance = async (ms) => { await agents.idle(); await timer.advance(ms); await agents.idle(); await agents.idle(); };
  const begin = async (over = {}) => {
    const out = await agents.start({ name: 'Ada', cwd: 'c:\\users\\you\\projects', model: 'claude-opus-5-5', permission: 'ask', roomId: ROOM, deviceKind: 'headset', ...over });
    await agents.idle();
    return out;
  };
  const chat = async (sessionId) => (await sessions.page(sessionId, null)).messages;
  const ready = agents.open([ROOM, OTHER]).then(() => agents.idle());
  return { dir, timer, lines, sessions, requests, permissions, agents, rec, events, advance, begin, chat, memory, ready };
}
const agentsFile = (dir) => path.join(dir, 'agents.json');
const lastOf = (list) => list[list.length - 1];

test('starting an agent makes its record and an idle session, and starts no program yet', async (t) => {
  const m = setup(t);
  await m.ready;
  const out = await m.begin();
  assert.equal(out.ok, true);
  assert.equal(check(out.agent, RECORDS.Agent), null);
  assert.equal(out.agent.cwd, 'C:\\Users\\you\\projects');
  assert.equal(out.agent.color, COLORS[0]);
  assert.equal(out.agent.role, 'lead');
  assert.equal(out.session.state, 'idle');
  assert.deepEqual(m.events.map((e) => e.type), ['agent', 'session']);
  assert.deepEqual((await readJson(agentsFile(m.dir))).value.agents, [out.agent]);
  assert.equal(m.rec.starts.length, 0);
});

test('a start that does not fit is refused in plain words', async (t) => {
  const m = setup(t);
  await m.ready;
  assert.deepEqual(await m.begin({ name: '  ' }), { ok: false, reason: START_REASONS.name });
  assert.deepEqual(await m.begin({ name: 'a'.repeat(41) }), { ok: false, reason: START_REASONS.name });
  assert.deepEqual(await m.begin({ cwd: 'C:\\Users\\you\\secret' }), { ok: false, reason: NOT_LISTED });
  assert.deepEqual(await m.begin({ model: '' }), { ok: false, reason: START_REASONS.model });
  assert.deepEqual(await m.begin({ permission: 'none', deviceKind: 'phone' }), { ok: false, reason: LEVEL_REASONS.headsetOnly });
  assert.deepEqual(m.events, []);
  assert.equal(fs.existsSync(agentsFile(m.dir)), false);
});

test('a message is answered as it is written, with the same id as it streams', async (t) => {
  const m = setup(t);
  await m.ready;
  const { session } = await m.begin();
  assert.deepEqual(await m.agents.send({ sessionId: session.id, text: 'hello' }), { ok: true });
  await m.advance(2_000);
  const messages = await m.chat(session.id);
  assert.deepEqual(messages.map((x) => [x.id, x.role, x.text]), [[1, 'you', 'hello'], [2, 'agent', SHORT_ANSWER]]);
  const deltas = m.events.filter((e) => e.type === 'delta');
  assert.ok(deltas.length > 1);
  assert.ok(deltas.every((d) => d.messageId === 2));
  assert.equal(deltas.map((d) => d.text).join(''), SHORT_ANSWER);
  const options = m.rec.starts[0];
  assert.equal(checkStartOptions(options), null);
  assert.equal(options.resume, null);
  assert.equal(options.permission, 'ask');
  assert.equal(options.effort, 'medium');
  assert.equal(options.brief, '');
  assert.ok(!Object.hasOwn(options, 'tools'));
  const states = m.events.filter((e) => e.type === 'session').map((e) => e.session.state).filter((state, i, all) => i === 0 || state !== all[i - 1]);
  assert.deepEqual(states, ['idle', 'working', 'done']);
  assert.equal(m.sessions.get(session.id).usage.turns, 1);
  m.agents.setWatched(() => true);
  await m.agents.send({ sessionId: session.id, text: 'hello again' });
  await m.advance(2_000);
  assert.equal(m.sessions.get(session.id).state, 'idle');
});

test('a stop in the middle of an answer keeps what was written and the session goes on', async (t) => {
  const m = setup(t);
  await m.ready;
  const { session } = await m.begin();
  await m.agents.send({ sessionId: session.id, text: 'forever' });
  await m.advance(1_000);
  assert.equal(m.sessions.get(session.id).state, 'working');
  await m.agents.stop(session.id);
  await m.agents.idle();
  const now = m.sessions.get(session.id);
  assert.equal(now.state, 'stopped');
  assert.equal(now.lastLine, STOPPED_LINE);
  const messages = await m.chat(session.id);
  const partial = m.events.filter((e) => e.type === 'delta').map((e) => e.text).join('');
  assert.notEqual(partial, '');
  assert.deepEqual(messages.slice(-2).map((x) => [x.role, x.text]), [['agent', partial], ['notice', STOPPED_LINE]]);
  assert.ok(m.events.some((e) => e.type === 'turnEnd' && e.stopped === true));
  await m.agents.send({ sessionId: session.id, text: 'hello' });
  await m.advance(2_000);
  assert.equal(lastOf(await m.chat(session.id)).text, SHORT_ANSWER);
  assert.equal(m.sessions.get(session.id).state, 'done');
});

test('a stop with nothing running changes nothing', async (t) => {
  const m = setup(t);
  await m.ready;
  const { session } = await m.begin();
  const before = m.events.length;
  await m.agents.stop(session.id);
  await m.agents.stopAll(ROOM);
  assert.equal(m.events.length, before);
  assert.equal(m.sessions.get(session.id).state, 'idle');
});

test('a card waits and the answer reaches the agent; a rule spares the next one', async (t) => {
  const m = setup(t);
  await m.ready;
  const { agent, session } = await m.begin();
  await m.agents.send({ sessionId: session.id, text: 'approve' });
  await m.advance(2_000);
  assert.equal(m.sessions.get(session.id).state, 'blocked');
  const [card] = m.requests.waiting(ROOM);
  assert.equal(card.tool, 'Write');
  const line = (await m.chat(session.id)).find((x) => x.requestId === card.id);
  assert.deepEqual([line.role, line.text], ['notice', card.summary]);
  const answered = await m.requests.answer({ requestId: card.id, choice: 'always', from: 'headset' });
  assert.equal(answered.ok, true);
  await m.permissions.remember({ agentId: agent.id, cwd: agent.cwd, request: card });
  await m.advance(2_000);
  assert.equal(lastOf(await m.chat(session.id)).text, APPROVE_ALLOWED);
  assert.equal(m.sessions.get(session.id).state, 'done');
  await m.agents.send({ sessionId: session.id, text: 'approve' });
  await m.advance(2_000);
  assert.deepEqual(m.requests.waiting(ROOM), []);
  assert.equal(lastOf(await m.chat(session.id)).text, APPROVE_ALLOWED);
});

test('a stop withdraws a waiting card', async (t) => {
  const m = setup(t);
  await m.ready;
  const { session } = await m.begin();
  await m.agents.send({ sessionId: session.id, text: 'approve' });
  await m.advance(2_000);
  const [card] = m.requests.waiting(ROOM);
  await m.agents.stop(session.id);
  await m.agents.idle();
  assert.equal(m.requests.get(card.id).state, 'withdrawn');
  assert.equal(m.sessions.get(session.id).state, 'stopped');
  assert.deepEqual(m.requests.waiting(ROOM), []);
});

test('each trouble writes its notice', async (t) => {
  const m = setup(t);
  await m.ready;
  const { session } = await m.begin();
  await m.agents.send({ sessionId: session.id, text: 'signed out' });
  await m.advance(2_000);
  assert.ok((await m.chat(session.id)).some((x) => x.role === 'notice' && x.text === NOTICES.signed_out));
  assert.equal(m.sessions.get(session.id).state, 'trouble');
  await m.agents.send({ sessionId: session.id, text: 'limit' });
  await m.advance(2_000);
  const last = (await m.chat(session.id)).filter((x) => x.role === 'notice').at(-1);
  assert.ok(last.text.startsWith('Your Claude plan has reached its usage limit. It resets'));
});

test('a crash restarts the program once, then waits for the person', async (t) => {
  const m = setup(t);
  await m.ready;
  const { session } = await m.begin();
  const lastNotice = async () => (await m.chat(session.id)).filter((x) => x.role === 'notice').at(-1).text;
  await m.agents.send({ sessionId: session.id, text: 'crash' });
  await m.advance(2_000);
  assert.equal(await lastNotice(), NOTICES.crashedOnce);
  assert.equal(m.rec.starts.length, 2);
  assert.equal(m.rec.starts[0].resume, null);
  assert.equal(m.rec.starts[1].resume, 'fake-session-1');
  await m.agents.send({ sessionId: session.id, text: 'crash' });
  await m.advance(2_000);
  assert.equal(await lastNotice(), NOTICES.crashedAgain);
  assert.equal(m.rec.starts.length, 2);
  await m.agents.send({ sessionId: session.id, text: 'hello' });
  await m.advance(2_000);
  assert.equal(m.rec.starts.length, 3);
  assert.equal(lastOf(await m.chat(session.id)).text, SHORT_ANSWER);
});

test('a chat goes on after a bridge restart with its memory', async (t) => {
  const first = setup(t);
  await first.ready;
  const { agent, session } = await first.begin();
  await first.agents.send({ sessionId: session.id, text: 'hello' });
  await first.advance(2_000);
  await first.agents.close();
  const second = setup(t, { memory: first.memory, dataDir: first.dir });
  await second.ready;
  const view = second.agents.view(ROOM);
  assert.deepEqual(view.agents.map((a) => a.id), [agent.id]);
  assert.deepEqual(view.sessions.map((s) => s.id), [session.id]);
  await second.agents.send({ sessionId: session.id, text: 'remember' });
  await second.advance(2_000);
  assert.equal(lastOf(await second.chat(session.id)).text, 'Before this you said: "hello".');
  assert.equal(second.rec.starts[0].resume, 'fake-session-1');
});

test('start fresh gives a new empty chat and keeps the old one', async (t) => {
  const m = setup(t);
  await m.ready;
  const { agent, session } = await m.begin();
  await m.agents.send({ sessionId: session.id, text: 'hello' });
  await m.advance(2_000);
  const out = await m.agents.fresh(session.id);
  assert.equal(out.ok, true);
  assert.notEqual(out.session.id, session.id);
  assert.equal(out.session.agentId, agent.id);
  assert.equal(out.session.roomId, ROOM);
  assert.equal(out.session.sdkSessionId, null);
  assert.equal(m.agents.sessionOf(agent.id, ROOM).id, out.session.id);
  await m.agents.send({ sessionId: out.session.id, text: 'remember' });
  await m.advance(2_000);
  assert.equal(lastOf(await m.chat(out.session.id)).text, REMEMBER_NONE);
  assert.equal((await m.chat(session.id))[0].text, 'hello');
  assert.equal((await m.agents.fresh('ss_zzzzzzzzzz')).ok, false);
});

test('set changes the model and the level for the next turn, and refuses Automatic from the phone', async (t) => {
  const m = setup(t);
  await m.ready;
  const { agent, session } = await m.begin();
  await m.agents.send({ sessionId: session.id, text: 'hello' });
  await m.advance(2_000);
  assert.equal(await m.agents.set(agent.id, { model: 'claude-sonnet-5-5' }, 'headset'), null);
  assert.equal(lastOf(m.events.filter((e) => e.type === 'agent')).agent.model, 'claude-sonnet-5-5');
  await m.agents.send({ sessionId: session.id, text: 'which model' });
  await m.advance(2_000);
  assert.equal(lastOf(await m.chat(session.id)).text, 'I am using the model claude-sonnet-5-5 at the permission level ask.');
  const seen = m.events.length;
  assert.equal(await m.agents.set(agent.id, { permission: 'none' }, 'phone'), LEVEL_REASONS.headsetOnly);
  assert.equal(m.events.length, seen);
  assert.equal(m.agents.agentOf(session.id).permission, 'ask');
  assert.equal(await m.agents.set('ag_zzzzzzzzzz', { name: 'X' }, 'headset'), 'That agent is not known to the bridge. Open the room again, then try again.');
  assert.equal(await m.agents.set(agent.id, { name: ' ', model: 'claude-haiku-5-5' }, 'headset'), START_REASONS.name);
  assert.equal(m.agents.agentOf(session.id).model, 'claude-sonnet-5-5');
});

test('the brief and the tools go to the program as the part gives them', async (t) => {
  const m = setup(t, { brief: () => ({ text: 'You work in a room.', tools: [] }) });
  await m.ready;
  const { session } = await m.begin();
  await m.agents.send({ sessionId: session.id, text: 'hello' });
  await m.advance(2_000);
  assert.equal(m.rec.starts[0].brief, 'You work in a room.');
  assert.ok(!Object.hasOwn(m.rec.starts[0], 'tools'));
});

test('a room started from another begins with its summary', async (t) => {
  const started = { startedFrom: { roomId: OTHER, summary: 'We planned the launch.', itemIds: [] } };
  let record = started;
  const m = setup(t, { brief: () => ({ text: 'You work in a room.', tools: [] }), roomOf: (id) => (id === ROOM ? record : null) });
  await m.ready;
  const { session } = await m.begin();
  const first = (await m.chat(session.id))[0];
  assert.deepEqual([first.id, first.role, first.text], [1, 'notice', `${CONTEXT_NOTICE}\n\nWe planned the launch.`]);
  assert.ok(m.events.some((e) => e.type === 'message' && e.message.id === 1 && e.message.role === 'notice'));
  await m.agents.send({ sessionId: session.id, text: 'hello' });
  await m.advance(2_000);
  assert.equal(m.rec.starts[0].brief, `You work in a room.\n\n${CONTEXT_BRIEF}\n\nWe planned the launch.`);
  assert.deepEqual((await m.chat(session.id)).map((x) => x.id), [1, 2, 3]);
  const second = await m.begin({ name: 'Bob' });
  assert.deepEqual(await m.chat(second.session.id), []);
  await m.agents.send({ sessionId: second.session.id, text: 'hello' });
  await m.advance(2_000);
  assert.equal(m.rec.starts[1].brief, 'You work in a room.');
  record = { startedFrom: null };
  const third = await m.begin({ name: 'Cy', roomId: OTHER });
  assert.deepEqual(await m.chat(third.session.id), []);
});

test('a start that fails says why in the chat, and the next message tries again', async (t) => {
  const m = setup(t);
  await m.ready;
  const { session } = await m.begin();
  const sentence = 'Claude Code was not found on the PC. Install Claude Code, then start the agent again.';
  m.rec.rejectNext = new Error(sentence);
  assert.deepEqual(await m.agents.send({ sessionId: session.id, text: 'hello' }), { ok: true });
  await m.agents.idle();
  assert.deepEqual((await m.chat(session.id)).map((x) => [x.id, x.role, x.text]), [[1, 'you', 'hello'], [2, 'notice', sentence]]);
  const now = m.sessions.get(session.id);
  assert.equal(now.state, 'trouble');
  assert.equal(now.lastLine, sentence);
  await m.agents.send({ sessionId: session.id, text: 'hello' });
  await m.advance(2_000);
  assert.equal(lastOf(await m.chat(session.id)).text, SHORT_ANSWER);
  assert.equal(m.sessions.get(session.id).state, 'done');
  const other = await m.begin({ name: 'Bob' });
  m.rec.rejectNext = new TypeError('The start option "model" must be a text.');
  await m.agents.send({ sessionId: other.session.id, text: 'hello' });
  await m.agents.idle();
  assert.equal(lastOf(await m.chat(other.session.id)).text, NOTICES.unknown);
});

test('the rooms service reads the counts and the records without waiting', async (t) => {
  const m = setup(t);
  await m.ready;
  const empty = { agents: [], sessions: [], requests: [] };
  assert.deepEqual(m.agents.view(OTHER), empty);
  assert.deepEqual(m.agents.view(NEVER), empty);
  const { agent, session } = await m.begin();
  await m.agents.send({ sessionId: session.id, text: 'approve' });
  await m.advance(2_000);
  assert.deepEqual(m.agents.counts(ROOM), { agents: 1, waiting: 1, working: 0 });
  const view = m.agents.view(ROOM);
  assert.deepEqual(view.agents.map((a) => a.id), [agent.id]);
  assert.equal(view.sessions[0].state, 'blocked');
  assert.equal(view.requests.length, 1);
  await m.requests.answer({ requestId: view.requests[0].id, choice: 'allow', from: 'headset' });
  await m.advance(2_000);
  await m.agents.send({ sessionId: session.id, text: 'forever' });
  await m.advance(1_000);
  assert.equal(m.agents.counts(ROOM).working, 1);
  await m.agents.stop(session.id);
  // A card that waits when the bridge stops comes back withdrawn after a restart.
  const again = setup(t);
  await again.ready;
  const made = await again.begin();
  await again.agents.send({ sessionId: made.session.id, text: 'approve' });
  await again.advance(2_000);
  await again.agents.close();
  const restarted = setup(t, { dataDir: again.dir });
  await restarted.ready;
  const back = restarted.agents.view(ROOM);
  assert.deepEqual(back.agents.map((a) => a.id), [made.agent.id]);
  assert.deepEqual(back.sessions.map((s) => s.id), [made.session.id]);
  assert.deepEqual(back.requests, []);
});

test('a room taken to the trash closes the runs of its agents and is forgotten', async (t) => {
  const m = setup(t);
  await m.ready;
  const mine = await m.begin();
  const theirs = await m.begin({ name: 'Bob', roomId: OTHER });
  for (const { session } of [mine, theirs]) await m.agents.send({ sessionId: session.id, text: 'hello' });
  await m.advance(2_000);
  await m.agents.send({ sessionId: mine.session.id, text: 'approve' });
  await m.advance(2_000);
  const [card] = m.requests.waiting(ROOM);
  await m.agents.stop(mine.session.id); // a change that is not on disk yet
  await m.agents.roomRemoved(ROOM);
  assert.equal(m.rec.closes.length, 1);
  assert.equal(m.rec.closes[0].cwd, 'C:\\Users\\you\\projects');
  assert.equal(m.requests.get(card.id).state, 'withdrawn');
  assert.deepEqual(m.sessions.list(ROOM), []);
  const file = path.join(m.dir, 'rooms', ROOM, 'sessions.json');
  assert.equal((await readJson(file)).value.sessions[0].id, mine.session.id);
  assert.equal((await readJson(file)).value.sessions[0].state, 'stopped');
  assert.equal(m.sessions.list(OTHER).length, 1);
  assert.equal(m.agents.view(OTHER).sessions.length, 1);
});

const holdStart = (rec) => {
  let release = () => {};
  rec.hold = new Promise((resolve) => { release = resolve; });
  return () => { release(); rec.hold = null; };
};
const untilStart = async (rec, count) => {
  for (let i = 0; i < 1000 && rec.starts.length < count; i++) await new Promise((r) => setTimeout(r, 2));
  assert.equal(rec.starts.length, count);
};
const moveAway = (dir) => fs.renameSync(path.join(dir, 'rooms', ROOM), path.join(dir, 'rooms-gone'));

test('break-it: a stop said while the agent program is still starting is kept', async (t) => {
  const m = setup(t);
  await m.ready;
  const { session } = await m.begin();
  const release = holdStart(m.rec);
  const sent = m.agents.send({ sessionId: session.id, text: 'forever' });
  await untilStart(m.rec, 1);
  assert.equal(m.sessions.get(session.id).state, 'working');
  await m.agents.stop(session.id);
  assert.equal(m.sessions.get(session.id).state, 'stopped');
  release();
  await sent;
  await m.advance(60_000);
  assert.deepEqual(m.rec.sent, []);
  const messages = await m.chat(session.id);
  assert.deepEqual(messages.slice(-2).map((x) => [x.role, x.text]), [['you', 'forever'], ['notice', STOPPED_LINE]]);
  assert.equal(messages.some((x) => x.role === 'agent'), false);
  assert.equal(m.sessions.get(session.id).state, 'stopped');
  const ends = m.events.filter((e) => e.type === 'turnEnd');
  assert.deepEqual(ends, [{ type: 'turnEnd', sessionId: session.id, ok: false, stopped: true }]);
  await m.agents.send({ sessionId: session.id, text: 'hello' });
  await m.advance(2_000);
  assert.equal(m.rec.starts.length, 1);
  assert.deepEqual(m.rec.sent, ['hello']);
  assert.equal(lastOf(await m.chat(session.id)).text, SHORT_ANSWER);
});

test('a stop during the second start, after a program that had ended, is kept too', async (t) => {
  const m = setup(t);
  await m.ready;
  const { session } = await m.begin();
  await m.agents.send({ sessionId: session.id, text: 'hello' });
  await m.advance(2_000);
  m.rec.throwNextSend = true;
  const release = holdStart(m.rec);
  const sent = m.agents.send({ sessionId: session.id, text: 'forever' });
  await untilStart(m.rec, 2);
  await m.agents.stop(session.id);
  release();
  await sent;
  await m.advance(60_000);
  assert.deepEqual(m.rec.sent, ['hello']);
  assert.equal(lastOf(await m.chat(session.id)).text, STOPPED_LINE);
  assert.equal(m.sessions.get(session.id).state, 'stopped');
});

test('Start fresh while the agent program is still starting leaves no run behind', async (t) => {
  const m = setup(t);
  await m.ready;
  const { session } = await m.begin();
  const release = holdStart(m.rec);
  const sent = m.agents.send({ sessionId: session.id, text: 'forever' });
  await untilStart(m.rec, 1);
  const made = m.agents.fresh(session.id);
  release();
  const out = await made;
  await sent;
  assert.equal(out.ok, true);
  assert.notEqual(out.session.id, session.id);
  await m.advance(60_000);
  assert.deepEqual(m.rec.sent, []);
  assert.equal(m.rec.closes.length, 1);
  const messages = await m.chat(session.id);
  assert.equal(lastOf(messages).text, STOPPED_LINE);
  assert.equal(messages.some((x) => x.role === 'agent'), false);
});

test('a room deleted while its agent program is still starting ends with nothing running', async (t) => {
  const m = setup(t);
  await m.ready;
  const { session } = await m.begin();
  const release = holdStart(m.rec);
  const sent = m.agents.send({ sessionId: session.id, text: 'forever' });
  await untilStart(m.rec, 1);
  const gone = m.agents.roomRemoved(ROOM);
  release();
  await gone;
  await sent;
  assert.deepEqual(m.rec.sent, []);
  assert.equal(m.rec.closes.length, 1);
  moveAway(m.dir);
  await m.advance(5_000);
  assert.equal(fs.existsSync(path.join(m.dir, 'rooms', ROOM)), false);
});

test('the cards of a deleted room are on disk before roomRemoved answers', async (t) => {
  const m = setup(t);
  await m.ready;
  const { session } = await m.begin();
  await m.agents.send({ sessionId: session.id, text: 'approve' });
  await m.advance(2_000);
  assert.equal(m.sessions.get(session.id).state, 'blocked');
  await m.agents.roomRemoved(ROOM);
  const rows = fs.readFileSync(path.join(m.dir, 'rooms', ROOM, 'requests.jsonl'), 'utf8').trim().split('\n');
  assert.ok(lastOf(rows).includes('"state":"withdrawn"'));
  moveAway(m.dir);
  await m.advance(5_000);
  assert.equal(fs.existsSync(path.join(m.dir, 'rooms', ROOM)), false);
});

test('the room summary is an ordinary turn of that chat', async (t) => {
  // nothing to ask yet
  const none = setup(t);
  await none.ready;
  assert.deepEqual(await none.agents.summarize({ roomId: ROOM, sessionId: null }), { ok: false, reason: SUMMARY_REASONS.noAgent });

  const m = setup(t);
  await m.ready;
  const first = await m.begin();
  const asked = m.agents.summarize({ roomId: ROOM, sessionId: null });
  await m.advance(2_000);
  assert.deepEqual(await asked, { ok: true, summary: SHORT_ANSWER });
  const chat = await m.chat(first.session.id);
  assert.deepEqual(chat.slice(-2).map((x) => [x.role, x.text]), [['you', SUMMARY_REQUEST], ['agent', SHORT_ANSWER]]);

  // two sessions: the newer one is used unless a session is named
  await m.advance(10);
  const second = await m.begin({ name: 'Bob' });
  const newer = m.agents.summarize({ roomId: ROOM, sessionId: null });
  await m.advance(2_000);
  assert.equal((await newer).ok, true);
  assert.equal((await m.chat(second.session.id)).some((x) => x.text === SUMMARY_REQUEST), true);
  assert.equal((await m.chat(first.session.id)).filter((x) => x.text === SUMMARY_REQUEST).length, 1);
  const older = m.agents.summarize({ roomId: ROOM, sessionId: first.session.id });
  await m.advance(2_000);
  assert.equal((await older).ok, true);
  assert.equal((await m.chat(first.session.id)).filter((x) => x.text === SUMMARY_REQUEST).length, 2);

  // busy at once
  await m.agents.send({ sessionId: second.session.id, text: 'forever' });
  await m.advance(1_000);
  assert.deepEqual(await m.agents.summarize({ roomId: ROOM, sessionId: second.session.id }), { ok: false, reason: SUMMARY_REASONS.busy });
  await m.agents.stop(second.session.id);

  // the run does something else when it is asked
  const failing = setup(t);
  await failing.ready;
  const f = await failing.begin();
  failing.rec.summaryHook = (run) => run.send('signed out');
  const failed = failing.agents.summarize({ roomId: ROOM, sessionId: f.session.id });
  await failing.advance(2_000);
  assert.deepEqual(await failed, { ok: false, reason: SUMMARY_REASONS.failed });

  const slow = setup(t);
  await slow.ready;
  const s = await slow.begin();
  slow.rec.summaryHook = (run) => run.send('forever');
  const waited = slow.agents.summarize({ roomId: ROOM, sessionId: s.session.id });
  await slow.advance(SUMMARY_WAIT_MS);
  assert.deepEqual(await waited, { ok: false, reason: SUMMARY_REASONS.slow });
  assert.equal(slow.sessions.get(s.session.id).state, 'working');

  for (const [text, want] of [['x'.repeat(2500), { ok: true, summary: 'x'.repeat(2000) }], ['   ', { ok: false, reason: SUMMARY_REASONS.failed }]]) {
    const big = setup(t);
    await big.ready;
    const b = await big.begin();
    big.rec.summaryHook = (run, options) => {
      big.timer.after(100, () => { options.on.message(text); options.on.turnEnd({ ok: true, stopped: false }); });
    };
    const got = big.agents.summarize({ roomId: ROOM, sessionId: b.session.id });
    await big.advance(500);
    assert.deepEqual(await got, want);
  }
});

test('no log line holds a name, a folder or a chat text', async (t) => {
  const m = setup(t, { dataDir: undefined });
  await m.ready;
  const { session } = await m.begin();
  m.rec.rejectNext = new Error('Claude Code was not found on the PC. Install Claude Code, then start the agent again.');
  await m.agents.send({ sessionId: session.id, text: 'a secret sentence' });
  await m.agents.idle();
  fs.writeFileSync(agentsFile(m.dir), '{ broken');
  const next = setup(t, { dataDir: m.dir });
  await next.ready;
  assert.deepEqual(next.lines, ['The agents file could not be read and was set aside.']);
  assert.deepEqual(next.agents.view(ROOM).agents, []);
  for (const line of [...m.lines, ...next.lines]) assert.ok(!/Ada|secret|projects/.test(line), line);
});

test('a text that waited behind a stopped turn shows as working, and a second stop ends it', async (t) => {
  const m = setup(t);
  await m.ready;
  const { session } = await m.begin();
  await m.agents.send({ sessionId: session.id, text: 'forever' });
  await m.advance(1_000);
  await m.agents.send({ sessionId: session.id, text: 'long' });
  await m.agents.idle();
  await m.agents.stop(session.id);
  await m.advance(400); // the first turn has ended as stopped, the second one runs
  assert.ok(m.events.some((e) => e.type === 'turnEnd' && e.stopped === true));
  assert.equal(m.sessions.get(session.id).state, 'working');
  const before = m.events.filter((e) => e.type === 'delta').length;
  await m.advance(100);
  assert.ok(m.events.filter((e) => e.type === 'delta').length > before, 'the second answer comes');
  assert.equal(m.sessions.get(session.id).state, 'working');
  await m.agents.stop(session.id);
  await m.agents.idle();
  assert.equal(m.sessions.get(session.id).state, 'stopped');
  const ends = m.events.filter((e) => e.type === 'turnEnd');
  assert.deepEqual(ends.map((e) => e.stopped), [true, true]);
  const deltas = m.events.filter((e) => e.type === 'delta').length;
  await m.advance(10_000);
  assert.deepEqual(m.rec.sent, ['forever', 'long']);
  assert.equal(m.events.filter((e) => e.type === 'delta').length, deltas, 'no third turn starts');
  assert.equal(m.sessions.get(session.id).state, 'stopped');
  const messages = await m.chat(session.id);
  assert.deepEqual(messages.filter((x) => x.role === 'notice').map((x) => x.text), [STOPPED_LINE, STOPPED_LINE]);
});

test('a stop with nothing running or waiting does nothing', async (t) => {
  const m = setup(t);
  await m.ready;
  const { session } = await m.begin();
  await m.agents.send({ sessionId: session.id, text: 'hello' });
  await m.advance(2_000);
  assert.equal(m.sessions.get(session.id).state, 'done');
  let before = m.events.length;
  await m.agents.stop(session.id);
  await m.agents.idle();
  assert.equal(m.events.length, before);
  assert.equal(m.sessions.get(session.id).state, 'done');
  await m.agents.send({ sessionId: session.id, text: 'forever' });
  await m.advance(1_000);
  await m.agents.stop(session.id);
  await m.agents.idle();
  assert.equal(m.sessions.get(session.id).state, 'stopped');
  before = m.events.length;
  await m.agents.stop(session.id);
  await m.agents.idle();
  assert.equal(m.events.length, before);
  assert.equal(m.sessions.get(session.id).state, 'stopped');
});

// A runtime whose program asks a card and then ends by itself when the test says so. Its card's signal never aborts, as a
// program that dies without withdrawing it.
function crashingRuntime() {
  const made = [];
  return {
    made,
    name: 'fake',
    async start(options) {
      const run = {
        closes: 0,
        send() {
          options.on.request({ kind: 'approval', tool: 'Write', summary: 'Write the file notes.txt.', detail: 'notes.txt', risky: false, choices: [] }, { signal: new AbortController().signal });
        },
        crash() {
          options.on.trouble({ kind: 'crashed', resetsAt: null });
          options.on.turnEnd({ ok: false, stopped: false });
        },
        async interrupt() {},
        async setModel() {},
        async setPermission() {},
        async close() { run.closes += 1; },
      };
      made.push(run);
      return run;
    },
  };
}

test('a crash while a card waits leaves no waiting card, and the room can be deleted', async (t) => {
  const inner = crashingRuntime();
  const m = setup(t, { inner });
  await m.ready;
  const { session } = await m.begin();
  await m.agents.send({ sessionId: session.id, text: 'write the notes' });
  await m.agents.idle();
  assert.equal(m.agents.counts(ROOM).waiting, 1);
  assert.equal(m.sessions.get(session.id).state, 'blocked');
  inner.made[0].crash();
  await m.agents.idle();
  assert.deepEqual(m.requests.waiting(ROOM), []);
  assert.equal(m.requests.waitingCount(session.id), 0);
  assert.equal(m.sessions.get(session.id).state, 'trouble');
  assert.deepEqual(m.agents.counts(ROOM), { agents: 1, waiting: 0, working: 0 });
  assert.equal(inner.made[0].closes, 1, 'the dead run is closed');
  assert.equal(inner.made.length, 2, 'the program is started again once');
  assert.equal(inner.made[1].closes, 0);
  await m.agents.roomRemoved(ROOM);
  assert.deepEqual(m.agents.view(ROOM).sessions, []);
});

test('send with forAgent shows the person\'s words and hands the agent the longer text', async (t) => {
  const m = setup(t);
  await m.ready;
  const { session } = await m.begin();
  const longer = 'hello\n\nThe person is looking at a window.';
  await m.agents.send({ sessionId: session.id, text: 'hello', forAgent: longer });
  await m.advance(2_000);
  assert.deepEqual(m.rec.sent, [longer]);
  assert.equal((await m.chat(session.id)).find((x) => x.role === 'you').text, 'hello');
});
