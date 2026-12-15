// The microphone, with a fake microphone, a fake audio context and a fake recorder node.
import test from 'node:test';
import assert from 'node:assert/strict';
import { awake, createMic, levelOf, MIC_ASK } from '../src/mic.js';

/** A wave that swings `swing` steps around the rest value 128. */
const wave = (swing, length = 512) => Uint8Array.from({ length }, (_, i) => 128 + (i % 2 ? swing : -swing));
const WORKLET = 'https://bridge.example/capture-worklet.js';

/**
 * refuse: the browser's answer to the microphone question is this error. noAudio: there is no audio context.
 * noWorklet: 'context' = the audio context cannot load worklets, 'node' = there is no AudioWorkletNode.
 * moduleFails: how many times loading the worklet fails before it works. wiringFails: the recorder cannot be made.
 * gainFails: the recorder is made, and the next step of the wiring fails.
 */
function setup({ inSession = false, refuse = null, noAudio = false, noWorklet = null, moduleFails = 0, wiringFails = false, gainFails = false, swing = 13, rate = 48000 } = {}) {
  const calls = { asked: [], status: [], notice: [], buffers: [], modules: [], blocks: [] };
  const made = { streams: [], sources: [], analysers: [], recorders: [], gains: [], gates: [], timers: [] };
  const state = { inSession, refuse, swing, moduleFails, wiringFails };

  // Like a browser's track: stop() ends it without a word; when it ends by itself, its 'ended' listeners are called.
  const track = () => ({
    stopped: false, heard: {}, muted: false,
    stop() { this.stopped = true; },
    addEventListener(type, fn) { (this.heard[type] ||= []).push(fn); },
    /** The system or a headset button mutes the microphone: the track stays and sends silence. */
    mutes() { this.muted = true; for (const fn of this.heard.mute || []) fn({ type: 'mute' }); },
    /** The microphone goes away under the page: unplugged, or taken by the system. */
    endsByItself() { this.stopped = true; for (const fn of this.heard.ended || []) fn({ type: 'ended' }); },
  });
  function stream() {
    const tracks = [track(), track()];
    const s = { tracks, getTracks: () => tracks };
    made.streams.push(s);
    return s;
  }
  const node = (extra) => ({ to: [], disconnected: false, connect(other) { this.to.push(other); }, disconnect() { this.disconnected = true; }, ...extra });
  const context = {
    sampleRate: rate,
    destination: { name: 'the speakers' },
    audioWorklet: noWorklet === 'context' ? undefined : {
      addModule(url) {
        calls.modules.push(url);
        return state.moduleFails-- > 0 ? Promise.reject(new Error('The recorder could not be loaded.')) : Promise.resolve();
      },
    },
    createMediaStreamSource(s) { const source = node({ stream: s }); made.sources.push(source); return source; },
    createAnalyser() {
      const analyser = node({ fftSize: 2048, getByteTimeDomainData(buffer) { calls.buffers.push(buffer); buffer.set(wave(state.swing, buffer.length)); } });
      made.analysers.push(analyser);
      return analyser;
    },
    createGain() {
      if (gainFails) throw new Error('The gain could not be made.');
      const gain = node({ gain: { value: 1 } }); made.gains.push(gain); return gain;
    },
  };
  class FakeRecorder {
    constructor(itsContext, name, options) {
      if (state.wiringFails) throw new Error('The recorder could not be made.');
      // told: what the page sent to the recorder on the audio thread
      Object.assign(this, node({ context: itsContext, name, options, port: { onmessage: null, told: [], postMessage(message) { this.told.push(message); } } }));
      made.recorders.push(this);
    }
  }
  const mic = createMic({
    // Like the browser: the answer comes later. `gate` holds it back until the test lets it through.
    getUserMedia(constraints) {
      calls.asked.push(constraints);
      return new Promise((resolve, reject) => {
        made.gates.push(() => (state.refuse ? reject(state.refuse) : resolve(stream())));
      });
    },
    audioContext: () => { if (noAudio) throw new Error('This browser has no audio.'); return context; },
    workletUrl: WORKLET,
    AudioWorkletNodeCtor: noWorklet === 'node' ? undefined : FakeRecorder,
    inSession: () => state.inSession,
    later: (ms, fn) => made.timers.push({ ms, fn }),
    ui: {
      status: (text) => calls.status.push(text),
      notice: (title, body) => calls.notice.push(title + ' | ' + body),
    },
  });
  mic.onBlock = (samples) => calls.blocks.push(samples);
  /** Waits until the browser was asked for the microphone. The worklet has to be loaded first: that takes a turn. */
  const asked = async () => { for (let i = 0; i < 5 && made.gates.length === 0; i++) await null; };
  /** Lets the browser answer every open microphone question. */
  const answer = async () => { await asked(); made.gates.splice(0).forEach((open) => open()); };
  /** open() with the browser answering at once. */
  const open = async () => { const done = mic.open(); await answer(); return done; };
  return { mic, calls, made, state, context, open, asked, answer };
}

