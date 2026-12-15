// The talk pinch of a hand: thumb and middle finger together, held for a moment. Fed with readings of a hand as
// hands/joints.js makes them, 72 times a second.
import test from 'node:test';
import assert from 'node:assert/strict';
import { END_M, HOLD_S, INDEX_CLEAR_M, LOST_S, START_M, STRAIGHT_MIN, createHandsTalk, createPinch } from '../src/hands/pinch.js';

const FPS = 72;
/** A hand reading from centimetres: thumb to middle fingertip, thumb to index fingertip, and how straight the middle finger is. */
const cm = (thumbMiddle, thumbIndex, straight = 0.77, select = false) => ({ thumbMiddle: thumbMiddle / 100, thumbIndex: thumbIndex / 100, straight, select });
const PINCHED = cm(0.7, 4.2);   // the emulator's "pinch-middle" pose
const OPEN = cm(13.2, 9.4, 1);  // its resting hand

/** Feeds `hand` for `seconds`, one frame after the other, from frame `from` on. Answers what step told, and the next frame. */
function feed(pinch, hand, seconds, from = 0) {
  const told = [];
  const frames = Math.round(seconds * FPS);
  for (let i = 0; i < frames; i++) {
    const event = pinch.step(hand, (from + i) / FPS);
    if (event) told.push({ event, at: (from + i) / FPS });
  }
  return { told, next: from + frames };
}

test('the numbers of the pinch', () => {
  assert.equal(START_M, 0.015);
  assert.equal(END_M, 0.03);
  assert.equal(HOLD_S, 0.15);
  assert.equal(INDEX_CLEAR_M, 0.025);
  assert.equal(STRAIGHT_MIN, 0.6);
  assert.equal(LOST_S, 1.5);
});

test('a pinch of a tenth of a second is a slip: nothing starts', () => {
  const pinch = createPinch();
  let run = feed(pinch, OPEN, 0.5);
  run = feed(pinch, PINCHED, 0.1, run.next);
  assert.deepEqual(run.told, []);
  run = feed(pinch, OPEN, 1, run.next);
  assert.deepEqual(run.told, []);
  assert.equal(pinch.talking, false);
});

test('a pinch that is held starts the talk after 0.15 s, and letting go ends it', () => {
  const pinch = createPinch();
  let run = feed(pinch, OPEN, 0.5);
  const closed = run.next / FPS;
  run = feed(pinch, PINCHED, 0.2, run.next);
  assert.equal(run.told.length, 1);
  assert.equal(run.told[0].event, 'start');
  const after = run.told[0].at - closed;
  assert.ok(after >= HOLD_S - 1e-9 && after < HOLD_S + 1 / FPS, 'in the first frame that is 0.15 s after the pinch closed: ' + after);
  assert.equal(pinch.talking, true);
  run = feed(pinch, PINCHED, 3, run.next);
  assert.deepEqual(run.told, [], 'it goes on for as long as the pinch is held');
  run = feed(pinch, OPEN, 0.2, run.next);
  assert.deepEqual(run.told.map((one) => one.event), ['end']);
  assert.equal(pinch.talking, false);
});

test('it starts closer than 1.5 cm and ends further apart than 3 cm, and nothing in between changes it', () => {
  const pinch = createPinch();
  let run = feed(pinch, cm(1.6, 4.2), 1);
  assert.deepEqual(run.told, [], '1.6 cm is no pinch yet');
  run = feed(pinch, cm(1.4, 4.2), 0.3, run.next);
  assert.deepEqual(run.told.map((one) => one.event), ['start']);
  run = feed(pinch, cm(2.9, 4.2), 1, run.next);
  assert.deepEqual(run.told, [], 'opened to 2.9 cm: still talking');
  run = feed(pinch, cm(3.1, 4.2), 0.1, run.next);
  assert.deepEqual(run.told.map((one) => one.event), ['end']);
  run = feed(pinch, cm(2.9, 4.2), 1, run.next);
  assert.deepEqual(run.told, [], '2.9 cm does not start a talk');
});

