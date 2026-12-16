// The angle math of a window: tilt and its limit, "face me", and the comfort rules for putting a window somewhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EASE_S, FLOOR_CLEARANCE_M, HALF_VIEW, MIN_DISTANCE_M, ROOM_BOX, TILT_LIMIT, clampTilt, ease, easePose, faceMeAngles, holdInRoom, inFront, needsRescue, turn } from '../src/windows/pose.js';

const deg = (d) => (d * Math.PI) / 180;
const near = (a, b, by = 1e-9) => Math.abs(a - b) <= by;
const nearPoint = (a, b, by = 1e-9) => a.length === 3 && a.every((n, i) => near(n, b[i], by));
const BAR = [0, 1.11, -1.5];   // where the scene puts the chat's grab bar
const RISE = [0, 0.34, 0];     // the chat hangs 34 cm above it

test('the numbers of the comfort rules', () => {
  assert.equal(TILT_LIMIT, 1.05);
  assert.equal(MIN_DISTANCE_M, 0.6);
  assert.ok(near(HALF_VIEW, deg(100)));
  assert.equal(EASE_S, 0.4);
});

test('a tilt is held inside 60 degrees either way, so a window is never edge-on or upside down', () => {
  assert.equal(clampTilt(0.5), 0.5);
  assert.equal(clampTilt(-0.5), -0.5);
  assert.equal(clampTilt(deg(90)), 1.05);
  assert.equal(clampTilt(deg(-90)), -1.05);
  assert.equal(clampTilt(deg(180)), 1.05);
  assert.equal(clampTilt(-99), -1.05);
  for (const odd of [NaN, undefined, null, 'up', Infinity]) assert.equal(clampTilt(odd), 0, String(odd));
  assert.ok(TILT_LIMIT < deg(90));
});

test('turn: a window turns about the up axis and tilts its top towards the person', () => {
  assert.ok(nearPoint(turn([0, 0.34, 0], deg(70), 0), [0, 0.34, 0]), 'turning does not move what is straight above the bar');
  assert.ok(nearPoint(turn([0, 0, 1], deg(90), 0), [1, 0, 0]), 'turned a quarter, the face looks along x');
  assert.ok(nearPoint(turn([0, 1, 0], 0, deg(30)), [0, Math.cos(deg(30)), Math.sin(deg(30))]), 'tilted, the top comes forward');
  assert.ok(nearPoint(turn([0, 0, 1], 0, deg(30)), [0, -Math.sin(deg(30)), Math.cos(deg(30))]), 'and the face looks down');
  assert.ok(nearPoint(turn([0, 0, 1], deg(90), deg(30)), [Math.cos(deg(30)), -Math.sin(deg(30)), 0]), 'tilt first, then turn');
  const out = [0, 0, 0];
  assert.equal(turn([1, 2, 3], 0, 0, out), out);
  assert.deepEqual(out, [1, 2, 3]);
});

/** How far (radians) the face of a window with these angles looks past the head. */
function miss(bar, rise, head, { yaw, pitch }) {
  const lifted = turn(rise, yaw, pitch);
  const middle = [bar[0] + lifted[0], bar[1] + lifted[1], bar[2] + lifted[2]];
  const face = turn([0, 0, 1], yaw, pitch);
  const to = [head[0] - middle[0], head[1] - middle[1], head[2] - middle[2]];
  const length = Math.hypot(...to);
  return Math.acos(Math.min(1, (face[0] * to[0] + face[1] * to[1] + face[2] * to[2]) / length));
}

test('face me: a window at eye height straight ahead stays as it is', () => {
  const angles = faceMeAngles(BAR, RISE, [0, 1.45, 0]);
  assert.ok(near(angles.yaw, 0) && near(angles.pitch, 0), JSON.stringify(angles));
});

test('face me: the window turns to where the person stands', () => {
  assert.ok(near(faceMeAngles(BAR, RISE, [1.5, 1.45, -1.5]).yaw, deg(90), 1e-6), 'the person stands to its right');
  assert.ok(near(faceMeAngles(BAR, RISE, [-1.5, 1.45, -1.5]).yaw, deg(-90), 1e-6), 'to its left');
  assert.ok(near(Math.abs(faceMeAngles(BAR, RISE, [0, 1.45, -3]).yaw), deg(180), 1e-6), 'behind it');
  assert.ok(near(faceMeAngles(BAR, RISE, [1.5, 1.45, 0]).yaw, deg(45), 1e-6));
});

