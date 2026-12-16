// The rules of a window's frame: the title bar, its buttons, what a grab of the bar makes of a pose, and where "bring here" puts a window.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BAR_GAP_M, BAR_HEIGHT_M, BRING_DISTANCE_M, BRING_STEP_M, BUTTONS, BUTTON_GAP_M, BUTTON_M, EDGE_M, GRIP_M, MIDDLE_DROP_M, MIN_TARGET_M,
  TITLE_CHAR_M, TITLE_INSET_M, barFromWindow, barLayout, barRise, bringPlace, buttonsOf, fitTitle, floorLift, gripCenter, resizeKeepingCorner,
  titleOf, widthFromGrip, windowFromBar,
} from '../src/windows/frame.js';
import { rotOf, turn } from '../src/windows/pose.js';

const deg = (d) => (d * Math.PI) / 180;
const near = (a, b) => Math.abs(a - b) <= 1e-9;
const nearList = (a, b) => a.length === b.length && a.every((n, i) => near(n, b[i]));

test('the numbers of the frame', () => {
  assert.equal(BAR_HEIGHT_M, 0.06);
  assert.equal(BAR_GAP_M, 0.01);
  assert.equal(EDGE_M, 0.01);
  assert.equal(BUTTON_M, 0.05);
  assert.equal(BUTTON_GAP_M, 0.01);
  assert.equal(TITLE_INSET_M, 0.02);
  assert.equal(TITLE_CHAR_M, 0.016);
  assert.equal(MIN_TARGET_M, 0.04);
  assert.equal(BRING_DISTANCE_M, 1.2);
  assert.equal(BRING_STEP_M, 0.1);
  assert.equal(MIDDLE_DROP_M, 0.15);
  assert.deepEqual(BUTTONS, ['face', 'minimize', 'close']);
  assert.ok(Object.isFrozen(BUTTONS));
  assert.ok(BUTTON_M >= MIN_TARGET_M);
});

test('the bar sits on top of the window, 4 cm above its upper edge', () => {
  assert.ok(nearList(barRise([0.9, 0.6]), [0, -0.34, 0]));
  assert.ok(nearList(barRise([0.3, 0.2]), [0, -0.14, 0]));
  const out = [9, 9, 9];
  assert.equal(barRise([0.9, 0.6], out), out);
  assert.ok(nearList(out, [0, -0.34, 0]));
});

test('which buttons a window has', () => {
  assert.deepEqual(buttonsOf({ type: 'chat', id: 'ag_aaaaaaaaaa' }), ['face', 'minimize']);
  for (const type of ['rooms', 'settings', 'item', 'board']) assert.deepEqual(buttonsOf({ type, id: null }), ['face', 'minimize', 'close'], type);
  assert.notEqual(buttonsOf({ type: 'rooms' }), buttonsOf({ type: 'rooms' }));
});

test('the buttons sit at the right end of the bar, and the title fills the rest', () => {
  const a = barLayout([0.9, 0.6], ['face', 'close']);
  assert.deepEqual(a.bar.size, [0.9, 0.06]);
  assert.deepEqual(a.buttons.map((b) => b.name), ['face', 'close']);
  assert.ok(nearList(a.buttons[0].center, [0.355, 0, 0.005]));
  assert.ok(nearList(a.buttons[1].center, [0.415, 0, 0.005]));
  for (const b of a.buttons) assert.deepEqual(b.size, [0.05, 0.05]);
  assert.ok(nearList(a.title.center, [-0.055, 0, 0.002]));
  assert.ok(near(a.title.width, 0.75));
  assert.equal(a.title.chars, 46);

  const b = barLayout([0.3, 0.2], ['face', 'minimize', 'close']);
  assert.ok(nearList(b.buttons.map((x) => x.center[0]), [-0.005, 0.055, 0.115]));
  assert.ok(near(b.title.width, 0.09));
  assert.ok(near(b.title.center[0], -0.085));
  assert.equal(b.title.chars, 5);

  const c = barLayout([0.9, 0.6], []);
  assert.deepEqual(c.buttons, []);
  assert.ok(near(c.title.width, 0.87));
  assert.ok(near(c.title.center[0], 0.005));
  assert.equal(c.title.chars, 54);
});

