// Tests for the tools row of a chat window: what the four buttons read and what a press sends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createAgentTools, TOOL_WORDS, ARM_LIVE_MS } from '../src/agents/agent-tools.js';
import { FOLDER_WORDS } from '../src/agents/folder-picker.js';
import { createRoster } from '../src/agents/roster.js';

const ROOM = 'rm_aaaaaaaaaa';
const A = 'ag_aaaaaaaaaa';
const B = 'ag_bbbbbbbbbb';
const agent = (id, name, extra = {}) => ({ id, name, permission: 'ask', model: 'claude-opus-5-5', ...extra });

function make() {
  const roster = createRoster();
  roster.roomState({
    type: 'room_state', room: { id: ROOM }, agents: [agent(A, 'Ada'), agent(B, 'Bo')],
    sessions: [{ id: 'ss_aaaaaaaaa2', agentId: A, roomId: ROOM, state: 'idle', createdAt: '2026-12-16T02:00:00.000Z' }],
  });
  const env = { sent: [], notices: [], folders: [], ok: true, t: 0 };
  const tools = createAgentTools({
    send: (m) => { if (env.ok) env.sent.push(m); return env.ok; },
    roster,
    notice: (title, body) => env.notices.push([title, body]),
    folders: (id) => env.folders.push(id),
    now: () => env.t,
  });
  const set = (extra) => roster.agent({ agent: agent(A, 'Ada', extra) });
  return { tools, roster, env, set };
}

test('the five buttons of an agent', () => {
  const { tools } = make();
  const want = [{ tool: 'stop', text: 'Stop', warn: false }, { tool: 'fresh', text: 'Start fresh', warn: false },
    { tool: 'model', text: 'Model: Opus', warn: false }, { tool: 'level', text: 'Ask first', warn: false }, { tool: 'folders', text: 'Folders', warn: false }];
  assert.deepEqual(tools.buttons(A), want);
  assert.deepEqual(tools.buttons('ag_zzzzzzzzzz'), want);
});

test('Stop and Start fresh act on the newest chat of the agent', () => {
  const { tools, env } = make();
  assert.deepEqual(tools.press(A, 'stop'), { type: 'agent_stop', sessionId: 'ss_aaaaaaaaa2' });
  assert.deepEqual(tools.press(A, 'fresh'), { type: 'agent_fresh', sessionId: 'ss_aaaaaaaaa2' });
  assert.equal(env.sent.length, 2);
  assert.equal(tools.press(B, 'stop'), null);
  assert.equal(env.sent.length, 2);
  assert.deepEqual(env.notices.at(-1), ['Nothing to stop', 'This agent has no chat in this room yet.']);
});

test('the model button goes round the three models', () => {
  const { tools, set } = make();
  assert.deepEqual(tools.press(A, 'model'), { type: 'agent_set', agentId: A, model: 'claude-sonnet-5-5' });
  set({ model: 'claude-sonnet-5-5' });
  assert.equal(tools.press(A, 'model').model, 'claude-haiku-5-5');
  set({ model: 'claude-haiku-5-5' });
  assert.equal(tools.press(A, 'model').model, 'claude-opus-5-5');
  set({ model: 'claude-other' });
  assert.equal(tools.buttons(A)[2].text, 'Model: Other');
  assert.equal(tools.press(A, 'model').model, 'claude-opus-5-5');
});

test('one press can never reach Automatic', () => {
  const { tools, env, set } = make();
  assert.deepEqual(tools.press(A, 'level'), { type: 'agent_set', agentId: A, permission: 'edits' });
  set({ permission: 'edits' });
  const before = env.sent.length;
  assert.equal(tools.press(A, 'level'), null);
  assert.equal(env.sent.length, before);
  assert.equal(tools.armed(A), true);
  assert.deepEqual(tools.buttons(A)[3], { tool: 'level', text: 'Press again', warn: true });
  assert.deepEqual(env.notices.at(-1), ['Automatic?', 'Automatic: Ada never asks you first. Press the red button again to switch it on. Press anything else to keep it as it is.']);
  env.t += 600;
  assert.deepEqual(tools.press(A, 'level'), { type: 'agent_set', agentId: A, permission: 'none' });
  assert.equal(tools.armed(A), false);
  tools.press(A, 'level');
  assert.equal(tools.armed(A), true);
  assert.equal(tools.press(A, 'model').type, 'agent_set');
  assert.equal(tools.armed(A), false);
  assert.equal(tools.press(A, 'level'), null);
  assert.equal(tools.armed(A), true);
  set({ permission: 'none' });
  tools.disarm();
  assert.deepEqual(tools.press(A, 'level'), { type: 'agent_set', agentId: A, permission: 'ask' });
});

test('nothing disarms by itself, and nothing arms by itself', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { tools, env, set } = make();
  set({ permission: 'edits' });
  tools.press(A, 'level');
  assert.equal(tools.armed(A), true);
  t.mock.timers.tick(3600 * 1000);
  assert.equal(tools.armed(A), true);
  assert.equal(env.sent.length, 0);
  tools.disarm();
  assert.equal(tools.armed(A), false);
  const source = fs.readFileSync(new URL('../src/agents/agent-tools.js', import.meta.url), 'utf8');
  for (const word of ['setTimeout', 'setInterval', 'Date']) assert.ok(!source.includes(word), word);
  assert.equal(source.split('performance').length - 1, 1, 'the page clock is read only as the default of now');
});

