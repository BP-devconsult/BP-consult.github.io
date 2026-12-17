// The bridge as it really runs: server.js in a process of its own, with a config file of its own (BRIDGE_CONFIG),
// any free port, and the stand-in speech engine. A `ws` client plays the room: it pairs with the printed code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { NOT_SET_UP } from '../speech/index.js';
import { missing } from '../speech/models.js';
import { frame, readFrame } from '../speech/pcm.js';
import { spokenSamples, toneOf } from './fixtures/fake-engine.js';
import { UNREADABLE } from '../config.js';
import { fingerprint } from '../store/devices.js';
import { isId, newId } from '../../shared/ids.js';
import { noChatLine } from '../agents/service.js';
import { SHORT_ANSWER } from '../agents/fake-runtime.js';
import { PROTOCOL } from '../../shared/protocol.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(here, 'fixtures', 'fake-engine.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const got = await what(); if (got) return got; await sleep(10); }
  return null;
}

/** Starts server.js with `config` (plus port 0: any free port, and a data folder in a temp folder unless it names one). */
async function bridge(t, config = {}, { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-test-')), keep = false } = {}) {
  const file = path.join(dir, 'config.json');
  const dataDir = config.dataDir ?? path.join(dir, 'data');
  fs.writeFileSync(file, JSON.stringify({ port: 0, ...config, dataDir }));
  const child = spawn(process.execPath, [path.join(here, '..', 'server.js')], { env: { ...process.env, BRIDGE_CONFIG: file, BRIDGE_STOP_ON_STDIN: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const gone = new Promise((done) => child.once('close', done));
  // Windows cannot send a stop signal to a child: the word "stop" on its standard input does the same.
  const stop = async () => { if (process.platform === 'win32' && child.exitCode === null) child.stdin.write('stop\n'); else child.kill(); return gone; };
  const kill = async (signal) => { if (process.platform === 'win32' && signal !== 'SIGKILL' && child.exitCode === null) child.stdin.write('stop\n'); else child.kill(signal); return gone; };
  t.after(async () => { await stop(); if (!keep) fs.rmSync(dir, { recursive: true, force: true }); });
  assert.ok(await until(() => /Pairing code: [A-Z0-9]{8}/.test(out)), 'the bridge started: ' + out);
  const port = Number((out.match(/Claude room bridge on http:\/\/127\.0\.0\.1:(\d+)/) || [])[1]);
  assert.ok(port > 0, 'the start line names the port the bridge really got: ' + out);
  return { port, dir, dataDir, configFile: file, stop, kill, out: () => out, alive: () => child.exitCode === null, code: () => out.match(/Pairing code: ([A-Z0-9]{8})/g).pop().slice(-8) };
}

/** Runs server.js (or another script of the bridge) that is meant to end by itself: { code, out }. */
async function runs(t, script, config, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, typeof config === 'string' ? config : JSON.stringify(config));
  const child = spawn(process.execPath, [path.join(here, '..', script)], { env: { ...process.env, BRIDGE_CONFIG: file, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const timer = setTimeout(() => child.kill(), 8000);
  const code = await new Promise((done) => child.once('close', done));
  clearTimeout(timer);
  return { code, out, dir, file };
}

/** A room's end of the socket: `messages` and `frames` as they came, in `all` their order. */
function room(t, port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: `http://127.0.0.1:${port}` });
  const got = { ws, messages: [], frames: [], all: [], closed: null };
  ws.on('message', (raw, isBinary) => {
    if (isBinary) { got.frames.push(raw); got.all.push('frame'); } else { const m = JSON.parse(raw); got.messages.push(m); got.all.push(m.type); }
  });
  ws.on('close', (code) => { got.closed = code; });
  ws.on('error', () => {});
  t.after(() => ws.terminate());
  got.open = new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  got.send = (m) => ws.send(JSON.stringify(m));
  got.wait = (what, ms) => until(() => got.messages.find(what), ms);
  /** The samples of the frames that carry `id`, joined. */
  got.sound = (id) => got.frames.map((data) => readFrame(data)).filter((f) => f && f.id === id).reduce((n, f) => n + f.pcm.length, 0);
  return got;
}
async function paired(t, b) {
  const r = room(t, b.port);
  await r.open;
  r.send({ type: 'pair', code: b.code() });
  assert.ok(await r.wait((m) => m.type === 'ready'), 'paired: ' + JSON.stringify(r.messages));
  return r;
}
const voiceWorks = (m) => m.type === 'voice' && m.hear === true && m.speak === true && m.problem === '';
function tone(seconds, rate) {
  return Int16Array.from({ length: Math.round(seconds * rate) }, (_, i) => Math.round(32767 * Math.sin(2 * Math.PI * 440 * i / rate)));
}

test('after pairing the room is told that voice works', async (t) => {
  const b = await bridge(t, { speech: { engine: FAKE } });
  const r = await paired(t, b);
  const ready = r.messages.find((m) => m.type === 'ready');
  assert.equal(ready.bridge, 'stage2c');
  assert.deepEqual(ready.features, ['voices', 'viewer']);
  assert.ok(await r.wait(voiceWorks), JSON.stringify(r.messages));
  assert.ok(r.all.indexOf('voice') > r.all.indexOf('ready'), 'voice is told after ready: ' + r.all);
  const first = r.messages.find((m) => m.type === 'voice');
  assert.deepEqual(Object.keys(first).sort(), ['hear', 'problem', 'speak', 'type']);
});

test('the Connected note says what to do now', async (t) => {
  const b = await bridge(t, { speech: { engine: FAKE } });
  const r = await paired(t, b);
  const note = await r.wait((m) => m.type === 'show_text' && m.title === 'Connected');
  assert.ok(note, JSON.stringify(r.messages));
  assert.ok(note.body.endsWith('To talk to an agent, open its chat window. To start one, press New agent in Settings.'), note.body);
  assert.doesNotMatch(note.body, /test/);
});

test('the bridge window says at its start whether voice is on', async (t) => {
  const on = await bridge(t, { speech: { engine: FAKE } });
  assert.match(on.out(), /^Voice: on\. The speech engine is loading\.$/m);
  const off = await bridge(t, { speech: { engine: 'none' } });
  assert.match(off.out(), /^Voice: off\. Voice is switched off in the bridge's config\.json\.$/m);
  const typo = await bridge(t, { speech: { engine: 'sherpaa' } });
  assert.match(typo.out(), /^Voice: off\. The bridge's config\.json names a speech engine that does not exist: "sherpaa"\. Use "auto" or "none"\.$/m);
});

test('a spoken message comes back as text, as an answer, and as sound', async (t) => {
  const b = await bridge(t, { speech: { engine: FAKE } });
  const r = await paired(t, b);
  assert.ok(await r.wait(voiceWorks));
  const sound = tone(1, 16000);
  r.send({ type: 'talk_start', id: 4, rate: 16000 });
  for (let i = 0; i < 10; i++) r.ws.send(frame(4, sound.subarray(i * 1600, (i + 1) * 1600)));
  r.send({ type: 'talk_end', id: 4 });
  const facts = 'heard 1.0 s at 16000 Hz, level 0.71';
  assert.deepEqual(await r.wait((m) => m.type === 'heard'), { type: 'heard', id: 4, text: facts });
  assert.deepEqual(await r.wait((m) => m.type === 'say'), { type: 'say', agent: 'bridge', text: noChatLine(facts) });
  assert.deepEqual(await r.wait((m) => m.type === 'voice_start'), { type: 'voice_start', id: 1, rate: 22050, agent: 'bridge' });
  assert.deepEqual(await r.wait((m) => m.type === 'voice_end'), { type: 'voice_end', id: 1 });
  assert.equal(r.sound(1), spokenSamples(noChatLine(facts)), '0.05 s of sound for each character');
  const order = r.all.filter((type) => ['heard', 'say', 'voice_start', 'frame', 'voice_end'].includes(type));
  assert.deepEqual([...new Set(order)], ['heard', 'say', 'voice_start', 'frame', 'voice_end'], 'in this order: ' + order);
  assert.equal(order[order.length - 1], 'voice_end');
});

test('a mistake inside the engine never reaches the room in the system\'s words', async (t) => {
  const b = await bridge(t, { speech: { engine: FAKE, settings: { hearBreaks: true } } });
  const r = await paired(t, b);
  assert.ok(await r.wait(voiceWorks));
  const sound = tone(1, 16000);
  r.send({ type: 'talk_start', id: 5, rate: 16000 });
  for (let i = 0; i < 10; i++) r.ws.send(frame(5, sound.subarray(i * 1600, (i + 1) * 1600)));
  r.send({ type: 'talk_end', id: 5 });
  const heard = await r.wait((m) => m.type === 'heard');
  assert.ok(heard, 'the talk was answered: ' + JSON.stringify(r.messages));
  assert.equal(heard.problem, 'The bridge could not hear that. Say it again.');
  assert.ok(await until(() => b.out().split('\n').some((line) => line.includes('TypeError'))), 'the window holds the kind: ' + b.out());
});

test('a typed message is answered aloud too', async (t) => {
  const b = await bridge(t, { speech: { engine: FAKE } });
  const r = await paired(t, b);
  assert.ok(await r.wait(voiceWorks));
  r.send({ type: 'chat', text: 'hi' });
  assert.deepEqual(await r.wait((m) => m.type === 'say'), { type: 'say', agent: 'bridge', text: noChatLine('hi') });
  assert.ok(await r.wait((m) => m.type === 'voice_end'));
  assert.equal(r.sound(1), spokenSamples(noChatLine('hi')));
});

test('sound before pairing is ignored and the bridge goes on', async (t) => {
  const b = await bridge(t, { speech: { engine: FAKE } });
  const r = room(t, b.port);
  await r.open;
  r.ws.send(frame(1, tone(0.5, 16000)));
  r.ws.send(Buffer.from([1, 2, 3]));
  await sleep(150);
  assert.deepEqual(r.messages, [], 'no answer to sound from a room that has not paired');
  assert.equal(r.closed, null, 'and the socket stays open for the pairing');
  r.send({ type: 'pair', code: b.code() });
  assert.ok(await r.wait((m) => m.type === 'ready'));
  r.send({ type: 'chat', text: 'still there?' });
  assert.ok(await r.wait((m) => m.type === 'say' && m.text === noChatLine('still there?')));
});

test('a broken frame is ignored', async (t) => {
  const b = await bridge(t, { speech: { engine: FAKE } });
  const r = await paired(t, b);
  assert.ok(await r.wait(voiceWorks));
  r.ws.send(Buffer.from([1, 2, 3]));             // shorter than a frame
  r.ws.send(Buffer.from([4, 0, 0, 0, 1, 2, 3])); // half a sample
  r.ws.send(frame(99, tone(0.5, 16000)));        // a talk nobody started
  r.ws.send(Buffer.alloc(0));
  r.send({ type: 'talk_end', id: 99 });
  r.send({ type: 'chat', text: 'hi' });
  assert.ok(await r.wait((m) => m.type === 'say' && m.text === noChatLine('hi')));
  assert.ok(!r.messages.some((m) => m.type === 'heard'), 'none of it was taken for talk');
  assert.ok(b.alive());
});

test('without speech in the config the bridge says voice is not set up and typed chat works as before', async (t) => {
  if (missing(path.join(here, '..', 'models')).length === 0) return t.skip('this computer has the speech models, so the bridge starts the real engine');
  const b = await bridge(t, {});
  const r = await paired(t, b);
  assert.deepEqual(await r.wait((m) => m.type === 'voice'), { type: 'voice', hear: false, speak: false, problem: NOT_SET_UP });
  r.send({ type: 'chat', text: 'hi' });
  assert.deepEqual(await r.wait((m) => m.type === 'say'), { type: 'say', agent: 'bridge', text: noChatLine('hi') });
  r.send({ type: 'ping', t: 5 });
  assert.deepEqual(await r.wait((m) => m.type === 'pong'), { type: 'pong', t: 5 });
  r.send({ type: 'talk_start', id: 1, rate: 16000 });
  r.ws.send(frame(1, tone(1, 16000)));
  r.send({ type: 'talk_end', id: 1 });
  assert.deepEqual(await r.wait((m) => m.type === 'heard'), { type: 'heard', id: 1, text: '', problem: NOT_SET_UP }, 'a talk is answered with the reason');
  await sleep(150);
  assert.ok(!r.messages.some((m) => m.type === 'voice_start' || m.type === 'voice_end'), 'and nothing is spoken');
  assert.deepEqual(r.frames, []);
});

test('voice switched off in the config is told as that', async (t) => {
  const b = await bridge(t, { speech: { engine: 'none' } });
  const r = await paired(t, b);
  const voice = await r.wait((m) => m.type === 'voice');
  assert.deepEqual([voice.hear, voice.speak], [false, false]);
  assert.match(voice.problem, /switched off/i);
});

test('a room that leaves while it is spoken to does not hold up the next room', async (t) => {
  // The stand-in engine takes 100 ms for each tenth of a second it speaks: the first room's answer would keep it
  // busy for 3 s.
  const b = await bridge(t, { speech: { engine: FAKE, settings: { pieceMs: 100 } } });
  const first = await paired(t, b);
  assert.ok(await first.wait(voiceWorks));
  first.send({ type: 'chat', text: 'a long message that takes the stand-in three whole seconds to say back aloud' });
  assert.ok(await until(() => first.frames.length > 0), 'the answer is being spoken');
  const second = await paired(t, b);
  first.ws.terminate();
  const leftAt = Date.now();
  second.send({ type: 'chat', text: 'hi' });
  assert.ok(await second.wait((m) => m.type === 'voice_start' && m.agent === 'bridge', 5000), 'the second room is answered aloud');
  assert.ok(Date.now() - leftAt < 1800, 'and in good time: the engine did not finish the text of the room that left (' + (Date.now() - leftAt) + ' ms)');
  assert.ok(await second.wait((m) => m.type === 'voice_end', 6000));
  assert.equal(second.sound(1), spokenSamples(noChatLine('hi')));
});

test('the engine stopping is told to every room, typed chat goes on, and voice comes back', async (t) => {
  const b = await bridge(t, { speech: { engine: FAKE } });
  const r = await paired(t, b);
  const other = await paired(t, b);
  assert.ok(await r.wait(voiceWorks));
  assert.ok(await other.wait(voiceWorks));
  r.send({ type: 'chat', text: 'CRASH' }); // the stand-in engine ends its process when it is to say this word
  const down = (m) => m.type === 'voice' && m.speak === false && /stopped/i.test(m.problem);
  assert.ok(await r.wait(down), JSON.stringify(r.messages));
  assert.ok(await other.wait(down), 'the other room is told too');
  assert.ok(await r.wait((m) => m.type === 'voice_end' && /stopped/i.test(m.problem || '')), 'the text that was being spoken ends with the reason');
  r.send({ type: 'chat', text: 'typed' });
  assert.ok(await r.wait((m) => m.type === 'say' && m.text === noChatLine('typed')));
  const backAt = (list) => list.findIndex(down) < list.findLastIndex(voiceWorks);
  assert.ok(await until(() => backAt(r.messages) && backAt(other.messages)), 'voice works again after the engine was started anew');
  assert.ok(b.alive());
});

const TWO_VOICES = { engine: FAKE, settings: { voices: [{ id: 'amy', name: 'Amy' }, { id: 'ryan', name: 'Ryan' }] } };

test('a room lists, samples and picks a voice over the socket', async (t) => {
  const b = await bridge(t, { speech: TWO_VOICES });
  const r = await paired(t, b);
  assert.ok(await r.wait(voiceWorks));
  r.send({ type: 'voices_list' });
  assert.deepEqual(await r.wait((m) => m.type === 'voices'), { type: 'voices', voices: [{ id: 'amy', name: 'Amy' }, { id: 'ryan', name: 'Ryan' }], voiceId: 'amy' });
  r.send({ type: 'voice_sample', voiceId: 'ryan' });
  const start = await r.wait((m) => m.type === 'voice_start');
  assert.equal(start.agent, 'sample');
  assert.ok(await r.wait((m) => m.type === 'voice_end'));
  const heard = (id) => { const pcm = r.frames.map((d) => readFrame(d)).filter((f) => f && f.id === id).map((f) => f.pcm); const all = new Int16Array(pcm.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of pcm) { all.set(p, at); at += p.length; } return all; };
  assert.ok(Math.abs(toneOf(heard(start.id), start.rate) - 330) < 15, 'the sample is in Ryan\'s voice');
  r.send({ type: 'voice_set', voiceId: 'ryan' });
  assert.ok(await r.wait((m) => m.type === 'voices' && m.voiceId === 'ryan'));
  r.send({ type: 'chat', text: 'hello there' });
  const answer = await r.wait((m) => m.type === 'voice_start' && m.agent === 'bridge');
  assert.ok(await r.wait((m) => m.type === 'voice_end' && m.id === answer.id));
  assert.ok(Math.abs(toneOf(heard(answer.id), answer.rate) - 330) < 15, 'the answer is in Ryan\'s voice');
});

test('the bridge window never shows what was typed, a pairing code that was tried, or a token', async (t) => {
  const b = await bridge(t, { speech: TWO_VOICES });
  const wrong = room(t, b.port);
  await wrong.open;
  wrong.send({ type: 'pair', code: 'WRONG-CODE-12' });
  assert.ok(await wrong.wait((m) => m.type === 'auth_failed'));
  const second = room(t, b.port);
  await second.open;
  second.send({ type: 'pair', code: b.code() });
  const token = (await second.wait((m) => m.type === 'paired')).token;
  assert.ok(await second.wait(voiceWorks));
  const text = 'canary 7f3a91 walnut-harbor-secret';
  second.send({ type: 'chat', text });
  assert.ok(await second.wait((m) => m.type === 'voice_end'));
  const third = room(t, b.port);
  await third.open;
  third.send({ type: 'hello', token });
  assert.ok(await third.wait((m) => m.type === 'ready'));
  await sleep(200);
  const shown = b.out();
  const forbidden = [...text.split(/[^A-Za-z0-9]+/).filter((w) => w.length > 5), text, 'WRONG-CODE-12', token];
  for (const word of forbidden) assert.ok(!shown.includes(word), `the window shows ${word === token ? 'the token' : word}`);
});

test('an older room is told to update once, and works as before', async (t) => {
  const b = await bridge(t);
  const r = room(t, b.port);
  await r.open;
  r.send({ type: 'pair', code: b.code() });
  const ready = await r.wait((m) => m.type === 'ready');
  assert.ok(ready, JSON.stringify(r.messages));
  assert.deepEqual(r.messages[0], { type: 'upgrade', have: 1, want: 2 });
  assert.equal(r.messages.filter((m) => m.type === 'upgrade').length, 1);
  assert.ok(r.all.indexOf('upgrade') < r.all.indexOf('paired') && r.all.indexOf('paired') < r.all.indexOf('ready'), r.all.join());
  assert.equal(ready.protocol, 2);
  assert.ok(isId(ready.roomId, 'room'));
  assert.notEqual(ready.roomId, 'rm_home000000');
  assert.equal(ready.bridge, 'stage2c');
  r.send({ type: 'chat', text: 'hi' });
  assert.ok(await r.wait((m) => m.type === 'say' && m.text === noChatLine('hi')), JSON.stringify(r.messages));
  const token = r.messages.find((m) => m.type === 'paired').token;
  const again = room(t, b.port);
  await again.open;
  again.send({ type: 'hello', token });
  assert.ok(await again.wait((m) => m.type === 'ready'), JSON.stringify(again.messages));
  assert.equal(again.messages.filter((m) => m.type === 'upgrade').length, 1);
  assert.ok(again.all.indexOf('upgrade') < again.all.indexOf('ready'), again.all.join());
});

test('a room of protocol 2 is not told to update', async (t) => {
  const b = await bridge(t);
  const r = room(t, b.port);
  await r.open;
  r.send({ type: 'pair', protocol: 2, code: b.code(), device: { kind: 'headset', name: 'Quest' } });
  assert.ok(await r.wait((m) => m.type === 'ready'), JSON.stringify(r.messages));
  assert.ok(r.messages.some((m) => m.type === 'paired'));
  await sleep(150);
  assert.equal(r.messages.filter((m) => m.type === 'upgrade').length, 0);
});

test('a message that does not fit is refused with a logged reason, and the bridge goes on', async (t) => {
  const b = await bridge(t);
  const r = await paired(t, b);
  r.send({ type: 'chat', text: 5, sessionId: 'my secret words' });
  assert.ok(await until(() => b.out().includes('Connection 1 sent a message the bridge refused: In the message "chat", the field "sessionId" must be an id that starts with ss_.')), b.out());
  r.send({ type: 'rooms_list', rid: 'r1' });
  // The rooms service takes this ask now (Task 110), so it is answered; before it was refused as not taken yet.
  assert.ok(await r.wait((m) => m.type === 'rooms' && m.rid === 'r1'), JSON.stringify(r.messages));
  r.send({ type: 'chat', text: 'still here' });
  assert.ok(await r.wait((m) => m.type === 'say' && m.text === noChatLine('still here')), JSON.stringify(r.messages));
  assert.ok(b.alive());
  assert.ok(!b.out().includes('my secret words'));
  assert.ok(!r.messages.some((m) => m.type === 'say' && m.text.includes('my secret words')));
});

test('a hello that does not fit is a failed pairing, and nothing of it is shown', async (t) => {
  const b = await bridge(t);
  const r = room(t, b.port);
  await r.open;
  r.send({ type: 'hello', token: 5 });
  assert.ok(await r.wait((m) => m.type === 'auth_failed'), JSON.stringify(r.messages));
  assert.ok(await until(() => r.closed === 4003), 'closed with ' + r.closed);
  assert.ok(b.out().includes('A connection sent a message the bridge refused before pairing: In the message "hello", the field "token" must be a text.'), b.out());
  await paired(t, b);
});

async function pairedAs(t, b, device) {
  const r = room(t, b.port);
  await r.open;
  r.send({ type: 'pair', protocol: 2, code: b.code(), device });
  assert.ok(await r.wait((m) => m.type === 'ready'), 'paired: ' + JSON.stringify(r.messages));
  return r;
}

test('pairing lasts across a restart, and the stored file holds no token', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dataDir = path.join(dir, 'data');
  const first = await bridge(t, { dataDir }, { dir });
  const r = await pairedAs(t, first, { kind: 'headset', name: 'Quest' });
  const paired = r.messages.find((m) => m.type === 'paired');
  assert.ok(isId(paired.deviceId, 'device'));
  assert.ok(Math.abs(Date.parse(paired.expiresAt) - (Date.now() + 30 * 86400_000)) < 60_000);
  await first.stop();
  const second = await bridge(t, { dataDir }, { dir });
  const again = room(t, second.port);
  await again.open;
  again.send({ type: 'hello', protocol: 2, token: paired.token });
  assert.ok(await again.wait((m) => m.type === 'ready'), JSON.stringify(again.messages));
  const stored = fs.readFileSync(path.join(dataDir, 'devices.json'), 'utf8');
  assert.ok(!stored.includes(paired.token));
  const { devices } = JSON.parse(stored);
  assert.equal(devices.length, 1);
  assert.equal(devices[0].tokenHash, fingerprint(paired.token));
  assert.equal(devices[0].name, 'Quest');
});

test('a token from a day that is over asks for a new code', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const ago = new Date(Date.now() - 60_000).toISOString();
  fs.writeFileSync(path.join(dataDir, 'devices.json'), JSON.stringify({ schema: 1, devices: [{ id: 'dv_aaaaaaaaaa', kind: 'headset', name: 'Quest',
    tokenHash: fingerprint('sample-token-old'), pairedAt: ago, expiresAt: ago, lastSeenAt: ago }] }));
  const b = await bridge(t, { dataDir, tokenDays: 1 }, { dir });
  const r = room(t, b.port);
  await r.open;
  r.send({ type: 'hello', protocol: 2, token: 'sample-token-old' });
  assert.ok(await r.wait((m) => m.type === 'auth_failed'), JSON.stringify(r.messages));
  assert.ok(await until(() => r.closed === 4003), 'closed with ' + r.closed);
});

test('forget all devices from the headset closes every connection', async (t) => {
  const b = await bridge(t);
  const first = await pairedAs(t, b, { kind: 'headset', name: 'Quest' });
  const second = await pairedAs(t, b, { kind: 'phone', name: 'Pixel' });
  const token = first.messages.find((m) => m.type === 'paired').token;
  first.send({ type: 'devices_forget', rid: 'f1' });
  assert.deepEqual(await first.wait((m) => m.type === 'ok' && m.rid === 'f1'), { type: 'ok', rid: 'f1', result: { forgotten: 2 } });
  assert.ok(await until(() => first.closed === 4003 && second.closed === 4003), `closed with ${first.closed} and ${second.closed}`);
  const again = room(t, b.port);
  await again.open;
  again.send({ type: 'hello', protocol: 2, token });
  assert.ok(await again.wait((m) => m.type === 'auth_failed'), JSON.stringify(again.messages));
  assert.ok(b.out().includes('The bridge forgot every paired device (2 in all).'), b.out());
});

test('a phone cannot forget devices', async (t) => {
  const b = await bridge(t);
  const r = await pairedAs(t, b, { kind: 'phone', name: 'Pixel' });
  r.send({ type: 'devices_forget', rid: 'f2' });
  assert.deepEqual(await r.wait((m) => m.type === 'refused' && m.rid === 'f2'),
    { type: 'refused', rid: 'f2', reason: 'Only the headset can forget devices. Use the headset, or the PC.' });
  r.send({ type: 'chat', text: 'still here' });
  assert.ok(await r.wait((m) => m.type === 'say' && m.text === noChatLine('still here')), JSON.stringify(r.messages));
  assert.equal(r.closed, null);
});

test('npm run forget-devices forgets them on the PC', async (t) => {
  const b = await bridge(t);
  const r = await pairedAs(t, b, { kind: 'headset', name: 'Quest' });
  const token = r.messages.find((m) => m.type === 'paired').token;
  const ran = await runs(t, 'forget-devices.js', fs.readFileSync(b.configFile, 'utf8'));
  assert.equal(ran.code, 0, ran.out);
  assert.ok(ran.out.includes('The bridge forgot every paired device (1 in all). Each headset and phone must pair again with a new code.'), ran.out);
  const again = room(t, b.port);
  await again.open;
  again.send({ type: 'hello', protocol: 2, token });
  assert.ok(await again.wait((m) => m.type === 'auth_failed'), JSON.stringify(again.messages));
});

test('the bridge refuses to start with its data folder inside its checkout', async (t) => {
  const inside = path.join(here, '..', 'test-data-inside');
  const ran = await runs(t, 'server.js', { port: 0, dataDir: inside });
  assert.equal(ran.code, 1, ran.out);
  assert.ok(ran.out.includes("The data folder must not lie inside the bridge's code folder, because that folder is public."), ran.out);
  assert.equal(fs.existsSync(inside), false);
});

test('a broken store.json at the start is named in the bridge window', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'store.json'), '{"schema": 1, "rooms": [');
  const b = await bridge(t, { dataDir }, { dir });
  assert.ok(b.out().includes('The bridge could not read store.json in its data folder. It kept that file as store.json.broken and started with a fresh one. You can go on as usual.'), b.out());
});

test('a broken store.json: both rooms come back with their windows, agents and chats, and the home room stays home', async (t) => {
  const folder = folderOf(t);
  const b1 = await bridge(t, { folders: [folder] }, { keep: true });
  const { r, ready, token } = await pairedWorld(t, b1, { agent: 'fake' });
  const { agentId, sessionId } = await startAgent(r, ready, folder);
  r.send({ type: 'chat', sessionId, text: 'hello' });
  assert.ok(await r.wait((m) => m.type === 'chat_message' && m.message.role === 'agent' && m.message.text === SHORT_ANSWER, 5000));
  const placement = {
    id: newId('placement'), roomId: ready.roomId, what: { type: 'chat', id: agentId }, pos: [0.5, 1.4, -1.2], rot: [0, 0, 0, 1], size: [0.6, 0.4], scroll: 0, textSize: 1,
    state: 'open', pinned: false, private: false, owner: { type: 'you', id: null }, openedAt: new Date().toISOString(),
  };
  r.send({ type: 'place', placement });
  r.send({ type: 'room_create', rid: 'c1', name: 'Second', context: null });
  const made = await r.wait((m) => m.type === 'ok' && m.rid === 'c1');
  assert.ok(made, 'the second room was made: ' + JSON.stringify(r.messages));
  r.send({ type: 'ping', t: 1 });
  assert.ok(await r.wait((m) => m.type === 'pong'));
  assert.equal(await b1.stop(), 0);

  const storeFile = path.join(b1.dataDir, 'tryout', 'store.json');
  fs.writeFileSync(storeFile, '{"schema": 1, "rooms": [');
  const b2 = await bridge(t, { dataDir: b1.dataDir, folders: [folder] }, { dir: b1.dir });
  const opened = await pairedWorld(t, b2, { hello: { type: 'hello', protocol: PROTOCOL, token, agent: 'fake' } });
  const BACK = "The list of rooms could not be read and was set aside. It was built again from the rooms' own files: 2 rooms are back. You can go on as usual.";
  assert.ok(b2.out().includes(BACK), b2.out());
  assert.equal((await opened.r.wait((m) => m.type === 'show_text' && m.level === 'trouble', 3000))?.body, BACK, 'the headset is told');
  assert.ok(fs.existsSync(storeFile + '.broken'));
  assert.equal(opened.ready.roomId, ready.roomId, 'the home room stays home');
  assert.equal(opened.state.room.home, true);
  assert.deepEqual(opened.state.placements, [placement]);
  assert.deepEqual(opened.state.agents.map((a) => a.id), [agentId]);
  assert.deepEqual(opened.state.sessions.map((x) => x.id), [sessionId]);
  opened.r.send({ type: 'chat_more', rid: 'h1', sessionId, before: null });
  const history = await opened.r.wait((m) => m.type === 'chat_history' && m.rid === 'h1');
  assert.ok(history, 'the chat came back: ' + JSON.stringify(opened.r.messages));
  assert.ok(history.messages.some((m) => m.role === 'you' && m.text === 'hello'));
  assert.ok(history.messages.some((m) => m.role === 'agent' && m.text === SHORT_ANSWER));
  opened.r.send({ type: 'rooms_list', rid: 'l1' });
  const list = await opened.r.wait((m) => m.type === 'rooms' && m.rid === 'l1');
  assert.deepEqual(list.rooms.map((x) => [x.id, x.home, x.agents]), [[ready.roomId, true, 1], [made.result.room.id, false, 0]]);
});

test('a config file that is not JSON stops the start', async (t) => {
  const ran = await runs(t, 'server.js', 'not json {');
  assert.equal(ran.code, 1, ran.out);
  assert.ok(ran.out.includes(UNREADABLE), ran.out);
});


// ---------- a start that fails, and a stop (Task 602) ----------
/** Every file under `dir` with its content, by its path inside `dir`. */
function filesOf(dir) {
  const all = {};
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const full = path.join(entry.parentPath ?? entry.path, entry.name);
    const rel = path.relative(dir, full);
    all[rel] = entry.isDirectory() ? '(folder)' : fs.readFileSync(full, 'utf8');
  }
  return all;
}
const noStack = (out) => !out.split('\n').some((l) => l.startsWith('    at '));

