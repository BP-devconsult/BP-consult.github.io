// Where the room list draws its rows and buttons.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../src/windows/rooms-layout.js';
import { MIN_TARGET_M, fitTitle } from '../src/windows/frame.js';
import { CARRY_WORDS } from '../src/windows/rooms-list.js';

const { ROOMS_SIZE, roomsLayout, rowsShown, wrap } = L;
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);
const nearAll = (a, b, msg) => a.forEach((v, i) => near(v, b[i], msg));

const LINE = 'Used 3 days ago. No agents.';
const VIEW = {
  rows: [
    { id: 'rm_home000000', name: 'Home', home: true, archived: false, current: true, line: LINE, actions: ['rename', 'duplicate'] },
    ...[1, 2, 3, 4, 5, 6].map((i) => ({ id: 'rm_room' + i, name: 'Room ' + i, home: false, archived: false, current: false, line: LINE, actions: ['open', 'rename', 'duplicate', 'archive', 'delete'] })),
  ],
  problem: '', busy: false, confirm: null,
};
const act = (layout, action) => layout.buttons.find((b) => b.action === action);

test('the numbers', () => {
  assert.deepEqual([...ROOMS_SIZE], [0.9, 0.8]);
  assert.deepEqual([L.PAD_M, L.ROW_M, L.HEAD_M, L.FOOT_M, L.BUTTON_W_M, L.BUTTON_H_M, L.NEW_W_M, L.BUTTON_GAP_M, L.NAME_TEXT_M, L.LINE_TEXT_M, L.CHAR_RATIO],
    [0.03, 0.12, 0.07, 0.07, 0.13, 0.045, 0.2, 0.01, 0.032, 0.024, 0.56]);
  assert.equal(rowsShown(ROOMS_SIZE), 5);
  assert.equal(rowsShown([0.9, 0.3]), 1);
  assert.ok(L.BUTTON_H_M >= MIN_TARGET_M);
});

test('lines are wrapped at spaces', () => {
  assert.deepEqual(wrap('a bb ccc dddd', 6), ['a bb', 'ccc', 'dddd']);
  assert.deepEqual(wrap('abcdefgh', 3), ['abc', 'def', 'gh']);
  assert.deepEqual(wrap('', 5), []);
});

test('New room and the rows, from the top', () => {
  const out = roomsLayout(ROOMS_SIZE, VIEW, 0);
  const create = out.buttons[0];
  assert.equal(create.action, 'create');
  assert.equal(create.label, 'New Room');
  nearAll(create.center, [-0.32, 0.3475, 0.005], 'create');
  const names = out.texts.filter((t) => t.tone === 'name');
  assert.equal(names.length, 5);
  assert.equal(names[0].text, 'Home (you are here)');
  near(names[0].y, 0.28, 'name y');
  near(out.texts.find((t) => t.tone === 'line').y, 0.25, 'line y');
  const row0 = out.buttons.filter((b) => b.roomId === 'rm_home000000');
  assert.deepEqual(row0.map((b) => b.action), ['rename', 'duplicate']);
  near(row0[0].center[0], -0.355, 'x0');
  near(row0[1].center[0], -0.215, 'x1');
  near(row0[0].center[1], 0.21, 'y');
  near(out.buttons.find((b) => b.roomId === 'rm_room4' && b.action === 'open').center[1], -0.27, 'row 4');
  assert.ok(!out.buttons.some((b) => b.roomId === 'rm_room5'));
  nearAll(act(out, 'down').center, [0.355, -0.3475, 0.005], 'down');
  assert.equal(act(out, 'up'), undefined);
});

test('scrolling shows later rows and both scroll buttons', () => {
  const one = roomsLayout(ROOMS_SIZE, VIEW, 1);
  assert.equal(one.texts.find((t) => t.tone === 'name').text, 'Room 1');
  near(act(one, 'up').center[0], 0.215, 'up x');
  assert.ok(act(one, 'down'));
  const two = roomsLayout(ROOMS_SIZE, VIEW, 2);
  assert.equal(act(two, 'down'), undefined);
  assert.ok(act(two, 'up'));
  assert.equal(roomsLayout(ROOMS_SIZE, VIEW, 9).first, 2);
  assert.equal(roomsLayout(ROOMS_SIZE, VIEW, -1).first, 0);
  assert.equal(roomsLayout(ROOMS_SIZE, VIEW, 'x').first, 0);
});

