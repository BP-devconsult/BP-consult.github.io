// Tests for the selection rules: the objects the shared protocol accepts, and mapping a pointer on a window to a line, a cell or a pixel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromLines, fromCell, fromBox, pointToLine, pointToCell, pointToPixel } from '../src/viewer/selection.js';
import { checkMessage } from '../../shared/protocol.js';

const ITEM = 'it_aaaaaaaaaa';
const passes = (selection) => checkMessage({ type: 'chat', sessionId: 'ss_aaaaaaaaaa', text: 'what is this?', context: { focus: null, selection } }, 'room');

test('the check really refuses a selection that is not one', () => {
  assert.notEqual(passes({ ...fromLines(ITEM, 1, 1, 2), version: '1' }), null);
  assert.notEqual(passes({ ...fromLines(ITEM, 1, 1, 2), kind: 'circle' }), null);
});

test('fromLines builds a line range the shared description accepts, counted from line 1 as the bridge counts', () => {
  assert.deepEqual(fromLines(ITEM, 2, 3, 7), { itemId: ITEM, version: 2, kind: 'lines', lines: { from: 3, to: 7 } });
  assert.equal(passes(fromLines(ITEM, 2, 3, 7)), null);
  assert.deepEqual(fromLines(ITEM, 1, 9, 4).lines, { from: 4, to: 9 }); // dragged upwards
  assert.deepEqual(fromLines(ITEM, 1, 5, 5).lines, { from: 5, to: 5 });
  assert.deepEqual(fromLines(ITEM, 1, 0, 2).lines, { from: 1, to: 2 }); // the first line is line 1
  assert.deepEqual(fromLines(ITEM, 1, 2.9, 4.2).lines, { from: 2, to: 4 });
  for (const bad of [[NaN, 2], ['1', 2], [1, undefined], [-5, -2], [Infinity, 3]]) assert.equal(fromLines(ITEM, 1, ...bad), null, String(bad));
  assert.equal(fromLines('nope', 1, 1, 2), null);
  assert.equal(fromLines(ITEM, 0, 1, 2), null); // versions start at 1
  assert.equal(fromLines(ITEM, 1.5, 1, 2), null);
});

test('fromCell builds a cell with row 0 as the header line and column 0 as the first column', () => {
  assert.deepEqual(fromCell(ITEM, 1, 0, 0), { itemId: ITEM, version: 1, kind: 'cell', cell: { row: 0, col: 0 } });
  assert.equal(passes(fromCell(ITEM, 1, 0, 0)), null);
  assert.deepEqual(fromCell(ITEM, 3, 12, 4).cell, { row: 12, col: 4 });
  for (const bad of [[-1, 0], [0, -1], [1.5, 0], [0, NaN], ['1', 1], [undefined, 0]]) assert.equal(fromCell(ITEM, 1, ...bad), null, String(bad));
  assert.equal(fromCell('nope', 1, 0, 0), null);
});

test('fromBox builds a box in picture pixels, clamped to the picture', () => {
  const pic = { w: 800, h: 600 };
  assert.deepEqual(fromBox(ITEM, 1, 10, 20, 30, 40, pic), { itemId: ITEM, version: 1, kind: 'box', box: { x: 10, y: 20, w: 30, h: 40 } });
  assert.equal(passes(fromBox(ITEM, 1, 10, 20, 30, 40, pic)), null);
  assert.deepEqual(fromBox(ITEM, 1, -10, -20, 50, 60, pic).box, { x: 0, y: 0, w: 40, h: 40 }); // the part outside is cut off
  assert.deepEqual(fromBox(ITEM, 1, 780, 580, 100, 100, pic).box, { x: 780, y: 580, w: 20, h: 20 });
  assert.deepEqual(fromBox(ITEM, 1, 100, 100, -40, -30, pic).box, { x: 60, y: 70, w: 40, h: 30 }); // dragged up and left
  assert.deepEqual(fromBox(ITEM, 1, -50, -50, 2000, 2000, pic).box, { x: 0, y: 0, w: 800, h: 600 });
  assert.equal(fromBox(ITEM, 1, 900, 10, 20, 20, pic), null); // wholly outside
  assert.equal(fromBox(ITEM, 1, 10, 10, 0, 20, pic), null); // no area
  assert.equal(fromBox(ITEM, 1, NaN, 10, 20, 20, pic), null);
  assert.equal(fromBox(ITEM, 1, 10, 10, 20, 20, { w: 0, h: 10 }), null);
  assert.equal(fromBox(ITEM, 1, 10, 10, 20, 20), null); // the size of the picture is needed
  // the cropped picture of the window goes along when there is one
  const withPicture = fromBox(ITEM, 1, 10, 20, 30, 40, pic, 'AAAA');
  assert.equal(withPicture.picture, 'AAAA');
  assert.equal(passes(withPicture), null);
  assert.ok(!('picture' in fromBox(ITEM, 1, 10, 20, 30, 40, pic)));
});