test('a port in use ends the start with one plain sentence and code 1, and touches no file of the data folder', async (t) => {
  const b = await bridge(t);
  const before = filesOf(b.dataDir);
  const ran = await runs(t, 'server.js', { port: b.port, dataDir: b.dataDir });
  assert.equal(ran.code, 1, ran.out);
  const IN_USE = `Port ${b.port} is in use. Another program uses it, or a bridge is already running (look for a minimized window). Close that one first, then start the bridge again.`;
  assert.ok(ran.out.includes(IN_USE), ran.out);
  assert.ok(noStack(ran.out), ran.out);
  assert.ok(!ran.out.includes('Pairing code'), ran.out);
  assert.deepEqual(filesOf(b.dataDir), before);
  assert.ok(b.alive(), 'the first bridge goes on');
});

test('a config.json that cannot be read ends with the sentence about backslashes', async (t) => {
  const ran = await runs(t, 'server.js', '{ "folders": ["C:\\Users\\you\\projects"] }');
  assert.equal(ran.code, 1, ran.out);
  assert.ok(ran.out.includes(UNREADABLE), ran.out);
  assert.ok(ran.out.includes('In config.json a backslash is written twice, for example C:\\\\Users\\\\you\\\\projects.'), ran.out);
  assert.ok(noStack(ran.out), ran.out);
});