const CONFIRM = { roomId: 'rm_aaaaaaaaaa', title: 'Delete this room?', body: 'The room "Room 1" goes to the trash on the PC. It is removed for good after 30 days.' };

test('every button can be hit and none covers another', () => {
  const layouts = [0, 1, 2].map((f) => roomsLayout(ROOMS_SIZE, VIEW, f)).concat([roomsLayout(ROOMS_SIZE, { ...VIEW, confirm: CONFIRM }, 0)]);
  for (const out of layouts) {
    for (const b of out.buttons) {
      assert.ok(b.size[0] >= MIN_TARGET_M && b.size[1] >= MIN_TARGET_M);
      assert.ok(Math.abs(b.center[0]) + b.size[0] / 2 <= 0.45 + 1e-9 && Math.abs(b.center[1]) + b.size[1] / 2 <= 0.4 + 1e-9, b.action + ' inside');
    }
    for (let i = 0; i < out.buttons.length; i++) for (let j = i + 1; j < out.buttons.length; j++) {
      const a = out.buttons[i]; const b = out.buttons[j];
      const apart = Math.abs(a.center[0] - b.center[0]) >= (a.size[0] + b.size[0]) / 2 - 1e-9 || Math.abs(a.center[1] - b.center[1]) >= (a.size[1] + b.size[1]) / 2 - 1e-9;
      assert.ok(apart, `${a.action} and ${b.action} overlap`);
    }
  }
});

test('the question before a delete replaces the rows', () => {
  const out = roomsLayout(ROOMS_SIZE, { ...VIEW, confirm: CONFIRM }, 0);
  assert.deepEqual(out.buttons.map((b) => [b.action, b.label, b.roomId]), [['confirm', 'Delete', 'rm_aaaaaaaaaa'], ['keep', 'Keep', 'rm_aaaaaaaaaa']]);
  assert.equal(out.texts[0].text, 'Delete this room?');
  assert.ok(out.texts.length > 2);
  assert.ok(!out.texts.some((t) => /^Home|^Room \d$/.test(t.text)));
});

test('loading and a problem', () => {
  const loading = roomsLayout(ROOMS_SIZE, { rows: [], problem: '', busy: true, confirm: null }, 0);
  assert.deepEqual(loading.texts.map((t) => t.text), ['Loading the rooms.']);
  const bad = roomsLayout(ROOMS_SIZE, { ...VIEW, problem: 'The bridge is not connected. Try again when it is connected.' }, 0);
  const problem = bad.texts.find((t) => t.tone === 'problem');
  near(problem.y, -0.3475, 'problem y');
  assert.ok(problem.text.startsWith('The bridge is not'));
});

const CARRY = (phase, text, ticked = false) => ({ ...VIEW, rows: [], carry: { name: 'Launch', phase, text, ticked } });
const noOverlap = (out) => {
  for (const b of out.buttons) assert.ok(b.size[0] >= MIN_TARGET_M && b.size[1] >= MIN_TARGET_M);
  for (let i = 0; i < out.buttons.length; i++) for (let j = i + 1; j < out.buttons.length; j++) {
    const a = out.buttons[i]; const b = out.buttons[j];
    assert.ok(Math.abs(a.center[0] - b.center[0]) >= (a.size[0] + b.size[0]) / 2 - 1e-9 || Math.abs(a.center[1] - b.center[1]) >= (a.size[1] + b.size[1]) / 2 - 1e-9, `${a.action} and ${b.action}`);
    }
  for (const b of out.buttons) assert.ok(Math.abs(b.center[0]) + b.size[0] / 2 <= 0.45 + 1e-9 && Math.abs(b.center[1]) + b.size[1] / 2 <= 0.4 + 1e-9, b.action);
};

