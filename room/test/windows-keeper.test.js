// The room keeps its windows with the bridge: what comes in is loaded, what the person changes goes out at most ten a second.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PLACE_GAP_MS, KEEPER_TYPES, createWindowKeeper } from '../src/windows/keeper.js';
import { createWindowModel } from '../src/windows/model.js';
import { anglesOf, rotOf } from '../src/windows/pose.js';
import { checkMessage } from '../../shared/protocol.js';
import { GOOD } from '../../shared/cases.js';

const ROOM = 'rm_aaaaaaaaaa';
const OTHER = 'rm_bbbbbbbbbb';
const A = 'pl_aaaaaaaaaa';
const B = 'pl_bbbbbbbbbb';
const deg = (d) => (d * Math.PI) / 180;
const NOW = '2026-12-16T02:00:00.000Z';

const rec = (id, change = {}) => ({
  id, roomId: ROOM, what: { type: 'rooms', id: null }, pos: [0, 1.4, -1], rot: [0, 0, 0, 1], size: [0.9, 0.6], scroll: 0, textSize: 1,
  state: 'open', pinned: false, private: false, owner: { type: 'you', id: null }, openedAt: NOW, ...change,
});
const stateOf = (placements, roomId = ROOM) => {
  const m = structuredClone(GOOD.find((c) => c.message.type === 'room_state').message);
  m.room.id = roomId;
  m.placements = placements;
  return m;
};

/** A keeper on a real model with a fake clock; `later` has no cancel, as in the room. `copyMessages` false keeps each sent message as it was handed over. */
function setup(loaded = true, copyMessages = true) {
  let n = 0;
  const model = createWindowModel({ now: () => NOW, newId: () => 'pl_' + String(++n).padStart(10, '0') });
  const env = { t: 0, answer: true, sent: [], timers: [], frames: { syncs: 0, sync() { this.syncs++; } }, model };
  const send = (m) => { env.sent.push({ at: env.t, message: copyMessages ? structuredClone(m) : m }); return env.answer; };
  env.keeper = createWindowKeeper({ model, frames: env.frames, send, later: (ms, fn) => env.timers.push({ at: env.t + ms, fn }), now: () => env.t });
  env.advance = (to) => {
    for (;;) {
      env.timers.sort((a, b) => a.at - b.at);
      if (!env.timers.length || env.timers[0].at > to) break;
      const next = env.timers.shift();
      env.t = next.at;
      next.fn();
    }
    env.t = to;
  };
  if (loaded) env.keeper.take(stateOf([rec(A), rec(B, { pos: [1, 1.4, -1] })]));
  env.frames.syncs = 0;
  return env;
}

test('the numbers', () => {
  const { keeper } = setup(false);
  assert.equal(PLACE_GAP_MS, 100);
  assert.deepEqual(KEEPER_TYPES, ['room_state', 'placement', 'placement_removed']);
  assert.ok(Object.isFrozen(KEEPER_TYPES));
  assert.equal(keeper.types, KEEPER_TYPES);
});

test('a room_state loads its windows and the frames follow, and nothing goes back', () => {
  const e = setup(false);
  e.keeper.take(stateOf([rec('pl_aaaaaaaaaa'), rec('pl_bbbbbbbbbb', { state: 'minimized' })]));
  assert.equal(e.model.roomId, ROOM);
  assert.deepEqual(e.model.list().map((p) => p.id), ['pl_aaaaaaaaaa', 'pl_bbbbbbbbbb']);
  assert.equal(e.frames.syncs, 1);
  assert.deepEqual(e.sent, []);
  assert.equal(e.timers.length, 0);
  e.keeper.take(stateOf([rec('pl_cccccccccc', { roomId: OTHER })], OTHER));
  assert.deepEqual(e.model.list().map((p) => p.id), ['pl_cccccccccc']);
  assert.equal(e.frames.syncs, 2);
});

test('a window the bridge sends is applied without being sent back', () => {
  const e = setup();
  e.keeper.take({ type: 'placement', placement: rec('pl_cccccccccc') });
  assert.ok(e.model.get('pl_cccccccccc'));
  assert.equal(e.frames.syncs, 1);
  e.keeper.take({ type: 'placement', placement: rec('pl_cccccccccc') });
  assert.equal(e.frames.syncs, 1);
  e.keeper.take({ type: 'placement', placement: rec('pl_cccccccccc', { pos: [1, 1.4, -1] }) });
  assert.equal(e.frames.syncs, 2);
  e.keeper.take({ type: 'placement', placement: rec('pl_dddddddddd', { roomId: OTHER }) });
  assert.equal(e.frames.syncs, 2);
  assert.equal(e.keeper.stats().dropped, 1);
  assert.deepEqual(e.sent, []);
});

