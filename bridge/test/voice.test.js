// One room's talking and speaking (bridge/voice.js). The rules are tried with a stand-in speech service that the test
// moves by hand; the two tests about two rooms use the real service with the stand-in engine, because what they
// check (one room must not cut another's voice) happens in the engine's queue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EARLY_SECONDS, MAX_FRAMES, MAX_HEARING, MAX_SPOKEN_CHARS, MAX_TALK_SECONDS, MIN_TALK_SECONDS, QUIET, SAMPLE_AGENT, addFrame, createVoiceSession, sampleText, spokenPart } from '../voice.js';
import { TAIL_SECONDS } from '../speech/pieces.js';
import { createSpeech } from '../speech/index.js';
import { frame, levelOf, loudest, readFrame } from '../speech/pcm.js';
import { spokenSamples } from './fixtures/fake-engine.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(here, 'fixtures', 'fake-engine.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const turn = () => new Promise((r) => setImmediate(r)); // lets promises that are due run
async function until(what, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await what()) return true; await sleep(10); }
  return false;
}

/** A square wave: `seconds` long, `level` loud (0..1, which is also its root mean square). */
function sound(seconds, rate, level = 0.5) {
  const high = Math.round(level * 32767);
  return Int16Array.from({ length: Math.round(seconds * rate) }, (_, i) => (i % 2 ? high : -high));
}

/** A stand-in for createSpeech's answer. Each spoken text waits in calls.spoken for the test: onAudio, finish, fail. */
function speechLike({ state = { hear: true, speak: true, problem: '' }, hears = () => 'hello there', stopFinishes = true } = {}) {
  const calls = { transcribed: [], spoken: [] };
  return {
    calls,
    state: () => ({ ...state }),
    transcribe(pcm, rate) { calls.transcribed.push([pcm, rate]); return Promise.resolve().then(() => hears(pcm, rate)); },
    speak(text, onAudio, { voice } = {}) {
      const spoken = { text, onAudio, voice, stops: 0 };
      spoken.done = new Promise((resolve, reject) => { spoken.finish = resolve; spoken.fail = reject; });
      calls.spoken.push(spoken);
      return { done: spoken.done, stop() { spoken.stops++; if (stopFinishes) spoken.finish(); } };
    },
  };
}

/** A session that notes what it sends: `sent` the messages, `frames` the sound, `heard` what onHeard was given. */
function sessionFor(speech, extra = {}) {
  const got = { sent: [], frames: [], heard: [], logged: [] };
  got.session = createVoiceSession({ send: (m) => got.sent.push(m), sendBinary: (data) => got.frames.push(data), speech, onHeard: (text) => got.heard.push(text), log: (line) => got.logged.push(line), ...extra });
  /** What the session logged, without the line of numbers each talk leaves. */
  got.voiceLines = () => got.logged.filter((line) => !line.startsWith('talk:'));
  /** A whole talk: start, the sound in frames of a tenth of a second, end. */
  got.talk = (id, pcm, rate) => {
    got.session.message({ type: 'talk_start', id, rate });
    const step = Math.round(rate / 10);
    for (let from = 0; from < pcm.length; from += step) got.session.binary(frame(id, pcm.subarray(from, from + step)));
    got.session.message({ type: 'talk_end', id });
  };
  return got;
}
/** The samples of the frames sent for voice `id`, joined. */
function soundOf(frames, id) {
  const pieces = frames.map((data) => readFrame(data)).filter((f) => f && f.id === id).map((f) => f.pcm);
  const all = new Int16Array(pieces.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of pieces) { all.set(p, at); at += p.length; }
  return all;
}

/** The sound of every piece handed to the engine, joined in order. */
function joinedPieces(transcribed) {
  const all = new Int16Array(transcribed.reduce((n, [pcm]) => n + pcm.length, 0));
  let at = 0;
  for (const [pcm] of transcribed) { all.set(pcm, at); at += pcm.length; }
  return all;
}
/** Sends `pcm` as frames of a tenth of a second into the open talk `id`, up to (not including) sample `to`. */
function sendFrames(session, id, pcm, rate, from = 0, to = pcm.length) {
  const step = Math.round(rate / 10);
  for (let at = from; at < to; at += step) session.binary(frame(id, pcm.subarray(at, Math.min(at + step, to))));
}

test('the limits are the plan\'s', () => {
  assert.deepEqual([MAX_TALK_SECONDS, MIN_TALK_SECONDS, QUIET, MAX_SPOKEN_CHARS], [60, 0.25, 0.003, 1000]);
});

// ---- talking ----
test('a talk is transcribed, answered with what was heard, and handed to the bridge', async () => {
  const speech = speechLike();
  const { session, sent, heard } = sessionFor(speech);
  const pcm = sound(1, 16000);
  assert.equal(session.message({ type: 'talk_start', id: 7, rate: 16000 }), true);
  session.binary(frame(7, pcm.subarray(0, 8000)));
  session.binary(frame(7, pcm.subarray(8000)));
  assert.deepEqual(sent, [], 'nothing is answered before the talk has ended');
  assert.equal(session.message({ type: 'talk_end', id: 7 }), true);
  await turn();
  assert.equal(speech.calls.transcribed.length, 1);
  assert.deepEqual(speech.calls.transcribed[0], [pcm, 16000], 'the frames, joined in order, with the talk\'s rate');
  assert.deepEqual(sent, [{ type: 'heard', id: 7, text: 'hello there' }]);
  assert.deepEqual(heard, ['hello there']);
});

test('a frame belongs to the open talk or is dropped', async () => {
  const speech = speechLike();
  const { session, sent } = sessionFor(speech);
  const pcm = sound(0.5, 16000);
  session.binary(frame(1, sound(0.5, 16000, 0.9))); // before any talk
  session.message({ type: 'talk_start', id: 1, rate: 16000 });
  session.binary(frame(2, sound(0.5, 16000, 0.9))); // another talk's
  session.binary(frame(1, pcm));
  session.binary(Buffer.from([1, 0, 0, 0, 9]));     // no frame: half a sample
  session.binary('not sound at all');
  session.message({ type: 'talk_end', id: 1 });
  session.binary(frame(1, sound(0.5, 16000, 0.9))); // after the end
  await turn();
  assert.deepEqual(speech.calls.transcribed, [[pcm, 16000]]);
  assert.equal(sent.length, 1);
});