// ---------- how loud a block of sound is ----------

test('silence is level 0', () => {
  assert.equal(levelOf(new Uint8Array(512).fill(128)), 0);
});

test('an empty block is level 0', () => {
  assert.equal(levelOf(new Uint8Array(0)), 0);
});

test('a quiet voice gives a level in the middle: six times the mean swing', () => {
  // 13 of 128 steps is a swing of 0.1015625; times 6 is 0.609375.
  assert.ok(Math.abs(levelOf(wave(13)) - 0.609375) < 1e-9, String(levelOf(wave(13))));
});

test('a loud sound is capped at level 1', () => {
  assert.equal(levelOf(wave(127)), 1);
});

// ---------- the page's audio context ----------

test('a sleeping audio context is woken and handed back', () => {
  let resumed = 0;
  const ctx = { state: 'suspended', resume() { resumed++; return Promise.resolve(); } };
  assert.equal(awake(ctx), ctx);
  assert.equal(resumed, 1);
});

test('a running audio context is left alone', () => {
  const ctx = { state: 'running', resume() { throw new Error('not needed'); } };
  assert.equal(awake(ctx), ctx);
});

test('a wake-up the browser refuses does no harm', async () => {
  const ctx = { state: 'suspended', resume() { return Promise.reject(new Error('not now')); } };
  assert.equal(awake(ctx), ctx);
  await new Promise((r) => setTimeout(r, 5)); // an unhandled rejection would fail this test file
});

// ---------- the microphone ----------

test('the microphone starts closed: level 0, rate 0, nothing asked', () => {
  const { mic, calls } = setup();
  assert.equal(mic.on, false);
  assert.equal(mic.level(), 0);
  assert.equal(mic.rate(), 0);
  assert.deepEqual(calls.asked, []);
  assert.deepEqual(calls.modules, []);
});

