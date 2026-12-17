// The room's link speaking protocol 2, with a fake socket, fake storage and a fake timer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLink, TOKEN_KEY, ASK_TIMEOUT_MS, REASONS } from '../src/link.js';
import { checkMessage } from '../../shared/protocol.js';
import { GOOD } from '../../shared/cases.js';

function setup({ href = 'https://bridge.example:8788/', token = null, search = '' } = {}) {
  const sockets = [];
  class FakeSocket {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
    send(data) { this.sent.push(typeof data === 'string' ? JSON.parse(data) : data); }
    close() { if (this.readyState < 2) this.readyState = 2; }
    open() { this.readyState = 1; this.onopen(); }
    message(m) { this.onmessage({ data: typeof m === 'string' ? m : JSON.stringify(m) }); }
    drop() { this.readyState = 3; this.onclose({}); }
  }
  const store = new Map(token ? [[TOKEN_KEY, token]] : []);
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const calls = { status: [], log: [], ask: [], connected: 0, offline: [], say: [], notice: [], env: [], heard: [], ready: [], voices: [], problem: [] };
  const timers = [];
  const u = new URL(href);
  const link = createLink({
    WebSocketCtor: FakeSocket,
    storage,
    loc: { protocol: u.protocol, host: u.host, hostname: u.hostname, search },
    ui: {
      status: (t) => calls.status.push(t),
      log: (who, text) => calls.log.push(who + ': ' + text),
      askForCode: (message) => calls.ask.push(message),
      connected: () => { calls.connected++; },
      offline: (seconds) => calls.offline.push(seconds),
      ready: (features) => calls.ready.push(features),
      problem: (s) => calls.problem.push(s),
    },
    room: {
      say: (agent, text, sessionId) => calls.say.push(agent + ': ' + text + (sessionId ? ' @' + sessionId : '')),
      notice: (title, body) => calls.notice.push(title + ' | ' + body),
      setEnvironment: (name) => calls.env.push(name),
      heard: (id, text, problem) => calls.heard.push([id, text, problem]),
      voices: (list, voiceId) => calls.voices.push([list, voiceId]),
    },
    later: (ms, fn) => timers.push({ ms, fn }),
  });
  const last = () => sockets[sockets.length - 1];
  return { link, sockets, store, calls, timers, last, runTimer: () => timers.shift().fn() };
}

const READY = { type: 'ready', protocol: 2, bridge: 'stage3a1', platform: 'win32', features: ['voices'], roomId: 'rm_aaaaaaaaaa' };
const OLD_READY = { type: 'ready', bridge: 'stage2c', platform: 'win32', features: ['voices'] };
const OLDER = 'Update the bridge | The bridge on the PC is older than this room. Restart the bridge on the PC to finish the update. Until then the chat and the voice still work, but rooms are not saved.';
const UPGRADE = 'Update needed | The room and the bridge on the PC are from different updates. Restart the bridge on the PC to finish the update, then reload this page.';

/** A deep copy of the first fitting message of that type from the bridge, with `rid` when given. */
function sample(type, rid) {
  const found = GOOD.find((g) => g.from === 'bridge' && g.message.type === type);
  const message = JSON.parse(JSON.stringify(found.message));
  if (rid) message.rid = rid;
  return message;
}

function open(options, ready = READY) {
  const w = setup(Object.assign({ token: 'tok-1' }, options));
  w.link.connect();
  w.last().open();
  if (ready) w.last().message(ready);
  return w;
}

test('pair and hello carry the protocol number, and pair the device', () => {
  const w = setup({ token: 'tok-1' });
  w.link.connect();
  w.last().open();
  assert.deepEqual(w.last().sent, [{ type: 'hello', protocol: 2, token: 'tok-1' }]);
  assert.equal(checkMessage(w.last().sent[0], 'room'), null);
  assert.equal('device' in w.last().sent[0], false);
  w.link.connect('ABCD2345');
  w.last().open();
  assert.deepEqual(w.last().sent, [{ type: 'pair', protocol: 2, code: 'ABCD2345', device: { kind: 'headset', name: 'Headset' } }]);
  assert.equal(checkMessage(w.last().sent[0], 'room'), null);
});