test('a new talk_start drops the talk before it', async () => {
  const speech = speechLike();
  const { session, sent } = sessionFor(speech);
  const second = sound(0.5, 16000, 0.3);
  session.message({ type: 'talk_start', id: 1, rate: 16000 });
  session.binary(frame(1, sound(0.5, 16000)));
  session.message({ type: 'talk_start', id: 2, rate: 16000 });
  session.binary(frame(1, sound(0.5, 16000)));
  session.binary(frame(2, second));
  session.message({ type: 'talk_end', id: 1 }); // that talk is gone: no answer
  await turn();
  assert.deepEqual(sent, []);
  session.message({ type: 'talk_end', id: 2 });
  await turn();
  assert.deepEqual(speech.calls.transcribed, [[second, 16000]]);
  assert.deepEqual(sent, [{ type: 'heard', id: 2, text: 'hello there' }]);
});

test('a talk_start that is refused still drops the talk before it', async () => {
  for (const refused of [{ id: 2, rate: 5 }, { id: -2, rate: 16000 }]) {
    const speech = speechLike();
    const { session, sent } = sessionFor(speech);
    session.message({ type: 'talk_start', id: 1, rate: 16000 });
    session.binary(frame(1, sound(1, 16000)));
    session.message({ type: 'talk_start', ...refused });
    sent.length = 0;
    session.binary(frame(1, sound(1, 16000)));
    session.message({ type: 'talk_end', id: 1 });
    await turn();
    assert.deepEqual(speech.calls.transcribed, [], JSON.stringify(refused));
    assert.deepEqual(sent, []);
  }
});

test('talk_cancel drops the talk without an answer', async () => {
  const speech = speechLike();
  const { session, sent } = sessionFor(speech);
  session.message({ type: 'talk_start', id: 1, rate: 16000 });
  session.binary(frame(1, sound(1, 16000)));
  assert.equal(session.message({ type: 'talk_cancel', id: 1 }), true);
  session.message({ type: 'talk_end', id: 1 });
  await turn();
  assert.deepEqual(speech.calls.transcribed, []);
  assert.deepEqual(sent, []);
});

test('a talk_cancel for another talk leaves the open one alone', async () => {
  const speech = speechLike();
  const { session, sent } = sessionFor(speech);
  session.message({ type: 'talk_start', id: 2, rate: 16000 });
  session.binary(frame(2, sound(1, 16000)));
  session.message({ type: 'talk_cancel', id: 1 });
  session.message({ type: 'talk_end', id: 2 });
  await turn();
  assert.equal(sent.length, 1);
});

test('a rate outside 8000..96000 is answered with heard and a problem', async () => {
  for (const rate of [7999, 96001, 0, -16000, NaN, Infinity, '16000', null, undefined]) {
    const speech = speechLike();
    const { session, sent } = sessionFor(speech);
    session.message({ type: 'talk_start', id: 3, rate });
    assert.equal(sent.length, 1, String(rate));
    assert.deepEqual({ ...sent[0], problem: '' }, { type: 'heard', id: 3, text: '', problem: '' });
    assert.match(sent[0].problem, /rate/);
    session.binary(frame(3, sound(1, 16000)));
    session.message({ type: 'talk_end', id: 3 });
    await turn();
    assert.equal(sent.length, 1, 'answered once');
    assert.deepEqual(speech.calls.transcribed, []);
  }
});

test('the rates at the edges are taken', async () => {
  for (const rate of [8000, 96000, 44100, 48000]) {
    const speech = speechLike();
    const got = sessionFor(speech);
    got.talk(1, sound(0.5, rate), rate);
    await turn();
    assert.equal(speech.calls.transcribed.length, 1, String(rate));
    assert.equal(speech.calls.transcribed[0][1], rate);
  }
});

test('a rate with a fraction is rounded: the engine counts in whole samples a second', async () => {
  const speech = speechLike();
  const got = sessionFor(speech);
  got.talk(1, sound(0.5, 44100), 44100.4);
  await turn();
  assert.equal(speech.calls.transcribed[0][1], 44100);
});

test('an id that is no whole number from 0 to 4294967295 opens no talk', async () => {
  for (const id of [-1, 1.5, '1', 2 ** 32, null, undefined, NaN]) {
    const speech = speechLike();
    const { session, sent } = sessionFor(speech);
    assert.equal(session.message({ type: 'talk_start', id, rate: 16000 }), true);
    session.binary(frame(1, sound(1, 16000)));
    session.message({ type: 'talk_end', id });
    await turn();
    assert.deepEqual(sent, [], String(id));
    assert.deepEqual(speech.calls.transcribed, []);
  }
});

test('sound past 60 s is dropped and the talk still ends normally', async () => {
  const speech = speechLike();
  const { session, sent } = sessionFor(speech);
  session.message({ type: 'talk_start', id: 1, rate: 8000 });
  const second = sound(1, 8000);
  for (let i = 0; i < 59; i++) session.binary(frame(1, second));
  const last = Int16Array.from({ length: 16000 }, (_, i) => (i < 8000 ? 1000 + (i % 7) : 22222)); // 59 s .. 61 s
  session.binary(frame(1, last));
  session.binary(frame(1, second));
  session.message({ type: 'talk_end', id: 1 });
  await turn();
  const pcm = joinedPieces(speech.calls.transcribed);
  assert.ok(speech.calls.transcribed.every(([, rate]) => rate === 8000));
  assert.equal(pcm.length, 60 * 8000, 'the pieces handed to the engine are the first 60 s');
  assert.deepEqual(pcm.subarray(59 * 8000), last.subarray(0, 8000), 'the first half of the frame that crossed the limit is kept');
  assert.deepEqual(sent, [{ type: 'heard', id: 1, text: Array(speech.calls.transcribed.length).fill('hello there').join(' ') }]);
});

test('quiet sound is not transcribed', async () => {
  const speech = speechLike();
  const got = sessionFor(speech);
  got.talk(1, sound(2, 16000, QUIET * 0.9), 16000);
  await turn();
  assert.deepEqual(speech.calls.transcribed, [], 'the engine is not asked: Whisper invents words for silence');
  assert.deepEqual(got.sent, [{ type: 'heard', id: 1, text: '' }]);
  assert.deepEqual(got.heard, []);
  got.talk(2, sound(2, 16000, QUIET * 1.5), 16000);
  await turn();
  assert.equal(speech.calls.transcribed.length, 1, 'a little louder and it is');
});

test('a talk under a quarter of a second is not transcribed', async () => {
  const speech = speechLike();
  const got = sessionFor(speech);
  got.talk(1, sound(0.24, 16000), 16000);
  await turn();
  assert.deepEqual(speech.calls.transcribed, []);
  assert.deepEqual(got.sent, [{ type: 'heard', id: 1, text: '' }]);
  got.talk(2, sound(0.25, 16000), 16000);
  await turn();
  assert.equal(speech.calls.transcribed.length, 1);
});

