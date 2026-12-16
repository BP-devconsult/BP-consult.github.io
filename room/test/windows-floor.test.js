// The scene file's drag limits for the grab bar and the orb say the same numbers as pose.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ROOM_BOX } from '../src/windows/pose.js';

const scene = JSON.parse(readFileSync(new URL('../public/scenes/main.iwsdk.scene.json', import.meta.url), 'utf8'));
const grabbable = (id) => {
  const node = scene.nodes.find((n) => n.id === id);
  assert.ok(node, id + ' is in the scene');
  return node.components.DistanceGrabbable;
};

function assertBox(drag) {
  assert.deepEqual(drag.translateMin, [...ROOM_BOX.min]);
  assert.deepEqual(drag.translateMax, [...ROOM_BOX.max]);
  assert.ok([...drag.translateMin, ...drag.translateMax].every(Number.isFinite), 'every number is finite');
  assert.equal(drag.movementMode, 'MoveFromTarget');
}

test("the grab bar's drag stops at the room box: the scene file and pose.js say the same numbers", () => {
  const drag = grabbable('panel-handle');
  assertBox(drag);
  assert.deepEqual(drag.rotateMin, [-1.05, -4, 0]);
  assert.deepEqual(drag.rotateMax, [1.05, 4, 0]);
  assert.equal(drag.scale, false);
});

test("the orb's drag stops at the room box too", () => {
  const drag = grabbable('orb');
  assertBox(drag);
  assert.equal(drag.rotate, false);
  assert.equal(drag.scale, false);
});
