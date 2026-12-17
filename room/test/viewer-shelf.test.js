// Tests for the shelf rules: newest first, rows in plain words, scrolling a window of rows, remove, open and the default spots.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShelf, ICONS, whenText, ROWS_SHOWN } from '../src/viewer/shelf.js';
import { checkMessage } from '../../shared/protocol.js';

const NOW = Date.parse('2026-12-17T12:00:00.000Z');
const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const id = (i) => `it_${String(i).padStart(10, 'a')}`.slice(0, 13);
const KINDS = ['text', 'markdown', 'code', 'image', 'table', 'diff', 'pdf', 'page'];
const item = (i, over = {}) => ({ id: id(i), roomId: 'rm_aaaaaaaaaa', kind: KINDS[i % KINDS.length], title: `Item ${i}.txt`,
  madeBy: i % 2 === 0 ? { type: 'you', id: null } : { type: 'agent', id: 'ag_aaaaaaaaaa' }, sessionId: null, source: { type: 'inline' }, language: null, bytes: 3,
  versions: [{ n: 1, at: new Date(NOW - (30 - i) * MIN).toISOString(), by: { type: 'you', id: null }, file: 'a' }], current: 1, private: false, ...over });
const thirty = () => Array.from({ length: 30 }, (_, i) => item(i + 1));
const spot = { pos: [-1, 1.5, -1.5], rot: [0, 0, 0, 1], size: [0.8, 0.6] };

function setup(over = {}) {
  const sent = [];
  const queue = [];
  const ask = async (message) => {
    sent.push(message);
    const next = queue.shift();
    return next ? next(message) : { ok: true, message: { type: 'ok', rid: 'r1' } };
  };
  const shelf = createShelf({ ask, send: (message) => { sent.push(message); return !over.offline; }, now: () => NOW, agentName: (agentId) => (agentId === 'ag_aaaaaaaaaa' ? 'Scout' : null), ...over });
  return { shelf, sent, queue };
}

test('30 items are listed newest first, and a window of rows shows the first ones', () => {
  const s = setup();
  s.shelf.setItems(thirty().sort(() => 0.5 - Math.random()));
  const rows = s.shelf.rows();
  assert.equal(rows.length, ROWS_SHOWN);
  assert.deepEqual(rows.map((r) => r.id), [30, 29, 28, 27, 26, 25].map(id));
  assert.deepEqual(s.shelf.position(), { first: 0, shown: ROWS_SHOWN, total: 30, canUp: false, canDown: true });
});

test('a row has the name, a type icon key, who made it and when in plain words', () => {
  const s = setup();
  s.shelf.setItems(thirty());
  const [top, second] = s.shelf.rows();
  assert.deepEqual(top, { id: id(30), name: 'Item 30.txt', icon: ICONS[KINDS[30 % KINDS.length]], madeBy: 'You', when: 'just now', kind: KINDS[30 % KINDS.length] });
  assert.equal(second.madeBy, 'Scout');
  assert.equal(second.when, '1 minute ago');
  s.shelf.setItems([item(1, { madeBy: { type: 'agent', id: 'ag_zzzzzzzzzz' }, kind: 'model' })]);
  assert.equal(s.shelf.rows()[0].madeBy, 'An agent');
  assert.equal(s.shelf.rows()[0].icon, 'file');
  for (const kind of KINDS) assert.ok(typeof ICONS[kind] === 'string' && ICONS[kind] !== '', kind);
});

test('when is said in plain words', () => {
  const ago = (ms) => whenText(new Date(NOW - ms).toISOString(), NOW);
  assert.equal(ago(10000), 'just now');
  assert.equal(ago(MIN), '1 minute ago');
  assert.equal(ago(5 * MIN), '5 minutes ago');
  assert.equal(ago(HOUR), '1 hour ago');
  assert.equal(ago(3 * HOUR), '3 hours ago');
  assert.equal(ago(30 * HOUR), 'yesterday');
  assert.equal(ago(4 * DAY), '4 days ago');
  assert.equal(whenText('2026-11-03T10:00:00.000Z', NOW), 'on Nov 3, 2026');
  assert.equal(whenText('nonsense', NOW), 'a while ago');
  assert.equal(ago(-5 * MIN), 'just now'); // a clock a little behind the bridge's
});

