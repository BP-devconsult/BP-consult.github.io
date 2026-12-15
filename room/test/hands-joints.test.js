// Reading a tracked hand: where its joints are in the room, and what the talk pinch needs to know of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { JOINT_NAMES, createReading, distance, jointIndex, jointPoint, jointUp, readHand } from '../src/hands/joints.js';

/** The 25 joints of a hand, in the order WebXR lists them. */
const NAMES = ['wrist',
  'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
  'index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip',
  'middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip',
  'ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip',
  'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip'];

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** A matrix (16 numbers, column by column) that moves by x, y, z. */
const moved = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
/** A matrix that turns a quarter to the left about the up axis (x goes to -z, z goes to x) and then moves by x, y, z. */
const turnedAndMoved = (x, y, z) => [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, x, y, z, 1];

/** A hand's numbers: every joint at the grip's middle, except the ones given as name: [x, y, z]. */
function hand(places) {
  const transforms = new Float32Array(NAMES.length * 16);
  NAMES.forEach((name, i) => transforms.set(places[name] ? moved(...places[name]) : IDENTITY, i * 16));
  return transforms;
}
const near = (a, b, by = 1e-6) => Math.abs(a - b) <= by;
const nearPoint = (a, b, by = 1e-6) => a.length === 3 && a.every((n, i) => near(n, b[i], by));

test('the room reads seven joints, by the names WebXR gives them', () => {
  assert.deepEqual(JOINT_NAMES, {
    wrist: 'wrist', thumbTip: 'thumb-tip', indexTip: 'index-finger-tip', middleKnuckle: 'middle-finger-phalanx-proximal',
    middleMid: 'middle-finger-phalanx-intermediate', middleFar: 'middle-finger-phalanx-distal', middleTip: 'middle-finger-tip',
  });
  assert.deepEqual(jointIndex(NAMES), { wrist: 0, thumbTip: 4, indexTip: 9, middleKnuckle: 11, middleMid: 12, middleFar: 13, middleTip: 14 });
});

test('a hand that lacks one of the joints cannot be read', () => {
  assert.equal(jointIndex(NAMES.filter((name) => name !== 'thumb-tip')), null);
  assert.equal(jointIndex([]), null);
  assert.equal(jointIndex(undefined), null);
});

test('distance is the straight way between two points', () => {
  assert.equal(distance([0, 0, 0], [0, 3, 4]), 5);
  assert.equal(distance([1, 2, 3], [1, 2, 3]), 0);
});

test('a joint is where its numbers say, seen from the grip, and the grip is somewhere in the room', () => {
  const transforms = hand({ 'thumb-tip': [0.01, 0.02, 0.03] });
  assert.ok(nearPoint(jointPoint(IDENTITY, transforms, 4), [0.01, 0.02, 0.03]));
  assert.ok(nearPoint(jointPoint(moved(1, 2, 3), transforms, 4), [1.01, 2.02, 3.03]));
  // The grip turned a quarter to the left: what was to its right (x) is now away from the person (-z).
  assert.ok(nearPoint(jointPoint(turnedAndMoved(1, 2, 3), transforms, 4), [1.03, 2.02, 2.99]));
  const out = [9, 9, 9];
  assert.equal(jointPoint(IDENTITY, transforms, 4, out), out, 'the answer is written into the list that was handed in');
});

test('the way out of the back of the hand turns with the grip, and is one metre long', () => {
  const transforms = hand({});
  assert.ok(nearPoint(jointUp(IDENTITY, transforms, 0), [0, 1, 0]));
  assert.ok(nearPoint(jointUp(moved(5, 5, 5), transforms, 0), [0, 1, 0]), 'moving the grip does not turn it');
  // A wrist that lies on its side: its own up is the grip's x.
  const onItsSide = hand({});
  onItsSide.set([0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], 0);
  assert.ok(nearPoint(jointUp(IDENTITY, onItsSide, 0), [1, 0, 0]));
  assert.ok(nearPoint(jointUp(turnedAndMoved(0, 0, 0), onItsSide, 0), [0, 0, -1]));
  // A grip that is drawn twice as large does not make the way longer.
  const large = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1];
  assert.ok(nearPoint(jointUp(large, transforms, 0), [0, 1, 0]));
});

test('a hand with a stretched middle finger: the distances between the tips, and straight is 1', () => {
  const transforms = hand({
    wrist: [0, 0, 0.08],
    'thumb-tip': [0.03, 0, -0.05],
    'index-finger-tip': [0.03, 0, -0.09],
    'middle-finger-phalanx-proximal': [0, 0, 0],
    'middle-finger-phalanx-intermediate': [0, 0, -0.045],
    'middle-finger-phalanx-distal': [0, 0, -0.07],
    'middle-finger-tip': [0, 0, -0.095],
  });
  const reading = readHand(moved(0.2, 1.1, -0.4), transforms, jointIndex(NAMES));
  assert.ok(near(reading.thumbMiddle, Math.hypot(0.03, 0.045)), String(reading.thumbMiddle));
  assert.ok(near(reading.thumbIndex, 0.04), String(reading.thumbIndex));
  assert.ok(near(reading.straight, 1), String(reading.straight));
  assert.ok(nearPoint(reading.wrist, [0.2, 1.1, -0.32]));
  assert.ok(nearPoint(reading.indexTip, [0.23, 1.1, -0.49]));
  assert.ok(nearPoint(reading.up, [0, 1, 0]));
});

test('a curled middle finger is less straight: bent at a right angle in the middle it is 0.71', () => {
  const transforms = hand({
    'middle-finger-phalanx-proximal': [0, 0, 0],
    'middle-finger-phalanx-intermediate': [0, 0, -0.045],
    'middle-finger-phalanx-distal': [0, -0.025, -0.045],
    'middle-finger-tip': [0, -0.05, -0.045],
  });
  const reading = readHand(IDENTITY, transforms, jointIndex(NAMES));
  assert.ok(near(reading.straight, Math.hypot(0.05, 0.045) / 0.095), String(reading.straight));
  assert.ok(reading.straight > 0.7 && reading.straight < 0.71);
});

test('reading a hand makes nothing new when a reading is handed in', () => {
  const out = createReading();
  const { wrist, up, indexTip } = out;
  const transforms = hand({ 'thumb-tip': [0.01, 0, 0], 'middle-finger-tip': [0.02, 0, 0] });
  assert.equal(readHand(IDENTITY, transforms, jointIndex(NAMES), out), out);
  assert.equal(out.wrist, wrist);
  assert.equal(out.up, up);
  assert.equal(out.indexTip, indexTip);
  assert.ok(near(out.thumbMiddle, 0.01));
  assert.deepEqual(Object.keys(createReading()).sort(), ['indexTip', 'straight', 'thumbIndex', 'thumbMiddle', 'up', 'wrist']);
});

test('a finger whose joints all lie in one spot is not straight (and nothing is divided by zero)', () => {
  const reading = readHand(IDENTITY, hand({}), jointIndex(NAMES));
  assert.equal(reading.straight, 0);
  assert.equal(reading.thumbMiddle, 0);
});
