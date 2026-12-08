import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createSpeech } from '../speech/index.js';
import { spokenSamples } from './fixtures/fake-engine.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(here, 'fixtures', 'fake-engine.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(what, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await what()) return true; await sleep(10); }
  return false;
}

/** A speech service with the stand-in engine, closed when the test ends. */
function speechFor(t, options = {}) {
  const lines = [];
  const states = [];
  const speech = createSpeech({ engine: FAKE, settings: {}, log: (line) => lines.push(line), onState: (s) => states.push(s), limits: { restartMs: 50 }, ...options });
  t.after(() => speech.close());
  return { speech, lines, states };
}
const ready = (speech) => until(() => speech.state().hear || speech.state().speak);

function tone(seconds, rate) {
  return Int16Array.from({ length: Math.round(seconds * rate) }, (_, i) => Math.round(32767 * Math.sin(2 * Math.PI * 440 * i / rate)));
}

/** Speaks `text` and gathers what comes: { pieces: [[samples, rate]], total, order: ['audio', ..., 'done'] }. */
function listen(speech, text) {
  const got = { pieces: [], total: 0, order: [] };
  const speaking = speech.speak(text, (pcm, rate) => { got.pieces.push([pcm, rate]); got.total += pcm.length; got.order.push('audio'); });
  got.stop = speaking.stop;
  got.done = speaking.done.then(() => { got.order.push('done'); });
  return got;
}

test('transcribes what it is given', async (t) => {
  const { speech } = speechFor(t);
  assert.ok(await ready(speech), 'the engine gets ready');
  assert.equal(await speech.transcribe(tone(1, 48000), 48000), 'heard 1.0 s at 48000 Hz, level 0.71');
});

test('says that it can hear and speak once the engine is loaded, and tells every change', async (t) => {
  const { speech, states } = speechFor(t);
  assert.deepEqual({ hear: speech.state().hear, speak: speech.state().speak }, { hear: false, speak: false });
  assert.match(speech.state().problem, /starting/i);
  assert.ok(await ready(speech));
  assert.deepEqual(speech.state(), { hear: true, speak: true, problem: '' });
  assert.deepEqual(states[states.length - 1], { hear: true, speak: true, problem: '' });
});

test('speaks in pieces, in order, then is done', async (t) => {
  const { speech } = speechFor(t);
  assert.ok(await ready(speech));
  const got = listen(speech, '0123456789');
  await got.done;
  assert.equal(got.total, 11025, '0.5 s at 22050 Hz');
  assert.equal(got.total, spokenSamples('0123456789'));
  assert.ok(got.pieces.length >= 2, 'more than one piece');
  assert.ok(got.pieces.every(([pcm, rate]) => pcm instanceof Int16Array && rate === 22050), 'pieces are 16-bit sound at the voice\'s rate');
  assert.equal(got.order[got.order.length - 1], 'done');
  assert.ok(got.order.indexOf('done') === got.order.length - 1, 'no sound after done');
  const loudest = Math.max(...got.pieces.flatMap(([pcm]) => Array.from(pcm)));
  assert.ok(loudest > 16000 && loudest < 16500, 'the tone of half strength arrives as 16-bit sound: ' + loudest);
});

test('stop ends a text early', async (t) => {
  const { speech } = speechFor(t);
  assert.ok(await ready(speech));
  const text = 'x'.repeat(60); // 3 s of sound in 30 pieces
  const got = listen(speech, text);
  await until(() => got.pieces.length >= 2);
  got.stop();
  const atStop = got.total;
  await got.done;
  assert.ok(got.total < spokenSamples(text), `fewer samples than the whole: ${got.total}`);
  assert.equal(got.total, atStop, 'nothing reaches the listener after stop');
  // The engine is free again.
  assert.match(await speech.transcribe(tone(0.5, 16000), 16000), /^heard 0\.5 s at 16000 Hz/);
});

