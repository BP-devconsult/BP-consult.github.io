// layoutFrom: what Chrome measured on a page becomes the layout of the render message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutFrom, MEASURE_SCRIPT } from '../render/layout.js';

test('source lines of a code page: each line top, scaled to picture pixels', () => {
  const geo = { kind: 'lines', total: 3, lines: [{ line: 1, span: 1, top: 40, bottom: 60 }, { line: 2, span: 1, top: 60, bottom: 100 }, { line: 3, span: 1, top: 100, bottom: 120 }] };
  assert.deepEqual(layoutFrom(geo, 1), { kind: 'lines', lineTops: [40, 60, 100] });
  assert.deepEqual(layoutFrom(geo, 0.5), { kind: 'lines', lineTops: [20, 30, 50] });
});

test('a block of several lines shares its height; blank lines between blocks share the gap; tops never go back', () => {
  const geo = { kind: 'lines', total: 7, lines: [{ line: 1, span: 1, top: 10, bottom: 50 }, { line: 3, span: 2, top: 70, bottom: 110 }, { line: 6, span: 1, top: 130, bottom: 150 }] };
  assert.deepEqual(layoutFrom(geo, 1).lineTops, [10, 50, 70, 90, 110, 130]);
  const odd = { kind: 'lines', lines: [{ line: 1, span: 1, top: 50, bottom: 60 }, { line: 2, span: 1, top: 20, bottom: 30 }] };
  assert.deepEqual(layoutFrom(odd, 1).lineTops, [50, 50]);
});

test('lines before the first block (blank lines at the top) are placed above it', () => {
  const geo = { kind: 'lines', lines: [{ line: 3, span: 1, top: 90, bottom: 120 }] };
  assert.deepEqual(layoutFrom(geo, 1).lineTops, [0, 45, 90]);
});

test('a table: row tops with the header first, column lefts, and the bottom and right edges', () => {
  const geo = { kind: 'rows', rows: [{ row: 1, top: 90, bottom: 130 }, { row: 0, top: 40, bottom: 90 }], cols: [40, 300, 600], right: 900 };
  assert.deepEqual(layoutFrom(geo, 2), { kind: 'rows', rowTops: [80, 180], colLefts: [80, 600, 1200], rowBottom: 260, colRight: 1800 });
});

test('anything unusable is none', () => {
  for (const geo of [null, undefined, {}, { kind: 'none' }, { kind: 'lines', lines: [] }, { kind: 'rows', rows: [], cols: [1] }, { kind: 'rows', rows: [{ row: 1, top: 1, bottom: 2 }], cols: [1] },
    { kind: 'lines', lines: [{ line: 1, top: NaN, bottom: 2 }] }]) assert.deepEqual(layoutFrom(geo, 1), { kind: 'none' });
  assert.deepEqual(layoutFrom({ kind: 'lines', lines: [{ line: 1, top: 1, bottom: 2 }] }, 0), { kind: 'none' });
});

test('the measuring script only reads: it holds no network, storage or write', () => {
  assert.doesNotMatch(MEASURE_SCRIPT, /fetch|XMLHttp|WebSocket|localStorage|document\.write|innerHTML|eval|import\(/);
});