test('every button can be hit with a pinch and none covers another', () => {
  const lists = [['face'], ['face', 'close'], ['face', 'minimize', 'close']];
  for (let w = 0.3; w <= 2.4 + 1e-9; w += 0.1) {
    for (const list of lists) {
      const l = barLayout([w, w * 2 / 3], list);
      const label = `${w.toFixed(1)} ${list.join()}`;
      for (const b of l.buttons) {
        assert.ok(b.size[0] >= MIN_TARGET_M && b.size[1] >= MIN_TARGET_M, label);
        assert.ok(Math.abs(b.center[0]) + BUTTON_M / 2 <= w / 2 + 1e-9, label);
      }
      for (let i = 1; i < l.buttons.length; i++) {
        assert.ok(l.buttons[i].center[0] - l.buttons[i - 1].center[0] >= BUTTON_M + BUTTON_GAP_M - 1e-9, label);
      }
      const x1 = l.title.center[0] + l.title.width / 2;
      assert.ok(x1 < l.buttons[0].center[0] - BUTTON_M / 2, label);
      assert.ok(l.title.chars >= 5, label);
    }
  }
});

test('the title says what the window is', () => {
  assert.equal(titleOf({ type: 'rooms', id: null }), 'Rooms');
  assert.equal(titleOf({ type: 'chat', id: 'ag_aaaaaaaaaa' }), 'Chat');
  assert.equal(titleOf({ type: 'chat', id: 'ag_aaaaaaaaaa' }, '  Ada  '), 'Ada');
  assert.equal(titleOf({ type: 'chat', id: 'ag_aaaaaaaaaa' }, 'Ada\n  Lovelace'), 'Ada Lovelace');
  assert.equal(titleOf({ type: 'chat', id: 'ag_aaaaaaaaaa' }, '   '), 'Chat');
  assert.equal(titleOf({ type: 'settings' }), 'Settings');
  assert.equal(titleOf({ type: 'item' }), 'Item');
  assert.equal(titleOf({ type: 'shelf' }), 'Shelf');
  assert.equal(titleOf({ type: 'board' }), 'Board');
  assert.equal(titleOf({ type: 'files' }), 'Files');
  assert.equal(titleOf({ type: 'nothing' }), 'Window');
});

test('a long title is cut with three dots', () => {
  assert.equal(fitTitle('Rooms', 9), 'Rooms');
  assert.equal(fitTitle('A very long agent name', 9), 'A very...');
  assert.equal(fitTitle('abcdefghij', 10), 'abcdefghij');
  assert.equal(fitTitle('abcdefghijk', 10), 'abcdefg...');
  assert.equal(fitTitle('abc', 2), 'ab');
  assert.equal(fitTitle('abc', 0), '');
});

test("a grab of the bar makes the window's place and turn", () => {
  const a = windowFromBar([0, 1.5, -1], 0, 0, [0.9, 0.6]);
  assert.ok(nearList(a.pos, [0, 1.16, -1]));
  assert.ok(nearList(a.rot, [0, 0, 0, 1]));
  const b = windowFromBar([0, 1.5, -1], deg(90), 0, [0.9, 0.6]);
  assert.ok(nearList(b.pos, [0, 1.16, -1]));
  assert.ok(nearList(b.rot, rotOf(deg(90), 0)));
  const c = windowFromBar([0, 1.5, -1], 0, 1.5, [0.9, 0.6]);
  assert.ok(nearList(c.rot, rotOf(0, 1.05)));
  assert.ok(nearList(c.pos, [0, 1.5 - 0.34 * Math.cos(1.05), -1 - 0.34 * Math.sin(1.05)]));
  const out = { pos: [0, 0, 0], rot: [0, 0, 0, 1] };
  assert.equal(windowFromBar([0, 1.5, -1], 0, 0, [0.9, 0.6], out), out);
  assert.ok(nearList(out.pos, [0, 1.16, -1]));
});

test('barFromWindow undoes windowFromBar', () => {
  const size = [0.6, 0.4];
  for (let y = -170; y <= 170; y += 40) {
    for (let p = -60; p <= 60; p += 30) {
      const bar = [0.2, 1.4, -1.1];
      const w = windowFromBar(bar, deg(y), deg(p), size);
      const back = barFromWindow(w.pos, w.rot, size);
      assert.ok(nearList(back.position, bar), `${y} ${p}`);
      assert.ok(near(back.yaw, deg(y)), `${y} ${p}`);
      assert.ok(near(back.pitch, deg(p)), `${y} ${p}`);
    }
  }
  const out = { position: [0, 0, 0], yaw: 0, pitch: 0 };
  assert.equal(barFromWindow([0, 1, -1], [0, 0, 0, 1], size, out), out);
});

