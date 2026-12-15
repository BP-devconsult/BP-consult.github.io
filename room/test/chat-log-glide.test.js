// The chat can be moved by parts of a row, so that it glides: what the log answers, and what it tells its listeners.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatLog } from '../src/chat-log.js';

const ROWS = 8;
const filled = (count) => {
  const log = createChatLog();
  for (let i = 1; i <= count; i++) log.add(i % 2 ? 'You' : 'Claude', 'message ' + i);
  return log;
};
const numbers = (entries) => entries.map((e) => e.n);
const near = (a, b) => Math.abs(a - b) < 1e-9;

test('at rest the window is the eight rows of view() and one more above them, not moved', () => {
  const log = filled(20);
  const { lines, shift } = log.window(ROWS);
  assert.deepEqual(numbers(lines), [12, 13, 14, 15, 16, 17, 18, 19, 20]);
  assert.equal(shift, 0);
  assert.deepEqual(numbers(log.view(ROWS)), [13, 14, 15, 16, 17, 18, 19, 20]);
});

test('glide moves the chat by a part of a row: the same lines, moved down by that part', () => {
  const log = filled(20);
  assert.ok(near(log.glide(-0.25, ROWS), 0.25));
  assert.ok(near(log.offset, 0.25));
  let { lines, shift } = log.window(ROWS);
  assert.deepEqual(numbers(lines), [12, 13, 14, 15, 16, 17, 18, 19, 20]);
  assert.ok(near(shift, 0.25));
  log.glide(-0.5, ROWS);
  ({ lines, shift } = log.window(ROWS));
  assert.deepEqual(numbers(lines), [12, 13, 14, 15, 16, 17, 18, 19, 20]);
  assert.ok(near(shift, 0.75));
});

test('past a whole row the window holds the next lines and the part starts again', () => {
  const log = filled(20);
  log.glide(-0.75, ROWS);
  log.glide(-0.5, ROWS);
  const { lines, shift } = log.window(ROWS);
  assert.deepEqual(numbers(lines), [11, 12, 13, 14, 15, 16, 17, 18, 19]);
  assert.ok(near(shift, 0.25));
  assert.deepEqual(numbers(log.view(ROWS)), [12, 13, 14, 15, 16, 17, 18, 19], 'view() gives the rows at the whole row below');
  log.glide(0.75, ROWS);
  assert.ok(near(log.offset, 0.5), 'and forward again');
  assert.deepEqual(numbers(log.window(ROWS).lines), [12, 13, 14, 15, 16, 17, 18, 19, 20]);
});

test('an offset within a millionth of a whole row is that row', () => {
  const log = filled(20);
  for (let i = 0; i < 3; i++) log.glide(-1 / 3, ROWS);
  assert.equal(log.offset, 1);
  assert.equal(log.window(ROWS).shift, 0);
  log.glide(-(1 - 5e-7), ROWS);
  assert.equal(log.offset, 2);
  log.glide(-0.5, ROWS);
  log.glide(0.5 + 4e-7, ROWS);
  assert.equal(log.offset, 2);
});

test('glide stops at the newest line and at the first one', () => {
  const log = filled(20);
  assert.equal(log.glide(0.4, ROWS), 0, 'nothing is newer than the newest');
  assert.equal(log.glide(-99, ROWS), 12, 'twenty lines in eight rows: twelve rows back is the first line');
  const { lines, shift } = log.window(ROWS);
  assert.deepEqual(numbers(lines), [1, 2, 3, 4, 5, 6, 7, 8], 'no line is above the first');
  assert.equal(shift, 0);
  log.glide(0.5, ROWS);
  assert.deepEqual(numbers(log.window(ROWS).lines), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.ok(near(log.window(ROWS).shift, 0.5));
});

test('a chat that fits in its rows does not glide', () => {
  const log = filled(5);
  assert.equal(log.glide(-0.5, ROWS), 0);
  assert.deepEqual(numbers(log.window(ROWS).lines), [1, 2, 3, 4, 5]);
  assert.equal(log.window(ROWS).shift, 0);
  assert.deepEqual(createChatLog().window(ROWS), { lines: [], shift: 0 });
});

test('what is no number moves nothing', () => {
  const log = filled(20);
  log.glide(-0.5, ROWS);
  for (const odd of [NaN, undefined, Infinity, 'up']) assert.ok(near(log.glide(odd, ROWS), 0.5), String(odd));
});

test('listeners are told "shift" while the same lines move, and "lines" when other lines are to be drawn', () => {
  const log = filled(20);
  const told = [];
  log.onChange((kind) => told.push(kind));
  log.glide(-0.25, ROWS);   // 0.25
  log.glide(-0.5, ROWS);    // 0.75
  log.glide(-0.5, ROWS);    // 1.25: other lines
  log.glide(-0.75, ROWS);   // 2: a whole row, other lines
  log.glide(-0.25, ROWS);   // 2.25
  log.glide(0.25, ROWS);    // 2: the same lines as at 2.25
  log.glide(0.5, ROWS);     // 1.5: other lines
  assert.deepEqual(told, ['shift', 'shift', 'lines', 'lines', 'shift', 'shift', 'lines']);
});

test('a glide that moves nothing tells nobody', () => {
  const log = filled(20);
  const told = [];
  log.onChange((kind) => told.push(kind));
  log.glide(0.5, ROWS);  // at the newest already
  log.glide(0, ROWS);
  log.glide(-99, ROWS);
  log.glide(-1, ROWS);   // at the first line already
  assert.deepEqual(told, ['lines']);
});

test('a new message and a scroll by whole rows tell "lines"', () => {
  const log = filled(20);
  const told = [];
  log.onChange((kind) => told.push(kind));
  log.scroll(-2, ROWS);
  log.add('You', 'one more');
  assert.deepEqual(told, ['lines', 'lines']);
});

test('a new message brings a gliding chat back to the newest line, on a whole row', () => {
  const log = filled(20);
  log.glide(-2.6, ROWS);
  log.add('Claude', 'an answer');
  assert.equal(log.offset, 0);
  assert.equal(log.window(ROWS).shift, 0);
  assert.equal(log.window(ROWS).lines.at(-1).text, 'an answer');
});

test('a scroll by whole rows from between two rows lands on a whole row', () => {
  const log = filled(20);
  log.glide(-1.3, ROWS);
  assert.equal(log.scroll(-1, ROWS), 2, 'from 1.3 one row back: the nearest row is 1, one further is 2');
  log.glide(-0.6, ROWS);
  assert.equal(log.scroll(1, ROWS), 2, 'from 2.6 one row forward: the nearest row is 3, one nearer is 2');
  log.glide(-0.4, ROWS);
  assert.equal(log.scroll(0, ROWS), 2, 'a scroll by nothing still lands on the nearest row');
  assert.equal(log.window(ROWS).shift, 0);
});