test('only ?agent=fake adds agent: fake', () => {
  const fake = setup({ token: 'tok-1', search: '?agent=fake' });
  fake.link.connect();
  fake.last().open();
  assert.deepEqual(fake.last().sent, [{ type: 'hello', protocol: 2, token: 'tok-1', agent: 'fake' }]);
  assert.equal(fake.link.agent, 'fake');
  fake.link.connect('ABCD2345');
  fake.last().open();
  assert.equal(fake.last().sent[0].agent, 'fake');
  assert.equal(checkMessage(fake.last().sent[0], 'room'), null);
  for (const search of ['?agent=real', '?x=1', '']) {
    const w = setup({ token: 'tok-1', search });
    w.link.connect();
    w.last().open();
    assert.equal('agent' in w.last().sent[0], false, search);
    assert.equal(w.link.agent, null, search);
  }
});

test('a protocol 2 ready: connected, the home room known, and the room asks for it', () => {
  const w = open();
  assert.equal(w.calls.connected, 1);
  assert.deepEqual(w.calls.ready, [['voices']]);
  assert.equal(w.link.protocol, 2);
  assert.equal(w.link.homeRoomId, 'rm_aaaaaaaaaa');
  assert.deepEqual(w.last().sent.at(-1), { type: 'room_open', rid: 'r1', roomId: 'rm_aaaaaaaaaa' });
  assert.deepEqual(w.calls.notice, []);
});

test('the answer to room_open reaches the inbox', () => {
  const w = setup({ token: 'tok-1' });
  const got = [];
  w.link.on('room_state', (m) => got.push(m));
  w.link.connect();
  w.last().open();
  w.last().message(READY);
  w.last().message(sample('room_state', 'r1'));
  assert.deepEqual(got, [sample('room_state', 'r1')]);
  assert.equal(got[0].rid, 'r1');
});

test('an older bridge: one notice that says what to do, and today\'s features keep working', () => {
  // Checked against the description first, this ready would be dropped (no protocol, no roomId): calls.connected stays 0 and there is no notice.
  const w = open({}, OLD_READY);
  assert.deepEqual(w.calls.notice, [OLDER]);
  assert.equal(w.calls.connected, 1);
  assert.deepEqual(w.calls.ready, [['voices']]);
  assert.equal(w.link.protocol, 0);
  assert.deepEqual(w.last().sent, [{ type: 'hello', protocol: 2, token: 'tok-1' }]);
  w.last().message({ type: 'say', agent: 'Claude', text: 'hi' });
  w.last().message({ type: 'show_text', title: 'T', body: 'B' });
  w.last().message({ type: 'voices', voices: [{ id: 'amy', name: 'Amy' }], voiceId: 'amy' });
  w.last().message({ type: 'heard', id: 1, text: 'hi' });
  assert.deepEqual(w.calls.say, ['Claude: hi']);
  assert.deepEqual(w.calls.notice, [OLDER, 'T | B']);
  assert.deepEqual(w.calls.voices, [[[{ id: 'amy', name: 'Amy' }], 'amy']]);
  assert.deepEqual(w.calls.heard, [[1, 'hi', '']]);
  assert.equal(w.link.sendChat('x'), true);
  assert.equal(w.link.talkStart(1, 48000), true);
  assert.equal(w.link.dropped, 0);
  w.last().drop();
  w.runTimer();
  w.last().open();
  w.last().message(OLD_READY);
  assert.deepEqual(w.calls.notice, [OLDER, 'T | B'], 'the notice is shown once, also over a reconnect');
  const one = open({}, { ...OLD_READY, protocol: 1 });
  assert.deepEqual(one.calls.notice, [OLDER]);
});

test('an upgrade from the bridge: one notice, once', () => {
  const w = open({}, null);
  w.last().message({ type: 'upgrade', have: 3, want: 2 });
  assert.deepEqual(w.calls.notice, [UPGRADE]);
  w.last().message({ type: 'upgrade', have: 3, want: 2 });
  w.last().message(OLD_READY);
  assert.deepEqual(w.calls.notice, [UPGRADE]);
  const higher = open({}, { ...READY, protocol: 3 });
  assert.deepEqual(higher.calls.notice, [UPGRADE]);
  assert.equal(higher.calls.connected, 1);
});

test('what does not fit the description is dropped and counted', () => {
  const w = open();
  const seen = [];
  w.link.on('chat_message', (m) => seen.push(m));
  w.link.on('placement', (m) => seen.push(m));
  w.last().message({ type: 'chat_message', sessionId: 'ss_aaaaaaaaaa' });
  w.last().message({ type: 'placement', placement: sample('placement').placement, extra: 1 });
  w.last().message({ type: 'chat', text: 'x' });
  w.last().message({ type: 'nope' });
  w.last().message({ type: 'say', agent: 'Claude', text: 5 });
  assert.equal(w.link.dropped, 5);
  assert.deepEqual(seen, []);
  assert.deepEqual(w.calls.say, []);
  assert.equal(w.calls.problem.length, 5);
  assert.ok(w.calls.problem.every((s) => !s.includes('Claude')));
  w.last().message(sample('chat_message'));
  assert.equal(seen.length, 1);
  assert.equal(w.link.dropped, 5);
  const bad = open({}, { ...READY, roomId: undefined });
  assert.equal(bad.link.dropped, 1);
  assert.deepEqual(bad.calls.notice, [OLDER]);
  assert.equal(bad.link.protocol, 0);
});