test('face me: the middle of the window looks at the head, also from above and from below', () => {
  for (const head of [[0, 1.45, 0], [0, 1.9, 0], [0, 1.0, 0], [0.8, 1.7, -0.2], [-1.2, 1.2, 0.5], [0.3, 1.6, -0.6], [2, 0.9, -3]]) {
    const angles = faceMeAngles(BAR, RISE, head);
    assert.ok(miss(BAR, RISE, head, angles) < deg(0.5), JSON.stringify(head) + ' missed by ' + (miss(BAR, RISE, head, angles) * 180 / Math.PI).toFixed(2) + ' degrees');
  }
  assert.ok(faceMeAngles(BAR, RISE, [0, 1.9, 0]).pitch < 0, 'for a head above it the window leans back');
  assert.ok(faceMeAngles(BAR, RISE, [0, 1.0, 0]).pitch > 0, 'for a head below it the window leans forward');
});

test('face me: the tilt stays inside its limit for a head high above or far below', () => {
  assert.equal(faceMeAngles(BAR, RISE, [0, 6, -1.4]).pitch, -TILT_LIMIT);
  assert.equal(faceMeAngles([0, 2.5, -0.5], RISE, [0, 0.2, -0.4]).pitch, TILT_LIMIT);
  const above = faceMeAngles(BAR, RISE, [0, 5, -1.5]);
  assert.ok(Number.isFinite(above.yaw) && Number.isFinite(above.pitch), 'a head straight above the window still gives angles');
  const out = { yaw: 9, pitch: 9 };
  assert.equal(faceMeAngles(BAR, RISE, [0, 1.45, 0], out), out);
});

test('in front: a place the level way the person looks, at the height of the eyes or a little below', () => {
  const round = (p) => p.map((n) => Math.round(n * 1000) / 1000 + 0);
  assert.deepEqual(round(inFront([0, 1.6, 0], [0, 0, -1], 0.9)), [0, 1.6, -0.9]);
  assert.deepEqual(round(inFront([0, 1.6, 0], [0, 0, -1], 0.9, 0.15)), [0, 1.45, -0.9]);
  assert.deepEqual(round(inFront([1, 1.6, 2], [1, 0, 0], 1.2)), [2.2, 1.6, 2]);
  assert.deepEqual(round(inFront([0, 1.6, 0], [0, -0.7071, -0.7071], 0.9)), [0, 1.6, -0.9], 'looking down at the hands: still level, at full distance');
  assert.deepEqual(round(inFront([0, 1.6, 0], [0.6, 0.5, -0.8], 1)), [0.6, 1.6, -0.8]);
});

test('in front: never closer than 0.6 m, and for a head that looks straight up or down the front of the room', () => {
  const round = (p) => p.map((n) => Math.round(n * 1000) / 1000 + 0);
  assert.deepEqual(round(inFront([0, 1.6, 0], [0, 0, -1], 0.2)), [0, 1.6, -0.6]);
  assert.deepEqual(round(inFront([0, 1.6, 0], [0, 0, -1], NaN)), [0, 1.6, -0.6]);
  assert.deepEqual(round(inFront([0, 1.6, 0], [0, -1, 0], 0.9)), [0, 1.6, -0.9]);
  assert.deepEqual(round(inFront([0, 1.6, 0], [0.05, 0.99, 0.05], 0.9)), [0, 1.6, -0.9]);
  const out = [0, 0, 0];
  assert.equal(inFront([0, 1.6, 0], [0, 0, -1], 0.9, 0, out), out);
});

test('a window needs to be brought back when it is closer than 0.6 m to the head', () => {
  const head = [0, 1.6, 0], ahead = [0, 0, -1];
  assert.equal(needsRescue([0, 1.45, -1.5], head, ahead), false, 'where the scene puts the chat');
  assert.equal(needsRescue([0, 1.6, -0.59], head, ahead), true);
  assert.equal(needsRescue([0, 1.6, -0.61], head, ahead), false);
  assert.equal(needsRescue([0, 1.2, -0.3], head, ahead), true, 'close below the chin');
});