test('a text that is stopped before its turn is never spoken', async (t) => {
  const { speech } = speechFor(t);
  assert.ok(await ready(speech));
  const first = listen(speech, 'x'.repeat(20));
  const second = listen(speech, 'y'.repeat(20));
  second.stop();
  await Promise.all([first.done, second.done]);
  assert.equal(first.total, spokenSamples('x'.repeat(20)));
  assert.equal(second.total, 0);
});

test('requests wait their turn', async (t) => {
  const { speech } = speechFor(t);
  assert.ok(await ready(speech));
  const order = [];
  const a = listen(speech, 'x'.repeat(10));
  a.done.then(() => order.push('spoken'));
  const b = speech.transcribe(tone(1, 16000), 16000).then((text) => { order.push('first'); return text; });
  const c = speech.transcribe(tone(2, 16000), 16000).then((text) => { order.push('second'); return text; });
  assert.match(await b, /^heard 1\.0 s/);
  assert.match(await c, /^heard 2\.0 s/);
  await a.done;
  assert.deepEqual(order, ['spoken', 'first', 'second']);
});

test('a crash fails what was waiting and the engine comes back', async (t) => {
  const { speech, states } = speechFor(t);
  assert.ok(await ready(speech));
  const crashing = listen(speech, 'now CRASH please');
  const behind = speech.transcribe(tone(1, 16000), 16000);
  await assert.rejects(crashing.done, /stopped/i);
  await assert.rejects(behind, /stopped/i);
  assert.ok(states.some((s) => !s.hear && /stopped/i.test(s.problem)), 'the stop was told');
  assert.ok(await ready(speech), 'the engine is back');
  assert.match(await speech.transcribe(tone(1, 16000), 16000), /^heard 1\.0 s/);
});

test('a request that never answers is cut off, and the engine is started again', async (t) => {
  const { speech } = speechFor(t, { settings: { hearHangs: true }, limits: { hearMs: 300, restartMs: 50 } });
  assert.ok(await ready(speech));
  const started = Date.now();
  await assert.rejects(speech.transcribe(tone(1, 16000), 16000), /too long/i);
  assert.ok(Date.now() - started < 2000);
  assert.ok(await until(() => !speech.state().hear), 'the stuck engine is taken down');
  assert.ok(await ready(speech), 'and a new one comes up');
});

test('a spoken text that never ends is cut off', async (t) => {
  const { speech } = speechFor(t, { limits: { speakMs: 300, restartMs: 50 } });
  assert.ok(await ready(speech));
  await assert.rejects(listen(speech, 'HANG').done, /too long/i);
  assert.ok(await ready(speech));
});

test('an engine that keeps stopping is left off', async (t) => {
  const { speech } = speechFor(t, { limits: { restartMs: 10 } });
  for (let i = 0; i < 5; i++) {
    assert.ok(await ready(speech), 'ready before crash ' + (i + 1));
    await assert.rejects(listen(speech, 'CRASH').done);
    await until(() => !speech.state().speak);
  }
  await sleep(300);
  assert.deepEqual({ hear: speech.state().hear, speak: speech.state().speak }, { hear: false, speak: false });
  assert.match(speech.state().problem, /keeps stopping/i);
  await assert.rejects(speech.transcribe(tone(1, 16000), 16000), /keeps stopping/i);
});

test('engine none: nothing runs', async (t) => {
  const lines = [];
  const speech = createSpeech({ engine: 'none', reason: 'Voice is not set up here.', log: (l) => lines.push(l) });
  t.after(() => speech.close());
  assert.deepEqual(speech.state(), { hear: false, speak: false, problem: 'Voice is not set up here.' });
  await assert.rejects(speech.transcribe(tone(1, 16000), 16000), /not set up here/);
  await assert.rejects(speech.speak('hello', () => {}).done, /not set up here/);
  await sleep(100);
  assert.deepEqual(speech.state(), { hear: false, speak: false, problem: 'Voice is not set up here.' });
});

