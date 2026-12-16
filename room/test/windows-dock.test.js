// The dock, where minimized windows wait.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DOCK_COLUMNS, DOCK_DISTANCE_M, DOCK_DROP_M, TILE_CHARS, TILE_GAP_M, TILE_H_M, TILE_W_M, dockLayout, dockPlace,
} from '../src/windows/dock.js';
import { MIN_DISTANCE_M } from '../src/windows/pose.js';

const near = (a, b) => Math.abs(a - b) <= 1e-9;
const nearList = (a, b) => a.length === b.length && a.every((n, i) => near(n, b[i]));

test('the numbers of the dock', () => {
  assert.equal(DOCK_COLUMNS, 5);
  assert.equal(TILE_W_M, 0.2);
  assert.equal(TILE_H_M, 0.06);
  assert.equal(TILE_GAP_M, 0.01);
  assert.equal(DOCK_DISTANCE_M, 0.8);
  assert.equal(DOCK_DROP_M, 0.45);
  assert.equal(TILE_CHARS, 11);
});

test('tiles go in rows of five, each row centered', () => {
  assert.ok(nearList(dockLayout(1)[0], [0, 0, 0]));
  assert.equal(dockLayout(1).length, 1);
  const three = dockLayout(3);
  [-0.21, 0, 0.21].forEach((x, i) => { assert.ok(near(three[i][0], x)); assert.ok(near(three[i][1], 0)); });
  const seven = dockLayout(7);
  [-0.42, -0.21, 0, 0.21, 0.42].forEach((x, i) => { assert.ok(near(seven[i][0], x)); assert.ok(near(seven[i][1], 0)); });
  [-0.105, 0.105].forEach((x, i) => { assert.ok(near(seven[5 + i][0], x)); assert.ok(near(seven[5 + i][1], -0.07)); });
  const twenty = dockLayout(20);
  assert.equal(twenty.length, 20);
  assert.ok(near(twenty[19][1], -0.21));
  assert.equal(dockLayout(25).length, 20);
  for (const bad of [0, -1, 2.5, NaN]) assert.deepEqual(dockLayout(bad), []);
});

test('no two tiles cover each other', () => {
  for (let n = 1; n <= 20; n++) {
    const tiles = dockLayout(n);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const apartX = Math.abs(tiles[i][0] - tiles[j][0]) >= TILE_W_M + TILE_GAP_M - 1e-9;
        const apartY = Math.abs(tiles[i][1] - tiles[j][1]) >= TILE_H_M + TILE_GAP_M - 1e-9;
        assert.ok(apartX || apartY, `${n}: ${i} and ${j}`);
      }
    }
  }
});

test('the dock hangs 0.8 m ahead and 0.45 m under the eyes, looking at the head', () => {
  const a = dockPlace([0, 1.6, 0], [0, 0, -1]);
  assert.ok(nearList(a.position, [0, 1.15, -0.8]));
  assert.ok(near(a.yaw, 0));
  assert.ok(near(a.pitch, -Math.atan2(0.45, 0.8)));
  const b = dockPlace([0, 1.6, 0], [1, 0, 0]);
  assert.ok(nearList(b.position, [0.8, 1.15, 0]));
  assert.ok(near(b.yaw, -Math.PI / 2));
  const c = dockPlace([0, 0.4, 0], [0, 0, -1]);
  assert.ok(near(c.position[1], 0.15));
  for (const [p, h] of [[a, [0, 1.6, 0]], [b, [0, 1.6, 0]], [c, [0, 0.4, 0]]]) {
    assert.ok(Math.hypot(p.position[0] - h[0], p.position[1] - h[1], p.position[2] - h[2]) >= MIN_DISTANCE_M);
  }
});