test('open asks once, wires the meter and the recorder, and answers true', async () => {
  const { mic, calls, made, context, open } = setup();
  assert.equal(await open(), true);
  assert.equal(mic.on, true);
  assert.deepEqual(calls.modules, [WORKLET]);
  assert.deepEqual(calls.asked, [{ audio: { echoCancellation: true, noiseSuppression: true } }]);
  assert.deepEqual(calls.asked[0], MIC_ASK);
  const [source] = made.sources, [analyser] = made.analysers, [recorder] = made.recorders, [gain] = made.gains;
  assert.equal(source.stream, made.streams[0]);
  assert.deepEqual(source.to, [analyser, recorder], 'the microphone feeds the meter and the recorder');
  assert.equal(analyser.fftSize, 512);
  assert.equal(recorder.context, context);
  assert.equal(recorder.name, 'capture');
  assert.deepEqual(recorder.options, { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
  assert.deepEqual(recorder.to, [gain], 'the recorder runs into a gain');
  assert.equal(gain.gain.value, 0, 'that lets nothing through: the person must not hear themselves');
  assert.deepEqual(gain.to, [context.destination], 'and ends at the speakers, so that the browser keeps the recorder running');
  assert.deepEqual(calls.status, ['Mic on']);
  assert.deepEqual(calls.notice, []);
});

test('pieces of sound reach onBlock', async () => {
  const { mic, calls, made, open } = setup();
  await open();
  const piece = Float32Array.from([0.1, -0.2, 0.3]);
  made.recorders[0].port.onmessage({ data: piece });
  assert.deepEqual(calls.blocks, [piece]);
  mic.onBlock = null;
  assert.doesNotThrow(() => made.recorders[0].port.onmessage({ data: piece }), 'nobody listening is fine');
  assert.equal(calls.blocks.length, 1);
});

test('a refused microphone answers false, says why, and leaves nothing open', async () => {
  const { mic, calls, made, open } = setup({ refuse: new Error('Permission denied') });
  assert.equal(await open(), false);
  assert.equal(mic.on, false);
  assert.equal(mic.level(), 0);
  assert.deepEqual(calls.status, ['Mic failed: Permission denied']);
  assert.deepEqual(calls.notice, ['Mic problem | The browser did not give microphone access: Permission denied']);
  assert.deepEqual([made.sources.length, made.recorders.length], [0, 0]);
});

test('a refusal without a text is reported by its name', async () => {
  const { calls, open } = setup({ refuse: { name: 'NotAllowedError', message: '' } });
  await open();
  assert.deepEqual(calls.status, ['Mic failed: NotAllowedError']);
});

test('after a refusal the next open asks again', async () => {
  const { mic, calls, state, open } = setup({ refuse: new Error('Permission denied') });
  await open();
  state.refuse = null;
  assert.equal(await open(), true);
  assert.equal(mic.on, true);
  assert.equal(calls.asked.length, 2);
  assert.deepEqual(calls.modules, [WORKLET], 'the recorder was loaded before and is not loaded again');
});

test('a browser without audio worklets answers false and says so', async () => {
  for (const noWorklet of ['context', 'node']) {
    const { mic, calls, open } = setup({ noWorklet });
    assert.equal(await open(), false, noWorklet);
    assert.equal(mic.on, false);
    assert.deepEqual(calls.asked, [], 'the microphone is not asked for when it could not be used');
    assert.deepEqual(calls.status, ['Mic failed: This browser cannot record sound in a page.']);
    assert.deepEqual(calls.notice, ['Mic problem | The microphone cannot be used: This browser cannot record sound in a page.']);
  }
});

test('without audio in the browser open answers false and says so', async () => {
  const { mic, calls, open } = setup({ noAudio: true });
  assert.equal(await open(), false);
  assert.equal(mic.on, false);
  assert.deepEqual(calls.asked, []);
  assert.deepEqual(calls.status, ['Mic failed: This browser has no audio.']);
});

test('a recorder that does not load is told, and loaded again at the next open', async () => {
  const { mic, calls, open } = setup({ moduleFails: 1 });
  assert.equal(await open(), false);
  assert.deepEqual(calls.status, ['Mic failed: The recorder could not be loaded.']);
  assert.deepEqual(calls.asked, []);
  assert.equal(await open(), true);
  assert.deepEqual(calls.modules, [WORKLET, WORKLET]);
  assert.equal(mic.on, true);
});

test('a failure after the microphone was given gives it back', async () => {
  const { mic, calls, made, open } = setup({ wiringFails: true });
  assert.equal(await open(), false);
  assert.equal(mic.on, false);
  assert.ok(made.streams[0].tracks.every((t) => t.stopped), 'never leave the microphone open behind a failure');
  assert.ok(made.sources[0].disconnected);
  assert.deepEqual(calls.status, ['Mic failed: The recorder could not be made.']);
  assert.deepEqual(calls.notice, ['Mic problem | The microphone cannot be used: The recorder could not be made.']);
});

test('a second open while the first is under way is the same request', async () => {
  const { mic, calls, made, answer } = setup();
  const first = mic.open();
  const second = mic.open();
  assert.equal(first, second);
  await answer();
  assert.equal(await first, true);
  assert.equal(calls.asked.length, 1);
  assert.equal(made.streams.length, 1);
  assert.deepEqual(calls.status, ['Mic on']);
});

test('open on an open microphone answers true and asks nothing', async () => {
  const { mic, calls, made, open } = setup();
  await open();
  assert.equal(await mic.open(), true);
  assert.equal(calls.asked.length, 1);
  assert.equal(made.recorders.length, 1);
  assert.deepEqual(calls.status, ['Mic on']);
});

test('close stops the tracks and undoes the wiring', async () => {
  const { mic, calls, made, open } = setup();
  await open();
  mic.close();
  assert.equal(mic.on, false);
  assert.ok(made.streams[0].tracks.every((t) => t.stopped));
  assert.ok(made.sources[0].disconnected && made.recorders[0].disconnected && made.gains[0].disconnected);
  assert.equal(made.recorders[0].port.onmessage, null, 'a piece that was on its way reaches nobody');
  assert.deepEqual(calls.status, ['Mic on', 'Mic off']);
  assert.doesNotThrow(() => mic.close(), 'closing twice is fine');
  assert.deepEqual(calls.status, ['Mic on', 'Mic off']);
});

test('close tells the recorder to end, once', async () => {
  // A browser goes on calling a recorder for as long as the page lives, unless the recorder itself gives up.
  const { mic, made, open } = setup();
  await open();
  assert.deepEqual(made.recorders[0].port.told, [], 'nothing is said to it while the microphone is open');
  mic.close();
  assert.deepEqual(made.recorders[0].port.told, ['end']);
  mic.close();
  assert.deepEqual(made.recorders[0].port.told, ['end']);
});

test('every microphone that is closed ends its own recorder', async () => {
  const { mic, made, open } = setup();
  for (let i = 0; i < 3; i++) { await open(); mic.close(); }
  await open();
  assert.deepEqual(made.recorders.map((r) => r.port.told), [['end'], ['end'], ['end'], []]);
});

test('a failure after the recorder was made ends that recorder', async () => {
  const { mic, calls, made, open } = setup({ gainFails: true });
  assert.equal(await open(), false);
  assert.equal(mic.on, false);
  assert.equal(made.recorders.length, 1);
  assert.deepEqual(made.recorders[0].port.told, ['end']);
  assert.ok(made.recorders[0].disconnected);
  assert.ok(made.streams[0].tracks.every((t) => t.stopped));
  assert.deepEqual(calls.status, ['Mic failed: The gain could not be made.']);
});

test('a recorder that cannot be told to end does not keep the microphone from closing', async () => {
  const { mic, calls, made, open } = setup();
  await open();
  made.recorders[0].port.postMessage = () => { throw new Error('The port is closed.'); };
  assert.doesNotThrow(() => mic.close());
  assert.equal(mic.on, false);
  assert.ok(made.streams[0].tracks.every((t) => t.stopped));
  assert.ok(made.sources[0].disconnected && made.recorders[0].disconnected && made.gains[0].disconnected);
  assert.deepEqual(calls.status, ['Mic on', 'Mic off']);
});

// ---------- a microphone that ends by itself ----------

const STOPPED = 'Mic problem | The microphone stopped by itself. The room asks for it again the next time you talk.';

test('a microphone that ends by itself is closed, and the room says so', async () => {
  const { mic, calls, made, open } = setup();
  await open();
  made.streams[0].tracks[0].endsByItself();
  assert.equal(mic.on, false, 'the room must not go on believing that it hears');
  assert.equal(mic.rate(), 0);
  assert.equal(mic.level(), 0);
  assert.ok(made.streams[0].tracks.every((t) => t.stopped), 'the other track is given back too');
  assert.ok(made.sources[0].disconnected && made.recorders[0].disconnected && made.gains[0].disconnected);
  assert.deepEqual(made.recorders[0].port.told, ['end']);
  assert.deepEqual(calls.status, ['Mic on', 'Mic off']);
  assert.deepEqual(calls.notice, [STOPPED]);
});

test('any of the microphone\'s tracks ending closes it, and the room says so once', async () => {
  const { mic, calls, made, open } = setup();
  await open();
  made.streams[0].tracks[1].endsByItself();
  assert.equal(mic.on, false);
  made.streams[0].tracks[0].endsByItself();
  assert.deepEqual(calls.notice, [STOPPED]);
  assert.deepEqual(calls.status, ['Mic on', 'Mic off']);
});

test('after it ended by itself the microphone opens again, with a fresh one', async () => {
  const { mic, calls, made, open } = setup();
  await open();
  made.streams[0].tracks[0].endsByItself();
  assert.equal(await open(), true);
  assert.equal(mic.on, true);
  assert.equal(calls.asked.length, 2);
  assert.equal(made.sources[1].stream, made.streams[1]);
  made.recorders[1].port.onmessage({ data: Float32Array.from([0.5]) });
  assert.equal(calls.blocks.length, 1);
  assert.deepEqual(calls.status, ['Mic on', 'Mic off', 'Mic on']);
});

test('a microphone that the room closed says nothing when its track ends afterwards', async () => {
  const { mic, calls, made, open } = setup();
  await open();
  mic.close();
  made.streams[0].tracks[0].endsByItself();
  assert.deepEqual(calls.notice, []);
  assert.deepEqual(calls.status, ['Mic on', 'Mic off']);
});

test('an old microphone\'s end does not close the one that is open now', async () => {
  const { mic, calls, made, open } = setup();
  await open();
  mic.close();
  await open();
  made.streams[0].tracks[0].endsByItself(); // the first one's track, long given back
  assert.equal(mic.on, true);
  assert.ok(made.streams[1].tracks.every((t) => !t.stopped));
  assert.deepEqual(calls.notice, []);
  made.streams[1].tracks[0].endsByItself();
  assert.equal(mic.on, false);
  assert.deepEqual(calls.notice, [STOPPED]);
});

test('a microphone that was given back because nobody waited for it is not listened to', async () => {
  const { mic, calls, made, asked, answer } = setup();
  const opening = mic.open();
  await asked();
  mic.close();
  await answer();
  assert.equal(await opening, false);
  made.streams[0].tracks[0].endsByItself();
  assert.deepEqual(calls.notice, []);
  assert.deepEqual(calls.status, []);
});

test('closing a microphone that was never open says nothing', () => {
  const { mic, calls } = setup();
  mic.close();
  assert.deepEqual(calls.status, []);
});

test('after close the microphone opens again, with a fresh one', async () => {
  const { mic, calls, made, open } = setup();
  await open();
  mic.close();
  assert.equal(await open(), true);
  assert.equal(calls.asked.length, 2);
  assert.equal(made.sources[1].stream, made.streams[1]);
  assert.deepEqual(calls.modules, [WORKLET]);
  made.recorders[1].port.onmessage({ data: Float32Array.from([0.5]) });
  assert.equal(calls.blocks.length, 1);
});

test('close while the browser still asks: the microphone is given back as soon as it comes', async () => {
  const { mic, calls, made, asked, answer } = setup();
  const opening = mic.open();
  await asked();
  mic.close();
  await answer();
  assert.equal(await opening, false);
  assert.equal(mic.on, false);
  assert.ok(made.streams[0].tracks.every((t) => t.stopped));
  assert.deepEqual(made.recorders, []);
  assert.deepEqual(calls.status, [], 'no word about a microphone that was never on');
  assert.deepEqual(calls.notice, []);
});

test('an open after such a close asks anew', async () => {
  const { mic, calls, made, open, asked, answer } = setup();
  const first = mic.open();
  await asked();
  mic.close();
  const second = mic.open();
  assert.notEqual(first, second);
  await answer();
  assert.equal(await first, false);
  assert.equal(await second, true);
  assert.equal(mic.on, true);
  assert.equal(made.streams.filter((s) => s.tracks.every((t) => !t.stopped)).length, 1, 'exactly one microphone stays open');
  assert.equal(await open(), true);
});

test('a refusal that comes after a close is told to nobody', async () => {
  const { mic, calls, asked, answer } = setup({ refuse: new Error('Permission denied') });
  const opening = mic.open();
  await asked();
  mic.close();
  await answer();
  assert.equal(await opening, false);
  assert.deepEqual(calls.status, [], 'nobody waits for this microphone any more');
  assert.deepEqual(calls.notice, []);
});

test('close while the recorder still loads: the browser is not asked for the microphone at all', async () => {
  const { mic, calls } = setup();
  const opening = mic.open();
  mic.close(); // the recorder's file is still on its way
  for (let i = 0; i < 5; i++) await null;
  assert.deepEqual(calls.asked, [], 'no question about a microphone nobody waits for');
  assert.equal(await opening, false);
  assert.equal(mic.on, false);
  assert.deepEqual(calls.status, []);
  assert.deepEqual(calls.notice, []);
});

test('a recorder that fails to load after a close is told to nobody, and to the person at the next open', async () => {
  const { mic, calls, open } = setup({ moduleFails: 2 });
  const opening = mic.open();
  mic.close();
  assert.equal(await opening, false);
  assert.deepEqual(calls.status, []);
  assert.deepEqual(calls.notice, []);
  assert.equal(await open(), false);
  assert.deepEqual(calls.status, ['Mic failed: The recorder could not be loaded.']);
});

test('level is 0 while closed and follows the sound while open', async () => {
  const { mic, state, open } = setup({ swing: 13 });
  assert.equal(mic.level(), 0);
  await open();
  assert.ok(Math.abs(mic.level() - 0.609375) < 1e-9, String(mic.level()));
  state.swing = 0;
  assert.equal(mic.level(), 0);
  state.swing = 127;
  assert.equal(mic.level(), 1);
  mic.close();
  assert.equal(mic.level(), 0);
});

test('reading the level makes nothing new: the same 512 bytes are filled every time', async () => {
  const { mic, calls, open } = setup();
  await open();
  mic.level(); mic.level(); mic.level();
  assert.equal(calls.buffers.length, 3);
  assert.equal(calls.buffers[0].length, 512);
  assert.ok(calls.buffers[0] === calls.buffers[1] && calls.buffers[1] === calls.buffers[2]);
});

test('rate is the audio context\'s', async () => {
  for (const rate of [48000, 44100]) {
    const { mic, open } = setup({ rate });
    await open();
    assert.equal(mic.rate(), rate);
    mic.close();
    assert.equal(mic.rate(), 0);
  }
});

test('the waiting notice comes after 6 s in a session only', async () => {
  const inRoom = setup({ inSession: true });
  const opening = inRoom.mic.open();
  assert.deepEqual(inRoom.made.timers.map((t) => t.ms), [6000]);
  assert.deepEqual(inRoom.calls.notice, []);
  inRoom.made.timers[0].fn();
  assert.deepEqual(inRoom.calls.notice, ['Mic waiting | The browser has not answered yet. If no question about the microphone shows here, leave VR and answer it on the page.']);
  await inRoom.answer();
  assert.equal(await opening, true);

  const onPage = setup({ inSession: false });
  onPage.mic.open();
  onPage.made.timers.forEach((t) => t.fn());
  assert.deepEqual(onPage.calls.notice, [], 'on the flat page the question is in plain sight');
});

test('an answer within 6 seconds leaves no waiting notice behind', async () => {
  const { calls, made, open } = setup({ inSession: true });
  await open();
  made.timers[0].fn();
  assert.deepEqual(calls.notice, []);
});

test('the waiting notice of an earlier open does not speak for a later one', async () => {
  const { mic, calls, made, state, open } = setup({ inSession: true, refuse: new Error('Permission denied') });
  await open();           // refused at once
  state.refuse = null;
  mic.open();             // the second question is still open
  made.timers[0].fn();    // the first one's 6 seconds are over
  assert.equal(calls.notice.filter((n) => n.startsWith('Mic waiting')).length, 0);
  made.timers[1].fn();
  assert.equal(calls.notice.filter((n) => n.startsWith('Mic waiting')).length, 1);
});

test('open on an open microphone starts no wait', async () => {
  const { mic, made, open } = setup({ inSession: true });
  await open();
  await mic.open();
  assert.equal(made.timers.length, 1);
});

test('a microphone whose track is muted says so, and tells when it happens', async () => {
  const t = setup();
  const told = [];
  t.mic.onMute = () => told.push('mute');
  await t.open();
  assert.equal(t.mic.muted, false);
  t.made.streams[0].tracks[1].mutes();
  assert.equal(t.mic.muted, true);
  assert.deepEqual(told, ['mute']);
});

test('an older microphone\'s mute is told to nobody', async () => {
  const t = setup();
  const told = [];
  t.mic.onMute = () => told.push('mute');
  await t.open();
  t.mic.close();
  t.made.streams[0].tracks[0].mutes();
  assert.deepEqual(told, []);
  await t.open();
  t.made.streams[0].tracks[1].mutes(); // the first stream again: still not the one that is open
  assert.deepEqual(told, []);
  assert.equal(t.mic.muted, false, 'the new microphone is not muted');
});

test('a closed microphone is not muted', async () => {
  const t = setup();
  await t.open();
  t.made.streams[0].tracks[0].mutes();
  t.mic.close();
  assert.equal(t.mic.muted, false);
});