test('a window needs to be brought back when it is behind the person: more than 100 degrees from straight ahead', () => {
  const head = [0, 1.6, 0], ahead = [0, 0, -1];
  const at = (degrees, far = 1.5) => [Math.sin(deg(degrees)) * far, 1.45, -Math.cos(deg(degrees)) * far];
  for (const fine of [0, 45, -45, 90, -90, 99, -99]) assert.equal(needsRescue(at(fine), head, ahead), false, fine + ' degrees');
  for (const behind of [101, -101, 135, 180]) assert.equal(needsRescue(at(behind), head, ahead), true, behind + ' degrees');
  assert.equal(needsRescue(at(101), head, [0, -0.7071, -0.7071]), true, 'looking down does not change which way is ahead');
  assert.equal(needsRescue([0, 1.45, -1.5], head, [0, 0, 1]), true, 'the person turned round before the session began');
});

test('which way is behind cannot be told for a head that looks straight up or down, or for a window straight above', () => {
  assert.equal(needsRescue([0, 1.45, 1.5], [0, 1.6, 0], [0, -1, 0]), false);
  assert.equal(needsRescue([0, 3, 0], [0, 1.6, 0], [0, 0, -1]), false);
  assert.equal(needsRescue([0, 1.7, 0], [0, 1.6, 0], [0, -1, 0]), true, 'too close is told all the same');
});

test('the ease of a move: slow at both ends, half way at half time', () => {
  assert.equal(ease(0), 0);
  assert.equal(ease(1), 1);
  assert.equal(ease(0.5), 0.5);
  assert.equal(ease(0.25), 0.15625);
  assert.equal(ease(-1), 0);
  assert.equal(ease(2), 1);
  assert.equal(ease(NaN), 1, 'a move whose time is no number is over');
  let last = 0;
  for (let i = 1; i <= 100; i++) { const now = ease(i / 100); assert.ok(now > last, 'it only goes forward'); last = now; }
});

test('a move goes from one pose to the other, and turns the short way round', () => {
  const from = { position: [0, 1, -1.5], yaw: deg(170), pitch: 0.4 };
  const to = { position: [1, 1.2, -0.5], yaw: deg(-170), pitch: 0 };
  const start = easePose(from, to, 0);
  assert.ok(nearPoint(start.position, from.position) && near(start.yaw, from.yaw) && near(start.pitch, 0.4));
  const half = easePose(from, to, 0.5);
  assert.ok(nearPoint(half.position, [0.5, 1.1, -1]));
  assert.ok(near(half.yaw, deg(180), 1e-9), 'through 180 degrees, not back through 0: ' + half.yaw);
  assert.ok(near(half.pitch, 0.2));
  const end = easePose(from, to, 1);
  assert.ok(nearPoint(end.position, to.position) && near(end.pitch, 0));
  assert.ok(near(Math.cos(end.yaw), Math.cos(to.yaw)) && near(Math.sin(end.yaw), Math.sin(to.yaw)), 'the same direction as asked for');
  const out = { position: [0, 0, 0], yaw: 0, pitch: 0 };
  assert.equal(easePose(from, to, 0.3, out), out);
});

test('the room box: a bar or the orb is never under 0.15 m, over 3 m or further than 10 m out', () => {
  assert.equal(FLOOR_CLEARANCE_M, 0.15);
  assert.deepEqual(ROOM_BOX, { min: [-10, 0.15, -10], max: [10, 3, 10] });
  assert.ok(Object.isFrozen(ROOM_BOX) && Object.isFrozen(ROOM_BOX.min) && Object.isFrozen(ROOM_BOX.max));
  assert.deepEqual(holdInRoom([0.4, 1.2, -1.3]), [0.4, 1.2, -1.3], 'a place inside stays');
  assert.deepEqual(holdInRoom([0, -0.8, -1.5]), [0, 0.15, -1.5], 'under the floor: lifted');
  assert.deepEqual(holdInRoom([0, 0.05, -1.5]), [0, 0.15, -1.5], 'just above the floor: lifted');
  assert.deepEqual(holdInRoom([-25, 7, 14]), [-10, 3, 10], 'far out and high: brought to the edge');
  const same = [3, -2, 3];
  assert.equal(holdInRoom(same, same), same, 'the answer may be the array that was given');
  assert.deepEqual(same, [3, 0.15, 3]);
});

