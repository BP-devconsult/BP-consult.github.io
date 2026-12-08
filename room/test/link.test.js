// The room's connection to the bridge, with a fake socket, fake storage and a fake timer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLink, TOKEN_KEY } from '../src/link.js';

function setup({ href = 'https://bridge.example:8788/', token = null } = {}) {
  const sockets = [];
  class FakeSocket {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; this.closeAsked = false; sockets.push(this); }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() { this.closeAsked = true; if (this.readyState < 2) this.readyState = 2; }
    // what the network does:
    open() { this.readyState = 1; this.onopen(); }
    message(m) { this.onmessage({ data: typeof m === 'string' ? m : JSON.stringify(m) }); }
    drop() { this.readyState = 3; this.onclose({}); }
  }
  const store = new Map(token ? [[TOKEN_KEY, token]] : []);
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const calls = { status: [], log: [], ask: [], connected: 0, offline: [], say: [], notice: [], env: [] };
  const timers = [];
  const u = new URL(href);
  const link = createLink({
    WebSocketCtor: FakeSocket,
    storage,
    loc: { protocol: u.protocol, host: u.host, hostname: u.hostname },
    ui: {
      status: (t) => calls.status.push(t),
      log: (who, text) => calls.log.push(who + ': ' + text),
      askForCode: (message) => calls.ask.push(message),
      connected: () => { calls.connected++; },
      offline: (seconds) => calls.offline.push(seconds),
    },
    room: {
      say: (agent, text) => calls.say.push(agent + ': ' + text),
      notice: (title, body) => calls.notice.push(title + ' | ' + body),
      setEnvironment: (name) => calls.env.push(name),
    },
    later: (ms, fn) => timers.push({ ms, fn }),
  });
  const last = () => sockets[sockets.length - 1];
  const runTimer = () => timers.shift().fn();
  return { link, sockets, store, calls, timers, last, runTimer };
}

/** A room that is connected and paired. */
function connected(options) {
  const w = setup(Object.assign({ token: 'tok-1' }, options));
  w.link.connect();
  w.last().open();
  w.last().message({ type: 'ready' });
  return w;
}

test('on github.io the room is a demo: connect opens nothing', () => {
  const w = setup({ href: 'https://bp-devconsult.github.io/BP-consult.github.io/web/' });
  assert.equal(w.link.isDemo, true);
  w.link.connect();
  w.link.connect('ABCD2345');
  assert.equal(w.sockets.length, 0);
  assert.equal(w.link.sendChat('hello'), false);
});

test('a page opened as a file is a demo too', () => {
  const link = createLink({ loc: { protocol: 'file:', host: '', hostname: '' } });
  assert.equal(link.isDemo, true);
  link.connect();
  assert.equal(link.sendChat('x'), false);
});

test('connect opens a socket to the bridge the page came from', () => {
  const secure = setup();
  assert.equal(secure.link.isDemo, false);
  secure.link.connect();
  assert.equal(secure.last().url, 'wss://bridge.example:8788/ws');
  assert.deepEqual(secure.calls.status, ['Connecting to bridge…']);
  const plain = setup({ href: 'http://localhost:8787/' });
  plain.link.connect();
  assert.equal(plain.last().url, 'ws://localhost:8787/ws');
});

test('with a stored token it says hello with the token', () => {
  const w = setup({ token: 'tok-1' });
  w.link.connect();
  assert.deepEqual(w.last().sent, [], 'nothing before the socket is open');
  w.last().open();
  assert.deepEqual(w.last().sent, [{ type: 'hello', token: 'tok-1' }]);
});

test('with a pairing code it sends the code, also when a token is stored', () => {
  const w = setup({ token: 'old' });
  w.link.connect('ABCD2345');
  w.last().open();
  assert.deepEqual(w.last().sent, [{ type: 'pair', code: 'ABCD2345' }]);
});

test('with neither it asks for the code, hangs up and does not retry', () => {
  const w = setup();
  w.link.connect();
  w.last().open();
  assert.deepEqual(w.last().sent, []);
  assert.deepEqual(w.calls.ask, ['Type the pairing code shown by the bridge']);
  assert.equal(w.last().closeAsked, true);
  w.last().drop();
  assert.deepEqual(w.timers, []);
  assert.deepEqual(w.calls.offline, []);
});

