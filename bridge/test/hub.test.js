// Tests of the hub: every message is checked and handed to the service of its world.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHub, worldOf, upgradeFor, WORLDS, HOME_PLACEHOLDER } from '../hub.js';
import { checkMessage } from '../../shared/protocol.js';
import { isId } from '../../shared/ids.js';

const DEVICE = { id: '', kind: 'headset', name: '' };
const SECRET = 'my secret words';

function setup() {
  const lines = [];
  const hub = createHub({ log: (line) => lines.push(line) });
  const add = (world = 'real') => {
    const sent = [];
    const send = (m) => sent.push(m);
    const conn = hub.connect({ device: { ...DEVICE }, world, send });
    return { conn, sent, send };
  };
  return { hub, lines, add };
}

function recorder(name, types, calls) {
  return {
    types,
    connected: (conn) => calls.push(`${name} connected ${conn.id}`),
    closed: (conn) => calls.push(`${name} closed ${conn.id}`),
    handle: (conn, message) => calls.push({ name, conn, message }),
  };
}

test('a message goes to the service of its world that takes its type', () => {
  const { hub, add } = setup();
  const calls = [];
  hub.use('real', recorder('A', ['rooms_list'], calls));
  hub.use('real', recorder('B', ['chat'], calls));
  hub.use('tryout', recorder('C', ['chat'], calls));
  const real = add('real');
  const tryout = add('tryout');
  calls.length = 0;
  const m1 = { type: 'chat', text: 'hi' };
  hub.message(real.conn, m1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'B');
  assert.equal(calls[0].conn, real.conn);
  assert.equal(calls[0].message, m1);
  calls.length = 0;
  const m2 = { type: 'chat', text: 'hi' };
  hub.message(tryout.conn, m2);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'C');
  assert.equal(calls[0].message, m2);
});

test('the try-out world is chosen by agent fake in hello or pair', () => {
  assert.equal(worldOf({ type: 'hello', token: 'sample-token', agent: 'fake' }), 'tryout');
  assert.equal(worldOf({ type: 'pair', code: 'sample-code', agent: 'fake' }), 'tryout');
  assert.equal(worldOf({ type: 'hello', token: 'sample-token' }), 'real');
  assert.deepEqual(WORLDS, ['real', 'tryout']);
  assert.ok(Object.isFrozen(WORLDS));
});

test('a connection is told to the services of its world, and its close too', () => {
  const { hub, add } = setup();
  const calls = [];
  hub.use('real', recorder('A', ['rooms_list'], calls));
  hub.use('real', recorder('B', ['chat'], calls));
  hub.use('tryout', recorder('C', ['chat'], calls));
  const first = add('real');
  assert.deepEqual(first.conn, { id: 1, device: DEVICE, world: 'real', roomId: null, sessionId: null, send: first.send });
  assert.deepEqual(Object.keys(first.conn), ['id', 'device', 'world', 'roomId', 'sessionId', 'send']);
  assert.deepEqual(calls, ['A connected 1', 'B connected 1']);
  const second = add('real');
  assert.equal(second.conn.id, 2);
  calls.length = 0;
  hub.close(first.conn);
  assert.deepEqual(calls, ['A closed 1', 'B closed 1']);
  assert.deepEqual(hub.connections('real'), [second.conn]);
  calls.length = 0;
  hub.close(first.conn);
  assert.deepEqual(calls, []);
  assert.equal(hub.outFor('real').toConn(first.conn, { type: 'placement_removed', placementId: 'pl_aaaaaaaaaa' }), false);
  assert.equal(first.sent.length, 0);
  hub.message(first.conn, { type: 'chat', text: 'late' });
  assert.deepEqual(calls, []);
});