test('a data folder that cannot be made ends with a plain sentence and no stack', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dataDir = path.join(home, 'data');
  fs.writeFileSync(dataDir, 'a file where the data folder should be');
  const ran = await runs(t, 'server.js', { port: 0, dataDir });
  assert.equal(ran.code, 1, ran.out);
  assert.ok(ran.out.includes('The bridge cannot reach its data folder. Check the setting "dataDir" in config.json, then start the bridge again.'), ran.out);
  assert.ok(noStack(ran.out), ran.out);
  assert.ok(!ran.out.includes(home), ran.out);
  assert.equal(fs.readFileSync(dataDir, 'utf8'), 'a file where the data folder should be');
});

test('the lines printed before the log was made are in the log file, each once', async (t) => {
  const b = await bridge(t, { tokenDays: 'many' });
  const TOKEN_DAYS = 'The setting "tokenDays" in config.json must be a whole number of days from 1 to 365. The bridge uses 30 days instead.';
  assert.ok(b.out().includes(TOKEN_DAYS), b.out());
  const logs = path.join(b.dataDir, 'logs');
  const text = await until(() => {
    const names = fs.existsSync(logs) ? fs.readdirSync(logs) : [];
    const x = names.length === 1 ? fs.readFileSync(path.join(logs, names[0]), 'utf8') : '';
    return x.includes('Pairing code') ? x : null;
  }, 3000);
  assert.ok(text, 'the log file was written');
  assert.equal(text.split(TOKEN_DAYS).length - 1, 1, text);
  assert.equal(b.out().split(TOKEN_DAYS).length - 1, 1, 'the window shows it once: ' + b.out());
});