test('an ask is answered by its own answer type, by ok or by refused', async () => {
  const w = open();
  const oks = [];
  w.link.on('ok', (m) => oks.push(m.rid));
  const first = w.link.ask({ type: 'rooms_list' });
  assert.deepEqual(w.last().sent.at(-1), { type: 'rooms_list', rid: 'r2' });
  w.last().message(sample('rooms', 'r2'));
  assert.deepEqual(await first, { ok: true, message: sample('rooms', 'r2') });
  const second = w.link.ask({ type: 'devices_forget', rid: 'mine' });
  assert.equal(w.last().sent.at(-1).rid, 'r3');
  w.last().message({ type: 'ok', rid: 'r3', result: {} });
  assert.deepEqual(await second, { ok: true, message: { type: 'ok', rid: 'r3', result: {} } });
  const third = w.link.ask({ type: 'setup_get' });
  const refused = { type: 'refused', rid: 'r4', reason: 'That cannot be done now.' };
  w.last().message(refused);
  assert.deepEqual(await third, { ok: false, reason: 'That cannot be done now.', message: refused });
  assert.deepEqual(oks, ['r3']);
  w.last().message({ type: 'ok', rid: 'r99' });
  assert.deepEqual(oks, ['r3', 'r99']);
});

test('an ask with no answer ends after 10 seconds', async () => {
  assert.equal(ASK_TIMEOUT_MS, 10000);
  const w = open();
  const rooms = [];
  w.link.on('rooms', (m) => rooms.push(m));
  const ask = w.link.ask({ type: 'rooms_list' });
  assert.equal(w.timers.at(-1).ms, 10000);
  w.timers.pop().fn(); // the ask's own timer; the first one waits for room_open
  assert.deepEqual(await ask, { ok: false, reason: 'The bridge did not answer in time. Try again.' });
  w.last().message(sample('rooms', 'r2'));
  assert.equal(rooms.length, 1);
});

test('a lost connection ends every waiting ask at once', async () => {
  const w = open();
  const a = w.link.ask({ type: 'rooms_list' });
  const b = w.link.ask({ type: 'setup_get' });
  w.last().drop();
  const lost = { ok: false, reason: 'The connection to the bridge was lost. Try again when it is back.' };
  assert.deepEqual(await a, lost);
  assert.deepEqual(await b, lost);
  const p = open();
  const c = p.link.ask({ type: 'rooms_list' });
  p.link.connect('ABCD2345');
  assert.deepEqual(await c, lost);
});

test('an ask that cannot be sent ends at once', async () => {
  const never = setup({ token: 'tok-1' });
  assert.deepEqual(await never.link.ask({ type: 'rooms_list' }), { ok: false, reason: REASONS.offline });
  assert.equal(REASONS.offline, 'The bridge is not connected. Try again when it is connected.');
  never.link.connect();
  never.last().open();
  assert.deepEqual(await never.link.ask({ type: 'rooms_list' }), { ok: false, reason: REASONS.offline });
  const old = open({}, OLD_READY);
  assert.deepEqual(await old.link.ask({ type: 'rooms_list' }), { ok: false, reason: 'The bridge on the PC is older than this room. Restart the bridge on the PC to finish the update.' });
  const w = open();
  const before = w.last().sent.length;
  assert.deepEqual(await w.link.ask({ type: 'room_open', roomId: 'not an id' }), { ok: false, reason: 'The room could not send that. Reload the page and try again.' });
  assert.equal(w.last().sent.length, before);
});

test('send sends a fitting protocol 2 message only to a bridge that speaks protocol 2', () => {
  const before = open({}, null);
  assert.equal(before.link.send({ type: 'focus', placementId: null }), false);
  const w = open();
  assert.equal(w.link.send({ type: 'focus', placementId: null }), true);
  assert.deepEqual(w.last().sent.at(-1), { type: 'focus', placementId: null });
  assert.equal(w.link.send({ type: 'focus' }), false);
  const old = open({}, OLD_READY);
  assert.equal(old.link.send({ type: 'focus', placementId: null }), false);
});

