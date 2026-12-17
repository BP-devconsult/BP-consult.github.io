// The window model: the placements of the open room, their tidy rules, the order of touching, the dock and the told changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_WINDOWS, WIDTH_LIMITS, createWindowModel } from '../src/windows/model.js';
import { anglesOf, rotOf } from '../src/windows/pose.js';

const ROOM = 'rm_aaaaaaaaaa';
const NOW = '2026-12-16T02:00:00.000Z';
const deg = (d) => (d * Math.PI) / 180;

function makeModel(load = true) {
  let n = 0;
  const model = createWindowModel({ now: () => NOW, newId: () => 'pl_' + String(++n).padStart(10, '0') });
  if (load) model.load(ROOM, []);
  return model;
}
const spec = (type = 'rooms', extra = {}) => ({ what: { type }, pos: [0, 1.4, -1.2], rot: [0, 0, 0, 1], size: [0.9, 0.6], ...extra });
const openId = (model, type, extra) => model.open(spec(type, extra)).placement.id;
const record = (i, extra = {}) => ({
  id: 'pl_good' + String(i).padStart(6, '0'), roomId: ROOM, what: { type: 'rooms', id: null }, pos: [0, 1.4, -1.2], rot: [0, 0, 0, 1],
  size: [0.9, 0.6], scroll: 0, textSize: 1, state: 'open', pinned: false, private: false, owner: { type: 'you', id: null }, openedAt: NOW, ...extra,
});

test('the limits', () => {
  assert.equal(MAX_WINDOWS, 20);
  assert.deepEqual(WIDTH_LIMITS, { min: 0.3, max: 2.4 });
  assert.ok(Object.isFrozen(WIDTH_LIMITS));
});

test('a window opens as a whole placement record', () => {
  const model = makeModel();
  assert.equal(model.roomId, ROOM);
  assert.deepEqual(model.open(spec()).placement, {
    id: 'pl_0000000001', roomId: ROOM, what: { type: 'rooms', id: null }, pos: [0, 1.4, -1.2], rot: [0, 0, 0, 1], size: [0.9, 0.6],
    scroll: 0, textSize: 1, state: 'open', pinned: false, private: false, owner: { type: 'you', id: null }, openedAt: NOW,
  });
});

test('nothing opens before a room is loaded, and the twenty-first window is refused', () => {
  const none = makeModel(false);
  assert.equal(none.roomId, null);
  assert.deepEqual(none.open(spec()), { refused: 'no room' });
  const model = makeModel();
  for (let i = 0; i < 20; i++) {
    const id = openId(model);
    if (i < 5) model.minimize(id);
  }
  assert.deepEqual(model.open(spec()), { refused: 'full' });
  assert.equal(model.list().length, 20);
});

test('a move holds the window in the room and rounds it', () => {
  const model = makeModel();
  const id = openId(model);
  const told = [];
  model.onChange((kind) => told.push(kind));
  const moved = model.move(id, [0.123456, -5, 0.5], [0, 0, 0, 2]);
  assert.deepEqual(moved.pos, [0.1235, 0.15, 0.5]);
  assert.deepEqual(moved.rot, [0, 0, 0, 1]);
  assert.equal(told.length, 1);
  assert.equal(model.move('pl_nothere000', [0, 1, 0], [0, 0, 0, 1]), null);
  assert.equal(model.move(id, [0, NaN, 0], [0, 0, 0, 1]), null);
  assert.equal(model.move(id, [0, 1, 0], [0, 0, 0, 0]), null);
  assert.equal(told.length, 1);
});

test('a rounded number is never minus zero', () => {
  const model = makeModel();
  const id = openId(model);
  const moved = model.move(id, [-0.00001, 1, -0], [-0.0000001, 0, -0, 1]);
  assert.ok(Object.is(moved.pos[0], 0) && Object.is(moved.pos[2], 0));
  assert.ok(Object.is(moved.rot[0], 0) && Object.is(moved.rot[2], 0));
  assert.ok(Object.is(model.scroll(id, -0).scroll, 0));
});

