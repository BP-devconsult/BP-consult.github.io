// Tests for the rules of an item window: what it shows, where it is scrolled, which tiles are drawn where, and what a point makes of a selection.
import test from 'node:test';
import assert from 'node:assert/strict';
import { orbSpot, cardLines, drawPlan, lineStepPx, marksOf, maxScroll, offsetOf, scrollOf, selectionFrom, selectionWords, showsAs, viewHeightPx } from '../src/viewer/item-view.js';
import { checkMessage } from '../../shared/protocol.js';

const ID = 'it_aaaaaaaaaa';

test('documents and pictures are drawn as tiles; anything else is a card with the words "no viewer yet"', () => {
  for (const kind of ['text', 'markdown', 'code', 'image', 'table', 'diff', 'pdf', 'note']) assert.equal(showsAs({ kind }), 'tiles', kind);
  for (const kind of ['file', 'video', 'screen', 'model', 'sketch', 'unheard-of']) assert.equal(showsAs({ kind }), 'card', kind);
  assert.equal(showsAs(null), 'card');
});

test('the card names the file, its type and size, and says there is no viewer yet and what to do', () => {
  const lines = cardLines({ kind: 'file', title: 'budget.xlsx', bytes: 2048 });
  assert.equal(lines[0], 'budget.xlsx');
  assert.equal(lines[1], 'File, 2 KB');
  assert.match(lines.join(' '), /no viewer yet/i);
  assert.match(lines.join(' '), /open it on your PC/);
  assert.equal(cardLines({ kind: 'file', title: '', bytes: 1 })[0], 'This file');
  assert.equal(cardLines({ kind: 'file', title: 'x'.repeat(200), bytes: 5 })[0].length, 80);
});

test('the window shows a part of the page as high as its shape says, and a line is one and a half letters high', () => {
  assert.equal(viewHeightPx([0.8, 0.6]), 768);
  assert.equal(viewHeightPx([0.6, 0.4]), 683);
  assert.equal(lineStepPx(48), 72);
});

test('scroll is in lines; the end is -1; a page that fits does not scroll', () => {
  assert.equal(maxScroll(5000, 768), 4232);
  assert.equal(maxScroll(500, 768), 0);
  assert.equal(offsetOf(0, { lineStep: 72, pageHeight: 5000, viewH: 768 }), 0);
  assert.equal(offsetOf(10, { lineStep: 72, pageHeight: 5000, viewH: 768 }), 720);
  assert.equal(offsetOf(1000, { lineStep: 72, pageHeight: 5000, viewH: 768 }), 4232);
  assert.equal(offsetOf(-1, { lineStep: 72, pageHeight: 5000, viewH: 768 }), 4232);
  assert.equal(offsetOf(-1, { lineStep: 72, pageHeight: 100, viewH: 768 }), 0);
  assert.equal(offsetOf(NaN, { lineStep: 72, pageHeight: 5000, viewH: 768 }), 0);
  assert.equal(offsetOf(5, { lineStep: 72, pageHeight: null, viewH: 768 }), 0);
  assert.equal(scrollOf(720, 72), 10);
  assert.equal(scrollOf(-5, 72), 0);
});

test('the plan puts each held tile where it lands on the canvas and leaves out what is out of view', () => {
  const tiles = [0, 1, 2, 3].map((n) => ({ n, w: 1024, h: n === 3 ? 400 : 1024 }));
  assert.deepEqual(drawPlan({ offset: 0, viewH: 768, tiles, tileHeight: 1024 }), [{ n: 0, dy: 0, w: 1024, h: 1024 }]);
  assert.deepEqual(drawPlan({ offset: 600, viewH: 768, tiles, tileHeight: 1024 }), [{ n: 0, dy: -600, w: 1024, h: 1024 }, { n: 1, dy: 424, w: 1024, h: 1024 }]);
  assert.deepEqual(drawPlan({ offset: 2900, viewH: 768, tiles, tileHeight: 1024 }), [{ n: 2, dy: -852, w: 1024, h: 1024 }, { n: 3, dy: 172, w: 1024, h: 400 }]);
  assert.deepEqual(drawPlan({ offset: 0, viewH: 768, tiles: [], tileHeight: 1024 }), []);
});

