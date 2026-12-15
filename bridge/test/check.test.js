import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HEADSET_RATE, LONG_TEXT, SENTENCE, atRate, check, wordsBack } from '../speech/check.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(here, 'fixtures', 'fake-engine.js');

/**
 * A stand-in for createSpeech's answer, with a clock of its own: making a piece of sound takes `pieceMs` on it, and
 * hearing `hearMs`. The check measures with that clock, so the times it prints and judges are the same in every run.
 *
 * heard: what it hears in the sentence. heard48: what it hears in it at 48000 Hz (the same, unless set).
 * heardLong: what it hears in a sound of more than 25 s. pieces: how many pieces the sentence makes (a tenth of a
 * second each). longSeconds: how many pieces the long text makes (a second each).
 * ignoresStop: after a stop the engine goes on making the whole text (nothing of it is handed on, as the real
 * service does). leaks: sound is handed on after a stop. stopLagMs: how long an engine that does stop takes for it.
 * muteAfterStop: once a voice was stopped, the sentence makes no sound any more.
 * heardAs: { voiceId: what the ears hear of the sentence when that voice spoke it }. muteVoices: ids of voices that make no sound.
 */
function speechLike({
  state = { hear: true, speak: true, problem: '' }, heard = 'the quick brown fox jumps over the lazy dog', heard48, heardLong = LONG_TEXT,
  pieces = 3, longSeconds = 30, pieceMs = 100, hearMs = 0, failSpeak = null, fail48 = null, failLong = null,
  ignoresStop = false, leaks = false, stopLagMs = 0, muteAfterStop = false, heardAs = {}, muteVoices = [],
} = {}) {
  const calls = { spoke: [], voices: [], transcribed: [], stops: 0, closed: 0 };
  let lastVoice = '';
  const clock = { now: 5000 };
  const turn = () => new Promise((done) => setImmediate(done));
  let now = state;
  let wasStopped = false;
  return {
    calls, clock,
    set(next) { now = next; },
    state: () => ({ ...now }),
    speak(text, onAudio, { voice = '' } = {}) {
      calls.spoke.push(text);
      calls.voices.push(voice);
      lastVoice = voice;
      if (failSpeak) return { done: Promise.reject(new Error(failSpeak)), stop() {} };
      const long = text === LONG_TEXT;
      if (long && failLong) return { done: Promise.reject(new Error(failLong)), stop() {} };
      const count = long ? longSeconds : (muteAfterStop && wasStopped) || muteVoices.includes(voice) ? 0 : pieces;
      let stopped = false;
      const done = (async () => {
        for (let i = 0; i < count; i++) {
          await turn(); // like the real service: sound comes later, piece after piece
          if (stopped && !ignoresStop) { clock.now += stopLagMs; return; }
          clock.now += pieceMs;
          if (!stopped || leaks) onAudio(new Int16Array(long ? 22050 : 2205).fill(i + 1), 22050);
        }
      })();
      return { done, stop() { calls.stops++; stopped = true; wasStopped = true; } };
    },
    async transcribe(pcm, rate) {
      calls.transcribed.push([pcm, rate]);
      clock.now += hearMs;
      if (rate === HEADSET_RATE && fail48) throw new Error(fail48);
      if (pcm.length / rate > 25) return heardLong;
      if (Object.hasOwn(heardAs, lastVoice) && rate !== HEADSET_RATE) return heardAs[lastVoice];
      return rate === HEADSET_RATE && heard48 !== undefined ? heard48 : heard;
    },
    async close() { calls.closed++; },
  };
}
const run = async (speech, options = {}) => {
  const printed = [];
  const code = await check({ speech, print: (l) => printed.push(l), waitMs: 300, clock: () => speech.clock.now, ...options });
  return { code, printed, text: printed.join('\n') };
};
/** The first `share` of the long text's words. */
const partOfLong = (share) => { const all = LONG_TEXT.split(' '); return all.slice(0, Math.ceil(all.length * share)).join(' '); };
const longWords = LONG_TEXT.toLowerCase().match(/[a-z0-9']+/g).length;

test('counts the words that came back, whatever their case and points', () => {
  assert.equal(SENTENCE, 'The quick brown fox jumps over the lazy dog.');
  assert.equal(wordsBack(SENTENCE, ' the QUICK brown fox, jumps over the lazy dog! '), 9);
  assert.equal(wordsBack(SENTENCE, 'the the the the'), 2, 'a word counts as often as the sentence has it');
  assert.equal(wordsBack(SENTENCE, 'a quick brown box jumped over a lazy dog'), 5);
  assert.equal(wordsBack(SENTENCE, ''), 0);
});

test('a voice that is heard again passes: both texts and both times are printed', async () => {
  const speech = speechLike({ heard: ' The quick brown fox jumps over the lazy dog.', hearMs: 800 });
  const { code, printed, text } = await run(speech);
  assert.equal(code, 0, text);
  assert.equal(speech.calls.spoke[0], SENTENCE);
  const [pcm, rate] = speech.calls.transcribed[0];
  assert.equal(rate, 22050);
  assert.equal(pcm.length, 3 * 2205, 'all pieces, joined');
  assert.deepEqual([pcm[0], pcm[2205], pcm[4410]], [1, 2, 3], 'in order');
  assert.equal(printed[0], 'Spoke: "The quick brown fox jumps over the lazy dog." (0.3 s of sound, made in 0.3 s)');
  assert.equal(printed[1], 'Heard: "The quick brown fox jumps over the lazy dog." (in 0.8 s)');
  assert.equal(printed.at(-1), 'Voice works on this computer: 9 of 9 words came back.');
  assert.equal(speech.calls.closed, 1);
});

// ---------- what the room asks of the engine besides ----------
// The check is the only run of the real engine before the headset. So it also tries what the headset will do:
// sound at 48000 samples a second, a message of more than 25 s, and a voice that is stopped in the middle.

test('a good check tries every step once, in order, and prints a line for each', async () => {
  const speech = speechLike({ hearMs: 800 });
  const { code, printed } = await run(speech);
  assert.equal(code, 0, printed.join('\n'));
  assert.deepEqual(speech.calls.spoke, [SENTENCE, LONG_TEXT, LONG_TEXT, SENTENCE], 'the sentence, the long text, the long text that is stopped, the sentence again');
  assert.deepEqual(speech.calls.transcribed.map(([pcm, rate]) => [pcm.length, rate]), [[6615, 22050], [14400, 48000], [30 * 22050, 22050]]);
  assert.equal(speech.calls.stops, 1);
  assert.deepEqual(printed, [
    'Spoke: "The quick brown fox jumps over the lazy dog." (0.3 s of sound, made in 0.3 s)',
    'Heard: "the quick brown fox jumps over the lazy dog" (in 0.8 s)',
    'Heard at 48000 Hz, the headset\'s rate: "the quick brown fox jumps over the lazy dog" (in 0.8 s)',
    'Spoke a long text: 30.0 s of sound in 30 pieces, made in 3.0 s',
    `Heard the long text: ${longWords} of ${longWords} words came back (in 0.8 s)`,
    'Stopped a long text after its first piece: the engine let go 0.0 s later',
    'Spoke again after the stop: 0.3 s of sound',
    'Voice works on this computer: 9 of 9 words came back.',
  ]);
});

const AMY_AND_RYAN = [{ id: 'amy', name: 'Amy' }, { id: 'ryan', name: 'Ryan' }];

test('the check lets every other installed voice say the sentence, and hears it again', async () => {
  const speech = speechLike({ hearMs: 800 });
  const { code, printed, text } = await run(speech, { voices: AMY_AND_RYAN });
  assert.equal(code, 0, text);
  assert.deepEqual(speech.calls.voices.filter((voice) => voice), ['ryan'], 'Amy\'s turn is the first step, with the default voice');
  assert.deepEqual(speech.calls.spoke, [SENTENCE, LONG_TEXT, LONG_TEXT, SENTENCE, SENTENCE]);
  assert.equal(printed.filter((line) => line.startsWith('Spoke as Ryan:')).length, 1);
  assert.equal(printed.filter((line) => line.startsWith('Heard Ryan:')).length, 1);
  assert.equal(printed.filter((line) => /Amy/.test(line)).length, 0);
  const after = printed.findIndex((line) => line.startsWith('Spoke again after the stop:'));
  assert.equal(printed[after + 1], 'Spoke as Ryan: 0.3 s of sound, made in 0.3 s');
  assert.equal(printed[after + 2], 'Heard Ryan: 9 of 9 words came back (in 0.8 s)');
  assert.equal(printed.at(-1), 'Voice works on this computer: 9 of 9 words came back.');
});

test('a voice that is not understood fails the check, and says which voice', async () => {
  const speech = speechLike({ heardAs: { ryan: 'the quick brown fox jumps' } });
  const { code, printed, text } = await run(speech, { voices: AMY_AND_RYAN });
  assert.equal(code, 1, text);
  assert.ok(printed.includes('Problem: The voice Ryan was not understood: only 5 of 9 words came back.'), text);
  assert.equal(printed.at(-1), 'The voice check failed.');
});

test('a voice that makes no sound fails the check, and says which voice', async () => {
  const { code, printed, text } = await run(speechLike({ muteVoices: ['ryan'] }), { voices: AMY_AND_RYAN });
  assert.equal(code, 1, text);
  assert.ok(printed.includes('Problem: The voice Ryan made no sound.'), text);
});

test('no extra voices, no extra steps', async () => {
  const speech = speechLike();
  const { code, text } = await run(speech);
  assert.equal(code, 0, text);
  assert.doesNotMatch(text, /Spoke as/);
  assert.deepEqual(speech.calls.voices.filter((voice) => voice), []);
});

test('the same sound at another rate lasts as long and keeps its shape', () => {
  assert.deepEqual([...atRate(Int16Array.from([0, 100, 200, 300]), 4, 8)], [0, 50, 100, 150, 200, 250, 300, 300]);
  assert.deepEqual([...atRate(Int16Array.from([0, 100, 200, 300]), 4, 2)], [0, 200]);
  assert.deepEqual([...atRate(Int16Array.from([5, -7, 9]), 22050, 22050)], [5, -7, 9]);
  assert.equal(atRate(new Int16Array(22050), 22050, 48000).length, 48000, 'a second stays a second');
  assert.ok(atRate(Int16Array.from([1, 2, 3]), 3, 7) instanceof Int16Array);
  assert.equal(atRate(new Int16Array(0), 22050, 48000).length, 0);
  assert.deepEqual([...atRate(Int16Array.from([32767, -32768]), 2, 4)], [32767, 0, -32768, -32768], 'the loudest samples fit');
});

test('the sentence is heard a second time at the headset\'s rate, 48000 samples a second', async () => {
  assert.equal(HEADSET_RATE, 48000);
  const speech = speechLike();
  await run(speech);
  const [first, second] = speech.calls.transcribed;
  assert.equal(second[1], 48000);
  assert.equal(second[0].length, Math.round(first[0].length * 48000 / 22050));
  // The stand-in's three pieces carry 1, 2 and 3: the same sound, stretched over more samples.
  assert.deepEqual([second[0][2400], second[0][7200], second[0][12000]], [1, 2, 3]);
});

test('words that do not come back at 48000 Hz fail the check, and the other steps are still tried', async () => {
  const speech = speechLike({ heard48: 'a click and a brown noise' });
  const { code, printed, text } = await run(speech);
  assert.equal(code, 1);
  assert.match(text, /Heard at 48000 Hz, the headset's rate: "a click and a brown noise"/);
  assert.ok(printed.includes('Problem: At 48000 Hz only 1 of 9 words came back.'), text);
  assert.match(text, /Spoke a long text/);
  assert.match(text, /Stopped a long text/);
  assert.equal(printed.at(-1), 'The voice check failed.');
  assert.doesNotMatch(text, /Voice works/);
  assert.equal(speech.calls.closed, 1);
});

test('six of the nine words are enough at 48000 Hz too, five are not', async () => {
  assert.equal((await run(speechLike({ heard48: 'the quick brown fox jumps over' }))).code, 0);
  const { code, text } = await run(speechLike({ heard48: 'the quick brown fox jumps' }));
  assert.equal(code, 1);
  assert.match(text, /At 48000 Hz only 5 of 9 words came back\./);
});

test('a step that fails outright is told with its reason, and the steps after it are still tried', async () => {
  const speech = speechLike({ fail48: 'The speech engine took too long.' });
  const { code, printed, text } = await run(speech);
  assert.equal(code, 1);
  assert.ok(printed.includes('Problem: Hearing at the headset\'s rate failed: The speech engine took too long.'), text);
  assert.match(text, /Heard the long text/);
  assert.match(text, /Stopped a long text/);
  assert.equal(printed.at(-1), 'The voice check failed.');
});

test('the long text is plain words, and long enough for more than 25 s of speech', () => {
  assert.match(LONG_TEXT, /^[A-Za-z ,.]+$/, 'nothing a voice or an ear could stumble over: no digits, no quotes, no line breaks');
  assert.ok(longWords >= 110 && longWords <= 140, String(longWords));
  assert.ok(LONG_TEXT.split('. ').length >= 10, 'sentences: the voice hands over one piece for each');
  assert.doesNotMatch(LONG_TEXT, /  /);
});

test('the long text has to make more than 25 s of sound: less would not try a long message', async () => {
  const speech = speechLike({ longSeconds: 25 });
  const { code, printed, text } = await run(speech);
  assert.equal(code, 1);
  assert.ok(printed.includes('Problem: The long text made only 25.0 s of sound. It takes more than 25 s to try a long message.'), text);
  assert.equal(speech.calls.transcribed.length, 2, 'the short sound is not handed to the ears as if it were long');
  assert.equal((await run(speechLike({ longSeconds: 26 }))).code, 0);
});

test('two thirds of the long text\'s words are enough, fewer are not', async () => {
  const enough = await run(speechLike({ heardLong: partOfLong(2 / 3) }));
  assert.equal(enough.code, 0, enough.text);
  const speech = speechLike({ heardLong: partOfLong(0.6) });
  const { code, printed, text } = await run(speech);
  assert.equal(code, 1);
  const came = partOfLong(0.6).split(' ').length;
  assert.ok(printed.includes(`Heard the long text: ${came} of ${longWords} words came back (in 0.0 s)`), text);
  assert.ok(printed.includes(`Problem: Of the long text only ${came} of ${longWords} words came back. A message of more than 25 s is not heard to its end.`), text);
  assert.ok(printed.includes('It heard: "' + partOfLong(0.6) + '"'), 'what it heard instead is shown: it is the check\'s own text');
});

test('a long text that cannot be spoken is told, and stopping is still tried', async () => {
  const speech = speechLike({ failLong: 'The speech engine stopped. It is starting again.' });
  const { code, printed, text } = await run(speech);
  assert.equal(code, 1);
  assert.ok(printed.includes('Problem: The long text failed: The speech engine stopped. It is starting again.'), text);
  assert.ok(printed.includes('Problem: Stopping the voice failed: The speech engine stopped. It is starting again.'), text);
});

test('the voice is stopped at its first piece of sound, and nothing more of it comes', async () => {
  const speech = speechLike({ stopLagMs: 300 });
  const { code, printed, text } = await run(speech);
  assert.equal(code, 0, text);
  assert.equal(speech.calls.stops, 1);
  assert.ok(printed.includes('Stopped a long text after its first piece: the engine let go 0.3 s later'), text);
});

test('an engine that goes on making the whole text after a stop fails the check', async () => {
  const speech = speechLike({ ignoresStop: true });
  const { code, printed, text } = await run(speech);
  assert.equal(code, 1);
  assert.ok(printed.includes('Stopped a long text after its first piece: the engine let go 2.9 s later'), text);
  assert.ok(printed.includes('Problem: The engine went on for 2.9 s after the stop, and the whole text takes it 3.0 s. It does not stop in the middle of a text.'), text);
});

test('letting go may take half as long as the whole text, and no longer', async () => {
  assert.equal((await run(speechLike({ stopLagMs: 1500 }))).code, 0, 'the whole text takes 3.0 s');
  const { code, text } = await run(speechLike({ stopLagMs: 1501 }));
  assert.equal(code, 1);
  assert.match(text, /It does not stop in the middle of a text\./);
});

test('an engine that lets go within a second passes, however fast it makes the whole text', async () => {
  // A whole text in 0.3 s: half of that is no measure any more.
  assert.equal((await run(speechLike({ pieceMs: 10, stopLagMs: 1000 }))).code, 0);
  assert.equal((await run(speechLike({ pieceMs: 10, stopLagMs: 1001 }))).code, 1);
});

test('sound that comes after the stop fails the check', async () => {
  const speech = speechLike({ ignoresStop: true, leaks: true, pieceMs: 1 });
  const { code, printed, text } = await run(speech);
  assert.equal(code, 1);
  assert.ok(printed.includes('Problem: 29 pieces of sound came after the voice was stopped.'), text);
});

test('after a stop the voice has to speak again', async () => {
  const speech = speechLike({ muteAfterStop: true });
  const { code, printed, text } = await run(speech);
  assert.equal(code, 1);
  assert.ok(printed.includes('Problem: After a stop the voice made no sound.'), text);
  assert.doesNotMatch(text, /Spoke again after the stop/);
});

test('a long text that makes no sound at all cannot be stopped, and that is told', async () => {
  const speech = speechLike({ longSeconds: 0 });
  const { code, printed, text } = await run(speech);
  assert.equal(code, 1);
  assert.ok(printed.includes('Problem: The long text made no sound, so stopping it could not be tried.'), text);
  assert.equal(speech.calls.stops, 0);
});

test('six of the nine words are enough, five are not', async () => {
  assert.equal((await run(speechLike({ heard: 'the quick brown fox jumps over' }))).code, 0);
  const { code, text } = await run(speechLike({ heard: 'the quick brown fox jumps' }));
  assert.equal(code, 1);
  assert.match(text, /5 of 9 words/);
});

test('too few words fail the check', async () => {
  const { code, text } = await run(speechLike({ heard: 'heard 2.9 s at 22050 Hz, level 0.35' }));
  assert.equal(code, 1);
  assert.match(text, /0 of 9 words/);
  assert.doesNotMatch(text, /Voice works/);
});

test('an engine that is not set up fails with its reason', async () => {
  const speech = speechLike({ state: { hear: false, speak: false, problem: 'Voice is not set up on this computer.' } });
  const { code, text } = await run(speech);
  assert.equal(code, 1);
  assert.match(text, /Voice is not set up on this computer\./);
  assert.deepEqual(speech.calls.spoke, []);
  assert.equal(speech.calls.closed, 1);
});

test('it waits for an engine that is still loading', async () => {
  const speech = speechLike({ state: { hear: false, speak: false, problem: 'The speech engine is starting. Try again in a moment.' } });
  setTimeout(() => speech.set({ hear: true, speak: true, problem: '' }), 100);
  assert.equal((await run(speech, { waitMs: 2000 })).code, 0);
});

test('an engine that cannot do both fails', async () => {
  const { code, text } = await run(speechLike({ state: { hear: true, speak: false, problem: '' } }));
  assert.equal(code, 1);
  assert.match(text, /cannot speak/i);
});

test('a failure while speaking is told and the engine is closed', async () => {
  const speech = speechLike({ failSpeak: 'The speech engine stopped.' });
  const { code, text } = await run(speech);
  assert.equal(code, 1);
  assert.match(text, /The speech engine stopped\./);
  assert.equal(speech.calls.closed, 1);
});

test('a voice that makes no sound fails', async () => {
  const { code, text } = await run(speechLike({ pieces: 0 }));
  assert.equal(code, 1);
  assert.match(text, /no sound/i);
});

test('a failure while hearing is told', async () => {
  const speech = speechLike();
  speech.transcribe = async () => { throw new Error('The speech engine took too long.'); };
  const { code, text } = await run(speech);
  assert.equal(code, 1);
  assert.match(text, /The speech engine took too long\./);
  assert.equal(speech.calls.closed, 1);
});

test('an engine that never gets ready fails when the wait is over', async () => {
  const speech = speechLike({ state: { hear: false, speak: false, problem: 'The speech engine is starting. Try again in a moment.' } });
  const began = Date.now();
  const { code, text } = await run(speech, { waitMs: 150 });
  assert.equal(code, 1);
  assert.match(text, /did not get ready/i);
  assert.ok(Date.now() - began < 2000, 'it gave up when the wait was over, not later');
  assert.deepEqual(speech.calls.spoke, []);
  assert.equal(speech.calls.closed, 1);
});

// ---- the command: node voice-check.js, as `npm run voice-check` starts it ----
/** Runs voice-check.js with a config file of its own. Answers { code, out }. */
async function command(t, configText) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-check-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const config = path.join(dir, 'config.json');
  if (configText !== null) fs.writeFileSync(config, configText);
  const child = spawn(process.execPath, [path.join(here, '..', 'voice-check.js')], { env: { ...process.env, BRIDGE_CONFIG: config }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const code = await new Promise((done) => child.on('close', done));
  return { code, out };
}

test('the command passes with an engine that hears its own voice', async (t) => {
  // hearsItself: the stand-in hears the text it spoke last. longest: it may speak for a minute, not only 3 s.
  const { code, out } = await command(t, JSON.stringify({ speech: { engine: FAKE, settings: { hearsItself: true, longest: 60, pieceMs: 0 } } }));
  assert.match(out, /Spoke: "The quick brown fox jumps over the lazy dog\."/);
  assert.match(out, /2\.2 s of sound/, 'the stand-in speaks 0.05 s for each of the 44 characters');
  assert.match(out, /Heard: "The quick brown fox jumps over the lazy dog\."/);
  assert.match(out, /Heard at 48000 Hz, the headset's rate: "The quick brown fox jumps over the lazy dog\."/);
  assert.match(out, /Spoke a long text: (2[6-9]|[3-5]\d)\.\d s of sound in \d+ pieces/);
  assert.match(out, new RegExp(`Heard the long text: ${longWords} of ${longWords} words came back`));
  assert.match(out, /Stopped a long text after its first piece: the engine let go \d\.\d s later/);
  assert.match(out, /Spoke again after the stop: 2\.2 s of sound/);
  assert.match(out, /Voice works on this computer: 9 of 9 words came back\./);
  assert.doesNotMatch(out, /Problem:/);
  assert.equal(code, 0, out);
});

test('the command fails when only the long message is not heard, and says which step it was', async (t) => {
  // This stand-in hears the sentence whatever the sound: right for the short steps, wrong for the long text.
  const { code, out } = await command(t, JSON.stringify({ speech: { engine: FAKE, settings: { hears: 'The quick brown fox jumps over the lazy dog.', longest: 60, pieceMs: 0 } } }));
  assert.match(out, /Heard at 48000 Hz, the headset's rate: "The quick brown fox jumps over the lazy dog\."/);
  assert.match(out, /Problem: Of the long text only \d+ of \d+ words came back\./);
  assert.match(out, /Stopped a long text after its first piece/);
  assert.match(out, /The voice check failed\.\s*$/);
  assert.doesNotMatch(out, /Voice works/);
  assert.equal(code, 1, out);
});

test('the command fails with an engine that hears something else', async (t) => {
  const { code, out } = await command(t, JSON.stringify({ speech: { engine: FAKE } }));
  assert.match(out, /Heard: "heard 2\.2 s at 22050 Hz, level 0\.35"/);
  assert.match(out, /0 of 9 words/);
  assert.equal(code, 1, out);
});

test('the command says when voice is switched off', async (t) => {
  const { code, out } = await command(t, JSON.stringify({ speech: { engine: 'none' } }));
  assert.match(out, /switched off/i);
  assert.equal(code, 1, out);
});

test('the command tells what the engine prints', async (t) => {
  const { out } = await command(t, JSON.stringify({ speech: { engine: FAKE, settings: { announce: true } } }));
  assert.match(out, /fake engine pid \d+/);
});

test('a config file that is broken is said plainly, and nothing of it is shown', async (t) => {
  // Node quotes a short broken text whole in its error message: that message must not be passed on.
  const { code, out } = await command(t, '{ "lanKey": hush-hush.pem }');
  assert.equal(code, 1, out);
  assert.match(out, /config/i);
  assert.doesNotMatch(out, /hush|lanKey/);
});