test('a window comes back within a centimeter and a degree', () => {
  const model = makeModel();
  const rot = rotOf(deg(33.3), deg(12.2));
  const id = openId(model, 'rooms', { pos: [0.3333333, 1.2345678, -1.4444444], rot });
  const second = createWindowModel({ now: () => NOW, newId: () => 'pl_x' });
  second.load(ROOM, JSON.parse(JSON.stringify(model.list())));
  const back = second.get(id);
  const angles = anglesOf(back.rot);
  assert.ok(Math.abs(angles.yaw - deg(33.3)) < deg(0.01));
  assert.ok(Math.abs(angles.pitch - deg(12.2)) < deg(0.01));
  const want = [0.3333333, 1.2345678, -1.4444444];
  assert.ok(back.pos.every((n, i) => Math.abs(n - want[i]) <= 0.0001));
});

test('resize keeps the shape and stays between 0.3 m and 2.4 m wide', () => {
  const model = makeModel();
  const id = openId(model);
  assert.deepEqual(model.resize(id, 0.45).size, [0.45, 0.3]);
  model.resize(id, 0.9);
  assert.deepEqual(model.resize(id, 0.1).size, [0.3, 0.2]);
  model.resize(id, 0.9);
  assert.deepEqual(model.resize(id, 5).size, [2.4, 1.6]);
  assert.equal(model.resize(id, 0), null);
  assert.equal(model.resize(id, NaN), null);
});

test('minimize and restore, and the dock keeps the order of minimizing', () => {
  const model = makeModel();
  const a = openId(model), b = openId(model), c = openId(model);
  model.move(c, [0.5, 1.5, -1], [0, 0, 0, 1]);
  const before = model.get(c);
  assert.equal(model.minimize(c).state, 'minimized');
  model.minimize(a);
  assert.deepEqual(model.dock().map((p) => p.id), [c, a]);
  assert.equal(model.restore(c).state, 'open');
  assert.deepEqual(model.dock().map((p) => p.id), [a]);
  assert.deepEqual(model.get(c), before);
  assert.equal(model.get(b).state, 'open');
});

test('the order lists the open windows, the one touched last comes last', () => {
  const model = makeModel();
  const a = openId(model), b = openId(model), c = openId(model);
  assert.deepEqual(model.order(), [a, b, c]);
  assert.equal(model.touch(a), true);
  assert.deepEqual(model.order(), [b, c, a]);
  model.minimize(c);
  assert.deepEqual(model.order(), [b, a]);
  model.restore(c);
  assert.deepEqual(model.order(), [b, a, c]);
  model.move(b, [0.1, 1.4, -1.2], [0, 0, 0, 1]);
  assert.deepEqual(model.order(), [a, c, b]);
  model.minimize(a);
  assert.equal(model.touch(a), false);
  assert.equal(model.touch('pl_nothere000'), false);
});

test('a chat window cannot be closed, other windows can', () => {
  const model = makeModel();
  const chat = model.open({ ...spec('chat'), what: { type: 'chat', id: 'ag_aaaaaaaaaa' } }).placement.id;
  const rooms = openId(model, 'rooms');
  assert.equal(model.close(chat), false);
  assert.ok(model.get(chat));
  assert.equal(model.close(rooms), true);
  assert.equal(model.get(rooms), null);
  assert.equal(model.close(rooms), false);
});

test('every change by the person is told once, and a call that changes nothing is not told', () => {
  const model = makeModel();
  const told = [];
  const off = model.onChange((kind, what) => told.push(kind + ':' + (what.id ?? '')));
  const id = openId(model);
  model.move(id, [0.5, 1.4, -1.2], [0, 0, 0, 1]);
  model.resize(id, 1.2);
  model.scroll(id, 3);
  model.minimize(id);
  model.restore(id);
  model.close(id);
  assert.deepEqual(told.map((t) => t.split(':')[0]), ['place', 'place', 'place', 'place', 'place', 'place', 'remove']);
  assert.equal(told[6], 'remove:' + id);
  const id2 = openId(model);
  model.minimize(id2);
  const count = told.length;
  model.minimize(id2);
  model.restore(id2);
  assert.equal(told.length, count + 1, 'only the restore is told');
  const moved = told.length;
  model.move(id2, [0, 1.4, -1.2], [0, 0, 0, 1]);
  model.scroll(id2, 0);
  assert.equal(told.length, moved);
  off();
  model.move(id2, [1, 1.4, -1.2], [0, 0, 0, 1]);
  assert.equal(told.length, moved);
});