test('pointing at a line of a text or a code file gives that line; a drag gives a range; the selection fits the shared protocol', () => {
  const base = { kind: 'code', itemId: ID, version: 2, fontPx: 48, pageHeight: 6000, viewH: 768, offset: 0 };
  // Code: font .9, line one and a half, the page starts 1.2 letters down (58 px).
  const lineH = 48 * 0.9 * 1.5;
  const mid = (line) => ({ u: 0.5, v: (58 + (line - 0.5) * lineH) / 768 });
  const one = selectionFrom(base, mid(3), mid(3));
  assert.deepEqual(one.selection, { itemId: ID, version: 2, kind: 'lines', lines: { from: 3, to: 3 } });
  const range = selectionFrom(base, mid(2), mid(5));
  assert.deepEqual(range.selection.lines, { from: 2, to: 5 });
  assert.deepEqual(selectionFrom(base, mid(5), mid(2)).selection.lines, { from: 2, to: 5 });
  const scrolled = selectionFrom({ ...base, offset: 1000 }, mid(3), mid(3));
  assert.ok(scrolled.selection.lines.from > 3);
  assert.equal(checkMessage({ type: 'chat', text: 'x', context: { focus: null, selection: range.selection } }, 'room'), null);
  // the margin above the first line is no line
  assert.match(selectionFrom(base, { u: 0.5, v: 0.01 }, { u: 0.5, v: 0.01 }).problem, /line/);
  assert.equal(selectionFrom(base, { u: 2, v: 0.5 }, { u: 0.5, v: 0.5 }).problem !== undefined, true);
});

test('a plain text file counts its lines a little taller than code, and other kinds say plainly what they cannot do', () => {
  const text = { kind: 'text', itemId: ID, version: 1, fontPx: 48, pageHeight: 6000, viewH: 768, offset: 0 };
  const h = 48 * 0.95 * 1.5;
  const got = selectionFrom(text, { u: 0.5, v: (58 + 1.5 * h) / 768 }, { u: 0.5, v: (58 + 1.5 * h) / 768 });
  assert.equal(got.selection.lines.from, 2);
  for (const kind of ['markdown', 'diff', 'pdf']) assert.match(selectionFrom({ ...text, kind }, { u: 0.5, v: 0.5 }, { u: 0.5, v: 0.5 }).problem, /tell|say|words/i);
  const table = selectionFrom({ ...text, kind: 'table' }, { u: 0.5, v: 0.5 }, { u: 0.5, v: 0.5 });
  assert.match(table.problem, /cell/i);
  const withCells = selectionFrom({ ...text, kind: 'table', cells: { rowHeight: 100, rowCount: 10, colWidths: [300, 300, 424] } }, { u: 0.5, v: 150 / 768 }, { u: 0.5, v: 150 / 768 });
  assert.deepEqual(withCells.selection, { itemId: ID, version: 1, kind: 'cell', cell: { row: 1, col: 1 } });
});

test('dragging a box on a picture gives a box in page pixels, kept inside the page, with the cropped picture when there is one', () => {
  const pic = { kind: 'image', itemId: ID, version: 1, fontPx: 48, pageHeight: 2000, viewH: 768, offset: 500 };
  const got = selectionFrom(pic, { u: 0.25, v: 0.25 }, { u: 0.75, v: 0.5 }, 'AAAA');
  assert.deepEqual(got.selection, { itemId: ID, version: 1, kind: 'box', box: { x: 256, y: 692, w: 512, h: 192 }, picture: 'AAAA' });
  const back = selectionFrom(pic, { u: 0.75, v: 0.5 }, { u: 0.25, v: 0.25 });
  assert.deepEqual(back.selection.box, { x: 256, y: 692, w: 512, h: 192 });
  assert.match(selectionFrom(pic, { u: 0.5, v: 0.5 }, { u: 0.5, v: 0.5 }).problem, /drag/i);
  assert.equal(checkMessage({ type: 'chat', text: 'x', context: { focus: null, selection: got.selection } }, 'room'), null);
});