test('a talk with no sound at all is answered with nothing heard', async () => {
  const speech = speechLike();
  const { session, sent } = sessionFor(speech);
  session.message({ type: 'talk_start', id: 1, rate: 16000 });
  session.message({ type: 'talk_end', id: 1 });
  await turn();
  assert.deepEqual(sent, [{ type: 'heard', id: 1, text: '' }]);
  assert.deepEqual(speech.calls.transcribed, []);
});

test('bracketed noise words are dropped', async () => {
  for (const raw of [' [BLANK_AUDIO] ', '(silence)', '', '   ']) {
    const speech = speechLike({ hears: () => raw });
    const got = sessionFor(speech);
    got.talk(1, sound(1, 16000), 16000);
    await turn();
    assert.deepEqual(got.sent, [{ type: 'heard', id: 1, text: '' }], JSON.stringify(raw));
    assert.deepEqual(got.heard, [], 'nothing is handed to the bridge');
  }
});

test('what was heard is tidied before it goes out', async () => {
  const speech = speechLike({ hears: () => '  Hello   there. ' });
  const got = sessionFor(speech);
  got.talk(1, sound(1, 16000), 16000);
  await turn();
  assert.deepEqual(got.sent, [{ type: 'heard', id: 1, text: 'Hello there.' }]);
  assert.deepEqual(got.heard, ['Hello there.']);
});

test('an engine failure while hearing becomes heard with a problem', async () => {
  const speech = speechLike({ hears: () => { throw new Error('The speech engine stopped. It is starting again.'); } });
  const got = sessionFor(speech);
  got.talk(1, sound(1, 16000), 16000);
  await turn();
  assert.deepEqual(got.sent, [{ type: 'heard', id: 1, text: '', problem: 'The speech engine stopped. It is starting again.' }]);
  assert.deepEqual(got.heard, []);
});

test('two talks that end one after the other are both answered, in order', async () => {
  const speech = speechLike({ hears: (pcm) => `heard ${pcm.length}` });
  const got = sessionFor(speech);
  got.talk(1, sound(1, 16000), 16000);
  got.talk(2, sound(0.5, 16000), 16000);
  await turn();
  assert.deepEqual(got.sent, [{ type: 'heard', id: 1, text: 'heard 16000' }, { type: 'heard', id: 2, text: 'heard 8000' }]);
});

// ---- speaking ----
// ---- long talks are heard while the person still talks ----
const LONG_RATE = 8000;
const EARLY = EARLY_SECONDS + TAIL_SECONDS; // the sound not yet heard reaches this, and its first piece goes out

test('a piece goes to the engine once 17 s of a talk are not yet heard', () => {
  assert.deepEqual([EARLY_SECONDS, EARLY], [15, 17]);
});

test('a 40 s talk hands its first piece to the engine while the person still talks, cut where it is quiet', async () => {
  const speech = speechLike({ hears: (pcm) => `piece of ${(pcm.length / LONG_RATE).toFixed(1)} s` });
  const got = sessionFor(speech);
  const pcm = sound(40, LONG_RATE);
  pcm.fill(0, 12 * LONG_RATE, 12.3 * LONG_RATE); // a breath at 12 s
  got.session.message({ type: 'talk_start', id: 1, rate: LONG_RATE });
  sendFrames(got.session, 1, pcm, LONG_RATE, 0, (EARLY - 0.1) * LONG_RATE);
  assert.equal(speech.calls.transcribed.length, 0, 'not before 17 s');
  sendFrames(got.session, 1, pcm, LONG_RATE, (EARLY - 0.1) * LONG_RATE, EARLY * LONG_RATE);
  assert.equal(speech.calls.transcribed.length, 1, 'at 17 s the first piece goes out');
  const first = speech.calls.transcribed[0][0].length / LONG_RATE;
  assert.ok(first >= 12 && first <= 12.3, 'cut in the breath: ' + first);
  sendFrames(got.session, 1, pcm, LONG_RATE, EARLY * LONG_RATE);
  const beforeEnd = speech.calls.transcribed.length;
  assert.ok(beforeEnd >= 2, 'more pieces while the talk goes on: ' + beforeEnd);
  for (const [piece, rate] of speech.calls.transcribed) {
    assert.equal(rate, LONG_RATE);
    assert.ok(piece.length <= EARLY_SECONDS * LONG_RATE, 'no piece is longer than 15 s');
  }
  got.session.message({ type: 'talk_end', id: 1 });
  await turn();
  assert.equal(speech.calls.transcribed.length, beforeEnd + 1, 'at the end only the rest is left to hear');
  assert.deepEqual(joinedPieces(speech.calls.transcribed), pcm, 'the pieces together are the whole talk, in order');
  assert.equal(got.sent.length, 1, 'one answer for the whole talk');
  assert.deepEqual(got.heard, [got.sent[0].text]);
  assert.match(got.sent[0].text, /^piece of 12\.\d s piece of/);
});

test('the pieces\' texts are joined in order, whichever answers first', async () => {
  const answers = [];
  const speech = speechLike({ hears: () => new Promise((resolve) => answers.push(resolve)) });
  const got = sessionFor(speech);
  got.talk(1, sound(30, LONG_RATE), LONG_RATE);
  await turn();
  assert.equal(answers.length, 3, '30 s: two pieces while talking, and the rest');
  answers[2]('three.');
  answers[0](' One ');
  await turn();
  assert.deepEqual(got.sent, [], 'no answer while a piece is still being heard');
  answers[1]('two');
  await turn(); await turn();
  assert.deepEqual(got.sent, [{ type: 'heard', id: 1, text: 'One two three.' }]);
  assert.deepEqual(got.heard, ['One two three.']);
});

test('a quiet early piece is not handed to the engine', async () => {
  const speech = speechLike({ hears: () => 'words' });
  const got = sessionFor(speech);
  const pcm = sound(25, LONG_RATE);
  pcm.set(sound(20, LONG_RATE, QUIET * 0.5)); // 20 s of near silence, then 5 s of talk
  got.talk(1, pcm, LONG_RATE);
  await turn();
  assert.equal(speech.calls.transcribed.length, 1, 'only the part with talk in it');
  assert.deepEqual(got.sent, [{ type: 'heard', id: 1, text: 'words' }]);
});

test('a piece that only names a noise leaves no gap in the text', async () => {
  const texts = ['Hello', '[BLANK_AUDIO]', 'again'];
  const speech = speechLike({ hears: () => texts.shift() });
  const got = sessionFor(speech);
  got.talk(1, sound(30, LONG_RATE), LONG_RATE);
  await turn(); await turn();
  assert.deepEqual(got.sent, [{ type: 'heard', id: 1, text: 'Hello again' }]);
});

