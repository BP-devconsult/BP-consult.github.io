// Tests for the rules of a tile window: which tiles of a page a window holds, and the total cap shared by all windows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTileWindow, createTileBudget } from '../src/viewer/tile-window.js';

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

test('the tiles in view are those the window overlaps, and the first screen asks for them and the next ones', () => {
  const w = createTileWindow({ maxTiles: 6, tileHeight: 1 });
  w.setTileCount(50);
  const r = w.scroll(0, 1.5);
  assert.deepEqual(r.visible, [0, 1]);
  assert.deepEqual(r.ask.slice(0, 2), [0, 1]); // what is in view comes first
  assert.ok(r.ask.length <= 6);
  assert.deepEqual(w.held(), [...r.ask].sort((a, b) => a - b));
  assert.deepEqual(w.scroll(1, 1).visible, [1]); // an edge on a tile border does not pull in the next tile
  assert.deepEqual(w.scroll(1.01, 1).visible, [1, 2]);
});

test('scrolling ten screens asks only for tiles it does not hold, and never holds more than six', () => {
  const w = createTileWindow({ maxTiles: 6, tileHeight: 1 });
  w.setTileCount(50);
  const asked = [];
  const screen = 1.5;
  let steps = 0;
  for (let offset = 0; offset <= 10 * screen; offset += 0.25) {
    const before = new Set(w.held());
    const r = w.scroll(offset, screen);
    steps += 1;
    for (const n of r.ask) {
      assert.ok(!before.has(n), `tile ${n} was asked while held`);
      asked.push(n);
    }
    assert.ok(w.held().length <= 6);
    for (const n of r.visible) assert.ok(w.held().includes(n), `tile ${n} is in view but not held`);
  }
  assert.equal(new Set(asked).size, asked.length); // no tile asked twice on the way down
  assert.ok(asked.length < steps, 'fewer asks than steps');
  assert.ok(asked.length <= 20, `asked for ${asked.length} tiles`);
});

test('scrolling back asks only for the tiles that were let go', () => {
  const w = createTileWindow({ maxTiles: 6, tileHeight: 1 });
  w.setTileCount(50);
  w.scroll(0, 1);
  w.scroll(10, 1);
  const r = w.scroll(9.5, 1);
  assert.ok(r.ask.length > 0 && r.ask.every((n) => n < 9)); // 9 and 10 are held already, so only the tiles further up are asked
  const far = w.scroll(0, 1);
  assert.ok(far.release.length > 0);
  assert.ok(far.ask.includes(0));
});

test('the tiles ahead in the direction of the scroll come first', () => {
  const w = createTileWindow({ maxTiles: 6, tileHeight: 1 });
  w.setTileCount(50);
  w.scroll(20, 1);
  const down = w.scroll(21, 1);
  assert.ok(down.ask.some((n) => n > 21));
  const up = createTileWindow({ maxTiles: 6, tileHeight: 1 });
  up.setTileCount(50);
  up.scroll(30, 1);
  const r = up.scroll(29, 1);
  assert.ok(r.ask.length === 0 || r.ask.every((n) => n <= 29));
  assert.ok(up.held().some((n) => n < 29));
});

test('the page ends: no tile below 0 or past the last one, and a page of one tile asks for one', () => {
  const w = createTileWindow({ maxTiles: 6, tileHeight: 1 });
  w.setTileCount(3);
  assert.deepEqual(w.scroll(-5, 1).visible, [0]);
  assert.deepEqual(w.scroll(100, 1).visible, [2]);
  assert.ok(w.held().every((n) => n >= 0 && n < 3));
  const one = createTileWindow({ maxTiles: 6, tileHeight: 1 });
  one.setTileCount(1);
  assert.deepEqual(one.scroll(0, 2).ask, [0]);
  const none = createTileWindow({ maxTiles: 6, tileHeight: 1 });
  assert.deepEqual(none.scroll(0, 2).ask, []);
});

test('a window taller than the cap shows the first tiles it may hold', () => {
  const w = createTileWindow({ maxTiles: 3, tileHeight: 1 });
  w.setTileCount(20);
  const r = w.scroll(0, 8);
  assert.deepEqual(r.visible, [0, 1, 2]);
  assert.equal(w.held().length, 3);
});

