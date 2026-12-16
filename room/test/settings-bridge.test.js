// The Settings window's link to the bridge (room/src/settings-bridge.js), tested with stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createSettingsBridge, SETUP_WAIT_MS } from '../src/settings-bridge.js';
import { REASONS, SETUP_ASK_MS } from '../src/link.js';

const OFF = 'The bridge is not connected. Try again when it is connected.';
const LOST = 'The connection to the bridge was lost. Try again when it is back.';
const LATE = 'The bridge did not answer in time. Try again.';

function setup() {
  const calls = { setup: [], rules: [], forget: [], ask: [], send: [], notice: [] };
  const state = { answer: null, sendResult: true };
  const settings = {
    showSetup: (s) => calls.setup.push(s),
    showRules: (rules, name) => calls.rules.push([rules, name]),
    forgetAnswer: (...args) => calls.forget.push(args),
  };
  const agentName = (id) => 'name of ' + id;
  const bridge = createSettingsBridge({
    settings,
    ask: (message) => { calls.ask.push(message); return Promise.resolve(state.answer); },
    send: (message) => { calls.send.push(message); return state.sendResult; },
    notice: (title, body) => calls.notice.push([title, body]),
    agentName,
    offlineReason: OFF,
    unsureReasons: [LOST, LATE],
  });
  return { bridge, calls, state, agentName };
}

test('setup shows the rules it holds, then what the bridge answers', async () => {
  const s = setup();
  const R = { folders: [], account: { kind: 'none', label: '' }, models: [] };
  s.state.answer = { ok: true, message: { type: 'ok', rid: 'r1', result: R } };
  await s.bridge.actions.setup();
  assert.deepEqual(s.calls.rules, [[[], s.agentName]]);
  assert.deepEqual(s.calls.ask, [{ type: 'setup_get' }]);
  assert.deepEqual(s.calls.setup, [{ status: 'ready', result: R }]);
  s.state.answer = { ok: false, reason: OFF };
  await s.bridge.actions.setup();
  assert.deepEqual(s.calls.setup.at(-1), { status: 'offline' });
  s.state.answer = { ok: false, reason: LATE };
  await s.bridge.actions.setup();
  assert.deepEqual(s.calls.setup.at(-1), { status: 'refused', reason: LATE });
});

test('forgetting hands over every answer it can trust, and keeps waiting when it cannot know', async () => {
  assert.deepEqual([REASONS.offline, REASONS.lost, REASONS.timeout], [OFF, LOST, LATE]);
  const s = setup();
  s.state.answer = { ok: true, message: { type: 'ok', rid: 'r1' } };
  await s.bridge.actions.forgetDevices();
  assert.deepEqual(s.calls.forget, [[true]]);
  s.state.answer = { ok: false, reason: 'No.' };
  await s.bridge.actions.forgetDevices();
  s.state.answer = { ok: false, reason: OFF };
  await s.bridge.actions.forgetDevices();
  assert.deepEqual(s.calls.forget.slice(1), [[false, 'No.'], [false, OFF]]);
  s.state.answer = { ok: false, reason: LOST };
  await s.bridge.actions.forgetDevices();
  s.state.answer = { ok: false, reason: LATE };
  await s.bridge.actions.forgetDevices();
  assert.equal(s.calls.forget.length, 3, 'no answer for a lost link or a late bridge');
  assert.equal(s.calls.ask.length, 5);
  assert.ok(s.calls.ask.every((m) => m.type === 'devices_forget' && Object.keys(m).length === 1));
});

const P = {
  settings: { a: 1 }, defaultSpots: {}, grants: [], handsOff: false,
  rules: [{ id: 'ru_a', agentId: 'ag_aaaaaaaaaa', tool: 'Edit', folder: 'C:\\Users\\you\\notes' }, { id: 'ru_b', agentId: 'ag_aaaaaaaaaa', tool: 'Bash', folder: 'C:\\Users\\you\\notes' }],
};

test('a rule is taken back by sending the rules that stay', () => {
  const s = setup();
  s.bridge.prefs(P);
  assert.deepEqual(s.calls.rules.at(-1), [P.rules, s.agentName]);
  s.bridge.actions.removeRule('ru_a');
  assert.deepEqual(s.calls.send, [{ type: 'prefs', preferences: { ...P, rules: [P.rules[1]] } }]);
  s.bridge.actions.removeRule('nope');
  assert.equal(s.calls.send.length, 1);
  assert.deepEqual(s.bridge.preferences, P);
});

test('a rule that cannot be sent says so', () => {
  const s = setup();
  s.bridge.actions.removeRule('ru_a');
  assert.equal(s.calls.send.length, 0);
  assert.equal(s.calls.notice.length, 0);
  s.bridge.prefs(P);
  s.state.sendResult = false;
  s.bridge.actions.removeRule('ru_a');
  assert.deepEqual(s.calls.notice, [['Rule not removed', 'The bridge is not connected, so the rule stays. Pair on the page outside VR, then press Remove again.']]);
});

test('odd preferences change nothing', () => {
  const s = setup();
  s.bridge.prefs(null);
  s.bridge.prefs('x');
  s.bridge.prefs([]);
  assert.equal(s.calls.rules.length, 0);
  s.bridge.prefs({ settings: {} });
  assert.deepEqual(s.calls.rules, [[[], s.agentName]]);
});

test('the module imports nothing', () => {
  const source = fs.readFileSync(new URL('../src/settings-bridge.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bimport\b/);
});

test('the setup asks wait 30 seconds', async () => {
  const limits = [];
  const bridge = createSettingsBridge({
    settings: { showSetup: () => {}, showRules: () => {}, forgetAnswer: () => {} },
    ask: (message, options) => { limits.push([message.type, options]); return Promise.resolve({ ok: true, message: { result: {} } }); },
    send: () => true, notice: () => {}, agentName: () => null, offlineReason: OFF, unsureReasons: [LOST, LATE],
  });
  await bridge.actions.setup();
  await bridge.actions.forgetDevices();
  assert.equal(SETUP_ASK_MS, 30000);
  assert.equal(SETUP_WAIT_MS, SETUP_ASK_MS);
  assert.deepEqual(limits, [['setup_get', { timeoutMs: SETUP_ASK_MS }], ['devices_forget', undefined]]);
});