test('a window the bridge removes goes, also a chat', () => {
  const e = setup();
  e.keeper.take({ type: 'placement', placement: rec('pl_cccccccccc', { what: { type: 'chat', id: 'ag_aaaaaaaaaa' } }) });
  e.frames.syncs = 0;
  e.keeper.take({ type: 'placement_removed', placementId: 'pl_cccccccccc' });
  assert.equal(e.model.get('pl_cccccccccc'), null);
  assert.equal(e.frames.syncs, 1);
  e.keeper.take({ type: 'placement_removed', placementId: 'pl_zzzzzzzzzz' });
  assert.equal(e.frames.syncs, 1);
  assert.deepEqual(e.sent, []);
});

test("other types are not the keeper's", () => {
  const e = setup();
  const before = JSON.stringify(e.model.list());
  e.keeper.take({ type: 'say', agent: 'Claude', text: 'hi' });
  e.keeper.take({ type: 'rooms', rid: 'r1', rooms: [] });
  assert.equal(e.frames.syncs, 0);
  assert.deepEqual(e.sent, []);
  assert.equal(JSON.stringify(e.model.list()), before);
});

test('a change by the person goes out as place with the whole record', () => {
  const e = setup();
  e.model.move(A, [0.5, 1.4, -1], [0, 0, 0, 1]);
  assert.deepEqual(e.sent, [{ at: 0, message: { type: 'place', placement: e.model.get(A) } }]);
  assert.equal(checkMessage(e.sent[0].message, 'room'), null);
  e.advance(100);
  const id = e.model.open({ what: { type: 'settings' }, pos: [0, 1.4, -1], rot: [0, 0, 0, 1], size: [0.9, 0.6] }).placement.id;
  assert.equal(e.sent.length, 2);
  assert.deepEqual(e.sent[1].message, { type: 'place', placement: e.model.get(id) });
});

test('at most ten a second, and the newest place of a window wins', () => {
  const e = setup();
  const at = (x) => [x, 1.4, -1];
  e.model.move(A, at(0.1), [0, 0, 0, 1]);
  assert.equal(e.sent.length, 1);
  e.advance(10);
  e.model.move(A, at(0.2), [0, 0, 0, 1]);
  e.model.move(A, at(0.3), [0, 0, 0, 1]);
  e.model.move(B, at(1.1), [0, 0, 0, 1]);
  assert.equal(e.sent.length, 1);
  assert.equal(e.keeper.stats().waiting, 2);
  assert.equal(e.timers.length, 1);
  assert.equal(e.timers[0].at, 100);
  e.advance(100);
  assert.equal(e.sent.length, 2);
  assert.equal(e.sent[1].at, 100);
  assert.deepEqual(e.sent[1].message.placement.pos, at(0.3));
  e.advance(200);
  assert.equal(e.sent.length, 3);
  assert.equal(e.sent[2].at, 200);
  assert.equal(e.sent[2].message.placement.id, B);
  assert.deepEqual(e.sent[2].message.placement.pos, at(1.1));
  assert.equal(e.keeper.stats().waiting, 0);
  assert.equal(e.timers.length, 0);
  e.advance(250);
  e.model.move(A, at(0.4), [0, 0, 0, 1]);
  assert.equal(e.sent.length, 3);
  e.advance(300);
  assert.equal(e.sent.length, 4);
  assert.equal(e.sent[3].at, 300);
  e.advance(1000);
  e.model.move(B, at(1.2), [0, 0, 0, 1]);
  assert.equal(e.sent.length, 5);
  assert.equal(e.sent[4].at, 1000);
  for (let i = 1; i <= 60; i++) { e.advance(e.t + 16); e.model.scroll(A, i); }
  e.advance(e.t + 1000);
  for (let i = 1; i < e.sent.length; i++) assert.ok(e.sent[i].at - e.sent[i - 1].at >= 100, 'gap at ' + i);
  const lastA = e.sent.filter((s) => s.message.placement?.id === A).pop();
  assert.equal(lastA.message.placement.scroll, 60);
});

test('a closed window is removed at once, and its waiting place is dropped', () => {
  const e = setup();
  e.model.move(A, [0.1, 1.4, -1], [0, 0, 0, 1]);
  e.advance(10);
  e.model.move(A, [0.2, 1.4, -1], [0, 0, 0, 1]);
  assert.equal(e.model.close(A), true);
  const last = e.sent[e.sent.length - 1];
  assert.deepEqual(last.message, { type: 'place_remove', placementId: A });
  assert.equal(last.at, 10);
  const count = e.sent.length;
  e.advance(500);
  assert.equal(e.sent.length, count);
  assert.equal(e.keeper.stats().waiting, 0);
});

