// Tests of the cards that wait for the person. Break-it test: nothing answers a card by itself, and silence is never a yes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequests, REASONS, LISTENER_FAILED } from '../agents/requests.js';
import { manualTimer } from '../agents/fake-runtime.js';
import { RECORDS } from '../../shared/protocol.js';
import { check } from '../../shared/shape.js';

const ROOM = 'rm_aaaaaaaaaa';
const SA = 'ss_aaaaaaaaaa';
const SB = 'ss_bbbbbbbbbb';
const APPROVAL = { kind: 'approval', tool: 'Write', summary: 'Write a file named notes.txt.', detail: 'notes.txt', risky: false, choices: [] };
const RISKY = { ...APPROVAL, tool: 'Bash', summary: 'Run a command.', detail: 'rm -rf old-build', risky: true };
const QUESTION = { kind: 'question', tool: 'AskUserQuestion', summary: 'Which color?', detail: '', risky: false, choices: ['Blue', 'Green', 'Orange'] };
const ASK_FIRST = { ...APPROVAL, kind: 'ask_first' };
const flush = () => new Promise((r) => setImmediate(r));
/** Waits until the file holds `count` lines: a withdrawal is written after it is decided. */
async function untilLines(fileLines, count) {
  for (let i = 0; i < 400 && fileLines().length < count; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(fileLines().length, count);
}

function track(promise) {
  const state = { settled: false, value: undefined };
  promise.then((value) => { state.settled = true; state.value = value; });
  return state;
}

function setup(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vr-requests-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const timer = manualTimer();
  const lines = [];
  const requests = createRequests({ dataDir, timer, log: (l) => lines.push(l) });
  const file = path.join(dataDir, 'rooms', ROOM, 'requests.jsonl');
  const fileLines = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  const live = () => new AbortController().signal;
  const open = (request, sessionId = SA, signal = live()) => requests.open({ roomId: ROOM, sessionId, request, signal });
  return { dataDir, timer, lines, requests, file, fileLines, open };
}

test('a card is made, kept and told', async (t) => {
  const { requests, open, fileLines } = setup(t);
  const told = [];
  requests.onChange((r) => told.push(r));
  const { record } = await open(APPROVAL);
  assert.equal(check(record, RECORDS.Request), null);
  assert.equal(record.state, 'waiting');
  assert.equal(record.t, '2026-12-16T12:00:00.000Z');
  assert.deepEqual(told, [record]);
  assert.deepEqual(requests.waiting(ROOM), [record]);
  assert.equal(requests.waitingCount(SA), 1);
  assert.equal(fileLines().length, 1);
  assert.equal(fileLines()[0].id, record.id);
  assert.deepEqual(requests.get(record.id), record);
});

test('allow, deny with words, and always each close the card and reach the agent', async (t) => {
  const { requests, open, fileLines } = setup(t);
  const told = [];
  const a = await open(APPROVAL);
  const b = await open(APPROVAL);
  const c = await open(APPROVAL);
  requests.onChange((r) => told.push(r));
  const pa = track(a.answer);
  const pb = track(b.answer);
  const pc = track(c.answer);
  const ra = await requests.answer({ requestId: a.record.id, choice: 'allow', from: 'headset' });
  assert.equal(ra.ok, true);
  assert.equal(ra.record.state, 'allowed');
  assert.deepEqual(ra.record.answer, { choice: 'allow' });
  assert.equal(ra.record.answeredFrom, 'headset');
  await flush();
  assert.deepEqual(pa.value, { choice: 'allow' });
  const rb = await requests.answer({ requestId: b.record.id, choice: 'deny', text: 'Use the docs folder.', from: 'headset' });
  assert.equal(rb.record.state, 'denied');
  await flush();
  assert.deepEqual(pb.value, { choice: 'deny', text: 'Use the docs folder.' });
  const rc = await requests.answer({ requestId: c.record.id, choice: 'always', from: 'headset' });
  assert.equal(rc.record.state, 'allowed');
  assert.equal(rc.choice, 'always');
  await flush();
  assert.deepEqual(pc.value, { choice: 'always' });
  assert.equal(told.length, 3);
  assert.equal(fileLines().length, 6);
  assert.deepEqual(requests.waiting(ROOM), []);
});

test('a question takes a choice or the person own words', async (t) => {
  const { requests, open } = setup(t);
  const a = await open(QUESTION);
  const b = await open(QUESTION);
  const pa = track(a.answer);
  const pb = track(b.answer);
  const ra = await requests.answer({ requestId: a.record.id, choice: 1, from: 'phone' });
  assert.equal(ra.record.state, 'answered');
  const rb = await requests.answer({ requestId: b.record.id, choice: -1, text: 'Make it purple.', from: 'headset' });
  assert.equal(rb.record.state, 'answered');
  await flush();
  assert.deepEqual(pa.value, { choice: 1 });
  assert.deepEqual(pb.value, { choice: -1, text: 'Make it purple.' });
});

test('answers that do not fit are refused in plain words and change nothing', async (t) => {
  const { requests, open } = setup(t);
  const approval = await open(APPROVAL);
  const question = await open(QUESTION);
  const askFirst = await open(ASK_FIRST);
  const watched = [approval, question, askFirst].map((x) => track(x.answer));
  const tries = [
    [approval, { choice: 2 }], [approval, { choice: 'maybe' }], [approval, { choice: null }],
    [question, { choice: 'allow' }], [question, { choice: 7 }], [question, { choice: 'always' }],
    [askFirst, { choice: 'always' }],
  ];
  for (const [card, answer] of tries) {
    assert.deepEqual(await requests.answer({ requestId: card.record.id, from: 'headset', ...answer }), { ok: false, reason: REASONS.misfit });
  }
  assert.deepEqual(await requests.answer({ requestId: 'rq_zzzzzzzzzz', choice: 'allow', from: 'headset' }), { ok: false, reason: REASONS.unknown });
  await flush();
  for (const card of [approval, question, askFirst]) assert.equal(requests.get(card.record.id).state, 'waiting');
  assert.ok(watched.every((w) => !w.settled));
  assert.equal((await requests.answer({ requestId: askFirst.record.id, choice: 'allow', from: 'headset' })).record.state, 'allowed');
  assert.deepEqual(await requests.answer({ requestId: askFirst.record.id, choice: 'allow', from: 'headset' }), { ok: false, reason: REASONS.closed });
});

test('a risky card is answered only from the headset', async (t) => {
  const { requests, open } = setup(t);
  const risky = await open(RISKY);
  assert.deepEqual(await requests.answer({ requestId: risky.record.id, choice: 'allow', from: 'phone' }), { ok: false, reason: REASONS.riskyPhone });
  assert.equal(requests.get(risky.record.id).state, 'waiting');
  assert.equal((await requests.answer({ requestId: risky.record.id, choice: 'allow', from: 'headset' })).ok, true);
  const plain = await open(APPROVAL);
  const done = await requests.answer({ requestId: plain.record.id, choice: 'allow', from: 'phone' });
  assert.equal(done.record.answeredFrom, 'phone');
});

test('break-it: a card is never answered by the bridge itself, and silence is never a yes', async (t) => {
  const { requests, open, timer, dataDir, file, fileLines } = setup(t);
  const a = await open(APPROVAL);
  const b = await open(RISKY);
  const watched = [track(a.answer), track(b.answer)];
  await timer.advance(24 * 3600_000);
  await flush();
  assert.equal(requests.get(a.record.id).state, 'waiting');
  assert.equal(requests.get(b.record.id).state, 'waiting');
  assert.ok(watched.every((w) => !w.settled));
  assert.equal(timer.pending(), 0);
  const restarted = createRequests({ dataDir, timer: manualTimer() });
  const back = await restarted.load(ROOM);
  assert.equal(back.length, 2);
  for (const card of back) {
    assert.equal(card.state, 'withdrawn');
    assert.equal(card.answer, null);
    assert.equal(card.answeredAt, null);
  }
  const newest = new Map();
  for (const l of fileLines()) newest.set(l.id, l);
  assert.deepEqual([...newest.values()].map((l) => l.state).sort(), ['withdrawn', 'withdrawn']);
  assert.ok(fileLines().every((l) => l.state !== 'allowed'));
  await flush();
  assert.ok(watched.every((w) => !w.settled));
  assert.ok(fs.existsSync(file));
});

test('a stop withdraws the card and the agent hears nothing', async (t) => {
  const { requests, open, fileLines } = setup(t);
  const told = [];
  const controller = new AbortController();
  const card = await open(APPROVAL, SA, controller.signal);
  const watched = track(card.answer);
  requests.onChange((r) => told.push(r));
  controller.abort();
  for (let i = 0; i < 200 && told.length === 0; i++) await new Promise((r) => setTimeout(r, 5)); // the line goes to disk first
  assert.equal(requests.get(card.record.id).state, 'withdrawn');
  assert.equal(told.length, 1);
  assert.equal(told[0].state, 'withdrawn');
  assert.equal(requests.waitingCount(SA), 0);
  assert.equal(watched.settled, false);
  assert.deepEqual(await requests.answer({ requestId: card.record.id, choice: 'allow', from: 'headset' }), { ok: false, reason: REASONS.closed });
  assert.equal(fileLines().at(-1).state, 'withdrawn');
  const already = new AbortController();
  already.abort();
  const born = await open(APPROVAL, SA, already.signal);
  assert.equal(born.record.state, 'withdrawn');
  assert.equal(requests.waitingCount(SA), 0);
});

test('withdrawSession closes only that session cards', async (t) => {
  const { requests, open, fileLines } = setup(t);
  await open(APPROVAL, SA);
  await open(QUESTION, SA);
  const other = await open(APPROVAL, SB);
  assert.equal(requests.withdrawSession(SA), 2);
  assert.equal(requests.get(other.record.id).state, 'waiting');
  assert.equal(requests.withdrawSession(SA), 0);
  assert.equal(requests.withdraw(other.record.id), true);
  assert.equal(requests.withdraw(other.record.id), false);
  await untilLines(fileLines, 6);
});

test('allow and deny by voice find the oldest card of the session, else of the room', async (t) => {
  const { requests, open, timer, fileLines } = setup(t);
  const first = await open(APPROVAL, SB);
  await timer.advance(60_000);
  const second = await open(APPROVAL, SA);
  await timer.advance(60_000);
  await open(QUESTION, SA);
  assert.equal(requests.oldestWaiting(SA, ROOM).id, second.record.id);
  assert.equal(requests.oldestWaiting('ss_cccccccccc', ROOM).id, first.record.id);
  assert.equal(requests.oldestWaiting(null, ROOM).id, first.record.id);
  for (const card of requests.waiting(ROOM)) requests.withdraw(card.id);
  assert.equal(requests.oldestWaiting(SA, ROOM), null);
  await untilLines(fileLines, 6);
});

test('a request that does not fit the contract makes no card', async (t) => {
  const { requests, open, file } = setup(t);
  let calls = 0;
  requests.onChange(() => (calls += 1));
  await assert.rejects(open({ ...APPROVAL, choices: ['Yes'] }), { name: 'TypeError', message: 'An approval has no choices.' });
  assert.equal(calls, 0);
  assert.ok(!fs.existsSync(file));
});

test('a torn or broken line is left out and said once', async (t) => {
  const { requests, lines, file } = setup(t);
  const good = {
    id: 'rq_aaaaaaaaaa', t: '2026-12-16T12:00:00.000Z', roomId: ROOM, sessionId: SA, ...APPROVAL, state: 'waiting',
    answer: null, answeredAt: null, answeredFrom: null,
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(good)}\n{"id":"rq_x\n{"id":"rq_bbbbbbbbbb"}\n`);
  const cards = await requests.load(ROOM);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].state, 'withdrawn');
  assert.deepEqual(lines, ['Some cards of room rm_aaaaaaaaaa could not be read and were left out.']);
  assert.ok(!JSON.stringify(lines).includes('notes.txt'));
  assert.ok(!JSON.stringify(lines).includes('rm -rf'));
  assert.equal((await requests.load(ROOM)).length, 1);
});

