// Tests for the look of the shelf window (A2-3): where the rows, the buttons and the scroll buttons are, what a point is on, and the stick's steps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SHELF_SIZE, createStepper, fitText, regionAt, shelfLayout, shelfNote } from '../src/viewer/shelf-view.js';
import { ROWS_SHOWN } from '../src/viewer/shelf.js';

const L = shelfLayout(1024, 768);

test('the shelf window has a header, six rows, a remove button on each, two scroll buttons and a line for notes, none over another', () => {
  assert.equal(L.rows.length, ROWS_SHOWN);
  assert.deepEqual(SHELF_SIZE, [0.8, 0.6]);
  const boxes = [L.header, ...L.rows.flatMap((r) => [r.open, r.remove]), L.up, L.down, L.note];
  for (const b of boxes) assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= 1024 && b.y + b.h <= 768, JSON.stringify(b));
  for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) {
    const a = boxes[i]; const b = boxes[j];
    const apart = a.x + a.w <= b.x + 1e-9 || b.x + b.w <= a.x + 1e-9 || a.y + a.h <= b.y + 1e-9 || b.y + b.h <= a.y + 1e-9;
    assert.ok(apart, `${i} and ${j} overlap`);
  }
  assert.ok(L.rows.every((r) => r.open.y === r.remove.y));
});

test('a point is on a row, a remove button, a scroll button or nothing (v runs from the top down)', () => {
  const at = (b) => [(b.x + b.w / 2) / 1024, (b.y + b.h / 2) / 768];
  assert.equal(regionAt(L, ...at(L.rows[2].open)), 'row:2');
  assert.equal(regionAt(L, ...at(L.rows[5].remove)), 'remove:5');
  assert.equal(regionAt(L, ...at(L.up)), 'scroll:up');
  assert.equal(regionAt(L, ...at(L.down)), 'scroll:down');
  assert.equal(regionAt(L, ...at(L.header)), null);
  assert.equal(regionAt(L, 1.2, 0.5), null);
  assert.equal(regionAt(null, 0.5, 0.5), null);
  assert.equal(regionAt(L, NaN, 0.5), null);
});

test('a long name is cut with three dots to fit', () => {
  const measure = (t) => t.length * 10;
  assert.equal(fitText(measure, 'short', 100), 'short');
  const cut = fitText(measure, 'a very long file name.txt', 100);
  assert.ok(measure(cut) <= 100 && cut.endsWith('...'), cut);
  assert.equal(fitText(measure, 'abc', 5), '');
});

test('the stick gives whole rows and keeps the part of a row it has not used', () => {
  const s = createStepper();
  assert.equal(s.push(0.4), 0);
  assert.equal(s.push(0.4), 0);
  assert.equal(s.push(0.4), 1);
  assert.equal(s.push(-2.3), -2);
  assert.equal(s.push(0.2), 0);
  s.reset();
  assert.equal(s.push(0.2), 0);
  assert.equal(s.push(NaN), 0);
});

test('the stepper tells the part of a row it holds, so the stick glide sees the shelf move a little at a time', () => {
  const s = createStepper();
  assert.equal(s.carry(), 0);
  s.push(0.4);
  assert.ok(Math.abs(s.carry() - 0.4) < 1e-9);
  s.push(0.7);
  assert.ok(Math.abs(s.carry() - 0.1) < 1e-9);
  s.reset();
  assert.equal(s.carry(), 0);
});

test('the note under the rows says what is going on, in plain words', () => {
  assert.equal(shelfNote({ total: 0 }, '', false), 'Nothing is on the shelf yet. Ask an agent to show something, or put a file in the inbox folder.');
  assert.equal(shelfNote({ first: 0, shown: 6, total: 30 }, '', false), 'Items 1 to 6 of 30. Point at one and pull the trigger to open it.');
  assert.equal(shelfNote({ first: 24, shown: 6, total: 30 }, '', false), 'Items 25 to 30 of 30. Point at one and pull the trigger to open it.');
  assert.equal(shelfNote({ first: 0, shown: 2, total: 2 }, 'The bridge is not connected.', false), 'The bridge is not connected.');
  assert.match(shelfNote({ first: 0, shown: 2, total: 2 }, '', true), /question is waiting in the chat/i);
});