/** Places one chat window in the open room of `r` and waits until the bridge has taken it (the save then waits). */
async function placeOne(r, roomId) {
  const placement = {
    id: newId('placement'), roomId, what: { type: 'chat', id: null }, pos: [0.5, 1.4, -1.2], rot: [0, 0, 0, 1], size: [0.6, 0.4], scroll: 0, textSize: 1,
    state: 'open', pinned: false, private: false, owner: { type: 'you', id: null }, openedAt: new Date().toISOString(),
  };
  r.send({ type: 'place', placement });
  r.send({ type: 'ping', t: 1 });
  assert.ok(await r.wait((m) => m.type === 'pong'));
  return placement;
}

test('SIGHUP stops the bridge like SIGTERM, and the waiting saves are written', { skip: process.platform === 'win32' && 'Windows cannot send SIGHUP to a child process.' }, async (t) => {
  const b1 = await bridge(t, {}, { keep: true });
  const { r, ready, token } = await pairedWorld(t, b1, { agent: 'fake' });
  const placement = await placeOne(r, ready.roomId);
  assert.equal(await b1.kill('SIGHUP'), 0);
  const b2 = await bridge(t, { dataDir: b1.dataDir }, { dir: b1.dir });
  const opened = await pairedWorld(t, b2, { hello: { type: 'hello', protocol: PROTOCOL, token, agent: 'fake' } });
  assert.deepEqual(opened.state.placements, [placement]);
});