test('the inbox lets go of a listener, knows only what the bridge sends, and a failing listener stops nothing', () => {
  const w = open();
  assert.throws(() => w.link.on('chat', () => {}), TypeError);
  assert.throws(() => w.link.on('nope', () => {}), TypeError);
  const got = [];
  const off = w.link.on('rooms', (m) => got.push('a' + m.rid));
  w.link.on('rooms', () => { throw new Error('boom'); });
  w.link.on('rooms', (m) => got.push('c' + m.rid));
  const log = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args.join(' '));
  try { w.last().message(sample('rooms', 'x1')); } finally { console.error = log; }
  assert.deepEqual(got, ['ax1', 'cx1']);
  assert.deepEqual(logged, ['A listener of "rooms" failed.']);
  off();
  w.last().message(sample('rooms', 'x2'));
  assert.deepEqual(got, ['ax1', 'cx1', 'cx2']);
  assert.equal(w.link.sendChat('x'), true);
});

test('a ping from the bridge is answered with its pong', () => {
  const w = open();
  w.last().message({ type: 'ping', t: 5 });
  assert.deepEqual(w.last().sent.at(-1), { type: 'pong', t: 5 });
});

test('the demo link has ask, send and on, and they do nothing', async () => {
  const w = setup({ href: 'https://example.github.io/web/' });
  assert.deepEqual(await w.link.ask({ type: 'rooms_list' }), { ok: false, reason: REASONS.offline });
  assert.equal(w.link.send({ type: 'focus', placementId: null }), false);
  assert.equal(typeof w.link.on('rooms', () => {}), 'function');
  assert.equal(w.link.protocol, 0);
  assert.equal(w.link.homeRoomId, null);
  assert.equal(w.link.dropped, 0);
  assert.equal(w.link.agent, null);
});

test('a say names its session when it has one', () => {
  const w = open();
  w.last().message({ type: 'say', sessionId: 'ss_aaaaaaaaaa', agent: 'Ada', text: 'Done.' });
  w.last().message({ type: 'say', agent: 'Ada', text: 'Hi.' });
  assert.deepEqual(w.calls.say, ['Ada: Done. @ss_aaaaaaaaaa', 'Ada: Hi.']);
});

test('a chat message carries what the viewer says is marked, once, and only to a bridge that speaks protocol 2', () => {
  const w = open();
  const selection = { itemId: 'it_aaaaaaaaaa', version: 1, kind: 'lines', lines: { from: 2, to: 3 } };
  let marked = { focus: null, selection };
  let spent = 0;
  w.link.setChatContext({ get: () => marked, sent: () => { spent += 1; marked = null; } });
  assert.equal(w.link.send({ type: 'chat', text: 'what is this?', sessionId: 'ss_aaaaaaaaaa' }), true);
  assert.deepEqual(w.last().sent.at(-1), { type: 'chat', text: 'what is this?', sessionId: 'ss_aaaaaaaaaa', context: { focus: null, selection } });
  assert.equal(spent, 1);
  assert.equal(w.link.send({ type: 'chat', text: 'and now?', sessionId: 'ss_aaaaaaaaaa' }), true);
  assert.equal(w.last().sent.at(-1).context, undefined);
  assert.equal(spent, 1);
  // the typed path of the page and the keyboard
  marked = { focus: null, selection };
  assert.equal(w.link.sendChat('typed'), true);
  assert.deepEqual(w.last().sent.at(-1), { type: 'chat', text: 'typed', context: { focus: null, selection } });
  assert.equal(spent, 2);
  // a message that carries its own context keeps it and spends nothing
  marked = { focus: null, selection };
  w.link.send({ type: 'chat', text: 'x', context: { focus: null, selection: 'some words' } });
  assert.equal(w.last().sent.at(-1).context.selection, 'some words');
  assert.equal(spent, 2);
  // a message that was not sent keeps the selection
  const off = open({}, null);
  off.link.setChatContext({ get: () => marked, sent: () => { spent += 1; } });
  assert.equal(off.link.send({ type: 'chat', text: 'x' }), false);
  assert.equal(spent, 2);
  // an older bridge never gets a context
  const old = open({}, OLD_READY);
  old.link.setChatContext({ get: () => marked, sent: () => { spent += 1; } });
  old.link.sendChat('hello');
  assert.deepEqual(old.last().sent.at(-1), { type: 'chat', text: 'hello' });
  // a hook that throws does not break the chat
  const bad = open();
  bad.link.setChatContext({ get: () => { throw new Error('boom'); }, sent: () => {} });
  assert.equal(bad.link.sendChat('still works'), true);
});