test('paired stores the token under the key phase 1 used, and ready reports connected', () => {
  const w = setup();
  w.link.connect('ABCD2345');
  w.last().open();
  w.last().message({ type: 'paired', token: 'tok-2' });
  assert.equal(TOKEN_KEY, 'claudeRoomToken');
  assert.equal(w.store.get('claudeRoomToken'), 'tok-2');
  assert.equal(w.calls.connected, 0);
  w.last().message({ type: 'ready', bridge: 'phase1' });
  assert.equal(w.calls.connected, 1);
});

test('a wrong code: the token is cleared and the code is asked for again, without retrying', () => {
  const w = setup({ token: 'old' });
  w.link.connect('WRONG234');
  w.last().open();
  w.last().message({ type: 'auth_failed' });
  assert.equal(w.store.has(TOKEN_KEY), false);
  assert.deepEqual(w.calls.ask, ['That code did not work. Check the bridge window for the current code.']);
  w.last().drop();
  assert.deepEqual(w.timers, []);
});

test('too many wrong codes: the locked wording', () => {
  const w = setup();
  w.link.connect('WRONG234');
  w.last().open();
  w.last().message({ type: 'auth_failed', locked: true });
  assert.deepEqual(w.calls.ask, ['Too many wrong codes. Wait a minute, then use the new code in the bridge window.']);
});

test('a stored token the bridge no longer knows: says that the pairing has run out', () => {
  const w = setup({ token: 'stale' });
  w.link.connect();
  w.last().open();
  w.last().message({ type: 'auth_failed' });
  assert.equal(w.store.has(TOKEN_KEY), false);
  assert.deepEqual(w.calls.ask, ['The pairing has run out. Type the new code from the bridge window.']);
  w.last().drop();
  assert.deepEqual(w.timers, []);
});

test('a dropped connection retries after 1, 2, 4, 8, 15, 15 s', () => {
  const w = setup({ token: 'tok-1' });
  w.link.connect();
  const waits = [];
  for (let i = 0; i < 6; i++) {
    w.last().drop(); // the bridge is not there
    assert.equal(w.timers.length, 1);
    waits.push(w.timers[0].ms);
    w.runTimer();
  }
  assert.deepEqual(waits, [1000, 2000, 4000, 8000, 15000, 15000]);
  assert.deepEqual(w.calls.offline, [1, 2, 4, 8, 15, 15]);
  assert.equal(w.sockets.length, 7, 'each retry opens a new socket');
});

test('after ready the next drop starts again at 1 s', () => {
  const w = setup({ token: 'tok-1' });
  w.link.connect();
  w.last().drop(); w.runTimer();
  w.last().drop(); w.runTimer();
  w.last().open();
  w.last().message({ type: 'ready' });
  w.last().drop();
  assert.equal(w.timers[0].ms, 1000);
});

test('say goes to the room and to the page log; the agent is Claude unless named', () => {
  const w = connected();
  w.last().message({ type: 'say', agent: 'bridge', text: 'I heard: hi' });
  w.last().message({ type: 'say', text: 'Hello there' });
  assert.deepEqual(w.calls.say, ['bridge: I heard: hi', 'Claude: Hello there']);
  assert.deepEqual(w.calls.log, ['bridge: I heard: hi', 'Claude: Hello there']);
});

test('show_text is a notice in the room, set_environment changes the space', () => {
  const w = connected();
  w.last().message({ type: 'show_text', title: 'Connected', body: 'The bridge is connected.' });
  w.last().message({ type: 'set_environment', name: 'ocean' });
  assert.deepEqual(w.calls.notice, ['Connected | The bridge is connected.']);
  assert.deepEqual(w.calls.env, ['ocean']);
});

test('messages that are not JSON, not objects or of an unknown type are ignored', () => {
  const w = connected();
  w.last().message('not json {');
  w.last().message('null');
  w.last().message('"text"');
  w.last().message({ type: 'something new', text: 'x' });
  w.last().message({ text: 'no type' });
  assert.deepEqual(w.calls.say, []);
  assert.deepEqual(w.calls.notice, []);
  assert.equal(w.link.sendChat('still works'), true);
});

