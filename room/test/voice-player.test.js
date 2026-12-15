// The orb's voice, with a stand-in audio context whose clock the test moves by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createVoicePlayer } from '../src/voice/player.js';

/** A wave that swings `swing` steps around the rest value 128. */
const wave = (swing, length) => Uint8Array.from({ length }, (_, i) => 128 + (i % 2 ? swing : -swing));
/** A piece of sound: `seconds` long at `rate`, every sample `value`. */
const piece = (seconds, rate = 22050, value = 8192) => new Int16Array(Math.round(seconds * rate)).fill(value);

function setup({ state = 'running', swing = 13 } = {}) {
  const made = { buffers: [], sources: [], analysers: [], asked: { context: 0, output: 0 }, levelBuffers: [] };
  const speakers = { name: 'the way to the orb' };
  const ctx = {
    currentTime: 10,
    state,
    swing,
    resumed: 0,
    resume() { ctx.resumed++; ctx.state = 'running'; return Promise.resolve(); },
    createBuffer(channels, length, sampleRate) {
      if (length === 0) throw new Error('A buffer needs at least one sample.'); // as a browser does
      const data = new Float32Array(length);
      const buffer = { channels, length, sampleRate, duration: length / sampleRate, getChannelData: () => data };
      made.buffers.push(buffer);
      return buffer;
    },
    createBufferSource() {
      const source = {
        buffer: null, to: [], startedAt: null, stopped: false, disconnected: false, onended: null,
        connect(node) { source.to.push(node); },
        disconnect() { source.disconnected = true; },
        start(at) { source.startedAt = at; },
        stop() { source.stopped = true; },
      };
      made.sources.push(source);
      return source;
    },
    createAnalyser() {
      const analyser = {
        fftSize: 2048, to: [],
        connect(node) { analyser.to.push(node); },
        getByteTimeDomainData(buffer) { made.levelBuffers.push(buffer); buffer.set(wave(ctx.swing, buffer.length)); },
      };
      made.analysers.push(analyser);
      return analyser;
    },
  };
  const player = createVoicePlayer({
    context: () => { made.asked.context++; return ctx; },
    output: () => { made.asked.output++; return speakers; },
  });
  /** Moves the audio clock to `time` and lets every piece that is over by then say so, as a browser does. */
  function clockTo(time) {
    ctx.currentTime = time;
    for (const source of made.sources) {
      if (source.startedAt === null || source.over) continue;
      if (source.stopped || source.startedAt + source.buffer.duration <= time) {
        source.over = true;
        if (source.onended) source.onended();
      }
    }
  }
  return { player, ctx, made, speakers, clockTo };
}
const near = (a, b) => Math.abs(a - b) < 1e-9;

test('a new player is silent and has touched nothing', () => {
  const t = setup();
  assert.equal(t.player.speaking, false);
  assert.equal(t.player.level(), 0);
  assert.deepEqual(t.made.asked, { context: 0, output: 0 });
  assert.deepEqual(t.made.analysers, []);
});

test('pieces play one after the other without a gap', () => {
  const t = setup();
  t.player.start(1, 22050);
  t.player.audio(1, piece(1));
  t.player.audio(1, piece(0.5));
  t.player.audio(1, piece(0.25));
  const [a, b, c] = t.made.sources;
  assert.ok(near(a.startedAt, 10.06), 'the first piece starts 0.06 s from now: ' + a.startedAt);
  assert.ok(near(b.startedAt, 11.06), 'the second where the first ends: ' + b.startedAt);
  assert.ok(near(c.startedAt, 11.56), 'the third where the second ends: ' + c.startedAt);
  assert.deepEqual(t.made.sources.map((s) => s.buffer), t.made.buffers);
});

test('a piece becomes a buffer at the voice\'s own rate, with samples from -1 to 1', () => {
  const t = setup();
  t.player.start(1, 16000);
  t.player.audio(1, Int16Array.from([0, 16384, -32768, 32767]));
  const [buffer] = t.made.buffers;
  assert.deepEqual([buffer.channels, buffer.length, buffer.sampleRate], [1, 4, 16000]);
  assert.deepEqual(Array.from(buffer.getChannelData(0)), [0, 0.5, -1, 32767 / 32768].map(Math.fround));
});

test('the voice goes through one meter to the output', () => {
  const t = setup();
  t.player.start(1, 22050);
  t.player.audio(1, piece(1));
  t.player.audio(1, piece(1));
  t.player.end(1);
  t.player.start(2, 22050);
  t.player.audio(2, piece(1));
  const [analyser] = t.made.analysers;
  assert.equal(t.made.analysers.length, 1, 'one meter for every voice');
  assert.equal(analyser.fftSize, 512);
  assert.deepEqual(analyser.to, [t.speakers]);
  assert.ok(t.made.sources.every((s) => s.to.length === 1 && s.to[0] === analyser));
  assert.equal(t.made.asked.output, 1);
});