test('a talk cancelled while a piece of it is heard gets no answer', async () => {
  let answer;
  const speech = speechLike({ hears: () => new Promise((resolve) => { answer = resolve; }) });
  const got = sessionFor(speech);
  got.session.message({ type: 'talk_start', id: 1, rate: LONG_RATE });
  sendFrames(got.session, 1, sound(20, LONG_RATE), LONG_RATE);
  assert.equal(speech.calls.transcribed.length, 1);
  got.session.message({ type: 'talk_cancel', id: 1 });
  await turn(); // the stand-in engine takes the piece in a moment
  answer('too late');
  await turn(); await turn();
  assert.deepEqual(got.sent, []);
  assert.deepEqual(got.heard, []);
});

test('a new talk while a piece of the old one is heard: only the new one is answered', async () => {
  const answers = [];
  const speech = speechLike({ hears: (pcm) => new Promise((resolve) => answers.push(() => resolve('len ' + pcm.length))) });
  const got = sessionFor(speech);
  got.session.message({ type: 'talk_start', id: 1, rate: LONG_RATE });
  sendFrames(got.session, 1, sound(20, LONG_RATE), LONG_RATE);
  got.talk(2, sound(1, LONG_RATE), LONG_RATE); // the old talk never ended: the room started a new one
  await turn(); // the stand-in engine takes the pieces in a moment
  assert.equal(answers.length, 2);
  for (const answer of answers) answer();
  await turn(); await turn();
  assert.deepEqual(got.sent, [{ type: 'heard', id: 2, text: 'len 8000' }]);
});

test('a failing piece gives one answer with the problem, and no promise is left unhandled', async () => {
  const unhandled = [];
  const note = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', note);
  try {
    let calls = 0;
    const speech = speechLike({ hears: () => { calls++; if (calls === 1) throw new Error('The speech engine took too long.'); return 'fine'; } });
    const got = sessionFor(speech);
    got.talk(1, sound(30, LONG_RATE), LONG_RATE);
    await turn(); await turn();
    assert.deepEqual(got.sent, [{ type: 'heard', id: 1, text: '', problem: 'The speech engine took too long.' }]);
    assert.deepEqual(got.heard, [], 'half a message is not handed on');
    // The same failure in a talk that is cancelled: nobody waits for that piece any more.
    const lost = speechLike({ hears: () => { throw new Error('The speech engine stopped. It is starting again.'); } });
    const other = sessionFor(lost);
    other.session.message({ type: 'talk_start', id: 5, rate: LONG_RATE });
    sendFrames(other.session, 5, sound(20, LONG_RATE), LONG_RATE);
    other.session.message({ type: 'talk_cancel', id: 5 });
    await sleep(20);
    assert.deepEqual(other.sent, []);
    assert.deepEqual(unhandled, []);
  } finally { process.off('unhandledRejection', note); }
});

test('a speech service that throws at once while the person talks is a problem, not an exception', async () => {
  const speech = speechLike();
  speech.transcribe = () => { throw new Error('The speech engine is closed.'); };
  const got = sessionFor(speech);
  assert.doesNotThrow(() => got.talk(1, sound(30, LONG_RATE), LONG_RATE));
  await turn(); await turn();
  assert.deepEqual(got.sent, [{ type: 'heard', id: 1, text: '', problem: 'The speech engine is closed.' }]);
});

test('a room that leaves while its long talk is heard gets no answer', async () => {
  const answers = [];
  const speech = speechLike({ hears: () => new Promise((resolve) => answers.push(resolve)) });
  const got = sessionFor(speech);
  got.talk(1, sound(30, LONG_RATE), LONG_RATE);
  got.session.close();
  for (const answer of answers) answer('words');
  await turn(); await turn();
  assert.deepEqual(got.sent, []);
  assert.deepEqual(got.heard, []);
});

test('a text is spoken as voice_start, frames, voice_end', async () => {
  const speech = speechLike();
  const { session, sent, frames } = sessionFor(speech);
  session.say('bridge', 'Hello');
  assert.deepEqual(speech.calls.spoken.map((s) => s.text), ['Hello']);
  assert.deepEqual(sent, [], 'nothing goes out before there is sound: the rate comes with it');
  const first = sound(0.1, 22050), second = sound(0.2, 22050, 0.2);
  speech.calls.spoken[0].onAudio(first, 22050);
  assert.deepEqual(sent, [{ type: 'voice_start', id: 1, rate: 22050, agent: 'bridge' }]);
  speech.calls.spoken[0].onAudio(second, 22050);
  assert.equal(sent.length, 1, 'one start for one text');
  speech.calls.spoken[0].finish();
  await turn();
  assert.deepEqual(sent[1], { type: 'voice_end', id: 1 });
  assert.equal(sent.length, 2);
  assert.ok(frames.every((data) => Buffer.isBuffer(data) && readFrame(data).id === 1));
  assert.deepEqual(soundOf(frames, 1), Int16Array.from([...first, ...second]));
});

test('frames are at most 32 kB', async () => {
  const speech = speechLike();
  const { session, frames } = sessionFor(speech);
  session.say('bridge', 'A long sentence.');
  const piece = Int16Array.from({ length: 50000 }, (_, i) => (i * 7) % 30000 - 15000);
  speech.calls.spoken[0].onAudio(piece, 22050);
  assert.ok(frames.length >= 4, 'the piece went out in ' + frames.length + ' frames');
  for (const data of frames) assert.ok(data.length <= 32000, 'a frame of ' + data.length + ' bytes');
  assert.deepEqual(soundOf(frames, 1), piece);
});

test('texts wait their turn, each with an id of its own', async () => {
  const speech = speechLike();
  const { session, sent } = sessionFor(speech);
  session.say('bridge', 'One.');
  session.say('Claude', 'Two.');
  assert.deepEqual(speech.calls.spoken.map((s) => s.text), ['One.'], 'the second waits');
  speech.calls.spoken[0].onAudio(sound(0.1, 22050), 22050);
  speech.calls.spoken[0].finish();
  await turn();
  assert.deepEqual(speech.calls.spoken.map((s) => s.text), ['One.', 'Two.']);
  speech.calls.spoken[1].onAudio(sound(0.1, 16000), 16000);
  speech.calls.spoken[1].finish();
  await turn();
  assert.deepEqual(sent, [
    { type: 'voice_start', id: 1, rate: 22050, agent: 'bridge' }, { type: 'voice_end', id: 1 },
    { type: 'voice_start', id: 2, rate: 16000, agent: 'Claude' }, { type: 'voice_end', id: 2 },
  ]);
});

