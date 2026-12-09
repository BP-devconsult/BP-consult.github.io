// What the controller buttons and the right thumbstick do, with fake controllers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createControls, createStickScroll, stickRate, PUSH, LET_GO, HOLD, SLOWEST, FASTEST, LONGEST_FRAME } from '../src/controls.js';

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

// ---------- the thumbstick: one row at once, then rows for as long as it is held ----------

/** Feeds the stick value `y` from second `from` up to second `to`, at `fps` frames a second. Returns the rows, summed. */
function hold(scroll, y, from, to, fps = 72) {
  let rows = 0;
  for (let i = 0; from + i / fps < to - 1e-9; i++) rows += scroll(y, from + i / fps);
  return rows;
}

test('a stick at rest gives no row', () => {
  const scroll = createStickScroll();
  assert.equal(scroll(0, 0), 0);
  assert.equal(hold(scroll, 0.2, 0, 3), 0);
});

test('a push up gives one row back at once', () => {
  const scroll = createStickScroll();
  assert.equal(scroll(-1, 0), -1);
});

test('a push down gives one row forward at once', () => {
  const scroll = createStickScroll();
  assert.equal(scroll(1, 0), 1);
});

test('a push held for less than HOLD gives no more rows, so a flick moves one row', () => {
  const scroll = createStickScroll();
  assert.equal(scroll(-1, 0), -1);
  assert.equal(hold(scroll, -1, 1 / 72, HOLD - 0.01), 0);
  assert.equal(scroll(0, HOLD - 0.005), 0);
});

test('a push held longer keeps scrolling: FASTEST rows a second when the stick is pushed all the way', () => {
  const scroll = createStickScroll();
  scroll(-1, 0);
  const rows = hold(scroll, -1, 1 / 72, HOLD + 2);
  assert.ok(Math.abs(rows + 2 * FASTEST) <= 1, String(rows));
});

test('pulled towards you and held, the stick scrolls forward the same way', () => {
  const scroll = createStickScroll();
  scroll(1, 0);
  const rows = hold(scroll, 1, 1 / 72, HOLD + 1);
  assert.ok(Math.abs(rows - FASTEST) <= 1, String(rows));
});

test('the further the stick is pushed, the faster it scrolls: from SLOWEST to FASTEST rows a second', () => {
  assert.equal(stickRate(LET_GO), SLOWEST);
  assert.equal(stickRate(1), FASTEST);
  assert.equal(stickRate(-1), FASTEST);
  let before = 0;
  for (const y of [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]) {
    assert.ok(stickRate(y) >= before, 'rate at ' + y);
    before = stickRate(y);
  }
  assert.ok(stickRate(0.6) < FASTEST / 2, 'a stick pushed half way scrolls under half the top speed');
  const scroll = createStickScroll();
  scroll(-0.6, 0);
  const rows = hold(scroll, -0.6, 1 / 72, HOLD + 2);
  assert.ok(Math.abs(rows + 2 * stickRate(0.6)) <= 1, String(rows));
});

test('a stick pushed less than PUSH does nothing, however long', () => {
  const scroll = createStickScroll();
  assert.equal(hold(scroll, -(PUSH - 0.05), 0, 3), 0);
  assert.equal(hold(scroll, PUSH - 0.05, 3, 6), 0);
});

test('easing off to between LET_GO and PUSH keeps the same push going, more slowly', () => {
  const scroll = createStickScroll();
  assert.equal(scroll(-1, 0), -1);
  assert.equal(hold(scroll, -0.4, 1 / 72, HOLD - 0.01), 0); // no second row at once: it is the same push
  const rows = hold(scroll, -0.4, HOLD, HOLD + 2);
  assert.ok(Math.abs(rows + 2 * stickRate(0.4)) <= 1, String(rows));
});

test('the push ends when the stick is back under LET_GO: the next push gives its row at once again', () => {
  const scroll = createStickScroll();
  assert.equal(scroll(-1, 0), -1);
  assert.equal(scroll(-0.2, 0.1), 0);
  assert.equal(scroll(-1, 0.2), -1);
  assert.equal(hold(scroll, -1, 0.2 + 1 / 72, 0.2 + HOLD - 0.01), 0); // and its own HOLD
});

test('a flick from up straight to down is a row in the new direction at once', () => {
  const scroll = createStickScroll();
  assert.equal(scroll(-1, 0), -1);
  assert.equal(scroll(1, 0.05), 1);
  assert.equal(hold(scroll, 1, 0.05 + 1 / 72, 0.05 + HOLD - 0.01), 0);
});

test('a frame that comes late moves at most LONGEST_FRAME of rows, not the whole wait', () => {
  const scroll = createStickScroll();
  scroll(-1, 0);
  hold(scroll, -1, 1 / 72, HOLD + 0.5);
  const rows = scroll(-1, HOLD + 5);
  assert.ok(rows <= 0 && rows >= -Math.ceil(FASTEST * LONGEST_FRAME), String(rows));
});

test('a stick value that is no number counts as let go', () => {
  const scroll = createStickScroll();
  assert.equal(scroll(-1, 0), -1);
  assert.equal(scroll(NaN, 0.1), 0);
  assert.equal(scroll(undefined, 0.2), 0);
  assert.equal(scroll(-1, 0.3), -1);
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

test('the right stick pushed up scrolls one entry back at once, and on while it is held', () => {
  const { controls, calls } = setup();
  const up = { left: pad(), right: pad({ stick: { x: 0, y: -1 } }) };
  controls.poll(up, 0);
  controls.poll(up, 0.1);
  assert.deepEqual(calls, ['scroll -1']);
  for (let t = 0.2; t < HOLD + 1; t += 1 / 72) controls.poll(up, t);
  const rows = calls.reduce((sum, call) => sum + Number(call.split(' ')[1]), 0);
  assert.ok(rows <= -FASTEST && rows >= -(FASTEST + 2), String(rows));
});

test('the right stick pushed down scrolls one entry forward', () => {
  const { controls, calls } = setup();
  controls.poll({ left: pad(), right: pad({ stick: { x: 0, y: 1 } }) }, 0);
  assert.deepEqual(calls, ['scroll 1']);
});

test('two pushes with the stick let go in between scroll two entries', () => {
  const { controls, calls } = setup();
  const up = { left: pad(), right: pad({ stick: { x: 0, y: -1 } }) };
  const rest = { left: pad(), right: pad() };
  controls.poll(up, 0);
  controls.poll(rest, 0.1);
  controls.poll(up, 0.2);
  assert.deepEqual(calls, ['scroll -1', 'scroll -1']);
});

test('a push held while the session ends is over: in the next session the stick gives its row at once', () => {
  const { controls, calls, state } = setup();
  const up = { left: pad(), right: pad({ stick: { x: 0, y: -1 } }) };
  controls.poll(up, 0);
  state.inSession = false;
  controls.poll(up, 0.1);
  state.inSession = true;
  controls.poll(up, 0.2);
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
