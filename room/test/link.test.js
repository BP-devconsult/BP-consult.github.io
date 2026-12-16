// The room's connection to the bridge, with a fake socket, fake storage and a fake timer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLink, TOKEN_KEY } from '../src/link.js';

const OLDER = 'Update the bridge | The bridge on the PC is older than this room. Restart the bridge on the PC to finish the update. Until then the chat and the voice still work, but rooms are not saved.';

/** What a browser hands over for sound when nobody asked for ArrayBuffer. */
class FakeBlob {}

function setup({ href = 'https://bridge.example:8788/', token = null } = {}) {
  const sockets = [];
  class FakeSocket {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; this.closeAsked = false; sockets.push(this); }
    send(data) { this.sent.push(typeof data === 'string' ? JSON.parse(data) : data); } // sound stays as it was sent
    close() { this.closeAsked = true; if (this.readyState < 2) this.readyState = 2; }
    // what the network does:
    open() { this.readyState = 1; this.onopen(); }
    message(m) { this.onmessage({ data: typeof m === 'string' || m instanceof ArrayBuffer || m instanceof FakeBlob ? m : JSON.stringify(m) }); }
    drop() { this.readyState = 3; this.onclose({}); }
  }
  const store = new Map(token ? [[TOKEN_KEY, token]] : []);
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const calls = { status: [], log: [], ask: [], connected: 0, offline: [], say: [], notice: [], env: [], voice: [], heard: [], voiceStart: [], voiceAudio: [], voiceEnd: [], ready: [], voices: [] };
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
      voice: (state) => calls.voice.push(state),
      ready: (features) => calls.ready.push(features),
    },
    room: {
      say: (agent, text) => calls.say.push(agent + ': ' + text),
      notice: (title, body) => calls.notice.push(title + ' | ' + body),
      setEnvironment: (name) => calls.env.push(name),
      heard: (id, text, problem) => calls.heard.push([id, text, problem]),
      voiceStart: (id, rate, agent) => calls.voiceStart.push([id, rate, agent]),
      voiceAudio: (id, pcm) => calls.voiceAudio.push([id, pcm]),
      voiceEnd: (id, problem) => calls.voiceEnd.push([id, problem]),
      voices: (list, voiceId) => calls.voices.push([list, voiceId]),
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
  assert.deepEqual(w.last().sent, [{ type: 'hello', protocol: 2, token: 'tok-1' }]);
});

test('with a pairing code it sends the code, also when a token is stored', () => {
  const w = setup({ token: 'old' });
  w.link.connect('ABCD2345');
  w.last().open();
  assert.deepEqual(w.last().sent, [{ type: 'pair', protocol: 2, code: 'ABCD2345', device: { kind: 'headset', name: 'Headset' } }]);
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
  assert.deepEqual(w.calls.notice, [OLDER, 'Connected | The bridge is connected.']);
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
  assert.deepEqual(w.calls.notice, [OLDER]);
  assert.equal(w.link.sendChat('still works'), true);
});

