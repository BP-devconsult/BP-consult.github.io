// The mic test, with a fake microphone and a fake audio context.
import test from 'node:test';
import assert from 'node:assert/strict';
import { awake, createMic, levelOf, MIC_ASK } from '../src/mic.js';

/** A wave that swings `swing` steps around the rest value 128. */
const wave = (swing, length = 512) => Uint8Array.from({ length }, (_, i) => 128 + (i % 2 ? swing : -swing));

function setup({ inSession = false, refuse = null, noAudio = false, swing = 13 } = {}) {
  const calls = { asked: [], status: [], notice: [], buffers: [] };
  const made = { streams: [], sources: [], analysers: [], gates: [], timers: [] };
  const state = { inSession, refuse, swing };

  function stream() {
    const tracks = [{ stopped: false, stop() { this.stopped = true; } }, { stopped: false, stop() { this.stopped = true; } }];
    const s = { tracks, getTracks: () => tracks };
    made.streams.push(s);
    return s;
  }
  const context = {
    createMediaStreamSource(s) {
      const source = { stream: s, to: null, disconnected: false, connect(node) { this.to = node; }, disconnect() { this.disconnected = true; } };
      made.sources.push(source);
      return source;
    },
    createAnalyser() {
      const analyser = {
        fftSize: 2048,
        getByteTimeDomainData(buffer) { calls.buffers.push(buffer); buffer.set(wave(state.swing, buffer.length)); },
      };
      made.analysers.push(analyser);
      return analyser;
    },
  };
  const mic = createMic({
    // Like the browser: the answer comes later. `gate` holds it back until the test lets it through.
    getUserMedia(constraints) {
      calls.asked.push(constraints);
      return new Promise((resolve, reject) => {
        made.gates.push(() => (state.refuse ? reject(state.refuse) : resolve(stream())));
      });
    },
    audioContext: () => { if (noAudio) throw new Error('This browser has no audio.'); return context; },
    inSession: () => state.inSession,
    later: (ms, fn) => made.timers.push({ ms, fn }),
    ui: {
      status: (text) => calls.status.push(text),
      notice: (title, body) => calls.notice.push(title + ' | ' + body),
    },
  });
  /** One press with the browser answering at once. */
  const press = () => { const done = mic.toggle(); made.gates.splice(0).forEach((open) => open()); return done; };
  return { mic, calls, made, state, press };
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

// ---------- the mic test ----------

test('the mic test starts switched off, at level 0', () => {
  const { mic, calls } = setup();
  assert.equal(mic.on, false);
  assert.equal(mic.level(), 0);
  assert.deepEqual(calls.asked, []);
});

test('a press asks the browser for the microphone, with echo and noise filtered', async () => {
  const { mic, calls, press } = setup();
  assert.equal(await press(), true);
  assert.deepEqual(calls.asked, [{ audio: { echoCancellation: true, noiseSuppression: true } }]);
  assert.deepEqual(calls.asked[0], MIC_ASK);
  assert.equal(mic.on, true);
  assert.deepEqual(calls.status, ['Mic on: talk and watch the orb']);
});

test('the microphone is wired to an analyser of 512 samples', async () => {
  const { made, press } = setup();
  await press();
  assert.equal(made.sources.length, 1);
  assert.equal(made.sources[0].stream, made.streams[0]);
  assert.equal(made.sources[0].to, made.analysers[0]);
  assert.equal(made.analysers[0].fftSize, 512);
});

test('the level follows the sound of the microphone', async () => {
  const { mic, state, press } = setup({ swing: 13 });
  await press();
  assert.ok(Math.abs(mic.level() - 0.609375) < 1e-9, String(mic.level()));
  state.swing = 0;
  assert.equal(mic.level(), 0);
  state.swing = 127;
  assert.equal(mic.level(), 1);
});

test('reading the level makes nothing new: the same 512 bytes are filled every time', async () => {
  const { mic, calls, press } = setup();
  await press();
  mic.level(); mic.level(); mic.level();
  assert.equal(calls.buffers.length, 3);
  assert.equal(calls.buffers[0].length, 512);
  assert.ok(calls.buffers[0] === calls.buffers[1] && calls.buffers[1] === calls.buffers[2]);
});

test('a second press switches the mic off: tracks stopped, wiring undone, level 0', async () => {
  const { mic, calls, made, press } = setup();
  await press();
  assert.equal(await press(), false);
  assert.equal(mic.on, false);
  assert.ok(made.streams[0].tracks.every((t) => t.stopped));
  assert.equal(made.sources[0].disconnected, true);
  assert.equal(mic.level(), 0);
  assert.deepEqual(calls.status, ['Mic on: talk and watch the orb', 'Mic off']);
  assert.equal(calls.asked.length, 1);
});

test('a third press switches it on again with a fresh microphone', async () => {
  const { mic, calls, made, press } = setup();
  await press(); await press();
  assert.equal(await press(), true);
  assert.equal(mic.on, true);
  assert.equal(calls.asked.length, 2);
  assert.equal(made.sources[1].stream, made.streams[1]);
  assert.ok(mic.level() > 0);
});

test('in the room the panel says how to use the mic test and how to stop it', async () => {
  const { calls, press } = setup({ inSession: true });
  await press();
  assert.deepEqual(calls.notice, ['Mic on | Talk and watch the orb pulse. Press A or X again to stop.']);
  await press();
  assert.deepEqual(calls.notice[1], 'Mic off | Press A or X to test it again.');
  assert.equal(calls.notice.length, 2);
});

test('on the flat page switching on and off writes nothing into the panel', async () => {
  const { calls, press } = setup({ inSession: false });
  await press(); await press();
  assert.deepEqual(calls.notice, []);
});

test('a refused microphone is reported on the page and in the panel, also outside the room', async () => {
  const { mic, calls, press } = setup({ refuse: new Error('Permission denied') });
  assert.equal(await press(), false);
  assert.equal(mic.on, false);
  assert.equal(mic.level(), 0);
  assert.deepEqual(calls.status, ['Mic failed: Permission denied']);
  assert.deepEqual(calls.notice, ['Mic problem | The browser did not give microphone access: Permission denied']);
});

test('a refusal without a text is reported by its name', async () => {
  const { calls, press } = setup({ refuse: { name: 'NotAllowedError', message: '' } });
  await press();
  assert.deepEqual(calls.status, ['Mic failed: NotAllowedError']);
});

test('after a refusal the next press asks again', async () => {
  const { mic, calls, state, press } = setup({ refuse: new Error('Permission denied') });
  await press();
  state.refuse = null;
  assert.equal(await press(), true);
  assert.equal(mic.on, true);
  assert.equal(calls.asked.length, 2);
});

test('a press while the browser still asks is not a second request', async () => {
  const { mic, calls, made } = setup();
  const first = mic.toggle();
  const second = mic.toggle();
  assert.equal(calls.asked.length, 1);
  assert.equal(mic.on, false);
  made.gates.splice(0).forEach((open) => open());
  assert.equal(await first, true);
  assert.equal(await second, true);
  assert.equal(mic.on, true);
  assert.equal(made.streams.length, 1);
  assert.deepEqual(calls.status, ['Mic on: talk and watch the orb']);
});

test('in the room, a microphone question that gets no answer for 6 seconds is explained in the panel', async () => {
  const { mic, calls, made } = setup({ inSession: true });
  const pressed = mic.toggle();
  assert.deepEqual(made.timers.map((t) => t.ms), [6000]);
  assert.deepEqual(calls.notice, []);
  made.timers[0].fn();
  assert.deepEqual(calls.notice, ['Mic waiting | The browser has not answered yet. If no question about the microphone shows here, leave VR and answer it on the page.']);
  made.gates.splice(0).forEach((open) => open());
  assert.equal(await pressed, true);
  assert.equal(mic.on, true);
});

test('an answer within 6 seconds leaves no waiting notice behind', async () => {
  const { calls, made, press } = setup({ inSession: true });
  await press();
  made.timers[0].fn();
  assert.deepEqual(calls.notice, ['Mic on | Talk and watch the orb pulse. Press A or X again to stop.']);
});

test('the waiting notice of an earlier press does not speak for a later one', async () => {
  const { mic, calls, made, state, press } = setup({ inSession: true, refuse: new Error('Permission denied') });
  await press();          // refused at once
  state.refuse = null;
  mic.toggle();           // the second question is still open
  made.timers[0].fn();    // the first press's 6 seconds are over
  assert.equal(calls.notice.filter((n) => n.startsWith('Mic waiting')).length, 0);
  made.timers[1].fn();
  assert.equal(calls.notice.filter((n) => n.startsWith('Mic waiting')).length, 1);
});

test('on the flat page, where the question is in plain sight, there is no waiting notice', () => {
  const { mic, calls, made } = setup({ inSession: false });
  mic.toggle();
  made.timers.forEach((t) => t.fn());
  assert.deepEqual(calls.notice, []);
});

test('switching the mic off starts no wait', async () => {
  const { made, press } = setup({ inSession: true });
  await press();
  await press();
  assert.equal(made.timers.length, 1);
});

test('without audio in the browser the microphone is not left open', async () => {
  const { mic, calls, made, press } = setup({ noAudio: true });
  assert.equal(await press(), false);
  assert.equal(mic.on, false);
  assert.ok(made.streams[0].tracks.every((t) => t.stopped));
  assert.deepEqual(calls.status, ['Mic failed: This browser has no audio.']);
});
