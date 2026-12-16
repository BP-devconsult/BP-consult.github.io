// The scripted stand-in agent: its timer, its script word for word, and the contract every runtime passes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  APPROVE_ALLOWED, APPROVE_DENIED, APPROVE_FIRST, APPROVE_REQUEST, CODE_ANSWER, FOREVER_TEXT, HELP_ANSWER, LONG_ANSWER,
  QUESTION_NONE, REMEMBER_NONE, RISKY_ALLOWED, RISKY_FIRST, RISKY_REQUEST, SHORT_ANSWER, START_MS, THINK_MS, WORD_MS,
  createFakeRuntime, manualTimer,
} from '../agents/fake-runtime.js';
import { events, runtimeContract, until, baseOptions } from './runtime-contract.js';

runtimeContract('the stand-in', () => {
  const timer = manualTimer();
  return {
    runtime: createFakeRuntime({ timer }),
    advance: (ms) => timer.advance(ms),
    cues: { short: 'hello', approval: 'approve', question: 'question', forever: 'forever', trouble: { signed_out: 'signed out', offline: 'offline', limit: 'limit', crashed: 'crash' } },
  };
});

const ALLOW = () => Promise.resolve({ choice: 'allow' });
/** A run on a manual timer. `handlers` as in `events`. */
async function begin(handlers, over, memory) {
  const timer = manualTimer();
  const runtime = createFakeRuntime({ timer, memory });
  const ev = events(handlers);
  const run = await runtime.start(baseOptions(ev.on, over));
  const done = (n = 1) => until((ms) => timer.advance(ms), () => ev.list.filter(([name]) => name === 'turnEnd').length >= n);
  const messages = () => ev.list.filter(([n]) => n === 'message').map(([, v]) => v);
  return { timer, runtime, run, done, messages, requests: () => ev.list.filter(([n]) => n === 'request').map(([, v]) => v), ...ev };
}
const say = async (h, text, n = 1) => { h.run.send(text); await h.done(n); };

test('the manual timer runs what falls due, in order, and nothing else', async () => {
  const timer = manualTimer();
  const ran = [];
  timer.after(100, () => ran.push('a'));
  timer.after(50, () => ran.push('b'));
  timer.after(100, () => ran.push('c'));
  const cancel = timer.after(60, () => ran.push('x'));
  cancel();
  assert.equal(timer.pending(), 3);
  await timer.advance(99);
  assert.deepEqual(ran, ['b']);
  assert.equal(timer.now(), START_MS + 99);
  await timer.advance(1);
  assert.deepEqual(ran, ['b', 'a', 'c']);
  assert.equal(timer.pending(), 0);
});

test('the short answer, word by word, on time', async () => {
  const h = await begin();
  h.run.send('hello');
  await h.timer.advance(299);
  assert.equal(h.list.filter(([n]) => n === 'delta').length, 0);
  await h.timer.advance(1);
  assert.deepEqual(h.list.filter(([n]) => n === 'delta').map(([, v]) => v), ['I ']);
  await h.timer.advance(339);
  assert.equal(h.list.filter(([n]) => n === 'turnEnd').length, 0);
  await h.timer.advance(1);
  assert.equal(h.list.filter(([n]) => n === 'turnEnd').length, 1);
  assert.equal(h.list.filter(([n]) => n === 'delta').length, SHORT_ANSWER.match(/\S+\s*/g).length);
  assert.equal(h.list.filter(([n]) => n === 'delta').length, 18);
  assert.equal(THINK_MS + 17 * WORD_MS, 640);
  assert.deepEqual(h.messages(), [SHORT_ANSWER]);
});

test('a trigger is the whole text, in any case, with a full stop or not', async () => {
  const h = await begin({ request: ALLOW });
  await say(h, '  Approve. ');
  assert.deepEqual(h.requests(), [APPROVE_REQUEST]);
  const g = await begin({ request: ALLOW });
  await say(g, 'please approve');
  assert.deepEqual(g.messages(), [SHORT_ANSWER]);
  assert.deepEqual(g.requests(), []);
});

test('help, long and code answer with their texts', async () => {
  assert.equal(LONG_ANSWER.split(' ').length, 280);
  assert.ok(LONG_ANSWER.startsWith('Sentence 1 of the long answer'));
  assert.ok(LONG_ANSWER.endsWith('Sentence 20 of the long answer tells you a little more about the room.'));
  for (const [cue, text] of [['help', HELP_ANSWER], ['long', LONG_ANSWER], ['code', CODE_ANSWER]]) {
    const h = await begin();
    await say(h, cue);
    assert.deepEqual(h.messages(), [text]);
    assert.equal(h.list.filter(([n]) => n === 'delta').map(([, v]) => v).join(''), text);
  }
  assert.ok(CODE_ANSWER.includes('```js\nconst size = 2;\n```'));
  assert.ok(CODE_ANSWER.endsWith('C:\\Users\\you\\projects\\room\\src\\main.js and you can try it now.'));
});

