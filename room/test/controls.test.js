// What the controller buttons and the right thumbstick do, with fake controllers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createControls, createStickSteps } from '../src/controls.js';

/** A controller as the SDK hands it over: buttons that went down this frame, buttons that are held, the thumbstick. */
function pad({ down = [], held = [], stick = { x: 0, y: 0 } } = {}) {
  return {
    getButtonDown: (id) => down.includes(id),
    getButtonPressed: (id) => held.includes(id) || down.includes(id),
    getAxesValues: (id) => (id === 'xr-standard-thumbstick' ? stick : undefined),
  };
}

function setup({ inSession = true } = {}) {
  const calls = [];
  const state = { inSession };
  const controls = createControls({
    inSession: () => state.inSession,
    talk: (held) => calls.push(held ? 'talk' : 'quiet'),
    nextSpace: () => calls.push('space'),
    scroll: (step) => calls.push('scroll ' + step),
  });
  return { controls, calls, state };
}

// ---------- the thumbstick as single steps ----------

test('a stick at rest gives no step', () => {
  const step = createStickSteps();
  assert.equal(step(0), 0);
  assert.equal(step(0.1), 0);
});

test('a push up gives one step back, however long it is held', () => {
  const step = createStickSteps();
  assert.equal(step(-1), -1);
  assert.equal(step(-1), 0);
  assert.equal(step(-0.9), 0);
});

test('a push down gives one step forward', () => {
  const step = createStickSteps();
  assert.equal(step(1), 1);
  assert.equal(step(1), 0);
});

test('the next push counts only after the stick came back to the middle', () => {
  const step = createStickSteps();
  assert.equal(step(-1), -1);
  assert.equal(step(-0.5), 0); // half way back: still the same push
  assert.equal(step(-0.9), 0);
  assert.equal(step(-0.2), 0); // back in the middle
  assert.equal(step(-1), -1);
});

test('a half push is no step', () => {
  const step = createStickSteps();
  assert.equal(step(-0.6), 0);
  assert.equal(step(0.7), 0);
});

test('a flick from up straight to down is a step in the new direction', () => {
  const step = createStickSteps();
  assert.equal(step(-1), -1);
  assert.equal(step(1), 1);
  assert.equal(step(1), 0);
});

test('a stick value that is no number gives no step', () => {
  const step = createStickSteps();
  assert.equal(step(undefined), 0);
  assert.equal(step(NaN), 0);
});

// ---------- buttons ----------

test('holding A talks, letting go stops', () => {
  const { controls, calls } = setup();
  const held = { left: pad(), right: pad({ held: ['a-button'] }) };
  const free = { left: pad(), right: pad() };
  controls.poll(held);
  assert.deepEqual(calls, ['talk']);
  controls.poll(held);
  controls.poll(held);
  assert.deepEqual(calls, ['talk'], 'told once, however long it is held');
  controls.poll(free);
  assert.deepEqual(calls, ['talk', 'quiet']);
  controls.poll(free);
  assert.deepEqual(calls, ['talk', 'quiet'], 'and once when it is let go');
});

test('X on the left hand does the same', () => {
  const { controls, calls } = setup();
  controls.poll({ left: pad({ held: ['x-button'] }), right: pad() });
  controls.poll({ left: pad(), right: pad() });
  assert.deepEqual(calls, ['talk', 'quiet']);
});

test('both held, one released: still talking', () => {
  const { controls, calls } = setup();
  controls.poll({ left: pad({ held: ['x-button'] }), right: pad() });
  controls.poll({ left: pad({ held: ['x-button'] }), right: pad({ held: ['a-button'] }) });
  controls.poll({ left: pad(), right: pad({ held: ['a-button'] }) });
  assert.deepEqual(calls, ['talk']);
  controls.poll({ left: pad(), right: pad() });
  assert.deepEqual(calls, ['talk', 'quiet']);
});

test('a session that ends while held stops talking', () => {
  const { controls, calls, state } = setup();
  const frozen = { left: pad(), right: pad({ held: ['a-button'] }) }; // the SDK keeps the controller as it last was
  controls.poll(frozen);
  state.inSession = false;
  controls.poll(frozen);
  controls.poll(frozen);
  assert.deepEqual(calls, ['talk', 'quiet']);
});

