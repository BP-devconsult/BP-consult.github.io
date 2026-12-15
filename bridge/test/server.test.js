// The bridge as it really runs: server.js in a process of its own, with a config file of its own (BRIDGE_CONFIG),
// any free port, and the stand-in speech engine. A `ws` client plays the room: it pairs with the printed code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { NOT_SET_UP } from '../speech/index.js';
import { missing } from '../speech/models.js';
import { frame, readFrame } from '../speech/pcm.js';
import { spokenSamples, toneOf } from './fixtures/fake-engine.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(here, 'fixtures', 'fake-engine.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const got = await what(); if (got) return got; await sleep(10); }
  return null;
}

/** Starts server.js with `config` (plus port 0: any free port). Answers { port, code(): the newest pairing code, out() }. */
async function bridge(t, config = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-test-'));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ port: 0, ...config }));
  const child = spawn(process.execPath, [path.join(here, '..', 'server.js')], { env: { ...process.env, BRIDGE_CONFIG: file }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const gone = new Promise((done) => child.once('close', done));
  t.after(async () => { child.kill(); await gone; fs.rmSync(dir, { recursive: true, force: true }); });
  assert.ok(await until(() => /Pairing code: [A-Z0-9]{8}/.test(out)), 'the bridge started: ' + out);
  const port = Number((out.match(/Claude room bridge on http:\/\/127\.0\.0\.1:(\d+)/) || [])[1]);
  assert.ok(port > 0, 'the start line names the port the bridge really got: ' + out);
  return { port, out: () => out, alive: () => child.exitCode === null, code: () => out.match(/Pairing code: ([A-Z0-9]{8})/g).pop().slice(-8) };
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
  assert.deepEqual(ready.features, ['voices']);
  assert.ok(await r.wait(voiceWorks), JSON.stringify(r.messages));
  assert.ok(r.all.indexOf('voice') > r.all.indexOf('ready'), 'voice is told after ready: ' + r.all);
  const first = r.messages.find((m) => m.type === 'voice');
  assert.deepEqual(Object.keys(first).sort(), ['hear', 'problem', 'speak', 'type']);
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
  assert.deepEqual(await r.wait((m) => m.type === 'say'), { type: 'say', agent: 'bridge', text: 'I heard: ' + facts });
  assert.deepEqual(await r.wait((m) => m.type === 'voice_start'), { type: 'voice_start', id: 1, rate: 22050, agent: 'bridge' });
  assert.deepEqual(await r.wait((m) => m.type === 'voice_end'), { type: 'voice_end', id: 1 });
  assert.equal(r.sound(1), spokenSamples('I heard: ' + facts), '0.05 s of sound for each character');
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
  assert.deepEqual(await r.wait((m) => m.type === 'say'), { type: 'say', agent: 'bridge', text: 'I heard: hi' });
  assert.ok(await r.wait((m) => m.type === 'voice_end'));
  assert.equal(r.sound(1), spokenSamples('I heard: hi'));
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
  assert.ok(await r.wait((m) => m.type === 'say' && m.text === 'I heard: still there?'));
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
  assert.ok(await r.wait((m) => m.type === 'say' && m.text === 'I heard: hi'));
  assert.ok(!r.messages.some((m) => m.type === 'heard'), 'none of it was taken for talk');
  assert.ok(b.alive());
});

test('without speech in the config the bridge says voice is not set up and typed chat works as before', async (t) => {
  if (missing(path.join(here, '..', 'models')).length === 0) return t.skip('this computer has the speech models, so the bridge starts the real engine');
  const b = await bridge(t, {});
  const r = await paired(t, b);
  assert.deepEqual(await r.wait((m) => m.type === 'voice'), { type: 'voice', hear: false, speak: false, problem: NOT_SET_UP });
  r.send({ type: 'chat', text: 'hi' });
  assert.deepEqual(await r.wait((m) => m.type === 'say'), { type: 'say', agent: 'bridge', text: 'I heard: hi' });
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
  assert.ok(await second.wait((m) => m.type === 'voice_end', 5000), 'the second room is answered aloud');
  assert.ok(Date.now() - leftAt < 1800, 'and in good time: the engine did not finish the text of the room that left (' + (Date.now() - leftAt) + ' ms)');
  assert.equal(second.sound(1), spokenSamples('I heard: hi'));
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
  assert.ok(await r.wait((m) => m.type === 'say' && m.text === 'I heard: typed'));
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