/** Breaks the room's file so that the next append fails: a folder takes the file's place. No mock is used. */
function breakFile(file) {
  fs.rmSync(file, { force: true });
  fs.mkdirSync(file);
}
const SAVE_FAILED = `A card of room ${ROOM} could not be saved.`;

test('an answer reaches the agent also when it cannot be saved', async (t) => {
  const { requests, open, file, lines } = setup(t);
  const told = [];
  requests.onChange((r) => told.push(r));
  const { record, answer } = await open(APPROVAL);
  breakFile(file);
  const before = lines.length;
  const result = await requests.answer({ requestId: record.id, choice: 'allow', from: 'headset' });
  assert.equal(result.ok, true);
  assert.equal(result.record.state, 'allowed');
  assert.deepEqual(await answer, { choice: 'allow' });
  assert.equal(told.at(-1).state, 'allowed');
  assert.equal(requests.get(record.id).state, 'allowed');
  assert.equal(lines.length, before + 1);
  assert.equal(lines.at(-1), SAVE_FAILED);
});

test('an answer reaches the agent also when a listener throws', async (t) => {
  const { requests, open, fileLines, lines } = setup(t);
  const kept = [];
  requests.onChange((r) => { if (r.state !== 'waiting') throw new Error('boom'); });
  requests.onChange((r) => kept.push(r));
  const { record, answer } = await open(APPROVAL);
  const result = await requests.answer({ requestId: record.id, choice: 'deny', from: 'headset' });
  assert.equal(result.ok, true);
  assert.deepEqual(await answer, { choice: 'deny' });
  assert.equal(kept.at(-1).state, 'denied');
  assert.ok(lines.includes(LISTENER_FAILED));
  assert.equal(lines.some((l) => l.endsWith('could not be saved.')), false);
  assert.equal(fileLines().at(-1).state, 'denied');
});