test('a long text is spoken in parts, the first up to a sentence end', async () => {
  const speech = speechLike();
  const { session } = sessionFor(speech);
  const first = 'a'.repeat(899) + '.';
  session.say('bridge', first + ' ' + 'word '.repeat(60)); // 1200 characters
  const spoken = speech.calls.spoken[0].text;
  assert.equal(spoken.length, 900);
  assert.ok(spoken.endsWith('.'));
  speech.calls.spoken[0].finish();
  await turn();
  assert.equal(speech.calls.spoken[1].text, 'word '.repeat(60).trim(), 'the rest follows');
});

test('a long text with no sentence end in its second half is cut at a space', () => {
  const speech = speechLike();
  const { session } = sessionFor(speech);
  const text = 'Short one. ' + 'word '.repeat(400);
  session.say('bridge', text);
  const spoken = speech.calls.spoken[0].text;
  assert.ok(spoken.length <= 1000 && spoken.length >= 990, String(spoken.length));
  assert.ok(!spoken.endsWith(' ') && spoken.endsWith('word'), 'no cut word, no space at the end');
  assert.ok(text.startsWith(spoken + ' '));
});

test('one word of 1500 letters is spoken in two parts', async () => {
  const speech = speechLike();
  const { session } = sessionFor(speech);
  session.say('bridge', 'w'.repeat(1500));
  assert.equal(speech.calls.spoken[0].text, 'w'.repeat(1000));
  speech.calls.spoken[0].finish();
  await turn();
  assert.deepEqual(speech.calls.spoken.map((s) => s.text.length), [1000, 500]);
});

test('spokenPart: short text is trimmed, a sentence end needs a space or the end after it', () => {
  assert.equal(spokenPart('  Hi there.  '), 'Hi there.');
  assert.equal(spokenPart(null), '');
  const text = 'x'.repeat(700) + '3.14' + 'y'.repeat(100) + ' ' + 'z'.repeat(400); // a point inside a number is no sentence end
  assert.equal(spokenPart(text).length, 804);
});

test('nothing to say, nothing spoken', async () => {
  const speech = speechLike();
  const { session, sent } = sessionFor(speech);
  for (const text of ['', '   ', '\n', null, undefined]) session.say('bridge', text);
  await turn();
  assert.deepEqual(speech.calls.spoken, []);
  assert.deepEqual(sent, []);
});

test('a bridge that cannot speak sends no voice', async () => {
  const speech = speechLike({ state: { hear: true, speak: false, problem: '' } });
  const { session, sent, frames } = sessionFor(speech);
  session.say('bridge', 'Hello');
  await turn();
  assert.deepEqual(speech.calls.spoken, []);
  assert.deepEqual([sent, frames], [[], []]);
});

test('a text that makes no sound sends nothing, and the next one is spoken', async () => {
  const speech = speechLike();
  const { session, sent } = sessionFor(speech);
  session.say('bridge', '...');
  session.say('bridge', 'Hello');
  speech.calls.spoken[0].finish();
  await turn();
  assert.deepEqual(sent, []);
  assert.equal(speech.calls.spoken.length, 2);
});

test('voice_stop stops the one being spoken and empties the queue', async () => {
  const speech = speechLike();
  const { session, sent, frames } = sessionFor(speech);
  session.say('bridge', 'One.');
  session.say('bridge', 'Two.');
  speech.calls.spoken[0].onAudio(sound(0.1, 22050), 22050);
  const before = frames.length;
  assert.equal(session.message({ type: 'voice_stop' }), true);
  assert.equal(speech.calls.spoken[0].stops, 1);
  speech.calls.spoken[0].onAudio(sound(0.1, 22050), 22050); // sound that was already on its way
  await turn();
  assert.equal(frames.length, before, 'nothing more is passed on after the stop');
  assert.deepEqual(sent, [{ type: 'voice_start', id: 1, rate: 22050, agent: 'bridge' }, { type: 'voice_end', id: 1 }]);
  assert.equal(speech.calls.spoken.length, 1, 'the waiting text is never spoken');
  session.say('bridge', 'Three.');
  assert.deepEqual(speech.calls.spoken.map((s) => s.text), ['One.', 'Three.'], 'a text after the stop is spoken again');
});

test('voice_stop with nothing being spoken does nothing', async () => {
  const speech = speechLike();
  const { session, sent } = sessionFor(speech);
  assert.equal(session.message({ type: 'voice_stop' }), true);
  await turn();
  assert.deepEqual(sent, []);
});

test('an engine failure that holds the spoken text reaches the log without it, and the room is told a plain problem', async () => {
  const speech = speechLike();
  const got = sessionFor(speech);
  got.session.say('bridge', 'My secret sentence.');
  speech.calls.spoken[0].onAudio(sound(0.1, 22050), 22050);
  speech.calls.spoken[0].fail(new Error('could not speak "My secret sentence."\n  second line of the failure'));
  await turn();
  const end = got.sent.find((m) => m.type === 'voice_end');
  assert.ok(end && typeof end.problem === 'string' && end.problem !== '', JSON.stringify(got.sent));
  assert.ok(!/secret|second line|\n/.test(end.problem), end.problem);
  const lines = got.voiceLines();
  assert.ok(lines.length > 0, 'the failure is logged');
  assert.ok(lines.every((line) => !line.includes('secret') && !line.includes('second line')), lines.join(' | '));
});

test('an engine failure while speaking becomes voice_end with a problem, and the next text is tried', async () => {
  const speech = speechLike();
  const { session, sent } = sessionFor(speech);
  session.say('bridge', 'One.');
  session.say('bridge', 'Two.');
  speech.calls.spoken[0].onAudio(sound(0.1, 22050), 22050);
  speech.calls.spoken[0].fail(new Error('The speech engine stopped. It is starting again.'));
  await turn();
  assert.deepEqual(sent, [{ type: 'voice_start', id: 1, rate: 22050, agent: 'bridge' }, { type: 'voice_end', id: 1, problem: 'The speech engine stopped. It is starting again.' }]);
  assert.deepEqual(speech.calls.spoken.map((s) => s.text), ['One.', 'Two.']);
});

test('a failure after the person stopped the voice is not told as a problem', async () => {
  const speech = speechLike({ stopFinishes: false });
  const { session, sent } = sessionFor(speech);
  session.say('bridge', 'One.');
  speech.calls.spoken[0].onAudio(sound(0.1, 22050), 22050);
  session.message({ type: 'voice_stop' });
  speech.calls.spoken[0].fail(new Error('The speech engine took too long.'));
  await turn();
  assert.deepEqual(sent, [{ type: 'voice_start', id: 1, rate: 22050, agent: 'bridge' }, { type: 'voice_end', id: 1 }]);
});

