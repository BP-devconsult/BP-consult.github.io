// One room's talking and speaking (bridge/voice.js). The rules are tried with a stand-in speech service that the test
// moves by hand; the two tests about two rooms use the real service with the stand-in engine, because what they
// check (one room must not cut another's voice) happens in the engine's queue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_SPOKEN_CHARS, MAX_TALK_SECONDS, MIN_TALK_SECONDS, QUIET, createVoiceSession } from '../voice.js';
import { createSpeech } from '../speech/index.js';
import { frame, readFrame } from '../speech/pcm.js';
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
    speak(text, onAudio) {
      const spoken = { text, onAudio, stops: 0 };
      spoken.done = new Promise((resolve, reject) => { spoken.finish = resolve; spoken.fail = reject; });
      calls.spoken.push(spoken);
      return { done: spoken.done, stop() { spoken.stops++; if (stopFinishes) spoken.finish(); } };
    },
  };
}

/** A session that notes what it sends: `sent` the messages, `frames` the sound, `heard` what onHeard was given. */
function sessionFor(speech) {
  const got = { sent: [], frames: [], heard: [] };
  got.session = createVoiceSession({ send: (m) => got.sent.push(m), sendBinary: (data) => got.frames.push(data), speech, onHeard: (text) => got.heard.push(text) });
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
  const [pcm, rate] = speech.calls.transcribed[0];
  assert.equal(rate, 8000);
  assert.equal(pcm.length, 60 * 8000);
  assert.deepEqual(pcm.subarray(59 * 8000), last.subarray(0, 8000), 'the first half of the frame that crossed the limit is kept');
  assert.deepEqual(sent, [{ type: 'heard', id: 1, text: 'hello there' }]);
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

test('a long text is cut to 1000 characters', () => {
  const speech = speechLike();
  const { session } = sessionFor(speech);
  session.say('bridge', 'word '.repeat(400));
  assert.equal(speech.calls.spoken[0].text.length <= 1000, true);
  assert.equal(speech.calls.spoken[0].text.length >= 990, true);
  assert.ok('word '.repeat(400).startsWith(speech.calls.spoken[0].text));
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