import { anglesOf, rotOf } from '../src/windows/pose.js';

const GRID_YAWS = [];
for (let d = -170; d <= 170; d += 20) GRID_YAWS.push(deg(d));
const GRID_PITCHES = [];
for (let d = -60; d <= 60; d += 15) GRID_PITCHES.push(deg(d));

test('rotOf makes the turn three.js makes for a window that does not roll', () => {
  const q = Math.SQRT1_2;
  const nearQuat = (a, b) => a.length === 4 && a.every((n, i) => near(n, b[i]));
  assert.ok(nearQuat(rotOf(0, 0), [0, 0, 0, 1]));
  assert.ok(nearQuat(rotOf(Math.PI / 2, 0), [0, q, 0, q]));
  assert.ok(nearQuat(rotOf(0, Math.PI / 2), [q, 0, 0, q]));
  assert.ok(nearQuat(rotOf(Math.PI / 2, Math.PI / 2), [0.5, 0.5, -0.5, 0.5]));
  for (const yaw of GRID_YAWS) for (const pitch of GRID_PITCHES) {
    assert.ok(near(Math.hypot(...rotOf(yaw, pitch)), 1), 'one long at ' + yaw + ', ' + pitch);
  }
  const out = [9, 9, 9, 9];
  assert.equal(rotOf(0, 0, out), out);
  assert.deepEqual(out, [0, 0, 0, 1]);
});

test('anglesOf undoes rotOf', () => {
  for (const yaw of GRID_YAWS) for (const pitch of GRID_PITCHES) {
    const back = anglesOf(rotOf(yaw, pitch));
    assert.ok(near(back.yaw, yaw) && near(back.pitch, pitch), 'at ' + yaw + ', ' + pitch + ': ' + back.yaw + ', ' + back.pitch);
  }
  const out = { yaw: 9, pitch: 9 };
  assert.equal(anglesOf(rotOf(0.3, 0.2), out), out);
  assert.ok(near(out.yaw, 0.3) && near(out.pitch, 0.2));
});

/** The turn about Y by `yaw` multiplied by the turn about X by `pitch`, written out here so that the tilt may pass 90 degrees. */
function yawThenPitch(yaw, pitch) {
  const [sy, cy, sp, cp] = [Math.sin(yaw / 2), Math.cos(yaw / 2), Math.sin(pitch / 2), Math.cos(pitch / 2)];
  // (0, sy, 0, cy) * (sp, 0, 0, cp)
  return [cy * sp, sy * cp, -sy * sp, cy * cp];
}
const shortWay = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

test('a turn tipped past upright keeps its yaw', () => {
  for (const yaw of [0, 0.8, -2.5]) for (const d of [100, 135, 170, -100]) {
    const back = anglesOf(yawThenPitch(yaw, deg(d)));
    assert.ok(shortWay(back.yaw, yaw) < 1e-9, 'yaw ' + yaw + ' at ' + d + ' degrees read as ' + back.yaw);
    assert.ok(Math.abs(back.pitch - deg(d)) < 1e-9, 'pitch ' + d + ' degrees read as ' + back.pitch);
  }
});

test('anglesOf reads a level and a tilted window as before', () => {
  for (let yaw = -3; yaw <= 3.0001; yaw += 0.5) for (let d = -60; d <= 60; d += 15) {
    const back = anglesOf(rotOf(yaw, deg(d)));
    assert.ok(Math.abs(back.yaw - yaw) < 1e-9 && Math.abs(back.pitch - deg(d)) < 1e-9, 'at ' + yaw + ', ' + d + ': ' + back.yaw + ', ' + back.pitch);
  }
});

test('a tilt past upright is held at the limit, on its own side', () => {
  assert.equal(clampTilt(anglesOf(yawThenPitch(0.8, deg(100))).pitch), TILT_LIMIT);
  assert.equal(clampTilt(anglesOf(yawThenPitch(0.8, deg(-100))).pitch), -TILT_LIMIT);
});
