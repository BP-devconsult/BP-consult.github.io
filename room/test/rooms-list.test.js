// Tests for the rules of the room list: rows, actions and the question before a delete.
import test from 'node:test';
import assert from 'node:assert/strict';
import { NAME_MAX, LABELS, SUMMARY_WAIT_MS, CARRY_WORDS, cleanName, usedText, rowLine, createRoomsList } from '../src/windows/rooms-list.js';
import { checkMessage } from '../../shared/protocol.js';

const NOW = Date.parse('2026-12-16T12:00:00.000Z');
const ago = (ms) => new Date(NOW - ms).toISOString();
const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const room = (id, name, patch) => ({ id, name, home: false, state: 'open', lastUsedAt: ago(HOUR), agents: 0, waiting: 0, ...patch });
const ROOMS = [
  room('rm_dddddddddd', 'Gone', { state: 'trashed', lastUsedAt: ago(MIN) }),
  room('rm_cccccccccc', 'Old', { state: 'archived', lastUsedAt: '2025-12-03T10:00:00.000Z' }),
  room('rm_bbbbbbbbbb', 'Notes', { lastUsedAt: ago(3 * DAY), agents: 0 }),
  room('rm_aaaaaaaaaa', 'Launch', { lastUsedAt: ago(30 * MIN), agents: 3, waiting: 1 }),
  room('rm_home000000', 'Home', { home: true, lastUsedAt: ago(2 * HOUR), agents: 1 }),
];

function setup({ text = 'Launch', current = 'rm_home000000' } = {}) {
  const asked = [];
  const answers = [];
  const texts = [];
  const opened = [];
  let currentId = current;
  const summaryOpts = [];
  const ask = async (message, opts) => {
    asked.push(message);
    if (message.type === 'room_summary') summaryOpts.push(opts);
    const queued = answers.shift();
    if (queued) return queued(message);
    if (message.type === 'rooms_list') return { ok: true, message: { type: 'rooms', rid: 'r1', rooms: ROOMS } };
    return { ok: true, message: { type: 'ok', rid: 'r2' } };
  };
  const askText = async (options) => { texts.push(options); return typeof text === 'function' ? text() : text; };
  const list = createRoomsList({ ask, askText, currentRoomId: () => currentId, onOpen: (id) => opened.push(id), now: () => NOW });
  return { list, asked, answers, texts, opened, summaryOpts, setCurrent: (id) => { currentId = id; } };
}

test('names are made plain and kept short', () => {
  assert.equal(NAME_MAX, 60);
  assert.equal(cleanName('  Launch \n  plan '), 'Launch plan');
  assert.equal(cleanName('x'.repeat(70)).length, 60);
  assert.equal(cleanName('   '), '');
  assert.equal(cleanName(5), '');
  assert.equal(LABELS.create, 'New Room');
});

test('how long ago a room was used', () => {
  const at = (ms) => usedText(ago(ms), NOW);
  assert.equal(at(30000), 'Used just now');
  assert.equal(at(-10000), 'Used just now');
  assert.equal(at(MIN), 'Used 1 minute ago');
  assert.equal(at(HOUR - 1000), 'Used 59 minutes ago');
  assert.equal(at(HOUR), 'Used 1 hour ago');
  assert.equal(at(23 * HOUR), 'Used 23 hours ago');
  assert.equal(at(24 * HOUR), 'Used yesterday');
  assert.equal(at(47 * HOUR), 'Used yesterday');
  assert.equal(at(48 * HOUR), 'Used 2 days ago');
  assert.equal(at(6 * DAY + 23 * HOUR), 'Used 6 days ago');
  assert.equal(usedText('2025-12-03T10:00:00.000Z', NOW), 'Used on Dec 3, 2025');
  assert.equal(usedText('not a time', NOW), 'Not used yet');
});

test('one line says when, how many agents and who waits', () => {
  const by = (id) => ROOMS.find((r) => r.id === id);
  assert.equal(rowLine(by('rm_aaaaaaaaaa'), NOW), 'Used 30 minutes ago. 3 agents. 1 card waits for you.');
  assert.equal(rowLine(by('rm_bbbbbbbbbb'), NOW), 'Used 3 days ago. No agents.');
  assert.equal(rowLine(by('rm_home000000'), NOW), 'Used 2 hours ago. 1 agent.');
  assert.equal(rowLine({ ...by('rm_aaaaaaaaaa'), waiting: 2 }, NOW), 'Used 30 minutes ago. 3 agents. 2 cards wait for you.');
});

