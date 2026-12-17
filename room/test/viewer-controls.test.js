// Tests for the control row of an item window and the five text sizes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONTROLS, DEFAULT_STEP, PAGE_PX, STEPS, actionFor, controlAt, fontPxOf, labelOf, nextStep, rowLayout, stepOfFactor, factorOfStep } from '../src/viewer/controls.js';

test('there are six controls and two scroll buttons, in the order of the row', () => {
  assert.deepEqual(CONTROLS, ['up', 'down', 'close', 'minimize', 'pin', 'text', 'face', 'ask']);
});

test('five text sizes: the font in page pixels follows the size rule and the default step is the middle one', () => {
  assert.equal(STEPS, 5);
  assert.equal(DEFAULT_STEP, 3);
  assert.equal(PAGE_PX, 1024);
  assert.deepEqual([1, 2, 3, 4, 5].map(fontPxOf), [39, 44, 48, 58, 70]);
  assert.equal(fontPxOf(0), 39);
  assert.equal(fontPxOf(9), 70);
  assert.equal(fontPxOf(NaN), 48);
});

test('a window keeps its text size as a factor (1 is the middle step) and the steps go round', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(factorOfStep), [0.8, 0.9, 1, 1.2, 1.45]);
  assert.equal(stepOfFactor(1), 3);
  assert.equal(stepOfFactor(1.45), 5);
  assert.equal(stepOfFactor(0.8), 1);
  assert.equal(stepOfFactor(1.3), 4);
  assert.equal(stepOfFactor('x'), 3);
  assert.deepEqual([1, 2, 3, 4, 5].map(nextStep), [2, 3, 4, 5, 1]);
});

test('the row has a region for every control, side by side inside the strip, none over another', () => {
  const layout = rowLayout(1024, 96);
  assert.deepEqual(layout.regions.map((r) => r.name), CONTROLS);
  let edge = 0;
  for (const r of layout.regions) {
    assert.ok(r.x >= edge - 1e-9 && r.w > 0 && r.y >= 0 && r.y + r.h <= 96 + 1e-9);
    edge = r.x + r.w;
  }
  assert.ok(edge <= 1024 + 1e-9);
});

test('a point on a button names it; a point between buttons or outside the strip names none (v runs from the top down)', () => {
  const layout = rowLayout(1024, 96);
  for (const r of layout.regions) assert.equal(controlAt(layout, (r.x + r.w / 2) / 1024, (r.y + r.h / 2) / 96), r.name);
  assert.equal(controlAt(layout, -0.1, 0.5), null);
  assert.equal(controlAt(layout, 0.5, 1.5), null);
  assert.equal(controlAt(layout, NaN, 0.5), null);
  assert.equal(controlAt(null, 0.5, 0.5), null);
  const gap = layout.regions[0].x + layout.regions[0].w + (layout.regions[1].x - layout.regions[0].x - layout.regions[0].w) / 2;
  if (layout.regions[1].x > layout.regions[0].x + layout.regions[0].w) assert.equal(controlAt(layout, gap / 1024, 0.5), null);
});

test('labels say what a press does now', () => {
  assert.equal(labelOf('pin', { pinned: false }), 'Pin');
  assert.equal(labelOf('pin', { pinned: true }), 'Unpin');
  assert.equal(labelOf('text', { step: 4 }), 'Text 4/5');
  assert.equal(labelOf('ask', { armed: false }), 'Ask about this');
  assert.equal(labelOf('ask', { armed: true }), 'Point now');
  assert.equal(labelOf('close', {}), 'Close');
  assert.equal(labelOf('minimize', {}), 'Minimize');
  assert.equal(labelOf('face', {}), 'Face me');
  assert.equal(labelOf('nothing', {}), '');
});

test('what a press asks for: the frame for close, minimize and face me, a new value for pin and text size', () => {
  const placement = { pinned: false, textSize: 1 };
  assert.deepEqual(actionFor('close', placement), { kind: 'frame', name: 'close' });
  assert.deepEqual(actionFor('minimize', placement), { kind: 'frame', name: 'minimize' });
  assert.deepEqual(actionFor('face', placement), { kind: 'frame', name: 'face' });
  assert.deepEqual(actionFor('pin', placement), { kind: 'pin', pinned: true });
  assert.deepEqual(actionFor('pin', { ...placement, pinned: true }), { kind: 'pin', pinned: false });
  assert.deepEqual(actionFor('text', placement), { kind: 'text', step: 4, factor: 1.2 });
  assert.deepEqual(actionFor('text', { ...placement, textSize: 1.45 }), { kind: 'text', step: 1, factor: 0.8 });
  assert.deepEqual(actionFor('ask', placement), { kind: 'ask' });
  assert.deepEqual(actionFor('up', placement), { kind: 'scroll', way: -1 });
  assert.deepEqual(actionFor('down', placement), { kind: 'scroll', way: 1 });
  assert.equal(actionFor('nothing', placement), null);
});