test('pointToLine: a pointer on a window of text gives the line, counted from 1, taking the scroll into account', () => {
  // a window 2 units high showing a page from 3.0; lines 0.5 high from the top of the page; 20 lines
  const layout = { windowHeight: 2, scroll: 3, lineHeight: 0.5, lineCount: 20 };
  assert.equal(pointToLine({ u: 0.5, v: 0 }, layout), 7); // 3.0 / 0.5 = 6 lines above, so line 7
  assert.equal(pointToLine({ u: 0.5, v: 0.24 }, layout), 7);
  assert.equal(pointToLine({ u: 0.5, v: 0.26 }, layout), 8);
  assert.equal(pointToLine({ u: 0.1, v: 1 }, layout), 11);
  assert.equal(pointToLine({ u: 0.5, v: 0.5 }, { ...layout, scroll: 0 }), 3);
  assert.equal(pointToLine({ u: 0.5, v: 0.5 }, { ...layout, scroll: 0, topMargin: 0.5 }), 2);
  assert.equal(pointToLine({ u: 0.5, v: 0.1 }, { ...layout, scroll: 0, topMargin: 0.5 }), null); // in the margin
  assert.equal(pointToLine({ u: 0.5, v: 1 }, { ...layout, scroll: 9.5 }), null); // below the last line
  assert.equal(pointToLine({ u: 0.5, v: 0 }, { ...layout, scroll: 9.5 }), 20);
  // lines of different heights (a wrapped line): the tops of the lines are given
  const tops = { windowHeight: 2, scroll: 0, lineTops: [0, 0.4, 1.2, 1.6], pageHeight: 2.0 };
  assert.equal(pointToLine({ u: 0.5, v: 0.1 }, tops), 1);
  assert.equal(pointToLine({ u: 0.5, v: 0.3 }, tops), 2);
  assert.equal(pointToLine({ u: 0.5, v: 0.7 }, tops), 3);
  assert.equal(pointToLine({ u: 0.5, v: 0.95 }, tops), 4);
  assert.equal(pointToLine({ u: 0.5, v: 0.95 }, { ...tops, pageHeight: 1.8 }), null);
  // not a pointer, or not a layout
  assert.equal(pointToLine({ u: NaN, v: 0 }, layout), null);
  assert.equal(pointToLine({ u: 0.5, v: 1.5 }, layout), null);
  assert.equal(pointToLine(null, layout), null);
  assert.equal(pointToLine({ u: 0.5, v: 0.5 }, { windowHeight: 2, scroll: 0 }), null);
  assert.equal(pointToLine({ u: 0.5, v: 0.5 }, { windowHeight: 2, scroll: 0, lineHeight: 0, lineCount: 5 }), null);
});

test('a line pointed at builds a selection that passes', () => {
  const line = pointToLine({ u: 0.5, v: 0.5 }, { windowHeight: 2, scroll: 0, lineHeight: 0.5, lineCount: 20 });
  assert.equal(passes(fromLines(ITEM, 1, line, line)), null);
});