test('the rows: home first, then open rooms by last use, then archived, never the trash', async () => {
  const { list, asked } = setup();
  await list.refresh();
  const rows = list.view().rows;
  assert.deepEqual(rows.map((r) => r.id), ['rm_home000000', 'rm_aaaaaaaaaa', 'rm_bbbbbbbbbb', 'rm_cccccccccc']);
  assert.deepEqual(asked, [{ type: 'rooms_list' }]);
  assert.equal(rows[3].archived, true);
  assert.equal(rows[0].line, 'Used 2 hours ago. 1 agent.');
});

test('each row has the buttons its room allows', async () => {
  const { list, setCurrent } = setup();
  await list.refresh();
  const by = (id) => list.view().rows.find((r) => r.id === id);
  assert.deepEqual(by('rm_home000000').actions, ['rename', 'duplicate']);
  assert.deepEqual(by('rm_aaaaaaaaaa').actions, ['open', 'rename', 'duplicate', 'archive', 'delete']);
  assert.deepEqual(by('rm_cccccccccc').actions, ['open', 'delete']);
  setCurrent('rm_aaaaaaaaaa');
  assert.deepEqual(by('rm_home000000').actions, ['open', 'rename', 'duplicate']);
  assert.deepEqual(by('rm_aaaaaaaaaa').actions, ['rename', 'duplicate']);
  assert.deepEqual(list.view().rows.filter((r) => r.current).map((r) => r.id), ['rm_aaaaaaaaaa']);
});

test('delete always asks first', async () => {
  // Taken out, the question would make this test fail at the first press: room_delete would be sent before the person said yes.
  const { list, asked } = setup();
  await list.refresh();
  asked.length = 0;
  assert.equal(await list.press('delete', 'rm_aaaaaaaaaa'), true);
  assert.deepEqual(asked, []);
  assert.deepEqual(list.view().confirm, { roomId: 'rm_aaaaaaaaaa', title: 'Delete this room?', body: 'The room "Launch" goes to the trash on the PC. It is removed for good after 30 days.' });
  await list.press('keep');
  assert.equal(list.view().confirm, null);
  assert.deepEqual(asked, []);
  await list.press('delete', 'rm_aaaaaaaaaa');
  assert.equal(await list.press('confirm'), true);
  assert.deepEqual(asked, [{ type: 'room_delete', roomId: 'rm_aaaaaaaaaa' }, { type: 'rooms_list' }]);
  assert.equal(list.view().confirm, null);
  assert.equal(await list.press('confirm'), false);
  assert.equal(await list.press('delete', 'rm_home000000'), false);
  assert.equal(list.view().confirm, null);
});

test('rename, duplicate and archive send their message and read the list again', async () => {
  const { list, asked, texts } = setup({ text: '  Launch  two ' });
  await list.refresh();
  asked.length = 0;
  assert.equal(await list.press('rename', 'rm_aaaaaaaaaa'), true);
  assert.deepEqual(texts, [{ title: 'Rename the room', initial: 'Launch' }]);
  assert.deepEqual(asked, [{ type: 'room_rename', roomId: 'rm_aaaaaaaaaa', name: 'Launch two' }, { type: 'rooms_list' }]);
  asked.length = 0;
  await list.press('duplicate', 'rm_bbbbbbbbbb');
  assert.deepEqual(asked, [{ type: 'room_duplicate', roomId: 'rm_bbbbbbbbbb' }, { type: 'rooms_list' }]);
  asked.length = 0;
  await list.press('archive', 'rm_bbbbbbbbbb');
  assert.deepEqual(asked, [{ type: 'room_archive', roomId: 'rm_bbbbbbbbbb' }, { type: 'rooms_list' }]);
});