// The stop's throw cannot be caused from outside the process: agents.close and autosave.flush catch their own
// failures. What can be reached: a stop writes the waiting saves of both worlds, the real one first.
test('a throw while one world stops does not skip the other world\'s saves (reached here: both worlds\' waiting saves are written)', async (t) => {
  const b1 = await bridge(t, {}, { keep: true });
  const real = await pairedWorld(t, b1);
  const tryout = await pairedWorld(t, b1, { hello: { type: 'hello', protocol: PROTOCOL, token: real.token, agent: 'fake' } });
  const inReal = await placeOne(real.r, real.ready.roomId);
  const inTryout = await placeOne(tryout.r, tryout.ready.roomId);
  assert.equal(await b1.stop(), 0);
  const b2 = await bridge(t, { dataDir: b1.dataDir }, { dir: b1.dir });
  const again = await pairedWorld(t, b2, { hello: { type: 'hello', protocol: PROTOCOL, token: real.token } });
  assert.deepEqual(again.state.placements, [inReal]);
  const againTryout = await pairedWorld(t, b2, { hello: { type: 'hello', protocol: PROTOCOL, token: real.token, agent: 'fake' } });
  assert.deepEqual(againTryout.state.placements, [inTryout]);
});

// ---------- a file that was set aside is told to the headset (Task 603) ----------
const STORE_TOLD = 'The bridge could not read store.json in its data folder. It set that file aside and started with a fresh one. You can go on as usual.';
const isTrouble = (m) => m.type === 'show_text' && m.level === 'trouble';
/** A bridge whose real world's store.json is broken before the start. */
async function brokenStoreBridge(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-test-'));
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'store.json'), '{"schema": 1, "rooms": [');
  return bridge(t, { dataDir }, { dir });
}
/** Pairs a device of `kind` with the current code; `agent` 'fake' for the try-out world. */
async function pairedKind(t, b, kind, agent) {
  const r = room(t, b.port);
  await r.open;
  r.send({ type: 'pair', protocol: PROTOCOL, code: b.code(), device: { kind, name: kind }, ...(agent ? { agent } : {}) });
  assert.ok(await r.wait((m) => m.type === 'ready'), 'paired: ' + JSON.stringify(r.messages));
  r.send({ type: 'ping', t: 1 });
  assert.ok(await r.wait((m) => m.type === 'pong'));
  return r;
}

