// The chime: soft sine notes on the audio clock, never over the person's talking, never stacked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChimer, playChime } from '../src/agents/chime.js';
import { CHIMES, CHIME_GAIN } from '../src/agents/state-look.js';

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

function fakeContext() {
  const ctx = { currentTime: 10, oscillators: [], gains: [] };
  ctx.createOscillator = () => {
    const o = { type: '', frequency: { value: 0 }, calls: [], connected: null };
    o.connect = (to) => { o.connected = to; };
    o.start = (t) => o.calls.push(['start', t]);
    o.stop = (t) => o.calls.push(['stop', t]);
    ctx.oscillators.push(o);
    return o;
  };
  ctx.createGain = () => {
    const g = { calls: [], connected: null, gain: {} };
    g.connect = (to) => { g.connected = to; };
    g.gain.setValueAtTime = (v, t) => g.calls.push(['set', v, t]);
    g.gain.linearRampToValueAtTime = (v, t) => g.calls.push(['linear', v, t]);
    g.gain.exponentialRampToValueAtTime = (v, t) => g.calls.push(['exp', v, t]);
    ctx.gains.push(g);
    return g;
  };
  return ctx;
}

test('a chime is one soft sine note after another, on the audio clock', () => {
  const ctx = fakeContext();
  const out = { name: 'out' };
  assert.equal(playChime(ctx, out, CHIMES.done, CHIME_GAIN), 3);
  assert.equal(ctx.oscillators.length, 3);
  assert.deepEqual(ctx.oscillators.map((o) => o.type), ['sine', 'sine', 'sine']);
  assert.deepEqual(ctx.oscillators.map((o) => o.frequency.value), [523.25, 659.25, 783.99]);
  const first = ctx.oscillators[0].calls;
  close(first[0][1], 10.02);
  assert.equal(first[0][0], 'start');
  close(first[1][1], 10.16);
  assert.equal(first[1][0], 'stop');
  close(ctx.oscillators[2].calls[0][1], 10.28);
  CHIMES.done.forEach((note, i) => {
    const [set, up, down] = ctx.gains[i].calls;
    const t0 = 10.02 + note.at;
    assert.deepEqual([set[0], set[1]], ['set', 0]);
    close(set[2], t0);
    assert.equal(up[1], CHIME_GAIN);
    close(up[2], t0 + 0.01);
    assert.equal(down[1], 0.0001);
    close(down[2], t0 + note.seconds);
    assert.equal(ctx.gains[i].connected, out);
    assert.equal(ctx.oscillators[i].connected, ctx.gains[i]);
  });
});

function chimer(over = {}) {
  const ctx = fakeContext();
  return { ctx, ...createChimer({ context: () => ctx, output: () => ({}), talking: () => false, now: () => 5, chimes: CHIMES, gain: CHIME_GAIN, ...over }) };
}

test("a chime never plays over the person's talking, and is dropped", () => {
  let talking = true;
  const c = chimer({ talking: () => talking });
  assert.equal(c.chime('blocked'), 'talking');
  assert.equal(c.ctx.oscillators.length, 0);
  talking = false;
  assert.equal(c.ctx.oscillators.length, 0);
  assert.equal(c.chime('blocked'), 'played');
});

test('two chimes at once do not stack', () => {
  let t = 5;
  const c = chimer({ now: () => t });
  assert.equal(c.chime('blocked'), 'played');
  t = 5.3;
  assert.equal(c.chime('done'), 'busy');
  t = 5.61;
  assert.equal(c.chime('done'), 'played');
});

test('an unknown chime is not played', () => {
  const c = chimer();
  assert.equal(c.chime('working'), 'unknown');
  assert.equal(c.chime('toString'), 'unknown');
  assert.equal(c.ctx.oscillators.length, 0);
});

test('the audio context is asked for at the first chime only', () => {
  let contexts = 0;
  let outputs = 0;
  let t = 0;
  const ctx = fakeContext();
  const c = createChimer({
    context: () => { contexts++; return ctx; }, output: () => { outputs++; return {}; },
    talking: () => false, now: () => t, chimes: CHIMES, gain: CHIME_GAIN,
  });
  assert.deepEqual([contexts, outputs], [0, 0]);
  c.chime('done');
  t = 2;
  c.chime('blocked');
  assert.deepEqual([contexts, outputs], [1, 1]);
});