test('a new room asks for its name', async () => {
  const a = setup({ text: 'Launch' });
  assert.equal(await a.list.press('create'), true);
  assert.deepEqual(a.list.view().choosing, { summaryOk: false });
  assert.equal(await a.list.press('summary'), false); // grey: nothing happens
  assert.equal(await a.list.press('cancelChoose'), true);
  assert.equal(a.list.view().choosing, null);
  assert.equal(await a.list.press('create'), true);
  assert.equal(await a.list.press('empty'), true);
  assert.deepEqual(a.texts, [{ title: 'Name the new room', initial: '' }]);
  assert.deepEqual(a.asked[0], { type: 'room_create', name: 'Launch', context: null });
  const b = setup({ text: null });
  await b.list.press('create');
  assert.equal(await b.list.press('empty'), false);
  assert.deepEqual(b.asked, []);
  const c = setup({ text: '   ' });
  await c.list.press('create');
  assert.equal(await c.list.press('empty'), false);
  assert.deepEqual(c.asked, []);
  assert.equal(c.list.view().problem, 'That name is empty. Type a name with at least one letter.');
});

test('open hands the room to whoever opens rooms', async () => {
  const { list, asked, opened } = setup();
  await list.refresh();
  asked.length = 0;
  assert.equal(await list.press('open', 'rm_aaaaaaaaaa'), true);
  assert.deepEqual(opened, ['rm_aaaaaaaaaa']);
  assert.deepEqual(asked, []);
});

test('a refusal or a lost bridge is shown in plain words, and the next success clears it', async () => {
  const { list, asked, answers } = setup();
  await list.refresh();
  const before = list.view().rows;
  const reason = 'The bridge cannot archive the home room.';
  answers.push(() => ({ ok: false, reason, message: { type: 'refused', rid: 'r2', reason } }));
  asked.length = 0;
  assert.equal(await list.press('archive', 'rm_bbbbbbbbbb'), false);
  assert.equal(list.view().problem, reason);
  assert.deepEqual(asked, [{ type: 'room_archive', roomId: 'rm_bbbbbbbbbb' }]);
  const lost = 'The bridge is not connected. Try again when it is connected.';
  answers.push(() => ({ ok: false, reason: lost }));
  await list.refresh();
  assert.equal(list.view().problem, lost);
  assert.deepEqual(list.view().rows, before);
  await list.refresh();
  assert.equal(list.view().problem, '');
});

test('one ask at a time', async () => {
  const { list, asked, answers } = setup();
  await list.refresh();
  let release;
  answers.push(() => new Promise((resolve) => { release = () => resolve({ ok: true, message: { type: 'rooms', rid: 'r1', rooms: ROOMS } }); }));
  asked.length = 0;
  const waiting = list.refresh();
  assert.equal(list.view().busy, true);
  assert.equal(await list.press('duplicate', 'rm_bbbbbbbbbb'), false);
  assert.deepEqual(asked, [{ type: 'rooms_list' }]);
  release();
  await waiting;
  assert.equal(list.view().busy, false);
});

test('the window is told of every change, and a listener can leave', async () => {
  const { list } = setup();
  let calls = 0;
  const off = list.onChange(() => { calls++; });
  await list.refresh();
  assert.ok(calls >= 1);
  calls = 0;
  await list.press('delete', 'rm_aaaaaaaaaa');
  assert.equal(calls, 1);
  calls = 0;
  await list.press('keep');
  assert.equal(calls, 1);
  off();
  calls = 0;
  await list.press('delete', 'rm_aaaaaaaaaa');
  assert.equal(calls, 0);
});

const OK_SUMMARY = () => ({ ok: true, message: { type: 'ok', rid: 'r2', result: { summary: '  We plan the launch.  ' } } });
const REFUSED = (reason = 'No agent works in this room yet. Start an agent first.') => ({ ok: false, reason, message: { type: 'refused', rid: 'r2', reason } });
const tick = () => new Promise((r) => setImmediate(r));
/** A list whose next answer for the summary is held back; `release(answer)` lets it go. */
function held() {
  const env = setup();
  let release;
  env.answers.push(() => new Promise((r) => { release = r; }));
  env.release = (answer) => release(answer);
  return env;
}

test('the words of a new room from here', () => {
  assert.equal(SUMMARY_WAIT_MS, 70000);
  assert.deepEqual({ carry: LABELS.carry, make: LABELS.make, back: LABELS.back, again: LABELS.again, plain: LABELS.plain, tick: LABELS.tick, untick: LABELS.untick },
    { carry: 'New room from here', make: 'Create room', back: 'Cancel', again: 'Try again', plain: 'Without context', tick: 'Yes', untick: 'No' });
  assert.deepEqual({ ...CARRY_WORDS }, {
    waiting: 'An agent of this room is writing a short summary of it. This can take up to a minute.',
    after: 'You can make the room without context, or try again.',
    tickLine: 'Take this summary into the new room.',
    empty: 'The agent sent back no summary.',
  });
});