test('a late piece starts from now', () => {
  const t = setup();
  t.player.start(1, 22050);
  t.player.audio(1, piece(1)); // plays from 10.06 to 11.06
  t.clockTo(12); // the next piece took the engine too long
  t.player.audio(1, piece(1));
  t.player.audio(1, piece(1));
  const [, late, next] = t.made.sources;
  assert.ok(near(late.startedAt, 12.06), 'not in the past: ' + late.startedAt);
  assert.ok(near(next.startedAt, 13.06), 'and the one after it does not pile up on it: ' + next.startedAt);
  assert.equal(t.player.speaking, true, 'a pause in the middle of a voice is not its end');
  assert.equal(t.player.speaking, true);
});

test('sound for another id is dropped', () => {
  const t = setup();
  t.player.audio(1, piece(1)); // no voice was announced
  t.player.start(1, 22050);
  t.player.audio(2, piece(1));
  assert.deepEqual(t.made.sources, []);
  assert.deepEqual(t.made.buffers, []);
});

test('an empty piece makes no sound and does no harm', () => {
  const t = setup();
  t.player.start(1, 22050);
  assert.doesNotThrow(() => t.player.audio(1, new Int16Array(0)));
  assert.deepEqual(t.made.sources, []);
});

test('speaking lasts until the last piece has ended', () => {
  const t = setup();
  t.player.start(1, 22050);
  assert.equal(t.player.speaking, true);
  t.player.audio(1, piece(1)); // to 11.06
  t.player.audio(1, piece(1)); // to 12.06
  t.player.end(1);
  assert.equal(t.player.speaking, true, 'the bridge is done, the sound is not');
  t.clockTo(11.5);
  assert.equal(t.player.speaking, true);
  t.clockTo(12.1);
  assert.equal(t.player.speaking, false);
  t.clockTo(20);
  assert.equal(t.player.speaking, false);
});

test('all sound played is not the end while the bridge has not said so', () => {
  const t = setup();
  t.player.start(1, 22050);
  t.player.audio(1, piece(1));
  t.clockTo(11.5);
  assert.equal(t.player.speaking, true);
  t.player.end(1);
  assert.equal(t.player.speaking, false);
});

test('end before any sound is done at once', () => {
  const t = setup();
  t.player.start(1, 22050);
  t.player.end(1);
  assert.equal(t.player.speaking, false);
});

test('an end for a voice that never began is taken calmly', () => {
  const t = setup();
  assert.doesNotThrow(() => t.player.end(7)); // the bridge tells a problem with a text that made no sound
  assert.equal(t.player.speaking, false);
  t.player.start(1, 22050);
  t.player.end(7);
  assert.equal(t.player.speaking, true);
});

test('stop silences everything at once', () => {
  const t = setup();
  t.player.start(1, 22050);
  t.player.audio(1, piece(1));
  t.player.audio(1, piece(1));
  t.clockTo(10.5);
  t.player.stop();
  assert.equal(t.player.speaking, false);
  assert.ok(t.made.sources.every((s) => s.stopped));
  assert.equal(t.player.level(), 0);
  t.clockTo(10.6); // the browser tells that the stopped pieces are over
  t.player.stop();
  t.player.end(1);
  assert.equal(t.player.speaking, false);
});

test('after a stop the rest of that voice is dropped', () => {
  const t = setup();
  t.player.start(1, 22050);
  t.player.audio(1, piece(1));
  t.player.stop();
  t.player.audio(1, piece(1)); // was on its way when the person pressed
  assert.equal(t.made.sources.length, 1);
  assert.equal(t.player.speaking, false);
});

test('a piece that is over is not stopped again', () => {
  const t = setup();
  t.player.start(1, 22050);
  t.player.audio(1, piece(1)); // to 11.06
  t.player.audio(1, piece(1)); // to 12.06
  t.clockTo(11.5);
  t.player.stop();
  const [first, second] = t.made.sources;
  assert.equal(first.stopped, false);
  assert.equal(second.stopped, true);
});

test('stop while nothing plays does nothing', () => {
  const t = setup();
  t.player.stop();
  assert.equal(t.player.speaking, false);
  assert.deepEqual(t.made.asked, { context: 0, output: 0 });
});