test('a failure before any sound is told too', async () => {
  const speech = speechLike();
  const { session, sent } = sessionFor(speech);
  session.say('bridge', 'One.');
  speech.calls.spoken[0].fail(new Error('The speech engine took too long.'));
  await turn();
  assert.deepEqual(sent, [{ type: 'voice_end', id: 1, problem: 'The speech engine took too long.' }]);
});

test('a speech service that throws is a problem, not an exception', async () => {
  const speech = speechLike();
  speech.speak = () => { throw new Error('boom'); };
  const { session, sent } = sessionFor(speech);
  assert.doesNotThrow(() => session.say('bridge', 'One.'));
  await turn();
  assert.deepEqual(sent, [{ type: 'voice_end', id: 1, problem: 'boom' }]);
});

// ---- the end of a session, and what is not voice's ----
test('close stops the one being spoken, empties the queue, and nothing more goes out', async () => {
  const speech = speechLike();
  const { session, sent, frames, heard } = sessionFor(speech);
  session.say('bridge', 'One.');
  session.say('bridge', 'Two.');
  speech.calls.spoken[0].onAudio(sound(0.1, 22050), 22050);
  session.message({ type: 'talk_start', id: 5, rate: 16000 });
  session.binary(frame(5, sound(1, 16000)));
  const sentBefore = sent.length, framesBefore = frames.length;
  session.close();
  assert.equal(speech.calls.spoken[0].stops, 1);
  speech.calls.spoken[0].onAudio(sound(0.1, 22050), 22050);
  session.message({ type: 'talk_end', id: 5 });
  session.say('bridge', 'Three.');
  await turn();
  assert.equal(sent.length, sentBefore, JSON.stringify(sent.slice(sentBefore)));
  assert.equal(frames.length, framesBefore);
  assert.equal(speech.calls.spoken.length, 1);
  assert.deepEqual(speech.calls.transcribed, []);
  assert.deepEqual(heard, []);
  assert.doesNotThrow(() => session.close(), 'closing twice is fine');
});

test('a talk that was being transcribed when the room left is answered to nobody', async () => {
  let answer;
  const speech = speechLike({ hears: () => new Promise((resolve) => { answer = resolve; }) });
  const got = sessionFor(speech);
  got.talk(1, sound(1, 16000), 16000);
  await turn();
  got.session.close();
  answer('too late');
  await turn();
  assert.deepEqual(got.sent, []);
  assert.deepEqual(got.heard, []);
});

test('messages that are not voice\'s are left to the bridge', () => {
  const { session, sent } = sessionFor(speechLike());
  for (const m of [{ type: 'chat', text: 'hi' }, { type: 'ping', t: 1 }, { type: 'talk' }, {}, null, 'talk_start', 5]) assert.equal(session.message(m), false, JSON.stringify(m));
  assert.deepEqual(sent, []);
});

// ---- the voice a room speaks with ----
const AMY = { id: 'amy', name: 'Amy' }, RYAN = { id: 'ryan', name: 'Ryan' };
/** A list of voices the test can change: `list.now` is what is installed. */
const installed = (...now) => { const list = { now, get: () => list.now }; return list; };

test('voices_list answers the voices and the one in use', () => {
  const { session, sent } = sessionFor(speechLike(), { voices: installed(AMY, RYAN).get });
  assert.equal(session.message({ type: 'voices_list' }), true);
  assert.deepEqual(sent, [{ type: 'voices', voices: [AMY, RYAN], voiceId: 'amy' }]);
});

test('voice_set picks a voice for this room only and answers with the list', () => {
  const list = installed(AMY, RYAN).get;
  const a = sessionFor(speechLike(), { voices: list }), b = sessionFor(speechLike(), { voices: list });
  assert.equal(a.session.message({ type: 'voice_set', voiceId: 'ryan' }), true);
  assert.deepEqual(a.sent, [{ type: 'voices', voices: [AMY, RYAN], voiceId: 'ryan' }]);
  b.session.message({ type: 'voices_list' });
  assert.deepEqual(b.sent, [{ type: 'voices', voices: [AMY, RYAN], voiceId: 'amy' }]);
});

test('voice_set with a voice that is not listed changes nothing and still answers', () => {
  const { session, sent } = sessionFor(speechLike(), { voices: installed(AMY, RYAN).get });
  session.message({ type: 'voice_set', voiceId: 'ryan' });
  sent.length = 0;
  for (const m of [{ type: 'voice_set', voiceId: 'nobody' }, { type: 'voice_set', voiceId: 7 }, { type: 'voice_set' }]) assert.equal(session.message(m), true, JSON.stringify(m));
  assert.deepEqual(sent, Array(3).fill({ type: 'voices', voices: [AMY, RYAN], voiceId: 'ryan' }));
});

test('a text is spoken with the voice in use', () => {
  const speech = speechLike();
  const { session } = sessionFor(speech, { voices: installed(AMY, RYAN).get });
  session.say('bridge', 'One.');
  session.message({ type: 'voice_set', voiceId: 'ryan' });
  session.say('bridge', 'Two.');
  speech.calls.spoken[0].finish();
  return turn().then(() => assert.deepEqual(speech.calls.spoken.map((s) => [s.text, s.voice]), [['One.', 'amy'], ['Two.', 'ryan']]));
});

test('a chosen voice that is no longer there gives way to Amy', () => {
  const speech = speechLike();
  const list = installed(AMY, RYAN);
  const { session, sent } = sessionFor(speech, { voices: list.get });
  session.message({ type: 'voice_set', voiceId: 'ryan' });
  list.now = [AMY];
  session.say('bridge', 'Hello.');
  assert.equal(speech.calls.spoken[0].voice, 'amy');
  sent.length = 0;
  session.message({ type: 'voices_list' });
  assert.deepEqual(sent, [{ type: 'voices', voices: [AMY], voiceId: 'amy' }]);
});

test('with no voice on the computer the list is empty and no voice is in use', () => {
  const { session, sent } = sessionFor(speechLike());
  session.message({ type: 'voices_list' });
  assert.deepEqual(sent, [{ type: 'voices', voices: [], voiceId: '' }]);
});