test('a press that could not be sent counts as not made', () => {
  const { tools, env, set } = make();
  env.ok = false;
  assert.equal(tools.press(A, 'model'), null);
  env.ok = true;
  set({ permission: 'edits' });
  tools.press(A, 'level');
  env.t += 600;
  env.ok = false;
  assert.equal(tools.press(A, 'level'), null);
  assert.equal(tools.armed(A), true);
});

test('Automatic wears red', () => {
  const { tools, set } = make();
  set({ permission: 'none' });
  assert.deepEqual(tools.buttons(A)[3], { tool: 'level', text: 'Automatic', warn: true });
});

test('a press that could not be sent leaves an armed agent armed', () => {
  const { tools, env, set } = make();
  set({ permission: 'edits' });
  tools.press(A, 'level');
  env.ok = false;
  assert.equal(tools.press(A, 'model'), null);
  assert.equal(tools.armed(A), true);
});

test('Folders asks for the page of that agent and sends nothing', () => {
  const { tools, roster, env, set } = make();
  assert.equal(TOOL_WORDS.folders, FOLDER_WORDS.button);
  assert.equal(tools.press(A, 'folders'), null);
  assert.deepEqual(env.sent, []);
  assert.deepEqual(env.notices, []);
  assert.deepEqual(env.folders, [A]);
  set({ permission: 'edits' });
  tools.press(A, 'level');
  assert.equal(tools.armed(A), true);
  assert.equal(tools.press(A, 'folders'), null);
  assert.equal(tools.armed(A), false);
  assert.deepEqual(env.folders, [A, A]);
  assert.deepEqual(env.sent, []);
  const plain = createAgentTools({ send: (m) => env.sent.push(m), roster, notice: () => {} });
  assert.equal(plain.press(A, 'folders'), null);
});

test('a press of anything else takes the arming back and tells the listeners', () => {
  const { tools, env, set } = make();
  set({ permission: 'edits' });
  const told = [];
  tools.onChange((id) => told.push(id));
  tools.press(A, 'level');
  tools.pressedElsewhere(); // the end of the arming press itself
  assert.equal(tools.armed(A), true);
  told.length = 0;
  tools.pressedElsewhere(); // a press on the log, a card, the panel, Settings, another window
  assert.equal(tools.armed(A), false);
  assert.deepEqual(told, [A]);
  assert.deepEqual(tools.buttons(A)[3], { tool: 'level', text: 'Edits OK', warn: false });
  assert.equal(env.sent.length, 0);
  told.length = 0;
  tools.pressedElsewhere();
  assert.deepEqual(told, [], 'nothing armed: nobody is told');
});

test('two presses of the level button in a row still reach Automatic', () => {
  const { tools, env, set } = make();
  set({ permission: 'edits' });
  assert.equal(tools.press(A, 'level'), null);
  tools.pressedElsewhere();
  env.t += 600;
  assert.deepEqual(tools.press(A, 'level'), { type: 'agent_set', agentId: A, permission: 'none' });
  tools.pressedElsewhere();
  assert.deepEqual(env.sent, [{ type: 'agent_set', agentId: A, permission: 'none' }]);
});

test('arm, another press, level: armed again and nothing sent', () => {
  const { tools, env, set, roster } = make();
  set({ permission: 'edits' });
  tools.press(A, 'level');
  tools.pressedElsewhere();
  tools.pressedElsewhere();
  assert.equal(tools.press(A, 'level'), null);
  tools.pressedElsewhere();
  assert.equal(tools.armed(A), true);
  assert.deepEqual(env.sent, []);
  // Level of another agent: the first is taken back and the second armed.
  roster.agent({ agent: agent(B, 'Bo', { permission: 'edits' }) });
  assert.equal(tools.press(B, 'level'), null);
  tools.pressedElsewhere();
  assert.equal(tools.armed(A), false);
  assert.equal(tools.armed(B), true);
  assert.deepEqual(env.sent, []);
});

test('a second press within 0.6 seconds of the arming sets nothing and keeps the arming', () => {
  const { tools, env, set } = make();
  assert.equal(ARM_LIVE_MS, 600);
  set({ permission: 'edits' });
  const told = [];
  tools.onChange((id) => told.push(id));
  env.t = 0;
  assert.equal(tools.press(A, 'level'), null);
  tools.pressedElsewhere();
  const notices = env.notices.length;
  told.length = 0;
  env.t = 599;
  assert.equal(tools.press(A, 'level'), null);
  assert.deepEqual(env.sent, []);
  assert.equal(env.notices.length, notices, 'no notice');
  assert.deepEqual(told, [], 'nothing changes its look');
  assert.equal(tools.armed(A), true);
  assert.deepEqual(tools.buttons(A)[3], { tool: 'level', text: 'Press again', warn: true });
  tools.pressedElsewhere(); // the end of the early press itself
  assert.equal(tools.armed(A), true);
  env.t = 600;
  assert.deepEqual(tools.press(A, 'level'), { type: 'agent_set', agentId: A, permission: 'none' });
  assert.deepEqual(env.sent, [{ type: 'agent_set', agentId: A, permission: 'none' }]);
  assert.equal(tools.armed(A), false);
});

test("an early press does not move the arming's time", () => {
  const { tools, env, set } = make();
  set({ permission: 'edits' });
  env.t = 0;
  tools.press(A, 'level');
  tools.pressedElsewhere();
  env.t = 300;
  assert.equal(tools.press(A, 'level'), null);
  tools.pressedElsewhere();
  assert.deepEqual(env.sent, []);
  env.t = 650;
  assert.deepEqual(tools.press(A, 'level'), { type: 'agent_set', agentId: A, permission: 'none' });
});