test('break-it: a withdrawn card stays silent also when its write or a listener fails', async (t) => {
  const quiet = async (answer) => {
    const state = track(answer);
    await flush();
    await flush();
    return state.settled;
  };
  const one = setup(t);
  const a = await one.open(APPROVAL);
  breakFile(one.file);
  assert.equal(one.requests.withdraw(a.record.id), true);
  await one.requests.idle();
  assert.equal(await quiet(a.answer), false);
  assert.ok(one.lines.includes(SAVE_FAILED));

  const two = setup(t);
  two.requests.onChange((r) => { if (r.state === 'withdrawn') throw new Error('boom'); });
  const b = await two.open(APPROVAL);
  assert.equal(two.requests.withdraw(b.record.id), true);
  await two.requests.idle();
  assert.equal(await quiet(b.answer), false);
  assert.ok(two.lines.includes(LISTENER_FAILED));
  assert.equal(two.lines.some((l) => l.endsWith('could not be saved.')), false);
});

test('idle waits for the writes that have started', async (t) => {
  const { requests, open, file, fileLines } = setup(t);
  await requests.idle();
  const first = await open(APPROVAL);
  requests.withdraw(first.record.id);
  const done = requests.idle();
  await done;
  assert.equal(fileLines().at(-1).state, 'withdrawn');
  const before = fileLines().length;
  for (let i = 0; i < 3; i++) await open(APPROVAL);
  assert.equal(requests.withdrawSession(SA), 3);
  await requests.idle();
  const after = fileLines();
  assert.equal(after.length, before + 6);
  assert.equal(after.slice(-3).every((r) => r.state === 'withdrawn'), true);
  const last = await open(APPROVAL);
  breakFile(file);
  requests.withdraw(last.record.id);
  await requests.idle();
});