test('voice_sample stops what is spoken, speaks the sample with that voice, and changes no choice', async () => {
  const speech = speechLike();
  const { session, sent } = sessionFor(speech, { voices: installed(AMY, RYAN).get });
  session.say('bridge', 'Something long.');
  session.say('bridge', 'Never spoken.');
  speech.calls.spoken[0].onAudio(sound(0.1, 22050), 22050);
  assert.equal(session.message({ type: 'voice_sample', voiceId: 'ryan' }), true);
  await turn();
  assert.equal(speech.calls.spoken[0].stops, 1, 'what was spoken is stopped');
  assert.deepEqual(speech.calls.spoken.map((s) => [s.text, s.voice]), [['Something long.', 'amy'], ['Hello, I am Ryan. This is how I sound.', 'ryan']]);
  assert.equal(sampleText('Ryan'), 'Hello, I am Ryan. This is how I sound.');
  speech.calls.spoken[1].onAudio(sound(0.1, 22050), 22050);
  assert.deepEqual(sent.filter((m) => m.type === 'voice_start').map((m) => m.agent), ['bridge', SAMPLE_AGENT]);
  assert.equal(SAMPLE_AGENT, 'sample');
  speech.calls.spoken[1].finish();
  await turn();
  sent.length = 0;
  session.message({ type: 'voices_list' });
  assert.deepEqual(sent, [{ type: 'voices', voices: [AMY, RYAN], voiceId: 'amy' }]);
  assert.equal(speech.calls.spoken.length, 2, 'the text that waited was never spoken');
});

test('voice_sample for a voice that is not listed speaks nothing and answers with the list', () => {
  const speech = speechLike();
  const { session, sent } = sessionFor(speech, { voices: installed(AMY).get });
  for (const m of [{ type: 'voice_sample', voiceId: 'ryan' }, { type: 'voice_sample' }]) assert.equal(session.message(m), true);
  assert.deepEqual(speech.calls.spoken, []);
  assert.deepEqual(sent, Array(2).fill({ type: 'voices', voices: [AMY], voiceId: 'amy' }));
});

test('the engine\'s own words never reach the room', async () => {
  const raw = "ENOENT: no such file or directory, open 'x'", rawSpeak = 'TypeError: x is not a function';
  const speech = speechLike({ hears: () => Promise.reject(new Error(raw)) });
  const got = sessionFor(speech);
  got.talk(1, sound(1, 16000), 16000);
  await turn(); await turn();
  assert.deepEqual(got.sent, [{ type: 'heard', id: 1, text: '', problem: 'The bridge could not hear that. Say it again.' }]);
  assert.deepEqual(got.voiceLines(), ['voice: ' + raw]);
  got.sent.length = 0;
  got.session.say('bridge', 'Hi.');
  speech.calls.spoken[0].onAudio(sound(0.1, 22050), 22050);
  speech.calls.spoken[0].fail(new Error(rawSpeak));
  await turn();
  assert.deepEqual(got.sent.pop(), { type: 'voice_end', id: 1, problem: 'The bridge could not speak this answer. Its text is in the chat.' });
  assert.deepEqual(got.voiceLines(), ['voice: ' + raw, 'voice: ' + rawSpeak]);
  // a failure in plain words is passed on and logs nothing
  got.session.say('bridge', 'Again.');
  speech.calls.spoken[1].fail(new Error('The speech engine took too long.'));
  await turn();
  assert.deepEqual(got.sent.pop(), { type: 'voice_end', id: 2, problem: 'The speech engine took too long.' });
  assert.equal(got.voiceLines().length, 2);
});

// ---- two rooms on one bridge: the PC's browser and the headset share one engine ----
/** The real speech service with the stand-in engine, which takes 50 ms for each tenth of a second it speaks. */
function realSpeech(t) {
  const speech = createSpeech({ engine: FAKE, settings: { pieceMs: 50 }, limits: { restartMs: 50 } });
  t.after(() => speech.close());
  return speech;
}

test('two rooms: stopping one leaves the other speaking', async (t) => {
  const speech = realSpeech(t);
  assert.ok(await until(() => speech.state().speak));
  const a = sessionFor(speech), b = sessionFor(speech);
  const textA = 'This is the first room and it has a lot to say.', textB = 'The second room.';
  a.session.say('bridge', textA);
  b.session.say('bridge', textB);
  assert.ok(await until(() => a.frames.length > 0), 'the first room hears its voice begin');
  a.session.message({ type: 'voice_stop' });
  assert.ok(await until(() => b.sent.some((m) => m.type === 'voice_end')), 'the second room\'s text is spoken to its end');
  assert.deepEqual(b.sent, [{ type: 'voice_start', id: 1, rate: 22050, agent: 'bridge' }, { type: 'voice_end', id: 1 }]);
  assert.equal(soundOf(b.frames, 1).length, spokenSamples(textB), 'all of it');
  assert.ok(await until(() => a.sent.some((m) => m.type === 'voice_end')));
  assert.ok(soundOf(a.frames, 1).length < spokenSamples(textA), 'the first room\'s was cut short');
});

test('a room that closes while its text is spoken stops only its own', async (t) => {
  const speech = realSpeech(t);
  assert.ok(await until(() => speech.state().speak));
  const a = sessionFor(speech), b = sessionFor(speech);
  const textA = 'This is the first room and it has a lot to say.', textB = 'The second room.';
  a.session.say('bridge', textA); // 24 pieces: 1.2 s of the engine's time if nobody stops it
  b.session.say('bridge', textB); // 8 pieces: 0.4 s
  assert.ok(await until(() => a.frames.length > 0));
  const framesAtClose = a.frames.length;
  const closedAt = Date.now();
  a.session.close();
  assert.ok(await until(() => b.sent.some((m) => m.type === 'voice_end')));
  assert.ok(Date.now() - closedAt < 1000, 'the engine was let go at once: the second room did not wait for the first one\'s whole text (' + (Date.now() - closedAt) + ' ms)');
  assert.equal(soundOf(b.frames, 1).length, spokenSamples(textB));
  assert.equal(a.frames.length, framesAtClose, 'the room that left gets nothing more');
  assert.ok(!a.sent.some((m) => m.type === 'voice_end'));
});

test('two rooms: a talk in one is answered in that one only', async (t) => {
  const speech = realSpeech(t);
  assert.ok(await until(() => speech.state().hear));
  const a = sessionFor(speech), b = sessionFor(speech);
  a.talk(1, sound(1, 16000), 16000);
  assert.ok(await until(() => a.sent.length > 0));
  assert.deepEqual(a.sent, [{ type: 'heard', id: 1, text: 'heard 1.0 s at 16000 Hz, level 0.50' }]);
  assert.deepEqual(b.sent, []);
});

