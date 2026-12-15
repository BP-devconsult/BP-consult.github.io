// What the controller buttons and the right thumbstick do, with fake controllers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createControls, MAX_STEP } from '../src/controls.js';
import { buttonsFor } from '../src/controls-list.js';

/** A controller as the SDK hands it over: buttons that went down this frame, buttons that are held, the thumbstick. */
function pad({ down = [], held = [], stick = { x: 0, y: 0 } } = {}) {
  return {
    getButtonDown: (id) => down.includes(id),
    getButtonPressed: (id) => held.includes(id) || down.includes(id),
    getAxesValues: (id) => (id === 'xr-standard-thumbstick' ? stick : undefined),
  };
}

/** The room's chat, as far as the stick sees it: an offset that `scroll(rows)` moves, at an end it stops. */
function setup({ inSession = true, at = 0 } = {}) {
  const calls = [];
  const state = { inSession, at, steps: [], asked: 0 };
  const controls = createControls({
    inSession: () => state.inSession,
    talk: (held) => calls.push(held ? 'talk' : 'quiet'),
    settings: () => calls.push('settings'),
    scroll: (rows) => {
      state.steps.push(rows);
      const next = Math.min(100, Math.max(0, state.at - rows));
      state.at = Math.abs(next - Math.round(next)) < 1e-6 ? Math.round(next) : next;
    },
    offset: () => { state.asked++; return state.at; },
  });
  return { controls, calls, state };
}

/** Polls with the pads `pads` from second `from` up to second `to`, 72 frames a second. */
function frames(controls, pads, from, to, fps = 72) {
  for (let i = Math.round(from * fps); i < Math.round(to * fps); i++) controls.poll(pads, i / fps);
}
const flick = (y) => ({ left: pad(), right: pad({ stick: { x: 0, y } }) });
const rest = { left: pad(), right: pad() };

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

test('B on the right controller opens Settings', () => {
  const { controls, calls } = setup();
  controls.poll({ left: pad(), right: pad({ down: ['b-button'] }) });
  assert.deepEqual(calls, ['settings']);
});

test('Y on the left controller opens Settings', () => {
  const { controls, calls } = setup();
  controls.poll({ left: pad({ down: ['y-button'] }), right: pad() });
  assert.deepEqual(calls, ['settings']);
});

test('the buttons are the ones the list of controls names', () => {
  const { controls, calls } = setup();
  controls.poll({ left: pad({ down: [buttonsFor('settings')[0]] }), right: pad() });
  assert.deepEqual(calls, ['settings']);
  controls.poll({ left: pad(), right: pad({ held: [buttonsFor('talk')[0]] }) });
  assert.deepEqual(calls, ['settings', 'talk']);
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

// ---------- the right thumbstick glides the chat ----------

test('the right stick flicked up glides the chat one row back, in steps no larger than a third of a row', () => {
  const { controls, state } = setup({ at: 0 });
  frames(controls, flick(-1), 0, 0.1);
  frames(controls, rest, 0.1, 1);
  assert.equal(state.at, 1);
  assert.ok(state.steps.length > 3);
  assert.ok(state.steps.every((d) => d < 0 && d >= -(MAX_STEP + 1e-9)), state.steps.join(' '));
});

test('the right stick pulled down glides one row forward', () => {
  const { controls, state } = setup({ at: 3 });
  frames(controls, flick(1), 0, 0.1);
  frames(controls, rest, 0.1, 1);
  assert.equal(state.at, 2);
});

test('two flicks with the stick let go in between glide two rows', () => {
  const { controls, state } = setup({ at: 0 });
  frames(controls, flick(-1), 0, 0.1);
  frames(controls, rest, 0.1, 0.2);
  frames(controls, flick(-1), 0.2, 0.3);
  frames(controls, rest, 0.3, 1.5);
  assert.equal(state.at, 2);
});

test('a push that is held scrolls on, and the chat rests on a whole row after the stick is let go', () => {
  const { controls, state } = setup({ at: 0 });
  frames(controls, flick(-1), 0, 1.5);
  assert.ok(state.at > 5, String(state.at));
  frames(controls, rest, 1.5, 2.5);
  assert.ok(Number.isInteger(state.at), String(state.at));
  const there = state.at;
  frames(controls, rest, 2.5, 3);
  assert.equal(state.at, there);
});

test('a scroll that is under way when the session ends still comes to rest on a whole row, and no button is read any more', () => {
  const { controls, calls, state } = setup({ at: 0 });
  frames(controls, flick(-1), 0, 0.6);
  assert.ok(!Number.isInteger(state.at) || state.at > 0);
  state.inSession = false;
  const ended = state.at;
  const stuck = { left: pad(), right: pad({ down: ['b-button'], stick: { x: 0, y: -1 } }) };
  frames(controls, stuck, 0.6, 1.6);
  assert.ok(Number.isInteger(state.at), String(state.at));
  assert.ok(Math.abs(state.at - ended) < 1, state.at + ' from ' + ended);
  assert.ok(!calls.includes('settings'));
});

test("the chat's offset is asked in every frame, also outside a session", () => {
  const { controls, state } = setup({ inSession: false });
  frames(controls, rest, 0, 0.5);
  assert.equal(state.asked, 36);
  controls.poll(undefined, 1);
  assert.equal(state.asked, 37);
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
  const { controls, calls, state } = setup({ inSession: false, at: 5 });
  const frozen = { left: pad({ down: ['x-button', 'y-button'] }), right: pad({ down: ['a-button', 'b-button'], stick: { x: 0, y: -1 } }) };
  controls.poll(frozen, 0);
  controls.poll(frozen, 0.1);
  assert.deepEqual(calls, []);
  assert.deepEqual(state.steps, [], 'the glide got a stick at rest');
  assert.equal(state.at, 5);
  state.inSession = true;
  controls.poll(frozen, 0.2);
  assert.deepEqual(calls.slice().sort(), ['settings', 'settings', 'talk']);
  assert.equal(state.steps.length, 1);
});