test('thumb and index finger stays point and select', () => {
  for (const [name, hand] of [
    ['a select pinch', cm(8.4, 0.2, 1)],
    ['thumb on both fingers', cm(0.5, 0.6)],
    ['the index finger just under the limit', cm(0.7, 2.4)],
    ['the hand says it selects', cm(0.7, 4.2, 0.77, true)],
  ]) {
    const pinch = createPinch();
    assert.deepEqual(feed(pinch, hand, 1).told, [], name);
    assert.equal(pinch.talking, false, name);
  }
  const pinch = createPinch();
  assert.deepEqual(feed(pinch, cm(0.7, 2.6), 0.3).told.map((one) => one.event), ['start'], 'the index finger just over the limit');
});

test('a thumb that rests on a curled middle finger is no pinch: a pointing hand, a fist', () => {
  for (const straight of [0.39, 0.57, 0.59]) {
    const pinch = createPinch();
    assert.deepEqual(feed(pinch, cm(1.0, 10.9, straight), 1).told, [], 'straight ' + straight);
  }
  const pinch = createPinch();
  assert.deepEqual(feed(pinch, cm(1.0, 10.9, 0.6), 0.3).told.map((one) => one.event), ['start'], 'at 0.6 the finger is straight enough');
});

test('of the emulator\'s hand poses only the middle pinch talks', () => {
  // Measured in the emulator on 2026-12-15, right hand, in cm: thumb to middle fingertip, thumb to index fingertip,
  // middle fingertip to its knuckle (a stretched finger: 9.5).
  const poses = {
    default: [13.2, 9.4, 9.4], pinch: [8.4, 0.2, 9.4], point: [9.3, 10.9, 5.4], open: [16.9, 12.7, 9.5], flat: [7.7, 6.2, 9.5],
    fist: [4.5, 4.5, 3.7], 'thumbs-up': [11.3, 10, 3.7], 'finger-gun': [10.6, 14.2, 3.6], peace: [11.4, 12.3, 9.4], ok: [10.8, 1.3, 9.4],
    rock: [4.9, 11.2, 3.9], call: [10.1, 8.8, 3.7], 'pinch-middle': [0.7, 4.2, 7.3], 'pinch-ring': [4, 5.8, 8.3], 'pinch-pinky': [5.3, 6.9, 8.3],
    tripod: [0.5, 0.6, 7.7], 'key-pinch': [6.9, 4, 4.2], microgesture: [6.1, 4.2, 6.4], grip: [3.3, 2, 7.2], claw: [7.6, 7, 8.2],
    hook: [4.8, 4, 4.4], cup: [6.6, 5.3, 8.7],
  };
  const talks = Object.keys(poses).filter((name) => {
    const [thumbMiddle, thumbIndex, tipToKnuckle] = poses[name];
    const pinch = createPinch();
    feed(pinch, cm(thumbMiddle, thumbIndex, tipToKnuckle / 9.5), 1);
    return pinch.talking;
  });
  assert.deepEqual(talks, ['pinch-middle']);
});

test('the pinch must be held without a break: two short ones do not add up', () => {
  const pinch = createPinch();
  let run = feed(pinch, PINCHED, 0.1);
  run = feed(pinch, OPEN, 1 / FPS, run.next);
  run = feed(pinch, PINCHED, 0.1, run.next);
  assert.deepEqual(run.told, []);
  run = feed(pinch, PINCHED, 0.1, run.next);
  assert.deepEqual(run.told.map((one) => one.event), ['start'], 'the second one, held on, does start');
});

test('a hand that is lost before the talk began starts nothing', () => {
  const pinch = createPinch();
  let run = feed(pinch, PINCHED, 0.1);
  run = feed(pinch, null, 0.5, run.next);
  assert.deepEqual(run.told, []);
  run = feed(pinch, PINCHED, 0.1, run.next);
  assert.deepEqual(run.told, [], 'seen again, the 0.15 s begin again');
});