test('a file that was set aside is told to the first headset that connects, once', async (t) => {
  const b = await brokenStoreBridge(t);
  const first = await pairedWorld(t, b);
  const told = await first.r.wait(isTrouble, 3000);
  assert.ok(told, 'told: ' + JSON.stringify(first.r.messages));
  assert.equal(told.body, STORE_TOLD);
  assert.ok(!told.body.includes(b.dataDir));
  assert.ok(first.r.all.indexOf('show_text') > first.r.all.indexOf('ready'));
  assert.equal(first.r.messages.filter(isTrouble).length, 1);
  const second = await pairedWorld(t, b, { hello: { type: 'hello', protocol: PROTOCOL, token: first.token } });
  await sleep(300);
  assert.equal(second.r.messages.filter(isTrouble).length, 0, JSON.stringify(second.r.messages));
});

test('a file that is set aside later is told at once to the headset that is connected', async (t) => {
  const b1 = await bridge(t, {}, { keep: true });
  const first = await pairedWorld(t, b1);
  await placeOne(first.r, first.ready.roomId);
  assert.equal(await b1.stop(), 0);
  fs.writeFileSync(path.join(b1.dataDir, 'rooms', first.ready.roomId, 'placements.json'), '{"schema": 1, "placements": [');
  const b2 = await bridge(t, { dataDir: b1.dataDir }, { dir: b1.dir });
  const again = await pairedWorld(t, b2, { hello: { type: 'hello', protocol: PROTOCOL, token: first.token } });
  const told = await again.r.wait(isTrouble, 3000);
  assert.equal(told?.body, 'The bridge could not read placements.json in its data folder. It set that file aside and started with a fresh one. You can go on as usual.', JSON.stringify(again.r.messages));
});