test('the marks to draw: a band for lines, the box for a box, nothing for a cell without a layout', () => {
  const ctx = { kind: 'code', fontPx: 48 };
  const [band] = marksOf({ kind: 'lines', lines: { from: 2, to: 3 } }, ctx);
  assert.ok(Math.abs(band.y - (58 + 64.8)) < 1e-9 && Math.abs(band.h - 129.6) < 1e-9 && band.x === 0 && band.w === 1024);
  assert.deepEqual(marksOf({ kind: 'box', box: { x: 1, y: 2, w: 3, h: 4 } }, ctx), [{ x: 1, y: 2, w: 3, h: 4 }]);
  assert.deepEqual(marksOf({ kind: 'cell', cell: { row: 1, col: 1 } }, ctx), []);
  assert.deepEqual(marksOf({ kind: 'cell', cell: { row: 1, col: 1 } }, { ...ctx, kind: 'table', cells: { rowHeight: 100, rowCount: 10, colWidths: [300, 300, 424] } }), [{ x: 300, y: 100, w: 300, h: 100 }]);
  assert.deepEqual(marksOf(null, ctx), []);
});

test('the words that say what is marked name the lines, the cell or the box, and that the next message carries it', () => {
  assert.match(selectionWords({ kind: 'lines', lines: { from: 4, to: 4 } }), /Line 4/);
  assert.match(selectionWords({ kind: 'lines', lines: { from: 4, to: 9 } }), /Lines 4 to 9/);
  assert.match(selectionWords({ kind: 'cell', cell: { row: 0, col: 1 } }), /header/);
  assert.match(selectionWords({ kind: 'cell', cell: { row: 2, col: 0 } }), /row 2, column 1/);
  assert.match(selectionWords({ kind: 'box', box: { x: 0, y: 0, w: 1, h: 1 } }), /box/);
  for (const s of [{ kind: 'lines', lines: { from: 1, to: 1 } }, { kind: 'box', box: { x: 0, y: 0, w: 1, h: 1 } }]) assert.match(selectionWords(s), /next message/);
});

// The layout the PC measured (A2-10): no more guessing line heights or refusing table cells.
test('with a layout, a point lands on the measured line, even after a line that wraps, for code, text and Markdown', () => {
  // line 2 wraps onto three rows of letters, so the lines after it start lower than a uniform guess would say
  const layout = { kind: 'lines', lineTops: [58, 100, 250, 300, 340] };
  for (const kind of ['code', 'text', 'markdown']) {
    const ctx = { kind, itemId: ID, version: 2, fontPx: 48, pageHeight: 400, viewH: 768, offset: 0, layout };
    const at = (y) => ({ u: 0.5, v: y / 768 });
    assert.deepEqual(selectionFrom(ctx, at(60), at(60)).selection.lines, { from: 1, to: 1 }, kind);
    assert.deepEqual(selectionFrom(ctx, at(220), at(220)).selection.lines, { from: 2, to: 2 }, kind);
    assert.deepEqual(selectionFrom(ctx, at(260), at(260)).selection.lines, { from: 3, to: 3 }, kind);
    assert.deepEqual(selectionFrom(ctx, at(345), at(120)).selection.lines, { from: 2, to: 5 }, kind);
    assert.match(selectionFrom(ctx, at(20), at(20)).problem, /line/); // the margin above the first line
    assert.match(selectionFrom(ctx, at(500), at(500)).problem, /line/); // below the page
    assert.equal(checkMessage({ type: 'chat', text: 'x', context: { focus: null, selection: selectionFrom(ctx, at(60), at(260)).selection } }, 'room'), null);
  }
  // the scroll is added to the point
  const scrolled = selectionFrom({ kind: 'code', itemId: ID, version: 1, fontPx: 48, pageHeight: 400, viewH: 100, offset: 250, layout }, { u: 0.5, v: 0.1 }, { u: 0.5, v: 0.1 });
  assert.deepEqual(scrolled.selection.lines, { from: 3, to: 3 });
});

