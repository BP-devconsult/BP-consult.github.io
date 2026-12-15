import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIC_ASK } from '../src/mic.js';
import { ASKING_STATUS, createMicFirst } from '../src/mic-first.js';

const turn = () => new Promise((r) => setImmediate(r)); // lets promises that are due run

/**
 * A stand-in browser. `state` is the microphone permission the Permissions API reports ('prompt', 'granted',
 * 'denied'), `permissions: false` leaves the API out, `queryFails` makes it throw. The microphone question waits in
 * `rig.question` until the test answers it with rig.allow() or rig.refuse().
 */
function setup({ state = 'prompt', permissions = true, queryFails = false, busy = false, needed } = {}) {
  const rig = { asked: [], entered: [], said: [], stopped: 0, busy, question: null, status: null };
  const status = { state, onchange: null };
  rig.status = status;
  rig.setState = (next) => { status.state = next; if (status.onchange) status.onchange(); };
  const micFirst = createMicFirst({
    permissions: permissions ? { query: async (what) => { if (queryFails) throw new TypeError('no such permission'); rig.queried = what; return status; } } : undefined,
    getUserMedia: (constraints) => {
      rig.asked.push(constraints);
      return new Promise((resolve, reject) => { rig.question = { resolve, reject }; });
    },
    busy: () => rig.busy,
    enter: (kind) => { rig.entered.push(kind); return 'launched'; },
    say: (text) => rig.said.push(text),
    ...(needed ? { needed } : {}),
  });
  const track = () => ({ stop: () => { rig.stopped++; } });
  rig.allow = async () => {
    rig.setState('granted'); // the browser changes the permission before it hands out the stream
    rig.question.resolve({ getTracks: () => [track(), track()] });
    await turn();
  };
  rig.refuse = async (name = 'NotAllowedError') => { rig.question.reject(new DOMException('Permission denied', name)); await turn(); };
  return { rig, micFirst };
}

test('the permission is read for the microphone before any press', async () => {
  const { rig, micFirst } = setup();
  await micFirst.ready;
  assert.deepEqual(rig.queried, { name: 'microphone' });
});

test('with the question still to come, a press asks it first, stops the tracks, then enters', async () => {
  const { rig, micFirst } = setup();
  await micFirst.ready;
  micFirst.press('vr');
  assert.deepEqual(rig.asked, [MIC_ASK], 'the same question the microphone asks later');
  assert.deepEqual(rig.entered, [], 'nothing is entered while the question is open');
  assert.deepEqual(rig.said, [ASKING_STATUS]);
  assert.equal(ASKING_STATUS, 'Allow the microphone, then the room opens.');
  await rig.allow();
  assert.equal(rig.stopped, 2, 'every track is stopped at once: the room opens the microphone itself when it is needed');
  assert.deepEqual(rig.entered, ['vr']);
});

test('when the microphone is allowed already, a press enters at once, in the same turn', async () => {
  const { rig, micFirst } = setup({ state: 'granted' });
  await micFirst.ready;
  assert.equal(micFirst.press('ar'), 'launched', 'enter\'s answer is handed back');
  assert.deepEqual(rig.entered, ['ar']);
  assert.deepEqual(rig.asked, []);
  assert.deepEqual(rig.said, []);
});

test('when the microphone was refused before, nothing is asked: the room opens for typing', async () => {
  const { rig, micFirst } = setup({ state: 'denied' });
  await micFirst.ready;
  micFirst.press('vr');
  assert.deepEqual(rig.entered, ['vr']);
  assert.deepEqual(rig.asked, []);
});

test('without the Permissions API, or when it throws, nothing is asked first', async () => {
  for (const options of [{ permissions: false }, { queryFails: true }]) {
    const { rig, micFirst } = setup(options);
    await micFirst.ready;
    micFirst.press('vr');
    assert.deepEqual(rig.entered, ['vr'], JSON.stringify(options));
    assert.deepEqual(rig.asked, [], JSON.stringify(options));
  }
});