test('a new room from here asks an agent for a summary and waits', async () => {
  const e = held();
  const pressed = e.list.press('carry');
  await tick();
  assert.deepEqual(e.asked[e.asked.length - 1], { type: 'room_summary', roomId: 'rm_home000000' });
  assert.deepEqual(e.summaryOpts, [{ timeoutMs: 70000 }]);
  assert.equal(e.list.view().busy, false);
  assert.deepEqual(e.list.view().carry, { name: 'Launch', phase: 'waiting', text: CARRY_WORDS.waiting, ticked: false });
  e.release(OK_SUMMARY());
  assert.equal(await pressed, true);
  assert.deepEqual(e.list.view().carry, { name: 'Launch', phase: 'ready', text: 'We plan the launch.', ticked: true });
});

test('the summary goes along when it is ticked', async () => {
  const ready = async () => { const e = setup(); e.answers.push(OK_SUMMARY); await e.list.press('carry'); e.asked.length = 0; return e; };
  const e = await ready();
  assert.equal(await e.list.press('make'), true);
  const create = { type: 'room_create', name: 'Launch', context: { fromRoomId: 'rm_home000000', summary: 'We plan the launch.', itemIds: [] } };
  assert.deepEqual(e.asked, [create, { type: 'rooms_list' }]);
  assert.equal(checkMessage({ ...create, rid: 'r9' }, 'room'), null);
  assert.equal(e.list.view().carry, null);
  const f = await ready();
  await f.list.press('tick');
  await f.list.press('make');
  assert.deepEqual(f.asked[0], { type: 'room_create', name: 'Launch', context: null });
  const g = await ready();
  await g.list.press('tick');
  await g.list.press('tick');
  await g.list.press('make');
  assert.deepEqual(g.asked[0], create);
});

test('a refusal is shown as it comes, with what the person can do', async () => {
  const e = setup();
  e.answers.push(() => REFUSED());
  await e.list.press('carry');
  assert.deepEqual(e.list.view().carry, { name: 'Launch', phase: 'refused', ticked: false,
    text: 'No agent works in this room yet. Start an agent first. You can make the room without context, or try again.' });
  assert.equal(await e.list.press('make'), false);
  assert.equal(await e.list.press('tick'), false);
  e.answers.push(OK_SUMMARY);
  e.asked.length = 0;
  const again = e.list.press('again');
  await tick();
  assert.deepEqual(e.asked, [{ type: 'room_summary', roomId: 'rm_home000000' }]);
  await again;
  assert.equal(e.list.view().carry.phase, 'ready');
  const f = setup();
  f.answers.push(() => REFUSED());
  await f.list.press('carry');
  f.asked.length = 0;
  await f.list.press('plain');
  assert.deepEqual(f.asked[0], { type: 'room_create', name: 'Launch', context: null });
});

test('an ok without a summary counts as a refusal', async () => {
  const words = 'The agent sent back no summary. You can make the room without context, or try again.';
  for (const answer of [{ ok: true, message: { type: 'ok', rid: 'r2', result: { summary: '   ' } } }, { ok: true, message: { type: 'ok', rid: 'r2' } }]) {
    const e = setup();
    e.answers.push(() => answer);
    await e.list.press('carry');
    assert.equal(e.list.view().carry.phase, 'refused');
    assert.equal(e.list.view().carry.text, words);
  }
});

test('Cancel works while the agent writes, and a late summary changes nothing', async () => {
  const e = held();
  const pressed = e.list.press('carry');
  await tick();
  const count = e.asked.length;
  assert.equal(await e.list.press('back'), true);
  assert.equal(e.list.view().carry, null);
  assert.equal(e.asked.length, count);
  e.release(OK_SUMMARY());
  await pressed;
  assert.equal(e.list.view().carry, null);
});