test('a place the bridge cannot take now is not sent again', () => {
  const e = setup();
  e.answer = false;
  e.model.move(A, [0.1, 1.4, -1], [0, 0, 0, 1]);
  assert.deepEqual(e.keeper.stats(), { sent: 0, unsent: 1, waiting: 0, dropped: 0 });
  assert.equal(e.timers.length, 0);
  e.answer = true;
  e.advance(200);
  e.model.move(A, [0.2, 1.4, -1], [0, 0, 0, 1]);
  assert.equal(e.keeper.stats().sent, 1);
});

test('windows come back as they were', () => {
  const one = setup(false);
  one.keeper.take(stateOf([]));
  const m = one.model;
  const open = (type, id = null, extra = {}) => m.open({ what: { type, id }, pos: [0, 1.4, -1], rot: [0, 0, 0, 1], size: [0.9, 0.6], ...extra }).placement.id;
  const R = open('rooms', null, { pos: [0.3333333, 1.2345678, -1.4444444], rot: rotOf(deg(33.3), deg(12.2)) });
  const C = open('chat', 'ag_aaaaaaaaaa');
  m.minimize(C);
  const I = open('item');
  m.scroll(I, 7);
  const Bd = open('board');
  m.resize(Bd, 1.2);
  open('settings');
  one.advance(10000);
  const lastOf = new Map();
  for (const s of one.sent) if (s.message.type === 'place') lastOf.set(s.message.placement.id, s.message.placement);
  const two = setup(false);
  two.keeper.take(stateOf(m.list().map((p) => lastOf.get(p.id))));
  assert.deepEqual(two.model.list(), m.list());
  const placed = two.model.get(R);
  const a = anglesOf(placed.rot);
  assert.ok(Math.abs((a.yaw * 180) / Math.PI - 33.3) < 0.01);
  assert.ok(Math.abs((a.pitch * 180) / Math.PI - 12.2) < 0.01);
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(placed.pos[i] - [0.3333333, 1.2345678, -1.4444444][i]) < 0.01);
});

test('flush sends at once what waits for the open room', async () => {
  const e = setup();
  e.model.move(A, [0.1, 1.4, -1], [0, 0, 0, 1]);
  e.advance(10);
  e.model.move(A, [0.2, 1.4, -1], [0, 0, 0, 1]);
  e.model.move(B, [1.1, 1.4, -1], [0, 0, 0, 1]);
  await e.keeper.flush();
  assert.equal(e.sent.length, 3);
  assert.deepEqual(e.sent.slice(1).map((s) => [s.message.placement.id, s.message.placement.pos[0], s.at]), [[A, 0.2, 10], [B, 1.1, 10]]);
  assert.equal(e.keeper.stats().waiting, 0);
  e.advance(500);
  assert.equal(e.sent.length, 3);
  await e.keeper.flush();
  assert.equal(e.sent.length, 3);
});

test('a place for a room that is not open is dropped, never sent later', async () => {
  for (const viaFlush of [false, true]) {
    const e = setup();
    e.model.move(A, [0.1, 1.4, -1], [0, 0, 0, 1]);
    e.advance(10);
    e.model.move(A, [0.2, 1.4, -1], [0, 0, 0, 1]);
    e.keeper.take(stateOf([], OTHER));
    if (viaFlush) await e.keeper.flush(); else e.advance(1000);
    assert.equal(e.sent.length, 1);
    assert.equal(e.keeper.stats().dropped, 1);
    assert.equal(e.keeper.stats().waiting, 0);
  }
});

test('the keeper hands nothing out that the model could lose', () => {
  const e = setup(true, false); // the messages are kept as handed over, so a shared record would show
  const check = (id, message, at) => {
    // a change to what was sent does not reach the model
    message.placement.pos[0] = 99;
    message.placement.what.type = 'chat';
    assert.deepEqual(e.model.get(id).pos, at, 'the model kept its position');
    assert.equal(e.model.get(id).what.type, 'rooms', 'the model kept what the window shows');
    // a change to the model afterwards does not reach what was sent
    const before = structuredClone(message);
    e.model.move(id, [-0.5, 1.2, -1], [0, 0, 0, 1]);
    e.model.scroll(id, 3);
    assert.deepEqual(message, before, 'the sent message did not follow the model');
  };
  e.model.move(A, [0.5, 1.4, -1], [0, 0, 0, 1]); // goes at once
  e.model.move(B, [1.5, 1.4, -1], [0, 0, 0, 1]); // waits for the next slot
  assert.equal(e.sent.length, 1);
  check(A, e.sent[0].message, [0.5, 1.4, -1]);
  e.advance(PLACE_GAP_MS * 3);
  const waited = e.sent.find((s) => s.message.placement.id === B);
  assert.ok(waited, 'the waiting record was sent');
  check(B, waited.message, [1.5, 1.4, -1]);
});