test('a phone is not told, and the sentence waits for a headset', async (t) => {
  const b = await brokenStoreBridge(t);
  const phone = await pairedKind(t, b, 'phone');
  await sleep(300);
  assert.equal(phone.messages.filter(isTrouble).length, 0, JSON.stringify(phone.messages));
  const headset = await pairedKind(t, b, 'headset');
  assert.equal((await headset.wait(isTrouble, 3000))?.body, STORE_TOLD, JSON.stringify(headset.messages));
});

test('the try-out world is not told about the real world\'s file', async (t) => {
  const b = await brokenStoreBridge(t);
  const tryout = await pairedKind(t, b, 'headset', 'fake');
  await sleep(300);
  assert.equal(tryout.messages.filter(isTrouble).length, 0, JSON.stringify(tryout.messages));
  const real = await pairedKind(t, b, 'headset');
  assert.equal((await real.wait(isTrouble, 3000))?.body, STORE_TOLD, JSON.stringify(real.messages));
});

// ---------- the two worlds, the agents and rooms services (Task 110) ----------
const folderOf = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-folder-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
/** Pairs a protocol 2 room (headset) and opens the home room; `agent` is 'fake' for the try-out world. */
async function pairedWorld(t, b, { agent, hello } = {}) {
  const r = room(t, b.port);
  await r.open;
  r.send(hello ?? { type: 'pair', protocol: PROTOCOL, code: b.code(), device: { kind: 'headset', name: 'Quest' }, ...(agent ? { agent } : {}) });
  const ready = await r.wait((m) => m.type === 'ready');
  assert.ok(ready, 'paired: ' + JSON.stringify(r.messages));
  const token = r.messages.find((m) => m.type === 'paired')?.token;
  r.send({ type: 'room_open', rid: 'o1', roomId: ready.roomId });
  const state = await r.wait((m) => m.type === 'room_state');
  assert.ok(state, 'the room opened: ' + JSON.stringify(r.messages));
  return { r, ready, state, token };
}
const startAgent = async (r, ready, cwd) => {
  r.send({ type: 'agent_start', rid: 'a1', name: 'Ada', cwd, model: 'claude-opus-5-5', permission: 'ask', roomId: ready.roomId });
  const ok = await r.wait((m) => m.type === 'ok' && m.rid === 'a1');
  assert.ok(ok, 'the agent started: ' + JSON.stringify(r.messages));
  return ok.result;
};