test('the header has one New Room button, and its pop-up has the two ways, Cancel and a grey summary when no agent can write it', () => {
  const out = roomsLayout(ROOMS_SIZE, VIEW, 0);
  assert.deepEqual(out.buttons.slice(0, 2).map((b) => b.action), ['create', 'rename']);
  assert.equal(out.buttons[0].label, 'New Room');
  noOverlap(out);
  const pop = roomsLayout(ROOMS_SIZE, { ...VIEW, choosing: { summaryOk: false } }, 0);
  assert.deepEqual(pop.buttons.map((b) => [b.action, b.label]).slice(0, 3), [['empty', 'A New Empty Room'], ['summary', "This Room's Summary"], ['cancelChoose', 'Cancel']]);
  assert.equal(pop.buttons[1].disabled, true);
  assert.ok(pop.texts.some((t) => t.text === 'Start with:'));
  assert.ok(pop.texts.some((t) => /no agent/.test(t.text)));
  const ok = roomsLayout(ROOMS_SIZE, { ...VIEW, choosing: { summaryOk: true } }, 0);
  assert.equal(ok.buttons[1].disabled, false);
  for (const b of pop.buttons) assert.ok(b.size[0] >= 0.3, b.label + ' is wide enough for its words');
  noOverlap(pop);
});

test('while the agent writes: the name, the words and Cancel', () => {
  const out = roomsLayout(ROOMS_SIZE, CARRY('waiting', CARRY_WORDS.waiting), 0);
  assert.deepEqual(out.texts.map((t) => t.text), ['New room: Launch', ...wrap(CARRY_WORDS.waiting, 62)]);
  assert.equal(out.texts.length, 3);
  near(out.texts[0].y, 0.28, 'name'); near(out.texts[1].y, 0.24, 'line 1'); near(out.texts[2].y, 0.2064, 'line 2');
  assert.deepEqual(out.buttons.map((b) => b.action), ['back']);
  nearAll(out.buttons[0].center, [-0.32, -0.3475, 0.005], 'back');
  noOverlap(out);
});

test('ready: the summary, its tick and Create room', () => {
  const out = roomsLayout(ROOMS_SIZE, CARRY('ready', 'We plan the launch.', true), 0);
  const tickButton = act(out, 'tick');
  assert.equal(tickButton.label, 'Yes');
  nearAll(tickButton.center, [-0.355, -0.2925, 0.005], 'tick');
  const words = out.texts.find((t) => t.text === CARRY_WORDS.tickLine);
  near(words.x, -0.28, 'tick text x'); near(words.y, -0.2925, 'tick text y');
  near(act(out, 'make').center[0], -0.32, 'make'); near(act(out, 'back').center[0], -0.11, 'back');
  assert.equal(roomsLayout(ROOMS_SIZE, CARRY('ready', 'We plan the launch.', false), 0).buttons.find((b) => b.action === 'tick').label, 'No');
  noOverlap(out);
});

test('refused: try again, without context, cancel', () => {
  const out = roomsLayout(ROOMS_SIZE, CARRY('refused', 'No agent. ' + CARRY_WORDS.after), 0);
  assert.deepEqual(out.buttons.map((b) => b.action), ['again', 'plain', 'back']);
  assert.deepEqual(out.buttons.map((b) => Math.round(b.center[0] * 1000) / 1000), [-0.32, -0.11, 0.1]);
  noOverlap(out);
});

test('a long summary is cut at eight lines', () => {
  const text = Array.from({ length: 120 }, (_, i) => 'word' + (i + 1)).join(' ');
  const out = roomsLayout(ROOMS_SIZE, CARRY('ready', text, true), 0);
  const lines = out.texts.filter((t) => t.tone === 'line' && t.text !== CARRY_WORDS.tickLine);
  assert.equal(out.texts.filter((t) => t.tone === 'name').length, 1);
  assert.equal(lines.length, 8);
  const all = wrap(text, 62);
  assert.equal(lines[7].text, fitTitle(all.slice(7).join(' '), 62));
  assert.ok(lines[7].text.endsWith('...'));
});

test('every button can be hit and none covers another, also in the carry views', () => {
  for (const view of [CARRY('waiting', CARRY_WORDS.waiting), CARRY('ready', 'x', true), CARRY('refused', 'y')]) noOverlap(roomsLayout(ROOMS_SIZE, view, 0));
  noOverlap(roomsLayout(ROOMS_SIZE, VIEW, 0));
});