test('a voice that follows another plays after it, and the one before is not cut', () => {
  const t = setup();
  t.player.start(1, 22050);
  t.player.audio(1, piece(2)); // to 12.06
  t.player.end(1); // the bridge has sent all of it, and goes on to the next text
  t.clockTo(10.5);
  t.player.start(2, 16000);
  t.player.audio(2, piece(1, 16000));
  const [first, second] = t.made.sources;
  assert.equal(first.stopped, false);
  assert.ok(near(second.startedAt, 12.06), String(second.startedAt));
  assert.equal(second.buffer.sampleRate, 16000);
  t.clockTo(12.5);
  assert.equal(t.player.speaking, true);
  assert.equal(t.player.speaking, true, 'no pause between the two');
  t.player.end(2);
  t.clockTo(13.1);
  assert.equal(t.player.speaking, false);
});

test('once a new voice began, sound for the one before is dropped', () => {
  const t = setup();
  t.player.start(1, 22050);
  t.player.start(2, 22050); // without an end for the first
  t.player.audio(1, piece(1));
  assert.deepEqual(t.made.sources, []);
  t.player.end(1);
  assert.equal(t.player.speaking, true, 'the first voice\'s end is not the second\'s');
  t.player.end(2);
  assert.equal(t.player.speaking, false);
});

test('a voice can begin again after the one before is done', () => {
  const t = setup();
  t.player.start(1, 22050);
  t.player.audio(1, piece(1));
  t.player.end(1);
  t.clockTo(11.1);
  assert.equal(t.player.speaking, false);
  t.clockTo(30);
  t.player.start(2, 22050);
  t.player.audio(2, piece(1));
  assert.ok(near(t.made.sources[1].startedAt, 30.06), 'from now, not from where the first one ended');
  t.player.end(2);
  t.clockTo(31.1);
  assert.equal(t.player.speaking, false);
});

test('after a stop the next voice starts from now', () => {
  const t = setup();
  t.player.start(1, 22050);
  t.player.audio(1, piece(5)); // would have lasted until 15.06
  t.player.stop();
  t.player.start(2, 22050);
  t.player.audio(2, piece(1));
  assert.ok(near(t.made.sources[1].startedAt, 10.06), String(t.made.sources[1].startedAt));
});

test('a sleeping audio context is woken', () => {
  const t = setup({ state: 'suspended' });
  t.player.start(1, 22050);
  assert.equal(t.ctx.resumed, 1);

  const awake = setup({ state: 'running' });
  awake.player.start(1, 22050);
  assert.equal(awake.ctx.resumed, 0);
});

test('level follows what plays and is 0 when silent', () => {
  const t = setup({ swing: 13 });
  assert.equal(t.player.level(), 0);
  t.player.start(1, 22050);
  t.player.audio(1, piece(1));
  assert.ok(near(t.player.level(), 0.609375), String(t.player.level()));
  t.ctx.swing = 127;
  assert.equal(t.player.level(), 1);
  t.ctx.swing = 0;
  assert.equal(t.player.level(), 0);
  t.ctx.swing = 13;
  t.player.end(1);
  t.clockTo(11.1);
  assert.equal(t.player.level(), 0, 'silent again');
});

test('reading the level makes nothing new: the same 512 bytes are filled every time', () => {
  const t = setup();
  t.player.start(1, 22050);
  t.player.audio(1, piece(1));
  t.player.level(); t.player.level(); t.player.level();
  assert.equal(t.made.levelBuffers.length, 3);
  assert.equal(t.made.levelBuffers[0].length, 512);
  assert.ok(t.made.levelBuffers[0] === t.made.levelBuffers[1] && t.made.levelBuffers[1] === t.made.levelBuffers[2]);
});

test('finish lets what has arrived play to its end and drops what comes after', () => {
  const t = setup();
  t.player.start(1, 22050);
  t.player.audio(1, piece(1)); // to 11.06
  t.player.audio(1, piece(1)); // to 12.06
  t.player.finish();
  assert.equal(t.player.speaking, true, 'the sound that is here is still to be heard');
  assert.ok(t.made.sources.every((s) => !s.stopped), 'no piece was stopped');
  t.player.audio(1, piece(1)); // was on its way when the bridge stopped
  assert.equal(t.made.sources.length, 2, 'a third piece makes no sound');
  t.clockTo(11.5);
  assert.equal(t.player.speaking, true);
  t.clockTo(12.1);
  assert.equal(t.player.speaking, false);
});

test('finish while nothing plays does nothing', () => {
  const t = setup();
  assert.doesNotThrow(() => t.player.finish());
  assert.equal(t.player.speaking, false);
  assert.deepEqual(t.made.asked, { context: 0, output: 0 });
});