test('an approval: first text, card, then the allowed or denied text', async () => {
  const cases = [
    [{ choice: 'allow' }, APPROVE_ALLOWED],
    [{ choice: 'deny' }, APPROVE_DENIED],
    [{ choice: 'deny', text: 'Use the docs folder.' }, 'I did not write notes.txt, as you asked. You told me: Use the docs folder.'],
    [{ choice: 'maybe' }, APPROVE_DENIED],
  ];
  for (const [answer, second] of cases) {
    const h = await begin({ request: () => Promise.resolve(answer) });
    await say(h, 'approve');
    assert.deepEqual(h.messages(), [APPROVE_FIRST, second]);
  }
  const rejected = await begin({ request: () => Promise.reject(new Error('no')) });
  await say(rejected, 'approve');
  assert.deepEqual(rejected.messages(), [APPROVE_FIRST, APPROVE_DENIED]);
  const risky = await begin({ request: ALLOW });
  await say(risky, 'risky');
  assert.deepEqual(risky.messages(), [RISKY_FIRST, RISKY_ALLOWED]);
  assert.deepEqual(risky.requests(), [RISKY_REQUEST]);
  assert.equal(risky.requests()[0].risky, true);
});

test('the permission level decides which cards are asked', async () => {
  const asked = async (permission, cue, change) => {
    const h = await begin({ request: ALLOW }, { permission });
    if (change) await h.run.setPermission(change);
    await say(h, cue);
    return { requests: h.requests().length, messages: h.messages() };
  };
  assert.deepEqual(await asked('edits', 'approve'), { requests: 0, messages: [APPROVE_FIRST, APPROVE_ALLOWED] });
  assert.equal((await asked('edits', 'risky')).requests, 1);
  assert.deepEqual(await asked('none', 'approve'), { requests: 0, messages: [APPROVE_FIRST, APPROVE_ALLOWED] });
  assert.deepEqual(await asked('none', 'risky'), { requests: 0, messages: [RISKY_FIRST, RISKY_ALLOWED] });
  assert.equal((await asked('ask', 'approve')).requests, 1);
  assert.equal((await asked('ask', 'risky')).requests, 1);
  assert.equal((await asked('ask', 'risky', 'none')).requests, 0);
  for (const level of ['ask', 'edits', 'none']) assert.equal((await asked(level, 'question')).requests, 1);
});

test('a question: the choice or the person own words', async () => {
  for (const [answer, text] of [[{ choice: 1 }, 'You chose: Green.'], [{ choice: 0, text: 'Make it purple.' }, 'You chose: Make it purple.'], [{ choice: 7 }, QUESTION_NONE]]) {
    const h = await begin({ request: () => Promise.resolve(answer) });
    await say(h, 'question');
    assert.deepEqual(h.messages(), ['I have a question for you.', text]);
  }
});

test('which model tells the model and the level, after a change too', async () => {
  const h = await begin();
  await say(h, 'which model');
  await h.run.setModel('claude-sonnet-5-5');
  await h.run.setPermission('edits');
  await say(h, 'which model', 2);
  assert.deepEqual(h.messages(), [
    'I am using the model claude-opus-5-5 at the permission level ask.',
    'I am using the model claude-sonnet-5-5 at the permission level edits.',
  ]);
});

test('the limit resets two hours later', async () => {
  const h = await begin();
  await say(h, 'limit');
  assert.equal(h.list.find(([n]) => n === 'trouble')[1].resetsAt, '2026-12-16T14:00:00.300Z');
});

test('a session id counts up, and a resumed session remembers what was said, across a restart', async () => {
  const memory = new Map();
  const one = await begin({}, {}, memory);
  await say(one, 'hello');
  await say(one, 'long', 2);
  assert.equal(one.list.find(([n]) => n === 'sdkSession')[1], 'fake-session-1');
  await one.run.close();
  const timer = manualTimer();
  const second = createFakeRuntime({ timer, memory });
  const ev = events();
  const resumed = await second.start(baseOptions(ev.on, { resume: 'fake-session-1' }));
  resumed.send('remember');
  await until((ms) => timer.advance(ms), () => ev.list.some(([n]) => n === 'turnEnd'));
  assert.deepEqual(ev.list.filter(([n]) => n === 'message').map(([, v]) => v), ['Before this you said: "hello", "long".']);
  const ev2 = events();
  const fresh = await second.start(baseOptions(ev2.on));
  fresh.send('remember');
  await until((ms) => timer.advance(ms), () => ev2.list.some(([n]) => n === 'turnEnd'));
  assert.equal(ev2.list.find(([n]) => n === 'sdkSession')[1], 'fake-session-2');
  assert.deepEqual(ev2.list.filter(([n]) => n === 'message').map(([, v]) => v), [REMEMBER_NONE]);
});

test('forever writes until it is stopped', async () => {
  const h = await begin();
  h.run.send('forever');
  await h.timer.advance(10_000);
  const deltas = h.list.filter(([n]) => n === 'delta').map(([, v]) => v);
  assert.equal(deltas.length, 1 + Math.floor((10_000 - 300) / 250));
  assert.equal(deltas.length, 39);
  assert.equal(h.messages().length, 0);
  assert.ok(deltas.join('').startsWith(FOREVER_TEXT + FOREVER_TEXT));
  await h.run.interrupt();
  assert.deepEqual(h.messages(), [deltas.join('')]);
  assert.equal(h.timer.pending(), 0);
});

test('bad start options are refused in plain words', async () => {
  const runtime = createFakeRuntime({ timer: manualTimer() });
  await assert.rejects(runtime.start(baseOptions(events().on, { permission: 'all' })), (error) => error instanceof TypeError
    && error.message === 'The start option "permission" must be one of: ask, edits, none.');
});