/** `seconds` of silence with a tone of 0.4 s at second `at`: one short word in a long quiet hold. */
function shortWordInSilence(rate, seconds = 20, at = 10, amplitude = 900) {
  const pcm = new Int16Array(seconds * rate);
  for (let i = 0; i < 0.4 * rate; i++) pcm[at * rate + i] = Math.round(amplitude * Math.sin(2 * Math.PI * 440 * i / rate));
  return pcm;
}

test('one short word in a long quiet hold is heard', async () => {
  for (const [seconds, at, amplitude] of [[20, 10, 900], [16, 8, 800]]) { // the second stays under 17 s: it is heard when the button is let go
    const speech = speechLike();
    const got = sessionFor(speech);
    const pcm = shortWordInSilence(16000, seconds, at, amplitude);
    assert.ok(levelOf(pcm) < QUIET && loudest(pcm, 16000) > QUIET, 'the sound is what the test means it to be');
    got.session.message({ type: 'talk_start', id: 1, rate: 16000 });
    sendFrames(got.session, 1, pcm, 16000);
    got.session.message({ type: 'talk_end', id: 1 });
    assert.ok(await until(() => got.sent.some((m) => m.type === 'heard')));
    assert.ok(speech.calls.transcribed.some(([piece]) => loudest(piece, 16000) > QUIET), `the engine was given the word (${seconds} s)`);
    assert.deepEqual(got.heard, ['hello there']);
  }
});

test('each talk leaves one line of numbers in the window and nothing of what was said', async () => {
  const speech = speechLike({ hears: () => 'my secret words' });
  const got = sessionFor(speech);
  got.talk(1, sound(2, 16000, 0.5), 16000);
  assert.ok(await until(() => got.sent.some((m) => m.type === 'heard' && m.id === 1)));
  got.talk(2, sound(2, 16000, QUIET * 0.5), 16000); // a silent talk ends too
  got.talk(3, sound(0.1, 16000, 0.5), 16000);       // so does a slip of the thumb
  await turn();
  const lines = got.logged.filter((line) => line.startsWith('talk:'));
  assert.equal(lines.length, 3, got.logged.join(' | '));
  for (const line of lines) assert.match(line, /^talk: \d+\.\d s, level \d\.\d{3}, loudest half second \d\.\d{3}$/);
  assert.equal(lines[0], 'talk: 2.0 s, level 0.500, loudest half second 0.500');
  assert.ok(!got.logged.join('\n').includes('secret'), 'nothing of what was said');
});

test('a talk of thousands of tiny frames is kept as a few arrays', () => {
  assert.equal(MAX_FRAMES, 256);
  const talk = { frames: [], unheard: 0, samples: 0 };
  for (let i = 0; i < 5000; i++) {
    addFrame(talk, Int16Array.of(i % 30000));
    assert.ok(talk.frames.length <= MAX_FRAMES, 'after frame ' + i + ': ' + talk.frames.length + ' arrays');
  }
  assert.equal(talk.unheard, 5000);
  assert.equal(talk.samples, 5000);
  const joined = new Int16Array(talk.frames.reduce((n, piece) => n + piece.length, 0));
  let at = 0;
  for (const piece of talk.frames) { joined.set(piece, at); at += piece.length; }
  assert.deepEqual(Array.from(joined), Array.from({ length: 5000 }, (_, i) => i % 30000));
});

test('thousands of tiny frames over the socket are all heard', async () => {
  const speech = speechLike();
  const got = sessionFor(speech);
  const pcm = sound(0.5, 16000);
  got.session.message({ type: 'talk_start', id: 1, rate: 16000 });
  for (let i = 0; i < pcm.length; i++) got.session.binary(frame(1, pcm.subarray(i, i + 1)));
  got.session.message({ type: 'talk_end', id: 1 });
  assert.ok(await until(() => got.sent.some((m) => m.type === 'heard')));
  assert.equal(speech.calls.transcribed.length, 1);
  assert.ok(Buffer.from(speech.calls.transcribed[0][0].buffer).equals(Buffer.from(pcm.buffer)), 'the engine got all 8000 samples, in order');
});

test('a fourth talk while three are still being heard is refused in plain words, and the three are answered', async () => {
  assert.equal(MAX_HEARING, 3);
  const waiting = [];
  const speech = speechLike({ hears: () => new Promise((resolve) => waiting.push(resolve)) });
  const got = sessionFor(speech);
  for (let id = 1; id <= 4; id++) got.talk(id, sound(1, 16000), 16000);
  await turn();
  assert.deepEqual(got.sent, [{ type: 'heard', id: 4, text: '', problem: 'The bridge is still working on what you said before. Wait a moment, then say it again.' }]);
  assert.equal(speech.calls.transcribed.length, 3, 'the fourth talk\'s sound was dropped');
  waiting.forEach((resolve, i) => resolve('words ' + (i + 1)));
  assert.ok(await until(() => got.sent.length === 4));
  assert.deepEqual(got.sent.slice(1).map((m) => [m.id, m.text]), [[1, 'words 1'], [2, 'words 2'], [3, 'words 3']]);
  got.talk(5, sound(1, 16000), 16000); // there is room again
  await turn();
  assert.equal(speech.calls.transcribed.length, 4);
});

test('a send that throws while a talk is answered stops nothing', async () => {
  const speech = speechLike();
  let heards = 0;
  const got = sessionFor(speech, { send: (m) => { if (m.type === 'heard' && ++heards === 1) throw new Error('the socket is gone'); got.sent.push(m); } });
  const stray = [];
  const note = (e) => stray.push(e);
  process.on('unhandledRejection', note);
  try {
    got.talk(1, sound(1, 16000), 16000);
    await sleep(100);
    assert.deepEqual(stray, [], 'no unhandled rejection');
    assert.deepEqual(got.sent, [{ type: 'heard', id: 1, text: '', problem: 'The bridge could not hear that. Say it again.' }], 'the room is told when it still can be');
    assert.ok(got.logged.includes('voice: the socket is gone'), got.logged.join(' | '));
    got.talk(2, sound(1, 16000), 16000);
    assert.ok(await until(() => got.sent.some((m) => m.id === 2 && m.text === 'hello there')), 'the next talk is answered');
  } finally { process.off('unhandledRejection', note); }
});

test('a mistake inside the bridge itself never reaches the room in the system\'s words', async () => {
  const speech = { ...speechLike(), transcribe() { const nothing = {}; nothing.listen(); } }; // a real TypeError
  const got = sessionFor(speech);
  got.talk(1, sound(1, 16000), 16000);
  await turn(); await turn();
  assert.deepEqual(got.sent, [{ type: 'heard', id: 1, text: '', problem: 'The bridge could not hear that. Say it again.' }]);
  assert.ok(got.logged.some((line) => line.includes('TypeError')), got.logged.join(' | '));
});