test('without a layout (an older PC) or with layout none the old guesses stay: code by letter size, Markdown says to use words', () => {
  const md = { kind: 'markdown', itemId: ID, version: 1, fontPx: 48, pageHeight: 6000, viewH: 768, offset: 0 };
  for (const layout of [undefined, null, { kind: 'none' }]) assert.match(selectionFrom({ ...md, layout }, { u: 0.5, v: 0.5 }, { u: 0.5, v: 0.5 }).problem, /tell|say|words/i);
  const code = { ...md, kind: 'code', layout: { kind: 'none' } };
  assert.equal(selectionFrom(code, { u: 0.5, v: (58 + 1.5 * 48 * 0.9 * 1.5) / 768 }, { u: 0.5, v: (58 + 1.5 * 48 * 0.9 * 1.5) / 768 }).selection.lines.from, 2);
});

test('with a layout, a table cell comes from the measured rows and columns; the header is row 0; outside the table is no cell', () => {
  const layout = { kind: 'rows', rowTops: [60, 120, 260], colLefts: [40, 300, 700], rowBottom: 300, colRight: 980 };
  const ctx = { kind: 'table', itemId: ID, version: 3, fontPx: 48, pageHeight: 400, viewH: 768, offset: 0, layout };
  const at = (x, y) => ({ u: x / 1024, v: y / 768 });
  assert.deepEqual(selectionFrom(ctx, at(100, 80), at(100, 80)).selection, { itemId: ID, version: 3, kind: 'cell', cell: { row: 0, col: 0 } });
  assert.deepEqual(selectionFrom(ctx, at(800, 200), at(800, 200)).selection.cell, { row: 1, col: 2 }); // a tall row 1 (wrapped cell)
  assert.deepEqual(selectionFrom(ctx, at(400, 280), at(400, 280)).selection.cell, { row: 2, col: 1 });
  for (const [x, y] of [[100, 30], [10, 80], [1010, 80], [100, 320], [100, 700]]) assert.match(selectionFrom(ctx, at(x, y), at(x, y)).problem, /cell/, `${x},${y}`);
  assert.equal(checkMessage({ type: 'chat', text: 'x', context: { focus: null, selection: selectionFrom(ctx, at(100, 80), at(100, 80)).selection } }, 'room'), null);
  // a table the PC could not measure still says so in words
  assert.match(selectionFrom({ ...ctx, layout: { kind: 'none' } }, at(100, 80), at(100, 80)).problem, /cell/i);
});

test('marks follow the measured geometry: a band over the lines, a box over the cell', () => {
  const lines = { kind: 'code', fontPx: 48, layout: { kind: 'lines', lineTops: [58, 100, 250, 300] } };
  assert.deepEqual(marksOf({ kind: 'lines', lines: { from: 2, to: 2 } }, lines), [{ x: 0, y: 100, w: 1024, h: 150 }]);
  assert.deepEqual(marksOf({ kind: 'lines', lines: { from: 2, to: 3 } }, lines), [{ x: 0, y: 100, w: 1024, h: 200 }]);
  assert.deepEqual(marksOf({ kind: 'lines', lines: { from: 4, to: 4 } }, lines), [{ x: 0, y: 300, w: 1024, h: 50 }]);
  assert.deepEqual(marksOf({ kind: 'lines', lines: { from: 9, to: 9 } }, lines), []);
  const table = { kind: 'table', fontPx: 48, layout: { kind: 'rows', rowTops: [60, 120, 260], colLefts: [40, 300, 700], rowBottom: 300, colRight: 980 } };
  assert.deepEqual(marksOf({ kind: 'cell', cell: { row: 1, col: 2 } }, table), [{ x: 700, y: 120, w: 280, h: 140 }]);
  assert.deepEqual(marksOf({ kind: 'cell', cell: { row: 2, col: 0 } }, table), [{ x: 40, y: 260, w: 260, h: 40 }]);
  assert.deepEqual(marksOf({ kind: 'cell', cell: { row: 5, col: 0 } }, table), []);
});

test('orbSpot holds an orb place the bridge names inside the room, and refuses what is no place', () => {
  assert.deepEqual(orbSpot([0.5, 1.5, -1]), [0.5, 1.5, -1]);
  const far = orbSpot([1e6, -1e6, 1e6]);
  assert.ok(far.every((n) => Math.abs(n) < 100), 'held inside the room box');
  assert.notDeepEqual(far, [1e6, -1e6, 1e6]);
  for (const bad of [null, [1, 2], [1, 2, NaN], [1, 2, 'x'], 'x', [1, 2, 3, 4]]) assert.equal(orbSpot(bad), null);
});