test('scrolling moves the window of rows, and stops at both ends', () => {
  const s = setup();
  s.shelf.setItems(thirty());
  s.shelf.scrollBy(1);
  assert.deepEqual(s.shelf.rows().map((r) => r.id), [29, 28, 27, 26, 25, 24].map(id));
  s.shelf.scrollBy(100);
  assert.deepEqual(s.shelf.rows().map((r) => r.id), [6, 5, 4, 3, 2, 1].map(id));
  assert.deepEqual(s.shelf.position(), { first: 24, shown: 6, total: 30, canUp: true, canDown: false });
  s.shelf.scrollBy(-1000);
  assert.equal(s.shelf.position().first, 0);
  s.shelf.scrollTo(10);
  assert.equal(s.shelf.rows()[0].id, id(20));
  // a short shelf shows all its rows, and a window of three rows
  const few = setup({ rowsShown: 3 });
  few.shelf.setItems(thirty().slice(0, 2));
  assert.equal(few.shelf.rows().length, 2);
  few.shelf.setItems(thirty());
  assert.equal(few.shelf.rows().length, 3);
  assert.deepEqual(setup().shelf.rows(), []);
});

test('an item that arrives goes to the top, one that changes keeps its place, one that is removed goes', () => {
  const s = setup();
  s.shelf.setItems(thirty());
  s.shelf.itemChanged(item(31, { versions: [{ n: 1, at: new Date(NOW + MIN).toISOString(), by: { type: 'you', id: null }, file: 'a' }] }));
  assert.equal(s.shelf.rows()[0].id, id(31));
  assert.equal(s.shelf.position().total, 31);
  s.shelf.itemChanged({ ...item(31), title: 'New name.txt', versions: [{ n: 1, at: new Date(NOW + MIN).toISOString(), by: { type: 'you', id: null }, file: 'a' }] });
  assert.equal(s.shelf.rows()[0].name, 'New name.txt');
  assert.equal(s.shelf.position().total, 31);
  s.shelf.itemRemoved(id(31));
  assert.equal(s.shelf.position().total, 30);
  s.shelf.scrollBy(100);
  s.shelf.itemRemoved(id(1));
  assert.equal(s.shelf.position().first, 23); // the window does not end up below the last row
});

test('remove sends item_remove, and the row goes only when the bridge says yes', async () => {
  const s = setup();
  s.shelf.setItems(thirty());
  const done = await s.shelf.remove(id(30));
  assert.deepEqual(s.sent, [{ type: 'item_remove', itemId: id(30) }]);
  assert.equal(checkMessage({ ...s.sent[0], rid: 'r1' }, 'room'), null);
  assert.deepEqual(done, { ok: true });
  assert.equal(s.shelf.position().total, 29);
  assert.equal(s.shelf.rows()[0].id, id(29));
  s.queue.push(async () => ({ ok: true, message: { type: 'refused', rid: 'r2', reason: 'That item is not on the shelf any more. Look at the shelf again.' } }));
  const bad = await s.shelf.remove(id(29));
  assert.deepEqual(bad, { ok: false, reason: 'That item is not on the shelf any more. Look at the shelf again.' });
  assert.equal(s.shelf.position().total, 29);
  assert.equal(s.shelf.problem(), 'That item is not on the shelf any more. Look at the shelf again.');
  s.queue.push(async () => ({ ok: false, reason: 'The bridge is not connected. Try again when it is connected.' }));
  assert.equal((await s.shelf.remove(id(29))).ok, false);
  assert.equal(s.shelf.position().total, 29);
});

test('open sends item_open, with a place only when one is given', async () => {
  const s = setup();
  s.shelf.setItems(thirty());
  assert.deepEqual(await s.shelf.open(id(30)), { ok: true, status: 'opened' });
  assert.deepEqual(s.sent[0], { type: 'item_open', itemId: id(30) });
  await s.shelf.open(id(29), spot);
  assert.deepEqual(s.sent[1], { type: 'item_open', itemId: id(29), at: spot });
  for (const m of s.sent) assert.equal(checkMessage({ ...m, rid: 'r1' }, 'room'), null);
  assert.equal((await s.shelf.open(id(29), { pos: 'x' })).ok, false); // a place that is not a place is not sent
  assert.equal(s.sent.length, 2);
  // the bridge asked the person where: the shelf says so
  s.queue.push(async () => ({ ok: true, message: { type: 'ok', rid: 'r3', result: { asked: true } } }));
  assert.deepEqual(await s.shelf.open(id(28)), { ok: true, status: 'asked' });
  s.queue.push(async () => ({ ok: true, message: { type: 'refused', rid: 'r4', reason: 'The window could not be opened. Close one you do not need, then try again.' } }));
  const bad = await s.shelf.open(id(27));
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /Close one/);
});

