// Tests for what the room says it looks at: the window the head faces, and the focus message at most twice a second.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFocusSender, gazeTarget } from '../src/viewer/focus.js';
import { checkMessage } from '../../shared/protocol.js';

const P1 = 'pl_aaaaaaaaaa';
const P2 = 'pl_bbbbbbbbbb';
const head = { position: [0, 1.5, 0], forward: [0, 0, -1] };

test('the head looks at the window it faces most squarely, inside a cone, and at none when nothing is in front', () => {
  const windows = [{ id: P1, pos: [0.2, 1.5, -1.2] }, { id: P2, pos: [-1.2, 1.5, -1.2] }];
  assert.equal(gazeTarget(head, windows), P1);
  assert.equal(gazeTarget(head, [{ id: P2, pos: [-1.2, 1.5, -1.2] }]), null); // 45 degrees away
  assert.equal(gazeTarget(head, [{ id: P1, pos: [0, 1.5, 1.2] }]), null); // behind
  assert.equal(gazeTarget(head, []), null);
  assert.equal(gazeTarget(head, [{ id: P1, pos: [0, 1.5, 0] }]), null); // on the head itself
  assert.equal(gazeTarget({ position: [0, 1.5, 0], forward: [1, 0, 0] }, windows), null);
});

function sender({ ok = true } = {}) {
  let t = 1000;
  const sent = [];
  const s = createFocusSender({ send: (m) => { sent.push(m); return ok; }, now: () => t });
  return { s, sent, at: (ms) => { t = ms; } };
}

test('a focus message fits the shared protocol, with the pointer only when there is one', () => {
  const a = sender();
  a.s.update(P1, null);
  assert.deepEqual(a.sent[0], { type: 'focus', placementId: P1 });
  a.at(2000);
  a.s.update(P1, { placementId: P1, u: 0.25, v: 0.75 });
  assert.deepEqual(a.sent[1], { type: 'focus', placementId: P1, pointer: { placementId: P1, u: 0.25, v: 0.75 } });
  a.at(3000);
  a.s.update(null, null);
  assert.deepEqual(a.sent[2], { type: 'focus', placementId: null });
  for (const m of a.sent) assert.equal(checkMessage(m, 'room'), null);
});

test('at most two a second: a change inside half a second waits and goes out when the time is up', () => {
  const a = sender();
  a.s.update(P1, null);
  a.at(1100);
  assert.equal(a.s.update(P2, null), false);
  assert.equal(a.sent.length, 1);
  a.at(1400);
  assert.equal(a.s.update(P2, null), false);
  a.at(1500);
  assert.equal(a.s.update(P2, null), true);
  assert.equal(a.sent.length, 2);
  assert.equal(a.sent[1].placementId, P2);
  // ten seconds of change every 50 ms stays within two a second
  const b = sender();
  let n = 0;
  for (let ms = 1000; ms < 11000; ms += 50) { b.at(ms); n += 1; b.s.update(n % 2 ? P1 : P2, { placementId: P1, u: (n % 10) / 10, v: 0.5 }); }
  assert.ok(b.sent.length <= 21, String(b.sent.length));
});

test('the same thing is not said again; a small shake of the pointer is the same thing', () => {
  const a = sender();
  a.s.update(P1, { placementId: P1, u: 0.5, v: 0.5 });
  a.at(5000);
  assert.equal(a.s.update(P1, { placementId: P1, u: 0.505, v: 0.495 }), false);
  assert.equal(a.s.update(P1, { placementId: P1, u: 0.6, v: 0.5 }), true);
  assert.equal(a.sent.length, 2);
});

test('a message that was not taken is tried again at the next update', () => {
  let t = 1000;
  let take = false;
  const sent = [];
  const s = createFocusSender({ send: (m) => { sent.push(m); return take; }, now: () => t });
  assert.equal(s.update(P1, null), false);
  t = 1600;
  take = true;
  assert.equal(s.update(P1, null), true);
  assert.equal(sent.length, 2);
});

test('forget() lets the next update speak at once (a new room or a new link)', () => {
  const a = sender();
  a.s.update(P1, null);
  a.s.forget();
  a.at(1010);
  assert.equal(a.s.update(P1, null), true);
});

// ---- X-2: the head goes along with the focus message ----
test('a focus message carries the head when it is given, and fits the shared protocol', () => {
  const a = sender();
  a.s.update(P1, null, { position: [0, 1.6, 0], forward: [0, 0, -1] });
  assert.deepEqual(a.sent[0], { type: 'focus', placementId: P1, head: { pos: [0, 1.6, 0], forward: [0, 0, -1] } });
  assert.equal(checkMessage(a.sent[0], 'room'), null);
});

test('a head that moved a step or turned a little is sent again, the same place and a small shake are not', () => {
  const a = sender();
  const head = (x, fx = 0, fz = -1) => ({ position: [x, 1.6, 0], forward: [fx, 0, fz] });
  a.s.update(P1, null, head(0));
  a.at(2000);
  assert.equal(a.s.update(P1, null, head(0.05)), false, 'a small shake');
  assert.equal(a.s.update(P1, null, head(0.5)), true, 'a step');
  a.at(3000);
  assert.equal(a.s.update(P1, null, head(0.5, 0.6, -0.8)), true, 'a turn');
  a.at(4000);
  assert.equal(a.s.update(P1, null, head(0.5, 0.61, -0.79)), false);
  assert.equal(a.sent.length, 3);
  for (const m of a.sent) assert.equal(checkMessage(m, 'room'), null);
});

test('without a head nothing changes: no head field', () => {
  const a = sender();
  a.s.update(P1, null);
  assert.ok(!('head' in a.sent[0]));
});

// ---- I-5: the space the room shows goes along, so that undo of space_set puts back the real one ----
test('a focus message carries the space when it is given, and a changed space is sent again', () => {
  const a = sender();
  a.s.update(P1, null, undefined, 'dusk');
  assert.deepEqual(a.sent[0], { type: 'focus', placementId: P1, space: 'dusk' });
  a.at(2000);
  assert.equal(a.s.update(P1, null, undefined, 'dusk'), false);
  assert.equal(a.s.update(P1, null, undefined, 'night'), true);
  assert.equal(a.sent[1].space, 'night');
  a.at(3000);
  a.s.update(P1, null);
  assert.equal('space' in a.sent[2], false, 'no space known: none sent');
  for (const m of a.sent) assert.equal(checkMessage(m, 'room'), null);
});
