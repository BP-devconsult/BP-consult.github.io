// The six states of a session, moved by what the runtime and the person do, and trouble notices in plain words
// that say what to do next.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LINE_LIMIT, NOTICES, SESSION_STATES, STOPPED_LINE, applyEvent, lineOf, troubleNotice } from '../agents/states.js';

const T0 = '2026-12-16T12:00:00.000Z';
const T1 = '2026-12-16T12:00:05.000Z';
const T2 = '2026-12-16T12:00:09.000Z';
const usage = { turns: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
const session = (over = {}) => ({ id: 'ss_aaaaaaaaaa', agentId: 'ag_aaaaaaaaaa', roomId: 'rm_aaaaaaaaaa', sdkSessionId: null,
  state: 'idle', stateSince: T0, lastLine: '', usage, createdAt: T0, lastActiveAt: T0, ...over });
const run = (s, events, ctx = {}) => events.reduce((acc, [event, now]) => applyEvent(acc, event, { now, ...ctx }), s);

test('the six states', () => {
  assert.deepEqual(SESSION_STATES, ['idle', 'working', 'blocked', 'done', 'trouble', 'stopped']);
  assert.ok(Object.isFrozen(SESSION_STATES) && Object.isFrozen(NOTICES));
  assert.equal(STOPPED_LINE, 'Stopped. Send a message to go on.');
  assert.equal(LINE_LIMIT, 120);
});

test('a send makes it work, from every state, and stateSince is the time of the change', () => {
  for (const state of SESSION_STATES) {
    const s = applyEvent(session({ state }), { type: 'send' }, { now: T1 });
    assert.equal(s.state, 'working', state);
    assert.equal(s.stateSince, state === 'working' ? T0 : T1, state);
  }
});

test('a new state is a new record, and the other fields stay as they were', () => {
  const before = session();
  const after = applyEvent(before, { type: 'send' }, { now: T1 });
  assert.notEqual(after, before);
  assert.equal(before.state, 'idle');
  assert.deepEqual({ ...after, state: 'idle', stateSince: T0 }, before);
  assert.equal(applyEvent(after, { type: 'send' }, { now: T2 }), after);
  assert.equal(applyEvent(after, { type: 'nothing' }, { now: T2 }), after);
  assert.equal(applyEvent(after, null, { now: T2 }), after);
});

test('a card makes it blocked, and it works again when the last card is settled', () => {
  let s = run(session(), [[{ type: 'send' }, T0], [{ type: 'request' }, T1]]);
  assert.equal(s.state, 'blocked');
  assert.equal(s.stateSince, T1);
  s = applyEvent(s, { type: 'request' }, { now: T2 });
  assert.equal(s.stateSince, T1);
  assert.equal(applyEvent(s, { type: 'settled', waiting: 1 }, { now: T2 }).state, 'blocked');
  const back = applyEvent(s, { type: 'settled', waiting: 0 }, { now: T2 });
  assert.equal(back.state, 'working');
  assert.equal(back.stateSince, T2);
  assert.equal(applyEvent(session({ state: 'stopped' }), { type: 'settled', waiting: 0 }, { now: T2 }).state, 'stopped');
});

test('a turn that ends well is done when nobody is with that chat, and idle when somebody is', () => {
  const working = applyEvent(session(), { type: 'send' }, { now: T0 });
  const done = applyEvent(working, { type: 'turnEnd', ok: true, stopped: false }, { now: T1, watched: false });
  assert.equal(done.state, 'done');
  assert.equal(done.stateSince, T1);
  assert.equal(applyEvent(working, { type: 'turnEnd', ok: true, stopped: false }, { now: T1, watched: true }).state, 'idle');
  assert.equal(applyEvent(working, { type: 'turnEnd', ok: true, stopped: false }, { now: T1 }).state, 'done');
});

test('done becomes idle when the person picks or talks to the chat; nothing else is changed by a look', () => {
  const seen = applyEvent(session({ state: 'done', stateSince: T1 }), { type: 'seen' }, { now: T2 });
  assert.equal(seen.state, 'idle');
  assert.equal(seen.stateSince, T2);
  for (const state of ['idle', 'working', 'blocked', 'trouble', 'stopped']) {
    const s = session({ state });
    assert.equal(applyEvent(s, { type: 'seen' }, { now: T2 }), s, state);
  }
});

test('a stop: stopped at once, the line says so, and the end of the stopped turn changes nothing more', () => {
  let s = run(session(), [[{ type: 'send' }, T0], [{ type: 'request' }, T1]]);
  s = applyEvent(s, { type: 'stop' }, { now: T2 });
  assert.equal(s.state, 'stopped');
  assert.equal(s.stateSince, T2);
  assert.equal(s.lastLine, STOPPED_LINE);
  assert.equal(applyEvent(s, { type: 'turnEnd', ok: false, stopped: true }, { now: '2026-12-16T12:00:10.000Z' }), s);
  const viaEnd = applyEvent(applyEvent(session(), { type: 'send' }, { now: T0 }), { type: 'turnEnd', ok: false, stopped: true }, { now: T1 });
  assert.equal(viaEnd.state, 'stopped');
  assert.equal(viaEnd.lastLine, STOPPED_LINE);
});

test('trouble: the state, the notice as the last line, and the end of that turn changes nothing more', () => {
  let s = applyEvent(session(), { type: 'send' }, { now: T0 });
  s = applyEvent(s, { type: 'trouble', trouble: { kind: 'signed_out', resetsAt: null } }, { now: T1 });
  assert.equal(s.state, 'trouble');
  assert.equal(s.stateSince, T1);
  assert.equal(s.lastLine, NOTICES.signed_out);
  assert.equal(applyEvent(s, { type: 'turnEnd', ok: false, stopped: false }, { now: T2 }), s);
  const bare = applyEvent(applyEvent(session(), { type: 'send' }, { now: T0 }), { type: 'turnEnd', ok: false, stopped: false }, { now: T1 });
  assert.equal(bare.state, 'trouble');
  assert.equal(bare.lastLine, NOTICES.unknown);
  const crashed = applyEvent(session({ state: 'working' }), { type: 'trouble', trouble: { kind: 'crashed', resetsAt: null } }, { now: T1, restarted: true });
  assert.equal(crashed.lastLine, NOTICES.crashedOnce);
});

test('a message sets the last line and keeps the state and its time', () => {
  const working = applyEvent(session(), { type: 'send' }, { now: T0 });
  const s = applyEvent(working, { type: 'message', text: 'I looked.\n\n## Files\n- **main.js** is `small`\n' }, { now: T1 });
  assert.equal(s.state, 'working');
  assert.equal(s.stateSince, T0);
  assert.equal(s.lastLine, 'main.js is small');
  assert.equal(applyEvent(s, { type: 'message', text: '  \n ' }, { now: T2 }), s);
});

test('the last line is the last line with words, without marks, and at most 120 characters', () => {
  assert.equal(lineOf('One.\nTwo.'), 'Two.');
  assert.equal(lineOf('Here:\n```\n'), 'Here:');
  assert.equal(lineOf('> a   quote'), 'a quote');
  assert.equal(lineOf(''), '');
  assert.equal(lineOf(5), '');
  const long = 'word '.repeat(40).trim();
  const cut = lineOf(long);
  assert.ok(cut.length <= 120);
  assert.ok(cut.endsWith('word...'));
  assert.equal(cut, 'word '.repeat(23).trim() + '...');
  assert.equal(lineOf('x'.repeat(130)), 'x'.repeat(117) + '...');
  assert.equal(lineOf('y'.repeat(120)), 'y'.repeat(120));
});

test('the trouble notices, word for word', () => {
  assert.equal(troubleNotice({ kind: 'signed_out', resetsAt: null }),
    'Claude Code is not signed in on the PC. On the PC, run claude auth login in a terminal, then send your message again.');
  assert.equal(troubleNotice({ kind: 'offline', resetsAt: null }),
    'The PC cannot reach the internet, so the agent cannot answer. Check the connection of the PC, then send your message again.');
  assert.equal(troubleNotice({ kind: 'limit', resetsAt: null }),
    'Your Claude plan has reached its usage limit. Wait a while, then send your message again.');
  assert.equal(troubleNotice({ kind: 'crashed', resetsAt: null }, { restarted: true }),
    'The agent program stopped by itself and was started again. Send your message again to go on.');
  assert.equal(troubleNotice({ kind: 'crashed', resetsAt: null }),
    'The agent program stopped by itself again. Send a message when you want it started again, or press Start fresh to begin a new chat.');
  assert.equal(troubleNotice({ kind: 'something new' }),
    'The agent ran into a problem and stopped. Send your message again, or press Start fresh to begin a new chat.');
  assert.equal(troubleNotice(null), NOTICES.unknown);
});

test('a limit says when it resets, in the time of the PC, with the day when it is not today', () => {
  const now = new Date('2026-12-16T12:00:00.000Z');
  assert.equal(troubleNotice({ kind: 'limit', resetsAt: '2026-12-16T15:00:00.000Z' }, { now, timeZone: 'UTC' }),
    'Your Claude plan has reached its usage limit. It resets at 3:00 PM. Send your message again after that.');
  assert.equal(troubleNotice({ kind: 'limit', resetsAt: '2026-12-18T09:30:00Z' }, { now, timeZone: 'UTC' }),
    'Your Claude plan has reached its usage limit. It resets on Friday at 9:30 AM. Send your message again after that.');
  assert.equal(troubleNotice({ kind: 'limit', resetsAt: '2026-12-17T01:00:00.000Z' }, { now: new Date('2026-12-16T20:00:00.000Z'), timeZone: 'America/New_York' }),
    'Your Claude plan has reached its usage limit. It resets at 8:00 PM. Send your message again after that.');
  assert.equal(troubleNotice({ kind: 'limit', resetsAt: 'soon' }, { now, timeZone: 'UTC' }), NOTICES.limitNoTime);
});

test('every notice is plain: full sentences, no dash, no arrow, no code', () => {
  const texts = [...Object.values(NOTICES), STOPPED_LINE,
    troubleNotice({ kind: 'limit', resetsAt: '2026-12-18T09:30:00Z' }, { now: new Date(T0), timeZone: 'UTC' })];
  for (const text of texts) {
    assert.match(text, /^[A-Z].*\.$/, text);
    assert.doesNotMatch(text, /[–—→ ]|->|=>|undefined|null|error/i, text);
  }
});