test('controllers that go away while held stop talking', () => {
  for (const gone of [{ left: undefined, right: undefined }, {}, undefined]) {
    const { controls, calls } = setup();
    controls.poll({ left: pad(), right: pad({ held: ['a-button'] }) });
    controls.poll(gone); // the hands took over, or the headset's menu came up
    assert.deepEqual(calls, ['talk', 'quiet']);
  }
});

test('outside a session nothing talks', () => {
  const { controls, calls } = setup({ inSession: false });
  controls.poll({ left: pad({ held: ['x-button'] }), right: pad({ held: ['a-button'] }) });
  assert.deepEqual(calls, []);
});

test('A or X talk, B and Y do not', () => {
  const { controls, calls } = setup();
  controls.poll({ left: pad({ held: ['y-button'] }), right: pad({ held: ['b-button'] }) });
  assert.deepEqual(calls, []);
});

test('B on the right controller switches to the next space', () => {
  const { controls, calls } = setup();
  controls.poll({ left: pad(), right: pad({ down: ['b-button'] }) });
  assert.deepEqual(calls, ['space']);
});

test('Y on the left controller switches to the next space', () => {
  const { controls, calls } = setup();
  controls.poll({ left: pad({ down: ['y-button'] }), right: pad() });
  assert.deepEqual(calls, ['space']);
});

test('a frame without a new press does nothing', () => {
  const { controls, calls } = setup();
  controls.poll({ left: pad(), right: pad() });
  assert.deepEqual(calls, []);
});

test('the trigger, the grip and a click of the stick do nothing here', () => {
  const { controls, calls } = setup();
  const others = ['xr-standard-trigger', 'xr-standard-squeeze', 'xr-standard-thumbstick', 'thumbrest', 'menu'];
  controls.poll({ left: pad({ down: others }), right: pad({ down: others }) });
  controls.poll({ left: pad({ held: others }), right: pad({ held: others }) });
  assert.deepEqual(calls, []);
});

// ---------- the right thumbstick scrolls the chat ----------

test('the right stick pushed up scrolls one entry back, once per push', () => {
  const { controls, calls } = setup();
  const up = { left: pad(), right: pad({ stick: { x: 0, y: -1 } }) };
  controls.poll(up);
  controls.poll(up);
  controls.poll(up);
  assert.deepEqual(calls, ['scroll -1']);
});

test('the right stick pushed down scrolls one entry forward', () => {
  const { controls, calls } = setup();
  controls.poll({ left: pad(), right: pad({ stick: { x: 0, y: 1 } }) });
  assert.deepEqual(calls, ['scroll 1']);
});

test('two pushes with the stick let go in between scroll two entries', () => {
  const { controls, calls } = setup();
  const up = { left: pad(), right: pad({ stick: { x: 0, y: -1 } }) };
  const rest = { left: pad(), right: pad() };
  controls.poll(up);
  controls.poll(rest);
  controls.poll(up);
  assert.deepEqual(calls, ['scroll -1', 'scroll -1']);
});

test('the left stick does nothing: the room has no walking', () => {
  const { controls, calls } = setup();
  controls.poll({ left: pad({ stick: { x: 1, y: -1 } }), right: pad() });
  assert.deepEqual(calls, []);
});

test('the right stick pushed sideways does nothing', () => {
  const { controls, calls } = setup();
  controls.poll({ left: pad(), right: pad({ stick: { x: 1, y: 0.2 } }) });
  assert.deepEqual(calls, []);
});

// ---------- what is not there ----------

test('missing controllers are fine', () => {
  const { controls, calls } = setup();
  controls.poll({ left: undefined, right: undefined });
  controls.poll({});
  controls.poll(undefined);
  assert.deepEqual(calls, []);
});

test('a hand, which has no thumbstick, is fine', () => {
  const { controls, calls } = setup();
  const hand = { getButtonDown: () => false, getButtonPressed: () => false, getAxesValues: () => undefined };
  controls.poll({ left: hand, right: hand });
  assert.deepEqual(calls, []);
});

test('outside a session nothing is read: the SDK keeps the last state of a controller after the session ended', () => {
  const { controls, calls, state } = setup({ inSession: false });
  const frozen = { left: pad({ down: ['x-button', 'y-button'] }), right: pad({ down: ['a-button', 'b-button'], stick: { x: 0, y: -1 } }) };
  controls.poll(frozen);
  controls.poll(frozen);
  assert.deepEqual(calls, []);
  state.inSession = true;
  controls.poll(frozen);
  assert.deepEqual(calls.slice().sort(), ['scroll -1', 'space', 'space', 'talk']);
});