test('a press before the permission is known enters at once, as before', () => {
  const { rig, micFirst } = setup();
  micFirst.press('vr'); // the query has not answered yet
  assert.deepEqual(rig.entered, ['vr']);
  assert.deepEqual(rig.asked, []);
});

test('a refused question still opens the room, and nothing throws', async () => {
  for (const name of ['NotAllowedError', 'AbortError', 'NotFoundError']) {
    const { rig, micFirst } = setup();
    await micFirst.ready;
    micFirst.press('vr');
    await rig.refuse(name);
    assert.deepEqual(rig.entered, ['vr'], name);
    assert.equal(rig.stopped, 0);
  }
});

test('a getUserMedia that throws at once counts as a refusal', async () => {
  const entered = [];
  const throwing = createMicFirst({
    permissions: { query: async () => ({ state: 'prompt' }) },
    getUserMedia: () => { throw new TypeError('no media devices'); },
    busy: () => false, enter: (kind) => entered.push(kind), say: () => {},
  });
  await throwing.ready;
  throwing.press('vr');
  await turn();
  assert.deepEqual(entered, ['vr']);
});

test('a second press while the question is open asks nothing more and enters nothing more', async () => {
  const { rig, micFirst } = setup();
  await micFirst.ready;
  micFirst.press('vr');
  assert.equal(micFirst.press('vr'), 'asking');
  assert.equal(micFirst.press('ar'), 'asking');
  assert.equal(rig.asked.length, 1);
  await rig.allow();
  assert.deepEqual(rig.entered, ['vr'], 'only the first press enters, once');
});

test('in a session, or while one is starting, a press goes straight to enter and nothing is asked', async () => {
  const { rig, micFirst } = setup({ busy: true });
  await micFirst.ready;
  micFirst.press('vr');
  assert.deepEqual(rig.entered, ['vr'], 'the session control decides: leave, or ignore a stray press');
  assert.deepEqual(rig.asked, [], 'never asked inside a session');
});

test('once allowed, the next press does not ask again', async () => {
  const { rig, micFirst } = setup();
  await micFirst.ready;
  micFirst.press('vr');
  await rig.allow();
  micFirst.press('vr');
  assert.equal(rig.asked.length, 1);
  assert.deepEqual(rig.entered, ['vr', 'vr']);
});

test('a permission that changes later is followed', async () => {
  const { rig, micFirst } = setup({ state: 'granted' });
  await micFirst.ready;
  rig.setState('prompt'); // reset in the browser's site settings, say
  micFirst.press('vr');
  assert.equal(rig.asked.length, 1);
});

test('after a start, or a refused one, the room knows whether the question came just before', async () => {
  const { rig, micFirst } = setup();
  await micFirst.ready;
  assert.equal(micFirst.answerBefore(), null, 'no question, nothing to tell');
  micFirst.press('vr');
  await rig.allow();
  assert.equal(micFirst.answerBefore(), 'granted', 'the tap was spent on the question: press again');
  assert.equal(micFirst.answerBefore(), null, 'told once');
  micFirst.press('vr'); // a later press without a question
  assert.equal(micFirst.answerBefore(), null);
});

test('after a refused question, the refused start says so too', async () => {
  const { rig, micFirst } = setup();
  await micFirst.ready;
  micFirst.press('vr');
  await rig.refuse();
  assert.equal(micFirst.answerBefore(), 'denied');
});

test('a press that goes straight to enter forgets an earlier question', async () => {
  const { rig, micFirst } = setup();
  await micFirst.ready;
  micFirst.press('vr');
  await rig.allow(); // the session starts this time
  micFirst.press('vr'); // later, a press that asks nothing, and its start is refused
  assert.equal(micFirst.answerBefore(), null);
});

test('where nothing needs the microphone a press asks nothing and enters in the same turn', async () => {
  const { rig, micFirst } = setup({ state: 'prompt', needed: () => false });
  await micFirst.ready;
  assert.equal(micFirst.press('vr'), 'launched');
  assert.deepEqual(rig.asked, [], 'getUserMedia is never called');
  assert.deepEqual(rig.entered, ['vr']);
  assert.equal(micFirst.answerBefore(), null);
});