test('a talking hand that is not seen for a moment goes on talking; after 1.5 s it has let go', () => {
  const pinch = createPinch();
  let run = feed(pinch, PINCHED, 0.5);
  assert.equal(pinch.talking, true);
  run = feed(pinch, null, 1.4, run.next);
  assert.deepEqual(run.told, [], 'not seen for 1.4 s: still talking');
  run = feed(pinch, PINCHED, 0.5, run.next);
  assert.deepEqual(run.told, [], 'seen again: nothing changed');
  const lost = run.next / FPS;
  run = feed(pinch, null, 2, run.next);
  assert.deepEqual(run.told.map((one) => one.event), ['end']);
  const after = run.told[0].at - (lost - 1 / FPS);
  assert.ok(after >= LOST_S - 1e-9 && after < LOST_S + 1 / FPS, '1.5 s after it was last seen: ' + after);
  assert.equal(pinch.talking, false);
});

test('a reading that holds no numbers counts as a hand that is not seen', () => {
  const odd = { thumbMiddle: NaN, thumbIndex: 0.042, straight: 0.77 };
  const pinch = createPinch();
  let run = feed(pinch, odd, 1);
  assert.deepEqual(run.told, []);
  run = feed(pinch, PINCHED, 0.5, run.next);
  run = feed(pinch, odd, 2, run.next);
  assert.deepEqual(run.told.map((one) => one.event), ['end'], 'while talking it ends the talk after 1.5 s, like a lost hand');
  assert.deepEqual(feed(createPinch(), { thumbMiddle: 0.007, thumbIndex: 0.042 }, 1).told, [], 'without "straight" nothing starts');
});

test('reset opens the hand without a word', () => {
  const pinch = createPinch();
  let run = feed(pinch, PINCHED, 0.5);
  assert.equal(pinch.talking, true);
  pinch.reset();
  assert.equal(pinch.talking, false);
  run = feed(pinch, OPEN, 0.5, run.next);
  assert.deepEqual(run.told, [], 'no end is told for a talk that reset took away');
});

// ---------- both hands together ----------

function bothHands() {
  const calls = [];
  const talk = createHandsTalk((held) => calls.push(held));
  let frame = 0;
  const feedBoth = (left, right, seconds) => { for (let i = Math.round(seconds * FPS); i > 0; i--) talk.step({ left, right }, frame++ / FPS); };
  return { talk, calls, feedBoth };
}

test('either hand is the talk button', () => {
  for (const side of ['left', 'right']) {
    const { talk, calls, feedBoth } = bothHands();
    const hands = (hand) => (side === 'left' ? [hand, OPEN] : [OPEN, hand]);
    feedBoth(...hands(PINCHED), 0.3);
    assert.deepEqual(calls, [true], side);
    assert.equal(talk.talking, true);
    feedBoth(...hands(OPEN), 0.1);
    assert.deepEqual(calls, [true, false], side);
    assert.equal(talk.talking, false);
  }
});

test('with both hands pinched the button is held until the last one lets go, and each change is told once', () => {
  const { calls, feedBoth } = bothHands();
  feedBoth(PINCHED, OPEN, 0.3);
  feedBoth(PINCHED, PINCHED, 0.3);
  assert.deepEqual(calls, [true], 'the second hand adds nothing');
  feedBoth(OPEN, PINCHED, 0.3);
  assert.deepEqual(calls, [true], 'one hand let go, the other still holds');
  feedBoth(OPEN, OPEN, 0.3);
  assert.deepEqual(calls, [true, false]);
});

test('hands that are not tracked, or controllers in use, hold nothing', () => {
  const { calls, feedBoth, talk } = bothHands();
  feedBoth(null, null, 1);
  talk.step(null, 100);
  talk.step({}, 101);
  assert.deepEqual(calls, []);
});

test('reset lets a running talk go: the session ended, or the room is not in view', () => {
  const { talk, calls, feedBoth } = bothHands();
  feedBoth(OPEN, PINCHED, 0.3);
  assert.deepEqual(calls, [true]);
  talk.reset();
  assert.deepEqual(calls, [true, false]);
  assert.equal(talk.talking, false);
  talk.reset();
  assert.deepEqual(calls, [true, false], 'a second reset tells nothing');
});
