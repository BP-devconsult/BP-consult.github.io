// Tests for where typed text goes: the chat window that holds the typing, else a name the room asked for, else the chat panel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ASK_TEXT_MS, TEXT_WORDS, createTextTarget } from '../src/text-target.js';

const ASK_BODY = 'Point at the message box under the chat and pull the trigger, then type and press Enter.';

function setup({ withAgents = true } = {}) {
  const calls = [];
  const state = { chatAnswer: true };
  const agents = { target: null, typing: (t, a) => calls.push(['chat.typing', t, a]), typed: (t) => { calls.push(['chat.typed', t]); return state.chatAnswer; } };
  const panel = { typing: (t, a) => calls.push(['panel.typing', t, a]), notice: (title, body) => calls.push(['notice', title, body]) };
  const deliver = (t) => { calls.push(['deliver', t]); return true; };
  const timers = [];
  const later = (ms, fn) => { const x = { ms, fn, off: false }; timers.push(x); return () => { x.off = true; }; };
  const run = () => timers.filter((x) => !x.off).forEach((x) => x.fn());
  const target = createTextTarget({ agents: withAgents ? agents : null, panel, deliver, later });
  return { target, agents, calls, timers, run, state };
}

const settled = async (p) => {
  let done = false;
  let value;
  p.then((v) => { done = true; value = v; });
  await new Promise(setImmediate);
  return { done, value };
};

test('the numbers and the words', () => {
  assert.equal(ASK_TEXT_MS, 120000);
  assert.equal(TEXT_WORDS.askBody(''), ASK_BODY);
  assert.equal(TEXT_WORDS.askBody('Launch'), ASK_BODY + ' The name now is "Launch".');
  assert.equal(TEXT_WORDS.askTimeoutBody, 'Nothing was typed for two minutes, so nothing changed. Press the button again when you want to type.');
  assert.ok(Object.isFrozen(TEXT_WORDS));
});

test('with no ask and no chat target, typed text goes to the panel as today', () => {
  const { target, calls } = setup();
  assert.equal(target.send('Hello'), true);
  assert.deepEqual(calls, [['deliver', 'Hello']]);
  calls.length = 0;
  target.typing('He', true);
  assert.deepEqual(calls, [['panel.typing', 'He', true]]);
});

test('a chat window that holds the typing gets the text', () => {
  const { target, agents, calls, state } = setup();
  agents.target = 'pl_aaaaaaaaaa';
  target.typing('Fi', true);
  assert.deepEqual(calls, [['chat.typing', 'Fi', true]]);
  calls.length = 0;
  assert.equal(target.send('Fix the test.'), true);
  assert.deepEqual(calls, [['chat.typed', 'Fix the test.']]);
  calls.length = 0;
  state.chatAnswer = false;
  assert.equal(target.send('Again'), false);
  assert.deepEqual(calls, [['chat.typed', 'Again']]);
});

test('a name the room asked for is typed in the panel box, and a chat window keeps its own text', async () => {
  const { target, agents, calls, timers } = setup();
  agents.target = null;
  const p = target.askText({ title: 'Rename the room', initial: 'Launch' });
  assert.deepEqual(calls, [['notice', 'Rename the room', ASK_BODY + ' The name now is "Launch".']]);
  assert.equal(target.asking, 'Rename the room');
  calls.length = 0;
  target.typing('La', true);
  assert.deepEqual(calls, [['panel.typing', 'La', true]]);
  calls.length = 0;
  agents.target = 'pl_aaaaaaaaaa';
  target.typing('Fi', true);
  assert.deepEqual(calls, [['panel.typing', '', false], ['chat.typing', 'Fi', true]]);
  calls.length = 0;
  assert.equal(target.send('Fix the test.'), true);
  assert.deepEqual(calls, [['chat.typed', 'Fix the test.']]);
  assert.equal((await settled(p)).done, false);
  assert.equal(target.asking, 'Rename the room');
  agents.target = null;
  calls.length = 0;
  assert.equal(target.send('Launch two'), true);
  assert.deepEqual(await settled(p), { done: true, value: 'Launch two' });
  assert.deepEqual(calls, []);
  assert.equal(target.asking, null);
  assert.equal(timers[0].off, true);
});

test('an ask with no answer ends after two minutes, and says so', async () => {
  const { target, calls, timers, run } = setup();
  const p = target.askText({ title: 'Name the new room' });
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 120000);
  run();
  assert.deepEqual(await settled(p), { done: true, value: null });
  assert.deepEqual(calls[calls.length - 1], ['notice', 'Name the new room', 'Nothing was typed for two minutes, so nothing changed. Press the button again when you want to type.']);
  calls.length = 0;
  target.send('later');
  assert.deepEqual(calls, [['deliver', 'later']]);
});

test('a second ask ends the first, and cancel ends an ask quietly', async () => {
  const { target, calls, timers } = setup();
  const p1 = target.askText({ title: 'A' });
  const p2 = target.askText({ title: 'B' });
  assert.deepEqual(await settled(p1), { done: true, value: null });
  assert.equal(timers[0].off, true);
  assert.equal(target.asking, 'B');
  const before = calls.length;
  assert.equal(target.cancel(), true);
  assert.deepEqual(await settled(p2), { done: true, value: null });
  assert.equal(calls.length, before);
  assert.equal(target.cancel(), false);
});

test('the caret moves with the typing, and no window keeps a stale one', () => {
  const { target, agents, calls } = setup();
  agents.target = 'pl_aaaaaaaaaa';
  target.typing('a', true);
  agents.target = null;
  target.typing('ab', true);
  assert.deepEqual(calls.slice(-2), [['chat.typing', '', false], ['panel.typing', 'ab', true]]);
  calls.length = 0;
  target.typing('', false);
  assert.deepEqual(calls, [['panel.typing', '', false]]);
});

test('with no chat windows at all', () => {
  const { target, calls } = setup({ withAgents: false });
  assert.equal(target.send('Hi'), true);
  target.typing('H', true);
  assert.deepEqual(calls, [['deliver', 'Hi'], ['panel.typing', 'H', true]]);
});

test('askText needs no this', async () => {
  const { target } = setup();
  const { askText, send } = target;
  const p = askText({ title: 'T' });
  send('x');
  assert.deepEqual(await settled(p), { done: true, value: 'x' });
});
