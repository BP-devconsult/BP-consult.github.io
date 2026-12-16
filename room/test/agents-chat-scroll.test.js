// Tests for the scroll buttons of an agent's chat window: where they sit, that a point finds them, and how far a press moves the log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatLayout, regionAt, scrollStep } from '../src/agents/chat-windows.js';

const inside = (r, outer) => r.x >= outer.x && r.y >= outer.y && r.x + r.w <= outer.x + outer.w && r.y + r.h <= outer.y + outer.h;
const apart = (a, b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

test('the layout has an up and a down button at the log\'s right edge, and the text ends left of them', () => {
  for (const size of [[0.6, 0.4], [0.6, 0.8], [0.9, 0.3]]) {
    const layout = chatLayout(size);
    const up = layout.regions.find((r) => r.name === 'scroll:up');
    const down = layout.regions.find((r) => r.name === 'scroll:down');
    assert.ok(up && down, 'both buttons for ' + size);
    assert.equal(layout.regions[0].name, 'input');
    const log = { x: 0, y: layout.logTop, w: layout.w, h: layout.logBottom - layout.logTop };
    assert.ok(inside(up, log) && inside(down, log), 'inside the log for ' + size);
    assert.equal(up.x + up.w, layout.w - layout.pad);
    assert.equal(down.x, up.x);
    assert.ok(up.y + up.h <= down.y, 'the up button stands over the down button');
    assert.ok(layout.textX + layout.textW < up.x, 'the text ends left of the buttons');
    const input = layout.regions[0];
    for (const b of [up, down]) {
      assert.ok(apart(b, input) && apart(b, layout.tools), 'no overlap with the tools or the input for ' + size);
      assert.ok(b.w >= 40 && b.h > 0);
    }
  }
});

test('regionAt finds the two buttons', () => {
  const layout = chatLayout([0.6, 0.4]);
  for (const name of ['scroll:up', 'scroll:down']) {
    const r = layout.regions.find((x) => x.name === name);
    const u = (r.x + r.w / 2) / layout.w;
    const v = 1 - (r.y + r.h / 2) / layout.h;
    assert.equal(regionAt(layout, u, v), name);
  }
  assert.equal(regionAt(layout, 0.5, 0.5), 'log');
  assert.equal(regionAt(layout, 0.5, 0.05), 'input');
});

test('a press on the up button moves the log by one row fewer than it shows', () => {
  assert.equal(scrollStep(6), 5);
  assert.equal(scrollStep(15), 14);
  assert.equal(scrollStep(2), 1);
  assert.equal(scrollStep(1), 1);
  assert.equal(scrollStep(0), 1);
});