test('bring here puts the middle of the window 0.15 m under the eyes, 1.2 m ahead', () => {
  assert.ok(nearList(bringPlace([0, 1.6, 0], [0, 0, -1], [0.9, 0.6]), [0, 1.79, -1.2]));
  assert.ok(nearList(bringPlace([0, 1.6, 0], [0, 0, -1], [0.9, 0.6], 2), [0, 1.79, -1.4]));
  assert.ok(nearList(bringPlace([0, 1.6, 0], [1, 0, 0], [0.9, 0.6]), [1.2, 1.79, 0]));
  const bar = bringPlace([0, 1.6, 0], [0, 0, -1], [0.9, 0.6]);
  assert.ok(near(windowFromBar(bar, 0, 0, [0.9, 0.6]).pos[1], 1.45));
});

test('a window whose body reaches under the floor is lifted', () => {
  assert.ok(near(floorLift([0, 0.3, -1], [0, 0, 0, 1], [0.9, 0.6]), 0.15));
  assert.equal(floorLift([0, 1.2, -1], [0, 0, 0, 1], [0.9, 0.6]), 0);
  assert.ok(near(floorLift([0, 0.2, -1], rotOf(0, deg(60)), [0.9, 0.6]), 0.1));
});

test('the grip sits on the lower right corner of the body', () => {
  assert.equal(GRIP_M, 0.05);
  assert.ok(GRIP_M >= MIN_TARGET_M);
  assert.ok(nearList(gripCenter([0.6, 0.4]), [0.3, -0.2, 0.005]));
  const out = [9, 9, 9];
  assert.equal(gripCenter([0.6, 0.4], out), out);
  assert.ok(nearList(out, [0.3, -0.2, 0.005]));
});

test('dragging the grip scales the window and keeps its shape', () => {
  const size = [0.6, 0.4];
  assert.ok(near(widthFromGrip([0.6, -0.4], size), 0.6));
  assert.ok(near(widthFromGrip([0.9, -0.6], size), 0.9));
  assert.ok(near(widthFromGrip([0.3, -0.2], size), 0.3));
  assert.ok(near(widthFromGrip([0.9, -0.4], size), (0.7 / 0.52) * 0.6));
  assert.equal(widthFromGrip([0.1, -0.05], size), 0.3);
  assert.equal(widthFromGrip([5, -3], size), 2.4);
  assert.equal(widthFromGrip([-1, 1], size), 0.3);
  assert.equal(widthFromGrip([NaN, 0], size), 0.6);
  assert.equal(widthFromGrip(['x', 0], size), 0.6);
});

test('a resize keeps the upper left corner where it was', () => {
  const size = [0.6, 0.4];
  const a = resizeKeepingCorner([-0.9, 1.3, -1.2], [0, 0, 0, 1], size, 0.9);
  assert.ok(nearList(a.pos, [-0.75, 1.2, -1.2]));
  assert.ok(nearList(a.size, [0.9, 0.6]));
  const b = resizeKeepingCorner([-0.9, 1.3, -1.2], rotOf(Math.PI / 2, 0), size, 0.9);
  assert.ok(nearList(b.pos, [-0.9, 1.2, -1.35]));
  const c = resizeKeepingCorner([-0.9, 1.3, -1.2], [0, 0, 0, 1], size, 0.1);
  assert.ok(nearList(c.size, [0.3, 0.2]));
  assert.ok(nearList(c.pos, [-1.05, 1.4, -1.2]));
  for (let y = -150; y <= 150; y += 50) {
    for (let p = -60; p <= 60; p += 30) {
      for (const width of [0.3, 1, 2.4]) {
        const pos = [0.4, 1.5, -1];
        const before = turn([-0.3, 0.2, 0], deg(y), deg(p));
        const r = resizeKeepingCorner(pos, rotOf(deg(y), deg(p)), size, width);
        const after = turn([-r.size[0] / 2, r.size[1] / 2, 0], deg(y), deg(p));
        for (let i = 0; i < 3; i++) assert.ok(near(pos[i] + before[i], r.pos[i] + after[i]), `${y} ${p} ${width}`);
      }
    }
  }
});
