// Tests of opening a folder of the list to an agent: only from the headset, only what the config allows, also at every
// later start of the agent, and never a folder in a log line. All on the stand-in runtime and a timer moved by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAgents, FOLDER_REASONS } from '../agents/agents.js';
import { createSessionStore } from '../agents/sessions.js';
import { createRequests } from '../agents/requests.js';
import { createPermissions } from '../agents/permissions.js';
import { checkStartOptions } from '../agents/runtime.js';
import { createFakeRuntime, manualTimer } from '../agents/fake-runtime.js';
import { hasRawShape } from '../plain.js';
import { readJson } from '../store/json-file.js';

const ROOM = 'rm_aaaaaaaaaa';
const PROJECTS = 'C:\\Users\\you\\projects';
const NOTES = 'C:\\Users\\you\\notes';
const ALLOWED = new Map([['c:\\users\\you\\projects', PROJECTS], ['c:\\users\\you\\notes', NOTES], ['d:\\work', 'D:\\work']]);
const NOT_LISTED = 'That folder is not on the list of folders agents may work in. Add it to "folders" in config.json on the PC, restart the bridge, then try again.';

function standInRule(allowed) {
  const rule = { calls: 0, check(p) { rule.calls++; return typeof p === 'string' && allowed.has(p.toLowerCase()) ? { ok: true, path: allowed.get(p.toLowerCase()) } : { ok: false, reason: NOT_LISTED }; } };
  return rule;
}

function setup(t, { dataDir, allowed = ALLOWED, memory = new Map() } = {}) {
  const made = dataDir === undefined;
  const dir = dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'vr-open-folder-'));
  if (made) t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const timer = manualTimer();
  const lines = [];
  const log = (l) => lines.push(l);
  const sessions = createSessionStore({ dataDir: dir, timer, log });
  const requests = createRequests({ dataDir: dir, timer, log });
  const list = [];
  const preferences = { rules: () => list.map((r) => ({ ...r })), addRule: async (r) => { const rule = { id: `rule-${list.length + 1}`, ...r }; list.push(rule); return { ...rule }; } };
  const folderRule = standInRule(allowed);
  const permissions = createPermissions({ preferences, folderRule });
  const inner = createFakeRuntime({ timer, memory });
  const starts = [];
  const closes = [];
  const runtime = {
    name: 'fake',
    async start(options) {
      starts.push(options);
      const run = await inner.start(options);
      return { ...run, close: async () => { closes.push(options); return run.close(); } };
    },
  };
  const agents = createAgents({ dataDir: dir, runtime, sessions, requests, permissions, folderRule, timer, defaults: { model: 'claude-opus-5-5', effort: 'medium' }, log });
  const events = [];
  agents.onEvent((e) => events.push(e));
  const advance = async (ms) => { await timer.advance(ms); await agents.idle(); };
  const ready = agents.open([ROOM]).then(() => agents.idle());
  const begin = async () => {
    const out = await agents.start({ name: 'Ada', cwd: PROJECTS, model: 'claude-opus-5-5', permission: 'ask', roomId: ROOM, deviceKind: 'headset' });
    await agents.idle();
    return out;
  };
  const chat = async (sessionId) => (await sessions.page(sessionId, null)).messages;
  return { dir, agents, folderRule, starts, closes, events, lines, memory, advance, ready, begin, chat, sessions };
}
const open = (m, agentId, p, ...kind) => m.agents.openFolder({ agentId, path: p, deviceKind: kind.length > 0 ? kind[0] : 'headset' });
const agentEvents = (m) => m.events.filter((e) => e.type === 'agent');
const lastOf = (list) => list[list.length - 1];
const agentsFile = (dir) => path.join(dir, 'agents.json');

test('a folder of the list is opened from the headset, and the next message runs there with its memory', async (t) => {
  const m = setup(t);
  await m.ready;
  const { agent, session } = await m.begin();
  await m.agents.send({ sessionId: session.id, text: 'hello' });
  await m.advance(2_000);
  assert.equal(m.starts.length, 1);
  assert.deepEqual(m.starts[0].folders, []);
  const out = await open(m, agent.id, 'c:\\users\\you\\NOTES');
  assert.equal(out.ok, true);
  assert.deepEqual(out.agent.folders, [NOTES]);
  assert.deepEqual(lastOf(agentEvents(m)).agent, out.agent);
  assert.deepEqual((await readJson(agentsFile(m.dir))).value.agents[0].folders, [NOTES]);
  assert.equal(m.closes.length, 1);
  await m.agents.send({ sessionId: session.id, text: 'remember' });
  await m.advance(2_000);
  assert.equal(m.starts.length, 2);
  assert.equal(checkStartOptions(m.starts[1]), null);
  assert.deepEqual(m.starts[1].folders, [NOTES]);
  assert.equal(m.starts[1].cwd, PROJECTS);
  assert.notEqual(m.starts[1].resume, null);
  assert.equal(m.starts[1].resume, m.sessions.get(session.id).sdkSessionId);
  assert.equal(lastOf(await m.chat(session.id)).text, 'Before this you said: "hello".');
});