test('a message that does not fit is refused with its reason, and an ask is answered', () => {
  const { hub, lines, add } = setup();
  const calls = [];
  hub.use('real', recorder('A', ['room_open', 'rooms_list', 'chat'], calls));
  const { conn, sent } = add();
  calls.length = 0;
  hub.message(conn, { type: 'room_open', rid: 'r7', roomId: SECRET });
  const reason = 'In the message "room_open", the field "roomId" must be an id that starts with rm_.';
  assert.deepEqual(sent, [{ type: 'refused', rid: 'r7', reason }]);
  assert.deepEqual(lines, [`Connection 1 sent a message the bridge refused: ${reason}`]);
  sent.length = 0;
  lines.length = 0;
  hub.message(conn, { type: 'rooms_list' });
  assert.deepEqual(sent, []);
  assert.deepEqual(lines, ['Connection 1 sent a message the bridge refused: The message "rooms_list" has no field "rid".']);
  lines.length = 0;
  hub.message(conn, { type: 'ready', rid: 'r8', protocol: 2, bridge: 'x', platform: 'x', features: [], roomId: 'rm_aaaaaaaaaa' });
  assert.deepEqual(sent, [{ type: 'refused', rid: 'r8', reason: 'The message "ready" is not one the room sends.' }]);
  sent.length = 0;
  lines.length = 0;
  hub.message(conn, { type: 'chat', text: 5, sessionId: SECRET });
  hub.message(conn, { type: 'chat', rid: 'x'.repeat(101), text: 5 });
  assert.deepEqual(sent, []);
  assert.equal(lines.length, 2);
  lines.length = 0;
  for (const bad of [null, 5, 'text']) hub.message(conn, bad);
  assert.deepEqual(sent, []);
  assert.deepEqual(lines, Array(3).fill('Connection 1 sent a message the bridge refused: The message has no type.'));
  assert.deepEqual(calls, []);
  assert.ok(![...lines, ...JSON.stringify(sent)].some((l) => String(l).includes(SECRET)));
});

test('an ask that no service takes is refused in plain words', () => {
  const { hub, lines, add } = setup();
  const { conn, sent } = add();
  hub.message(conn, { type: 'setup_get', rid: 'r3' });
  assert.deepEqual(sent, [{ type: 'refused', rid: 'r3', reason: 'The bridge does not take the message "setup_get" yet. Update the bridge on the PC, then try again.' }]);
  assert.deepEqual(lines, ['No part of the bridge takes the message "setup_get" from connection 1.']);
  sent.length = 0;
  lines.length = 0;
  hub.message(conn, { type: 'focus', placementId: null });
  assert.deepEqual(sent, []);
  assert.deepEqual(lines, ['No part of the bridge takes the message "focus" from connection 1.']);
});

test('a service that fails is logged without what was sent, and its ask is still answered', async () => {
  const { hub, lines, add } = setup();
  let mode = 'throw';
  const reached = [];
  hub.use('real', {
    types: ['rooms_list', 'chat'],
    handle(conn, message) {
      if (message.type === 'chat') { reached.push(message); return undefined; }
      if (mode === 'throw') throw new Error(`broke on ${SECRET}`);
      return Promise.reject(new Error(SECRET));
    },
  });
  const { conn, sent } = add();
  const refusal = { type: 'refused', rid: 'r4', reason: 'The bridge could not do that. Try again, and restart the bridge on the PC if it keeps happening.' };
  hub.message(conn, { type: 'rooms_list', rid: 'r4' });
  assert.deepEqual(sent, [refusal]);
  assert.deepEqual(lines, ['The part of the bridge for "rooms_list" failed on connection 1.']);
  mode = 'reject';
  sent.length = 0;
  lines.length = 0;
  hub.message(conn, { type: 'rooms_list', rid: 'r4' });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent, [refusal]);
  assert.deepEqual(lines, ['The part of the bridge for "rooms_list" failed on connection 1.']);
  hub.message(conn, { type: 'chat', text: 'still here' });
  assert.equal(reached.length, 1);
  assert.ok(!lines.some((l) => l.includes(SECRET)));
});