test('the try-out world runs the stand-in agent and keeps its data apart', async (t) => {
  const folder = folderOf(t);
  const b = await bridge(t, { folders: [folder] });
  const { r, ready, state } = await pairedWorld(t, b, { agent: 'fake' });
  assert.equal(state.room.home, true);
  const { sessionId } = await startAgent(r, ready, folder);
  r.send({ type: 'chat', sessionId, text: 'hello' });
  assert.ok(await r.wait((m) => m.type === 'chat_message' && m.message.role === 'you' && m.message.text === 'hello'));
  assert.ok(await r.wait((m) => m.type === 'chat_message' && m.message.role === 'agent' && m.message.text === SHORT_ANSWER, 5000));
  assert.ok(fs.existsSync(path.join(b.dataDir, 'tryout', 'agents.json')));
  assert.equal(fs.existsSync(path.join(b.dataDir, 'agents.json')), false);
});

test('the real world never runs the stand-in', async (t) => {
  const folder = folderOf(t);
  const b = await bridge(t, { folders: [folder], agents: { runtime: 'cli' } });
  const NOT_SDK = 'The setting agents.runtime in config.json is not sdk, so the bridge cannot start an agent. Set it to sdk, then restart the bridge.';
  assert.ok(await until(() => b.out().includes(NOT_SDK), 5000), b.out());
  const { r, ready } = await pairedWorld(t, b);
  const { sessionId } = await startAgent(r, ready, folder);
  r.send({ type: 'chat', sessionId, text: 'hello' });
  assert.ok(await r.wait((m) => m.type === 'chat_message' && m.message.role === 'notice' && m.message.text === NOT_SDK, 5000), JSON.stringify(r.messages));
  assert.ok(await r.wait((m) => m.type === 'session' && m.session.state === 'trouble', 5000));
  assert.ok(!r.messages.some((m) => m.type === 'chat_message' && m.message.role === 'agent'));
});

test('a message with no chat picked is answered by the bridge, and reaches no agent', async (t) => {
  const b = await bridge(t, { speech: { engine: FAKE } });
  const r = await paired(t, b);
  r.send({ type: 'chat', text: 'hi' });
  assert.deepEqual(await r.wait((m) => m.type === 'say'), { type: 'say', agent: 'bridge', text: noChatLine('hi') });
  await sleep(500);
  assert.ok(!r.messages.some((m) => m.type === 'chat_message'));
});

test('the bridge log file gets the window lines, and no typed text', async (t) => {
  const b = await bridge(t, { speech: { engine: FAKE } });
  const r = await paired(t, b);
  r.send({ type: 'chat', text: 'my secret words' });
  assert.ok(await r.wait((m) => m.type === 'say'));
  const logs = path.join(b.dataDir, 'logs');
  const files = await until(() => (fs.existsSync(logs) && fs.readdirSync(logs).length > 0 ? fs.readdirSync(logs) : null), 3000);
  assert.equal(files.length, 1);
  assert.match(files[0], /^bridge-.*\.log$/);
  const text = await until(() => { const x = fs.readFileSync(path.join(logs, files[0]), 'utf8'); return x.includes('Pairing code') ? x : null; }, 3000);
  assert.ok(text.includes('Pairing code'));
  assert.ok(!text.includes('secret words'));
});

test('a stop keeps what was just placed', async (t) => {
  const b1 = await bridge(t, {}, { keep: true });
  const { r, ready, token } = await pairedWorld(t, b1, { agent: 'fake' });
  const placement = {
    id: newId('placement'), roomId: ready.roomId, what: { type: 'chat', id: null }, pos: [0.5, 1.4, -1.2], rot: [0, 0, 0, 1], size: [0.6, 0.4], scroll: 0, textSize: 1,
    state: 'open', pinned: false, private: false, owner: { type: 'you', id: null }, openedAt: new Date().toISOString(),
  };
  r.send({ type: 'place', placement });
  r.send({ type: 'ping', t: 1 });
  assert.ok(await r.wait((m) => m.type === 'pong'));
  assert.equal(await b1.stop(), 0);
  const b2 = await bridge(t, { dataDir: b1.dataDir }, { dir: b1.dir });
  const second = pairedWorld(t, b2, { hello: { type: 'hello', protocol: PROTOCOL, token, agent: 'fake' } });
  const opened = await second;
  assert.deepEqual(opened.state.placements, [placement]);
  assert.equal(opened.ready.roomId, ready.roomId);
});

test('the viewer end to end: a file dropped in the inbox becomes an item, a page is drawn or refused in plain words, and a tile needs the pairing token', async (t) => {
  const b = await bridge(t, { speech: { engine: FAKE } });
  const r = await paired(t, b);
  const token = r.messages.find((m) => m.type === 'paired').token;
  const home = r.messages.find((m) => m.type === 'ready').roomId;
  r.send({ type: 'room_open', rid: 'o1', roomId: home });
  const state = await r.wait((m) => m.type === 'room_state');
  assert.deepEqual(state.items, []);
  const inbox = path.join(b.dataDir, 'rooms', home, 'inbox');
  assert.ok(await until(() => fs.existsSync(inbox)), 'the inbox folder is made when the room opens');
  fs.writeFileSync(path.join(inbox, 'notes.md'), '# Notes\n\nHello.');
  const told = await r.wait((m) => m.type === 'item', 6000);
  assert.ok(told, 'the room is told about the new item: ' + JSON.stringify(r.messages.map((m) => m.type)));
  assert.equal(told.item.title, 'notes.md');
  r.send({ type: 'item_render', rid: 'd1', itemId: told.item.id, version: 1, textSize: 1, width: 1024 });
  const answer = await r.wait((m) => m.rid === 'd1' && (m.type === 'render' || m.type === 'refused'), 30000);
  assert.ok(answer, 'the draw is answered');
  const get = (urlPath, headers = {}) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: b.port, path: urlPath, headers }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); }).on('error', reject);
  });
  if (answer.type === 'refused') {
    assert.equal(answer.reason, 'The PC has no Chrome or Edge the room can use. Install Chrome and try again.');
  } else {
    assert.equal(await get(answer.tiles[0].url), 401, 'no token, no tile');
    assert.equal(await get(answer.tiles[0].url, { authorization: `Bearer ${token}` }), 200);
  }
  assert.equal(await get(`/api/items/${told.item.id}/v/1/tile/0.png?s=1&w=1024`), 401);
});