test('pointToCell: a pointer on a window of a table gives row (0 is the header) and column', () => {
  // a window 2 high and 3 wide showing a table from the top left; rows 0.5 high; columns 1, 1 and 2 wide
  const layout = { windowWidth: 3, windowHeight: 2, scroll: 0, scrollX: 0, rowHeight: 0.5, rowCount: 10, colWidths: [1, 1, 2] };
  assert.deepEqual(pointToCell({ u: 0.1, v: 0.1 }, layout), { row: 0, col: 0 });
  assert.deepEqual(pointToCell({ u: 0.5, v: 0.1 }, layout), { row: 0, col: 1 });
  assert.deepEqual(pointToCell({ u: 0.9, v: 0.6 }, layout), { row: 2, col: 2 });
  assert.deepEqual(pointToCell({ u: 0.9, v: 0.6 }, { ...layout, scroll: 1 }), { row: 4, col: 2 });
  assert.deepEqual(pointToCell({ u: 0.1, v: 0.1 }, { ...layout, scrollX: 1 }), { row: 0, col: 1 });
  assert.equal(pointToCell({ u: 0.1, v: 0.9 }, { ...layout, scroll: 4 }), null); // below the last row
  assert.equal(pointToCell({ u: 0.9, v: 0.1 }, { ...layout, colWidths: [1, 1] }), null); // right of the last column
  assert.equal(pointToCell({ u: 0.9, v: 0.1 }, { ...layout, colWidths: [] }), null);
  assert.equal(pointToCell({ u: -0.1, v: 0.1 }, layout), null);
  assert.equal(pointToCell({ u: 0.1, v: 0.1 }, { ...layout, rowHeight: 0 }), null);
  const tops = { windowWidth: 3, windowHeight: 2, scroll: 0, rowTops: [0, 0.3, 1.5], rowCount: 3, colWidths: [3] };
  assert.deepEqual(pointToCell({ u: 0.5, v: 0.1 }, tops), { row: 0, col: 0 });
  assert.deepEqual(pointToCell({ u: 0.5, v: 0.4 }, tops), { row: 1, col: 0 });
  assert.deepEqual(pointToCell({ u: 0.5, v: 0.9 }, tops), { row: 2, col: 0 });
  const cell = pointToCell({ u: 0.9, v: 0.6 }, layout);
  assert.equal(passes(fromCell(ITEM, 1, cell.row, cell.col)), null);
});

test('pointToPixel: a pointer on a picture gives the pixel, kept inside the picture', () => {
  const layout = { pictureW: 800, pictureH: 600 };
  assert.deepEqual(pointToPixel({ u: 0, v: 0 }, layout), { x: 0, y: 0 });
  assert.deepEqual(pointToPixel({ u: 0.5, v: 0.5 }, layout), { x: 400, y: 300 });
  assert.deepEqual(pointToPixel({ u: 1, v: 1 }, layout), { x: 800, y: 600 });
  assert.deepEqual(pointToPixel({ u: 1.2, v: -0.2 }, layout), { x: 800, y: 0 });
  assert.equal(pointToPixel({ u: NaN, v: 0 }, layout), null);
  assert.equal(pointToPixel({ u: 0.5, v: 0.5 }, { pictureW: 0, pictureH: 10 }), null);
  const a = pointToPixel({ u: 0.7, v: 0.8 }, layout);
  const b = pointToPixel({ u: 0.2, v: 0.1 }, layout);
  assert.equal(passes(fromBox(ITEM, 1, a.x, a.y, b.x - a.x, b.y - a.y, { w: 800, h: 600 })), null);
});

test('pointToCell with measured column lefts and the rows bottom: margins and the space below the table are no cell', () => {
  const layout = { windowWidth: 1000, windowHeight: 500, rowTops: [50, 100], rowBottom: 160, colLefts: [20, 400], colRight: 900 };
  assert.deepEqual(pointToCell({ u: 0.1, v: 0.12 }, layout), { row: 0, col: 0 });
  assert.deepEqual(pointToCell({ u: 0.5, v: 0.25 }, layout), { row: 1, col: 1 });
  assert.equal(pointToCell({ u: 0.01, v: 0.12 }, layout), null);
  assert.equal(pointToCell({ u: 0.95, v: 0.12 }, layout), null);
  assert.equal(pointToCell({ u: 0.5, v: 0.4 }, layout), null);
  assert.equal(pointToCell({ u: 0.5, v: 0.05 }, layout), null);
  assert.equal(pointToCell({ u: 0.5, v: 0.2 }, { ...layout, colRight: 10 }), null);
  assert.deepEqual(pointToCell({ u: 0.5, v: 0.2 }, { ...layout, scroll: 50 }), { row: 1, col: 1 });
});