test('what came from the bridge is taken without telling it back', () => {
  const model = makeModel();
  const told = [];
  model.onChange((kind) => told.push(kind));
  const chat = record(1, { what: { type: 'chat', id: 'ag_aaaaaaaaaa' } });
  assert.equal(model.apply(chat), 'added');
  assert.equal(model.apply(record(1, { what: { type: 'chat', id: 'ag_aaaaaaaaaa' } })), 'same');
  assert.equal(model.apply(record(1, { what: { type: 'chat', id: 'ag_aaaaaaaaaa' }, pos: [0.5, 1.4, -1.2] })), 'changed');
  assert.deepEqual(model.get(chat.id).pos, [0.5, 1.4, -1.2]);
  assert.equal(model.apply(record(2, { roomId: 'rm_bbbbbbbbbb' })), 'refused');
  assert.equal(model.remove(chat.id), true);
  assert.equal(model.remove(chat.id), false);
  assert.deepEqual(told, []);
});

test('apply moves a window between the order and the dock', () => {
  const model = makeModel();
  model.apply(record(1));
  model.apply(record(2));
  model.apply(record(1, { state: 'minimized' }));
  assert.deepEqual(model.order(), ['pl_good000002']);
  assert.deepEqual(model.dock().map((p) => p.id), ['pl_good000001']);
  model.apply(record(1));
  assert.deepEqual(model.order(), ['pl_good000002', 'pl_good000001']);
});

test('load keeps what is believable and counts the rest', () => {
  const model = makeModel(false);
  const told = [];
  model.onChange((kind) => told.push(kind));
  const bad = [record(90, { roomId: 'rm_bbbbbbbbbb' }), record(91, { pos: [0, 'x', 0] }), record(92, { state: 'gone' })];
  const good = [];
  for (let i = 0; i < 22; i++) good.push(record(i));
  assert.deepEqual(model.load(ROOM, [...bad, ...good]), { kept: 20, dropped: 5 });
  assert.equal(model.list().length, 20);
  assert.deepEqual(told, []);
  assert.deepEqual(model.load(ROOM, [record(50)]), { kept: 1, dropped: 0 });
  assert.deepEqual(model.list().map((p) => p.id), ['pl_good000050']);
});

test('load fills what is missing and tidies what is there', () => {
  const model = makeModel(false);
  model.load(ROOM, [{ id: 'pl_1', roomId: ROOM, what: { type: 'rooms' }, pos: [0, 9, 0], rot: [0, 0, 0, 3], size: [9, 6], state: 'open' }]);
  assert.deepEqual(model.get('pl_1'), {
    id: 'pl_1', roomId: ROOM, what: { type: 'rooms', id: null }, pos: [0, 3, 0], rot: [0, 0, 0, 1], size: [2.4, 1.6], scroll: 0, textSize: 1,
    state: 'open', pinned: false, private: false, owner: { type: 'you', id: null }, openedAt: NOW,
  });
});

test('what the model hands out is a copy', () => {
  const model = makeModel();
  let got = null;
  model.onChange((kind, placement) => { got = placement; });
  const id = openId(model);
  model.move(id, [0.5, 1.4, -1.2], [0, 0, 0, 1]);
  got.pos[0] = 9;
  model.get(id).pos[0] = 9;
  model.list()[0].what.type = 'x';
  model.order().push('x');
  assert.deepEqual(model.get(id).pos, [0.5, 1.4, -1.2]);
  assert.equal(model.get(id).what.type, 'rooms');
});

test('a window can be pinned and given a text size, each told as a change; -1 is the end of a scroll and is kept', () => {
  const model = makeModel();
  const id = openId(model, 'item');
  const told = [];
  model.onChange((kind, what) => told.push([kind, what.pinned, what.textSize, what.scroll]));
  assert.equal(model.pin(id, true).pinned, true);
  assert.equal(model.pin(id, true).pinned, true); // no change, no telling
  assert.equal(model.setTextSize(id, 1.2).textSize, 1.2);
  assert.equal(model.scroll(id, -1).scroll, -1);
  assert.equal(model.scroll(id, -2).scroll, 0);
  assert.deepEqual(told.map((t) => t[0]), ['place', 'place', 'place', 'place']);
  assert.equal(model.pin(id, 'yes'), null);
  assert.equal(model.pin('pl_nothing', true), null);
  assert.equal(model.setTextSize(id, 0), null);
  assert.equal(model.setTextSize(id, NaN), null);
  assert.equal(model.apply(record(1, { scroll: -1, pinned: true, textSize: 1.45 })), 'added');
  assert.equal(model.get(record(1).id).scroll, -1);
});