test('sendChat on an open socket sends the chat, logs it and returns true', () => {
  const w = connected();
  assert.equal(w.link.sendChat('hello bridge'), true);
  assert.deepEqual(w.last().sent, [{ type: 'hello', protocol: 2, token: 'tok-1' }, { type: 'chat', text: 'hello bridge' }]);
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
  assert.deepEqual(w.last().sent, [{ type: 'pair', protocol: 2, code: 'ABCD2345', device: { kind: 'headset', name: 'Headset' } }]);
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
  assert.deepEqual(w.last().sent, [{ type: 'pair', protocol: 2, code: 'abcd2345', device: { kind: 'headset', name: 'Headset' } }]);
  w.link.connect('   ');
  w.last().open();
  assert.deepEqual(w.last().sent, [{ type: 'hello', protocol: 2, token: 'tok-1' }]);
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

// ---- sound (phase 2B) ----
const SILENT = { hear: false, speak: false, problem: '' };
const bytes = (buffer) => Array.from(new Uint8Array(buffer));
/** The frame of the shared test vector: id 7, samples 0, 1, -1, 32767, -32768. */
const FRAME_7 = [0x07, 0, 0, 0, 0x00, 0x00, 0x01, 0x00, 0xff, 0xff, 0xff, 0x7f, 0x00, 0x80];

test('the socket is told to give sound as ArrayBuffer', () => {
  const w = setup({ token: 'tok-1' });
  w.link.connect();
  assert.equal(w.last().binaryType, 'arraybuffer');
});

test('voice state from the bridge is kept and handed to the ui', () => {
  const w = connected();
  assert.deepEqual(w.link.voice, SILENT, 'nothing is known before the bridge says it');
  w.last().message({ type: 'voice', hear: false, speak: false, problem: 'The speech engine is starting. Try again in a moment.' });
  assert.deepEqual(w.link.voice, { hear: false, speak: false, problem: 'The speech engine is starting. Try again in a moment.' });
  w.last().message({ type: 'voice', hear: true, speak: true, problem: '' });
  assert.deepEqual(w.link.voice, { hear: true, speak: true, problem: '' });
  assert.deepEqual(w.calls.voice, [
    { hear: false, speak: false, problem: 'The speech engine is starting. Try again in a moment.' },
    { hear: true, speak: true, problem: '' },
  ]);
});

test('a voice state with odd values is read as yes, no and text', () => {
  const w = connected();
  w.last().message({ type: 'voice', hear: 1, speak: 'yes' });
  assert.deepEqual(w.link.voice, { hear: true, speak: true, problem: '' });
  w.last().message({ type: 'voice', problem: 404 });
  assert.deepEqual(w.link.voice, { hear: false, speak: false, problem: '404' });
});

test('voice state is all false again when the connection drops', () => {
  const w = connected();
  w.last().message({ type: 'voice', hear: true, speak: true, problem: '' });
  w.last().drop();
  assert.deepEqual(w.link.voice, SILENT);
  assert.deepEqual(w.calls.voice, [{ hear: true, speak: true, problem: '' }, SILENT]);
});

test('voice state is all false again when the room pairs anew', () => {
  const w = connected();
  w.last().message({ type: 'voice', hear: true, speak: true, problem: '' });
  w.link.connect('ABCD2345');
  assert.deepEqual(w.link.voice, SILENT);
  assert.deepEqual(w.calls.voice[w.calls.voice.length - 1], SILENT);
});

test('a connection that drops before voice was known tells the ui nothing new', () => {
  const w = connected();
  w.last().drop();
  assert.deepEqual(w.calls.voice, []);
});

test('talkStart, talkAudio, talkEnd, talkCancel and voiceStop send exactly these messages', () => {
  const w = connected();
  const before = w.last().sent.length;
  assert.equal(w.link.talkStart(7, 48000), true);
  w.link.talkAudio(7, Int16Array.from([0, 1, -1, 32767, -32768]));
  w.link.talkEnd(7);
  w.link.talkCancel(8);
  w.link.voiceStop();
  const sent = w.last().sent.slice(before);
  assert.deepEqual(sent[0], { type: 'talk_start', id: 7, rate: 48000 });
  assert.ok(sent[1] instanceof ArrayBuffer, 'sound goes out as bytes, not as text');
  assert.deepEqual(bytes(sent[1]), FRAME_7);
  assert.deepEqual(sent.slice(2), [{ type: 'talk_end', id: 7 }, { type: 'talk_cancel', id: 8 }, { type: 'voice_stop' }]);
  assert.deepEqual(w.calls.log, [], 'none of it is chat');
});

test('nothing is sent before the bridge said ready', () => {
  const w = setup({ token: 'tok-1' });
  const all = () => {
    const answer = w.link.talkStart(1, 48000);
    w.link.talkAudio(1, Int16Array.from([1, 2, 3]));
    w.link.talkEnd(1);
    w.link.talkCancel(1);
    w.link.voiceStop();
    const voices = [w.link.voicesList(), w.link.voiceSet('ryan'), w.link.voiceSample('ryan')];
    assert.deepEqual(voices, [false, false, false]);
    return answer;
  };
  assert.equal(all(), false, 'never connected');
  w.link.connect();
  assert.equal(all(), false, 'still connecting');
  w.last().open();
  assert.equal(all(), false, 'open, but the bridge has not said ready');
  assert.deepEqual(w.last().sent, [{ type: 'hello', protocol: 2, token: 'tok-1' }]);
  w.last().message({ type: 'ready' });
  assert.equal(w.link.talkStart(2, 48000), true);
  assert.equal(w.link.voicesList(), true);
  w.last().drop();
  const sentBefore = w.last().sent.length;
  assert.equal(all(), false, 'dropped');
  assert.equal(w.last().sent.length, sentBefore);
});

test('ready hands the bridge\'s features to the ui, after it reported connected', () => {
  const w = setup({ token: 'tok-1' });
  w.link.connect();
  w.last().open();
  const seenAtReady = [];
  const push = w.calls.ready.push.bind(w.calls.ready);
  w.calls.ready.push = (features) => { seenAtReady.push(w.calls.connected); return push(features); };
  w.last().message({ type: 'ready', features: ['voices'] });
  assert.deepEqual([...w.calls.ready], [['voices']]);
  assert.deepEqual(seenAtReady, [1], 'connected had been reported by then');
});

test('an older bridge\'s ready carries no features, and the ui is told just that', () => {
  const w = connected();
  assert.equal(w.calls.ready.length, 1);
  assert.equal(w.calls.ready[0], undefined);
});

test('the voices the bridge has reach the room, with the one in use', () => {
  const w = connected();
  const list = [{ id: 'amy', name: 'Amy' }, { id: 'ryan', name: 'Ryan' }];
  w.last().message({ type: 'voices', voices: list, voiceId: 'ryan' });
  assert.deepEqual(w.calls.voices, [[list, 'ryan']]);
});

test('a voices message with odd values is an empty list and no voice in use', () => {
  const w = connected();
  w.last().message({ type: 'voices', voices: 'x', voiceId: 5 });
  assert.deepEqual(w.calls.voices, [[[], '']]);
});

test('voicesList, voiceSet and voiceSample send exactly these messages', () => {
  const w = connected();
  const before = w.last().sent.length;
  assert.equal(w.link.voicesList(), true);
  assert.equal(w.link.voiceSet('ryan'), true);
  assert.equal(w.link.voiceSample('amy'), true);
  assert.deepEqual(w.last().sent.slice(before), [{ type: 'voices_list' }, { type: 'voice_set', voiceId: 'ryan' }, { type: 'voice_sample', voiceId: 'amy' }]);
  assert.deepEqual(w.calls.log, [], 'none of it is chat');
});

test('heard, voice_start, a sound frame and voice_end reach the room', () => {
  const w = connected();
  w.last().message({ type: 'heard', id: 3, text: 'hello there' });
  w.last().message({ type: 'voice_start', id: 7, rate: 22050, agent: 'bridge' });
  w.last().message(Uint8Array.from(FRAME_7).buffer);
  w.last().message({ type: 'voice_end', id: 7 });
  assert.deepEqual(w.calls.heard, [[3, 'hello there', '']]);
  assert.deepEqual(w.calls.voiceStart, [[7, 22050, 'bridge']]);
  assert.equal(w.calls.voiceAudio.length, 1);
  assert.equal(w.calls.voiceAudio[0][0], 7);
  assert.deepEqual(w.calls.voiceAudio[0][1], Int16Array.from([0, 1, -1, 32767, -32768]));
  assert.deepEqual(w.calls.voiceEnd, [[7, '']]);
  assert.deepEqual(w.calls.log, [], 'the page log is for chat');
});

test('problems come along with heard and voice_end', () => {
  const w = connected();
  w.last().message({ type: 'heard', id: 3, text: '', problem: 'The speech engine took too long.' });
  w.last().message({ type: 'voice_end', id: 7, problem: 'The speech engine stopped. It is starting again.' });
  assert.deepEqual(w.calls.heard, [[3, '', 'The speech engine took too long.']]);
  assert.deepEqual(w.calls.voiceEnd, [[7, 'The speech engine stopped. It is starting again.']]);
});

test('a heard without text is nothing understood, and the agent of a voice is Claude unless named', () => {
  const w = connected();
  w.last().message({ type: 'heard', id: 3 });
  w.last().message({ type: 'heard', id: 4, text: 17, problem: { odd: true } });
  w.last().message({ type: 'voice_start', id: 7, rate: 22050 });
  assert.deepEqual(w.calls.heard, [[3, '', ''], [4, '', '']]);
  assert.deepEqual(w.calls.voiceStart, [[7, 22050, 'Claude']]);
});

test('a voice_start without a rate that can be played is dropped', () => {
  const w = connected();
  for (const rate of [undefined, null, '22050', 0, -22050, NaN, 1e9]) w.last().message({ type: 'voice_start', id: 7, rate });
  assert.deepEqual(w.calls.voiceStart, []);
});

test('a binary message that is no frame is dropped', () => {
  const w = connected();
  w.last().message(new ArrayBuffer(0));
  w.last().message(Uint8Array.from([1, 2, 3]).buffer);
  w.last().message(Uint8Array.from([7, 0, 0, 0, 1]).buffer); // an id and half a sample
  w.last().message(new FakeBlob());
  assert.deepEqual(w.calls.voiceAudio, []);
  assert.equal(w.link.sendChat('still works'), true);
});

test('sound from a socket that was replaced is ignored', () => {
  const w = connected();
  const old = w.last();
  w.link.connect('ABCD2345');
  old.message(Uint8Array.from(FRAME_7).buffer);
  old.message({ type: 'heard', id: 1, text: 'late' });
  assert.deepEqual(w.calls.voiceAudio, []);
  assert.deepEqual(w.calls.heard, []);
});

test('a room and a ui that know nothing of voice still work', () => {
  const sockets = [];
  class S { constructor() { this.readyState = 0; this.sent = []; sockets.push(this); } send(d) { this.sent.push(d); } close() { this.readyState = 2; } }
  const said = [];
  const link = createLink({
    WebSocketCtor: S,
    storage: { getItem: () => 'tok', setItem() {}, removeItem() {} },
    loc: { protocol: 'https:', host: 'bridge.example', hostname: 'bridge.example' },
    ui: { status() {}, log() {}, askForCode() {}, connected() {}, offline() {} },
    room: { say: (agent, text) => said.push(text), notice() {}, setEnvironment() {} },
    later() {},
  });
  link.connect();
  const socket = sockets[0];
  socket.readyState = 1; socket.onopen();
  const message = (m) => socket.onmessage({ data: m instanceof ArrayBuffer ? m : JSON.stringify(m) });
  assert.doesNotThrow(() => {
    message({ type: 'ready', features: ['voices'] });
    message({ type: 'voices', voices: [{ id: 'amy', name: 'Amy' }], voiceId: 'amy' });
    message({ type: 'voice', hear: true, speak: true, problem: '' });
    message({ type: 'heard', id: 1, text: 'hi' });
    message({ type: 'voice_start', id: 1, rate: 22050, agent: 'bridge' });
    message(Uint8Array.from(FRAME_7).buffer);
    message({ type: 'voice_end', id: 1 });
    message({ type: 'say', agent: 'bridge', text: 'I heard: hi' });
    socket.readyState = 3; socket.onclose({});
  });
  assert.deepEqual(said, ['I heard: hi']);
});

test('the demo has the same functions, and they do nothing', () => {
  const link = createLink({ loc: { protocol: 'https:', host: 'bp-devconsult.github.io', hostname: 'bp-devconsult.github.io' } });
  assert.deepEqual(link.voice, SILENT);
  assert.equal(link.talkStart(1, 48000), false);
  assert.doesNotThrow(() => { link.talkAudio(1, new Int16Array(4)); link.talkEnd(1); link.talkCancel(1); link.voiceStop(); });
  assert.equal(link.voicesList(), false);
  assert.equal(link.voiceSet('ryan'), false);
  assert.equal(link.voiceSample('ryan'), false);
});