test('no name, no summary asked', async () => {
  const e = setup({ text: null });
  assert.equal(await e.list.press('carry'), false);
  assert.deepEqual(e.asked, []);
  const f = setup({ text: '   ' });
  assert.equal(await f.list.press('carry'), false);
  assert.equal(f.list.view().problem, 'That name is empty. Type a name with at least one letter.');
  assert.deepEqual(f.asked, []);
});

test('while the tick list is open the rows do nothing', async () => {
  for (const phase of ['waiting', 'ready', 'refused']) {
    const e = setup();
    await e.list.refresh();
    let release;
    if (phase === 'waiting') e.answers.push(() => new Promise((r) => { release = r; }));
    if (phase === 'ready') e.answers.push(OK_SUMMARY);
    if (phase === 'refused') e.answers.push(() => REFUSED());
    const pressed = e.list.press('carry');
    await tick();
    e.asked.length = 0;
    for (const action of ['duplicate', 'create', 'carry']) assert.equal(await e.list.press(action, 'rm_bbbbbbbbbb'), false);
    assert.deepEqual(e.asked, [], phase);
    if (phase === 'waiting') { release(OK_SUMMARY()); await pressed; }
  }
});

/** A list whose name ask waits until the test types a name or Back ends it, as the text target does. */
function namingSetup() {
  const asked = [];
  let pending = null;
  const ask = async (message) => {
    asked.push(message);
    if (message.type === 'rooms_list') return { ok: true, message: { type: 'rooms', rid: 'r1', rooms: ROOMS } };
    return { ok: true, message: { type: 'ok', rid: 'r2' } };
  };
  const askText = () => new Promise((resolve) => { pending = resolve; });
  const cancelText = () => { if (!pending) return false; const end = pending; pending = null; end(null); return true; };
  const list = createRoomsList({ ask, askText, cancelText, currentRoomId: () => 'rm_home000000', onOpen: () => {}, now: () => NOW });
  return { list, asked, type: (text) => { const end = pending; pending = null; end(text); }, waiting: () => pending !== null };
}

test('while a name is asked the view says so and offers only Back', async () => {
  const s = namingSetup();
  await s.list.refresh();
  assert.equal(s.list.view().naming, false);
  let told = 0;
  s.list.onChange(() => { told++; });
  const renaming = s.list.press('rename', 'rm_aaaaaaaaaa');
  await tick();
  assert.equal(s.waiting(), true);
  assert.equal(s.list.view().naming, true);
  assert.ok(told >= 1, 'the window is told, so it can draw the wait');
  assert.equal(LABELS.cancelName, 'Back');
  s.asked.length = 0;
  for (const [action, roomId] of [['rename', 'rm_bbbbbbbbbb'], ['duplicate', 'rm_bbbbbbbbbb'], ['delete', 'rm_bbbbbbbbbb'], ['open', 'rm_bbbbbbbbbb'], ['create', null], ['carry', null], ['keep', null], ['confirm', null]]) {
    assert.equal(await s.list.press(action, roomId), false, action);
  }
  assert.deepEqual(s.asked, []);
  assert.equal(s.list.view().naming, true);
  assert.equal(await s.list.press('cancelName'), true);
  assert.equal(await renaming, false);
});

test('Back ends the ask and brings the rows back, and nothing was renamed', async () => {
  const s = namingSetup();
  await s.list.refresh();
  const rows = s.list.view().rows;
  const renaming = s.list.press('rename', 'rm_aaaaaaaaaa');
  await tick();
  s.asked.length = 0;
  assert.equal(await s.list.press('cancelName'), true);
  assert.equal(s.waiting(), false);
  assert.equal(await renaming, false);
  const view = s.list.view();
  assert.equal(view.naming, false);
  assert.deepEqual(view.rows, rows);
  assert.equal(view.problem, '');
  assert.deepEqual(s.asked, []);
  assert.equal(await s.list.press('cancelName'), false, 'Back counts only while a name is asked');
});

test('a typed name still renames', async () => {
  const s = namingSetup();
  await s.list.refresh();
  s.asked.length = 0;
  const renaming = s.list.press('rename', 'rm_aaaaaaaaaa');
  await tick();
  s.type('Launch two');
  assert.equal(await renaming, true);
  assert.equal(s.list.view().naming, false);
  assert.deepEqual(s.asked, [{ type: 'room_rename', roomId: 'rm_aaaaaaaaaa', name: 'Launch two' }, { type: 'rooms_list' }]);
});