test('sendChat on an open socket sends the chat, logs it and returns true', () => {
  const w = connected();
  assert.equal(w.link.sendChat('hello bridge'), true);
  assert.deepEqual(w.last().sent, [{ type: 'hello', token: 'tok-1' }, { type: 'chat', text: 'hello bridge' }]);
  assert.deepEqual(w.calls.log, ['You: hello bridge']);
});

test('sendChat without a connection sends nothing and returns false', () => {
  const never = setup({ token: 'tok-1' });
  assert.equal(never.link.sendChat('a'), false, 'never connected');
  never.link.connect();
  assert.equal(never.link.sendChat('b'), false, 'still connecting');
  never.last().open();
  assert.equal(never.link.sendChat('c'), false, 'open but the bridge has not said ready');
  never.last().message({ type: 'ready' });
  assert.equal(never.link.sendChat('d'), true);
  never.last().drop();
  assert.equal(never.link.sendChat('e'), false, 'dropped');
  assert.deepEqual(never.calls.log, ['You: d']);
  assert.deepEqual(never.last().sent.filter((m) => m.type === 'chat'), [{ type: 'chat', text: 'd' }]);
});

test('pairing while connected: the old socket is hung up and its end does not start a retry', () => {
  const w = connected();
  const old = w.last();
  w.link.connect('ABCD2345');
  assert.equal(old.closeAsked, true);
  assert.equal(w.sockets.length, 2);
  old.drop();
  assert.deepEqual(w.timers, [], 'no retry for a socket that was replaced');
  old.message({ type: 'say', text: 'late' });
  assert.deepEqual(w.calls.say, [], 'and its late messages are ignored');
  w.last().open();
  assert.deepEqual(w.last().sent, [{ type: 'pair', code: 'ABCD2345' }]);
});

test('a retry that a new connect overtook opens nothing', () => {
  const w = setup({ token: 'tok-1' });
  w.link.connect();
  w.last().drop();
  assert.equal(w.timers.length, 1);
  w.link.connect('ABCD2345'); // the person pairs before the retry is due
  assert.equal(w.sockets.length, 2);
  w.runTimer();
  assert.equal(w.sockets.length, 2, 'the old retry does not replace the new socket');
});

test('pairing while the bridge is away: the room retries, and asks for the code again once the bridge is back', () => {
  const w = setup();
  w.link.connect();
  w.last().open(); // no token: asks for the code
  w.last().drop();
  w.link.connect('ABCD2345');
  w.last().drop(); // the bridge is not there
  assert.deepEqual(w.calls.offline, [1]);
  assert.equal(w.timers.length, 1);
  w.runTimer();
  w.last().open();
  assert.deepEqual(w.calls.ask, ['Type the pairing code shown by the bridge', 'Type the pairing code shown by the bridge']);
});

test('a code is trimmed and an empty one counts as none', () => {
  const w = setup({ token: 'tok-1' });
  w.link.connect('  abcd2345 ');
  w.last().open();
  assert.deepEqual(w.last().sent, [{ type: 'pair', code: 'abcd2345' }]);
  w.link.connect('   ');
  w.last().open();
  assert.deepEqual(w.last().sent, [{ type: 'hello', token: 'tok-1' }]);
});

test('storage that refuses (private mode) does not break the link', () => {
  const sockets = [];
  class S { constructor() { this.readyState = 0; this.sent = []; sockets.push(this); } send(d) { this.sent.push(JSON.parse(d)); } close() { this.readyState = 2; } }
  const asked = [];
  const link = createLink({
    WebSocketCtor: S,
    storage: { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } },
    loc: { protocol: 'https:', host: 'bridge.example', hostname: 'bridge.example' },
    ui: { status() {}, log() {}, askForCode: (m) => asked.push(m), connected() {}, offline() {} },
    room: { say() {}, notice() {}, setEnvironment() {} },
    later() {},
  });
  link.connect();
  sockets[0].readyState = 1; sockets[0].onopen();
  assert.deepEqual(asked, ['Type the pairing code shown by the bridge']);
  link.connect('ABCD2345');
  sockets[1].readyState = 1; sockets[1].onopen();
  sockets[1].onmessage({ data: JSON.stringify({ type: 'paired', token: 't' }) });
  sockets[1].onmessage({ data: JSON.stringify({ type: 'ready' }) });
  assert.equal(link.sendChat('works without storage'), true);
});