test('out reaches one connection, a room or the whole world, and only its own world', () => {
  const { hub, add } = setup();
  const a = add('real');
  const b = add('real');
  const c = add('tryout');
  a.conn.roomId = 'rm_aaaaaaaaaa';
  b.conn.roomId = 'rm_bbbbbbbbbb';
  c.conn.roomId = 'rm_aaaaaaaaaa';
  const real = hub.outFor('real');
  const tryout = hub.outFor('tryout');
  const m = { type: 'placement_removed', placementId: 'pl_aaaaaaaaaa' };
  assert.equal(real.toRoom('rm_aaaaaaaaaa', m), 1);
  assert.deepEqual(a.sent, [m]);
  assert.deepEqual(b.sent, []);
  assert.deepEqual(c.sent, []);
  assert.equal(real.toAll(m), 2);
  assert.equal(a.sent.length, 2);
  assert.equal(b.sent.length, 1);
  assert.deepEqual(real.inRoom('rm_aaaaaaaaaa'), [a.conn]);
  assert.equal(real.toConn(c.conn, m), false);
  assert.equal(real.toConn(a.conn, m), true);
  assert.equal(tryout.toAll(m), 1);
  assert.equal(c.sent.length, 1);
});

test('out holds back a message that does not fit, and says so once', () => {
  const { hub, lines, add } = setup();
  const a = add('real');
  const b = add('real');
  const real = hub.outFor('real');
  const bad = { type: 'placement_removed', placementId: 'x' };
  const reason = 'In the message "placement_removed", the field "placementId" must be an id that starts with pl_.';
  assert.equal(real.toAll(bad), 0);
  assert.deepEqual(a.sent, []);
  assert.deepEqual(b.sent, []);
  assert.deepEqual(lines, [`The bridge held back a message for every connection: ${reason}`]);
  lines.length = 0;
  assert.equal(real.toConn(a.conn, bad), false);
  assert.deepEqual(lines, [`The bridge held back a message to connection 1: ${reason}`]);
  lines.length = 0;
  assert.equal(real.toRoom('rm_aaaaaaaaaa', bad), 0);
  assert.deepEqual(lines, [`The bridge held back a message for room rm_aaaaaaaaaa: ${reason}`]);
});

test('a type is taken by one service of a world at most, and only a type the room sends', () => {
  const { hub } = setup();
  hub.use('real', { types: ['chat'], handle() {} });
  assert.throws(() => hub.use('real', { types: ['chat'], handle() {} }), TypeError);
  assert.doesNotThrow(() => hub.use('tryout', { types: ['chat'], handle() {} }));
  assert.throws(() => hub.use('real', { types: ['nope'], handle() {} }), TypeError);
  assert.throws(() => hub.use('real', { types: ['ready'], handle() {} }), TypeError);
  assert.throws(() => hub.use('moon', { types: ['focus'], handle() {} }), TypeError);
});

test('an older room is told to update, a room of this protocol is not', () => {
  const want = { type: 'upgrade', have: 1, want: 2 };
  assert.deepEqual(upgradeFor({ type: 'hello', token: 'sample-token' }), want);
  assert.deepEqual(upgradeFor({ type: 'pair', code: 'sample-code', protocol: 1 }), want);
  assert.equal(upgradeFor({ type: 'hello', token: 'sample-token', protocol: 0 }).have, 0);
  assert.equal(upgradeFor({ type: 'hello', token: 'sample-token', protocol: 2 }), null);
  assert.equal(upgradeFor({ type: 'hello', token: 'sample-token', protocol: 3 }), null);
  assert.equal(upgradeFor({ type: 'chat', text: 'hi' }), null);
  assert.equal(checkMessage(upgradeFor({ type: 'hello', token: 'sample-token' }), 'bridge'), null);
});

test('ready names the home room of each world', () => {
  assert.equal(createHub().homeRoomId('real'), HOME_PLACEHOLDER);
  assert.ok(isId(HOME_PLACEHOLDER, 'room'));
  const hub = createHub({ homeRoomId: (world) => (world === 'real' ? 'rm_aaaaaaaaaa' : 'rm_bbbbbbbbbb') });
  assert.equal(hub.homeRoomId('real'), 'rm_aaaaaaaaaa');
  assert.equal(hub.homeRoomId('tryout'), 'rm_bbbbbbbbbb');
});