test('an engine that cannot load says why, and is not started over and over', async (t) => {
  const { speech, states } = speechFor(t, { settings: { loadFails: true } });
  assert.ok(await until(() => /told not to load/.test(speech.state().problem)), speech.state().problem);
  assert.deepEqual({ hear: speech.state().hear, speak: speech.state().speak }, { hear: false, speak: false });
  const told = states.length;
  await sleep(400);
  assert.equal(states.length, told, 'no further starts');
  await assert.rejects(speech.transcribe(tone(1, 16000), 16000), /told not to load/);
});

test('an engine module that does not exist says so', async (t) => {
  const { speech } = speechFor(t, { engine: path.join(here, 'fixtures', 'no-such-engine.js') });
  assert.ok(await until(() => /no-such-engine/.test(speech.state().problem)), speech.state().problem);
});

test('an engine that only hears', async (t) => {
  const { speech } = speechFor(t, { settings: { only: 'hear' } });
  assert.ok(await ready(speech));
  assert.deepEqual(speech.state(), { hear: true, speak: false, problem: '' });
  await assert.rejects(speech.speak('hello', () => {}).done, /cannot speak/i);
  assert.match(await speech.transcribe(tone(1, 16000), 16000), /^heard/);
});

test('a listener that throws does not stop the bridge or the text', async (t) => {
  const { speech } = speechFor(t);
  assert.ok(await ready(speech));
  let calls = 0;
  await speech.speak('x'.repeat(10), () => { calls++; throw new Error('listener broke'); }).done;
  assert.ok(calls >= 2);
});

test('what the engine prints reaches the log', async (t) => {
  const { speech, lines } = speechFor(t, { settings: { announce: true } });
  assert.ok(await ready(speech));
  assert.ok(await until(() => lines.some((l) => /fake engine pid \d+/.test(l))), lines.join('|'));
});

test('the engine\'s process runs in the environment it is given', async (t) => {
  const { speech, lines } = speechFor(t, { settings: { tellEnv: 'VOICE_TEST_PLACE' }, env: { ...process.env, VOICE_TEST_PLACE: 'over here' } });
  assert.ok(await ready(speech));
  assert.ok(await until(() => lines.some((l) => l.includes('fake engine env VOICE_TEST_PLACE=over here'))), lines.join('|'));
});

test('close ends the process and fails what was waiting', async (t) => {
  const { speech, lines } = speechFor(t, { settings: { announce: true } });
  assert.ok(await ready(speech));
  await until(() => lines.some((l) => /fake engine pid/.test(l)));
  const pid = Number(lines.join('\n').match(/fake engine pid (\d+)/)[1]);
  const waiting = listen(speech, 'x'.repeat(60));
  const failed = assert.rejects(waiting.done, /closed/i);
  await speech.close();
  await failed;
  assert.throws(() => process.kill(pid, 0), 'the process is gone');
  await assert.rejects(speech.transcribe(tone(1, 16000), 16000), /closed/i);
});

test('the engine\'s process ends with the bridge', async () => {
  // A bridge that goes away without closing anything: its engine must not stay behind with the models in memory.
  const script = `
    import { createSpeech } from ${JSON.stringify(pathToFileURL(path.join(here, '..', 'speech', 'index.js')).href)};
    const speech = createSpeech({ engine: ${JSON.stringify(FAKE)}, settings: { announce: true, keepsBusy: true }, log: (line) => console.log(line),
      onState: (s) => { if (s.hear) setTimeout(() => process.exit(0), 100); } });
  `;
  const parent = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  parent.stdout.on('data', (d) => { out += d; });
  await new Promise((r) => parent.on('exit', r));
  const found = out.match(/fake engine pid (\d+)/);
  assert.ok(found, 'the engine said its process id: ' + out);
  const pid = Number(found[1]);
  const gone = await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, 3000);
  if (!gone) process.kill(pid);
  assert.ok(gone, 'the engine\'s process ended by itself');
});