test('break-it: a folder the config does not allow is never opened', async (t) => {
  const m = setup(t);
  await m.ready;
  const { agent, session } = await m.begin();
  const before = agentEvents(m).length;
  for (const p of ['C:\\Users\\you\\secret', 'C:\\Users\\you\\projects\\..\\secret']) {
    assert.deepEqual(await open(m, agent.id, p), { ok: false, reason: NOT_LISTED });
  }
  assert.equal((await readJson(agentsFile(m.dir))).value.agents[0].folders, undefined);
  assert.equal(agentEvents(m).length, before);
  assert.equal(m.closes.length, 0);
  await m.agents.send({ sessionId: session.id, text: 'hello' });
  await m.advance(2_000);
  assert.deepEqual(m.starts[0].folders, []);
});

test('break-it: a phone cannot open a folder', async (t) => {
  const m = setup(t);
  await m.ready;
  const { agent } = await m.begin();
  const before = agentEvents(m).length;
  const calls = m.folderRule.calls;
  for (const kind of ['phone', undefined]) {
    assert.deepEqual(await open(m, agent.id, NOTES, kind), { ok: false, reason: FOLDER_REASONS.headsetOnly });
  }
  assert.equal(m.folderRule.calls, calls);
  assert.equal((await readJson(agentsFile(m.dir))).value.agents[0].folders, undefined);
  assert.equal(agentEvents(m).length, before);
  assert.equal(m.closes.length, 0);
});

test('break-it: a folder taken off the list is not handed to the agent any more', async (t) => {
  const first = setup(t);
  await first.ready;
  const { agent, session } = await first.begin();
  await open(first, agent.id, NOTES);
  await open(first, agent.id, 'D:\\work');
  await first.advance(0);
  await first.agents.close();
  const narrow = new Map([['c:\\users\\you\\projects', PROJECTS], ['d:\\work', 'D:\\work']]);
  const second = setup(t, { dataDir: first.dir, allowed: narrow, memory: first.memory });
  await second.ready;
  assert.deepEqual(second.agents.view(ROOM).agents[0].folders, [NOTES, 'D:\\work']);
  await second.agents.send({ sessionId: session.id, text: 'hello' });
  await second.advance(2_000);
  assert.deepEqual(second.starts[0].folders, ['D:\\work']);
});

test('a busy agent gets no new folder until it is done', async (t) => {
  const m = setup(t);
  await m.ready;
  const { agent, session } = await m.begin();
  await m.agents.send({ sessionId: session.id, text: 'forever' });
  await m.advance(1_000);
  assert.deepEqual(await open(m, agent.id, NOTES), { ok: false, reason: FOLDER_REASONS.busy });
  assert.equal(m.closes.length, 0);
  assert.equal(m.sessions.get(session.id).state, 'working');
  await m.agents.stop(session.id);
  await m.agents.idle();
  assert.equal((await open(m, agent.id, NOTES)).ok, true);
  await m.agents.send({ sessionId: session.id, text: 'approve' });
  await m.advance(2_000);
  assert.equal(m.sessions.get(session.id).state, 'blocked');
  assert.deepEqual(await open(m, agent.id, 'D:\\work'), { ok: false, reason: FOLDER_REASONS.busy });
});

test('its own folder, or one opened before, changes nothing', async (t) => {
  const m = setup(t);
  await m.ready;
  const { agent } = await m.begin();
  const before = agentEvents(m).length;
  const a = await open(m, agent.id, NOTES);
  const b = await open(m, agent.id, NOTES);
  assert.equal(a.ok && b.ok, true);
  assert.deepEqual(b.agent.folders, [NOTES]);
  assert.equal(agentEvents(m).length, before + 1);
  const own = await open(m, agent.id, PROJECTS);
  assert.equal(own.ok, true);
  assert.deepEqual(own.agent.folders, [NOTES]);
  assert.equal(agentEvents(m).length, before + 1);
});

test('an agent the bridge does not know', async (t) => {
  const m = setup(t);
  await m.ready;
  assert.deepEqual(await open(m, 'ag_zzzzzzzzzz', NOTES), { ok: false, reason: FOLDER_REASONS.unknown });
});

test('an agent saved before has no opened folders and starts as before', async (t) => {
  const first = setup(t);
  await first.ready;
  const { agent, session } = await first.begin();
  await first.agents.close();
  const record = { ...(await readJson(agentsFile(first.dir))).value.agents[0] };
  delete record.folders;
  fs.writeFileSync(agentsFile(first.dir), JSON.stringify({ schema: 1, agents: [record] }));
  const second = setup(t, { dataDir: first.dir, memory: first.memory });
  await second.ready;
  assert.deepEqual(second.agents.view(ROOM).agents.map((a) => a.id), [agent.id]);
  await second.agents.send({ sessionId: session.id, text: 'hello' });
  await second.advance(2_000);
  assert.deepEqual(second.starts[0].folders, []);
});

test('break-it: no log line holds a folder', async (t) => {
  const m = setup(t);
  await m.ready;
  const { agent, session } = await m.begin();
  await m.agents.send({ sessionId: session.id, text: 'hello' });
  await m.advance(2_000);
  await open(m, agent.id, NOTES);
  await open(m, agent.id, 'C:\\Users\\you\\secret');
  await open(m, agent.id, 'D:\\work', 'phone');
  const all = JSON.stringify(m.lines);
  for (const word of ['notes', 'secret', 'Users', 'D:']) assert.equal(all.includes(word), false, word);
});

test('every sentence reads as plain words', () => {
  for (const sentence of Object.values(FOLDER_REASONS)) {
    assert.equal(hasRawShape(sentence), false);
    assert.equal(sentence.includes('—'), false);
    assert.ok(sentence.endsWith('.'));
  }
});