test('default spots: read from the preferences, set by kind, saved with one prefs message', () => {
  const s = setup();
  s.shelf.setPreferences({ settings: {}, defaultSpots: { code: spot } });
  assert.deepEqual(s.shelf.defaultSpotFor('code'), spot);
  assert.notEqual(s.shelf.defaultSpotFor('code'), spot); // a copy
  assert.equal(s.shelf.defaultSpotFor('markdown'), null);
  assert.equal(s.shelf.defaultSpotFor('nonsense'), null);
  const right = { pos: [1, 1.5, -1.5], rot: [0, 0, 0, 1], size: [0.6, 0.8] };
  assert.deepEqual(s.shelf.setDefaultSpot('markdown', right.pos, right.rot, right.size), { ok: true });
  assert.deepEqual(s.sent.at(-1), { type: 'prefs', preferences: { defaultSpots: { markdown: right } } });
  assert.equal(checkMessage(s.sent.at(-1), 'room'), null);
  assert.equal(s.shelf.defaultSpotFor('markdown'), null); // it changes when the bridge sends its prefs back
  s.shelf.setPreferences({ settings: {}, defaultSpots: { code: spot, markdown: right } });
  assert.deepEqual(s.shelf.defaultSpotFor('markdown'), right);
  for (const bad of [['x', right.rot, right.size], [right.pos, [0, 0, 0], right.size], [right.pos, right.rot, [0, 1]]]) {
    assert.equal(s.shelf.setDefaultSpot('code', ...bad).ok, false);
  }
  assert.equal(s.shelf.setDefaultSpot('toString', right.pos, right.rot, right.size).ok, false);
  assert.equal(s.sent.length, 1);
  assert.deepEqual(s.shelf.defaultSpotFor('code'), spot);
  const off = setup({ offline: true });
  const refused = off.shelf.setDefaultSpot('code', right.pos, right.rot, right.size);
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /not connected/);
  // a prefs message from the bridge replaces what the shelf knows
  s.shelf.setPreferences({ settings: {}, defaultSpots: {} });
  assert.equal(s.shelf.defaultSpotFor('code'), null);
});

test('"where?": a kind with a spot opens there, otherwise the person is asked, unless "always use the default spot" is chosen', () => {
  const s = setup();
  s.shelf.setPreferences({ settings: {}, defaultSpots: { code: spot } });
  assert.equal(s.shelf.askWhere(), true);
  assert.deepEqual(s.shelf.whereFor('code'), { mode: 'default', spot });
  assert.deepEqual(s.shelf.whereFor('markdown'), { mode: 'ask' });
  assert.deepEqual(s.shelf.setAskWhere(false), { ok: true });
  assert.deepEqual(s.sent.at(-1), { type: 'prefs', preferences: { settings: { askWhere: false } } });
  assert.equal(s.shelf.askWhere(), true);
  s.shelf.setPreferences({ settings: { askWhere: false }, defaultSpots: { code: spot } });
  assert.equal(s.shelf.askWhere(), false);
  assert.deepEqual(s.shelf.whereFor('markdown'), { mode: 'ahead' });
  assert.deepEqual(s.shelf.whereFor('code'), { mode: 'default', spot });
  s.shelf.setPreferences({ settings: { askWhere: true }, defaultSpots: {} });
  assert.equal(s.shelf.askWhere(), true);
  s.shelf.setPreferences(null);
  assert.deepEqual(s.shelf.whereFor('code'), { mode: 'ask' });
});

test('a listener hears each change', () => {
  const s = setup();
  let heard = 0;
  const off = s.shelf.onChange(() => { heard += 1; });
  s.shelf.setItems(thirty());
  s.shelf.scrollBy(1);
  assert.equal(heard, 2);
  off();
  s.shelf.scrollBy(1);
  assert.equal(heard, 2);
});