test('a minimized window holds no tile, asks for none, and restoring asks for the ones in view', () => {
  const w = createTileWindow({ maxTiles: 6, tileHeight: 1 });
  w.setTileCount(50);
  w.scroll(10, 2);
  const held = w.held();
  assert.ok(held.length > 0);
  const m = w.minimize();
  assert.deepEqual([...m.release].sort((a, b) => a - b), held);
  assert.deepEqual(w.held(), []);
  assert.equal(w.minimized, true);
  assert.deepEqual(w.scroll(30, 2), { visible: [], wanted: [], ask: [], release: [] });
  assert.deepEqual(w.held(), []);
  const back = w.restore();
  assert.equal(w.minimized, false);
  assert.deepEqual(back.ask, range(30, 31).concat(32).filter((n) => n <= 31)); // the screen that was asked last: tiles 30 and 31
  assert.deepEqual(w.held(), [30, 31]);
  assert.deepEqual(w.restore().ask, []); // restoring twice asks for nothing new
  assert.deepEqual(createTileWindow({ tileHeight: 1 }).minimize().release, []);
});

test('bad settings are refused in plain words', () => {
  assert.throws(() => createTileWindow({ tileHeight: 0 }), /tile height/i);
  assert.throws(() => createTileWindow({}), /tile height/i);
  assert.equal(createTileWindow({ tileHeight: 1 }).maxTiles, 6);
  assert.equal(createTileWindow({ tileHeight: 1, maxTiles: 0 }).maxTiles, 1);
});

test('the shared budget never holds more than its cap, and lets go of the least recently seen tile of a far window first', () => {
  const budget = createTileBudget({ cap: 32 });
  assert.equal(budget.cap, 32);
  const dropped = [];
  const make = (id) => {
    const w = createTileWindow({ maxTiles: 6, tileHeight: 1, budget, id, onRelease: (tiles) => dropped.push([id, ...tiles]) });
    w.setTileCount(50);
    return w;
  };
  const near = make('pl_near000000');
  const far = [1, 2, 3, 4, 5].map((i) => make(`pl_far${i}000000`));
  for (const w of far) w.scroll(0, 1);
  assert.equal(budget.size(), 5 * 6);
  budget.setFar('pl_far1000000', true);
  budget.setFar('pl_far2000000', true);
  near.scroll(0, 1); // 6 more tiles: 36 in all, over the cap by 4
  assert.ok(budget.size() <= 32, `holds ${budget.size()}`);
  assert.deepEqual(near.held().length, 6);
  // the tiles that went were of the far windows, oldest first; the first far window was seen first
  assert.ok(dropped.length > 0);
  assert.ok(dropped.every(([id]) => id === 'pl_far1000000' || id === 'pl_far2000000'));
  assert.equal(dropped[0][0], 'pl_far1000000');
  assert.equal(far[0].held().length + far[1].held().length, 12 - dropped.reduce((n, d) => n + d.length - 1, 0));
});

test('a tile in view is never let go for the cap, and a let-go tile is asked for again when it comes into view', () => {
  const budget = createTileBudget({ cap: 4 });
  const a = createTileWindow({ maxTiles: 6, tileHeight: 1, budget, id: 'pl_aaaaaaaaaa' });
  const b = createTileWindow({ maxTiles: 6, tileHeight: 1, budget, id: 'pl_bbbbbbbbbb' });
  a.setTileCount(50);
  b.setTileCount(50);
  a.scroll(0, 2);
  assert.equal(a.held().length, 4); // the cap holds for one window, too
  budget.setFar('pl_aaaaaaaaaa', true);
  b.scroll(0, 2);
  assert.deepEqual(a.held().slice(0, 2), [0, 1]);
  assert.deepEqual(b.held().slice(0, 2), [0, 1]);
  assert.equal(budget.size(), 4);
  assert.ok(!a.held().includes(2));
  const again = a.scroll(1.5, 2); // tiles 1 and 2 are in view now
  assert.ok(again.ask.includes(2));
  assert.ok(a.held().includes(2));
  assert.ok(b.held().includes(0) && b.held().includes(1)); // b's tiles in view stay, even when the cap is passed
});

test('a minimized window gives its tiles back to the budget', () => {
  const budget = createTileBudget({ cap: 32 });
  const w = createTileWindow({ maxTiles: 6, tileHeight: 1, budget, id: 'pl_aaaaaaaaaa' });
  w.setTileCount(50);
  w.scroll(0, 2);
  assert.equal(budget.size(), 6);
  w.minimize();
  assert.equal(budget.size(), 0);
  w.restore();
  assert.equal(budget.size(), 2);
  assert.throws(() => createTileBudget({ cap: 0 }), /cap/i);
});
