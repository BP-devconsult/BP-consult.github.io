// The limits of A2-18 and the "no viewer yet" card of A2-5: a plain notice, never a crash.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS, checkLimits, noViewerCard } from '../items/limits.js';

const MB = 1024 * 1024;

test('the numbers', () => {
  assert.equal(LIMITS.textBytes, 2 * MB);
  assert.equal(LIMITS.pictureSide, 4096);
  assert.equal(LIMITS.linkBytes, 200 * MB);
});

for (const kind of ['text', 'markdown', 'code', 'table', 'diff']) {
  test(`${kind}: up to 2 MB is accepted, a byte more is refused with a notice`, () => {
    assert.deepEqual(checkLimits({ kind, bytes: 0 }), { ok: true, action: 'accept', notice: '' });
    assert.deepEqual(checkLimits({ kind, bytes: 2 * MB }), { ok: true, action: 'accept', notice: '' });
    const over = checkLimits({ kind, bytes: 2 * MB + 1 });
    assert.equal(over.ok, false);
    assert.equal(over.action, 'refuse');
    assert.match(over.notice, /2 MB/);
    assert.match(over.notice, /smaller/);
  });
}

test('picture: 4,096 pixels on the long side is accepted; one more is scaled down, keeping its shape', () => {
  assert.deepEqual(checkLimits({ kind: 'image', bytes: 5 * MB, width: 4096, height: 4096 }), { ok: true, action: 'accept', notice: '' });
  assert.deepEqual(checkLimits({ kind: 'image', bytes: 5 * MB, width: 100, height: 4000 }), { ok: true, action: 'accept', notice: '' });
  const wide = checkLimits({ kind: 'image', bytes: 5 * MB, width: 8192, height: 4096 });
  assert.equal(wide.ok, true);
  assert.equal(wide.action, 'scale');
  assert.deepEqual(wide.scaleTo, { width: 4096, height: 2048 });
  assert.match(wide.notice, /4,096/);
  const tall = checkLimits({ kind: 'image', bytes: 5 * MB, width: 1000, height: 4097 });
  assert.equal(tall.action, 'scale');
  assert.deepEqual(tall.scaleTo, { width: 1000, height: 4096 });
});

test('picture: a scaled size never reaches zero', () => {
  const thin = checkLimits({ kind: 'image', bytes: 1000, width: 1, height: 100000 });
  assert.equal(thin.action, 'scale');
  assert.deepEqual(thin.scaleTo, { width: 1, height: 4096 });
});

test('picture: sizes not known yet are accepted (the caller checks again once it has read them)', () => {
  assert.equal(checkLimits({ kind: 'image', bytes: 1000 }).action, 'accept');
});

test('files over 200 MB are linked and not copied, whatever the kind', () => {
  for (const kind of ['file', 'pdf', 'image', 'video', 'text']) {
    assert.equal(checkLimits({ kind, bytes: 200 * MB, width: 10, height: 10 }).action, kind === 'text' ? 'refuse' : 'accept', kind);
    const big = checkLimits({ kind, bytes: 200 * MB + 1, width: 10, height: 10 });
    assert.equal(big.ok, true, kind);
    assert.equal(big.action, 'link', kind);
    assert.match(big.notice, /200 MB/);
    assert.match(big.notice, /not copied|not copy/);
  }
});

test('a file, a pdf and a video between 2 MB and 200 MB are accepted', () => {
  for (const kind of ['file', 'pdf', 'video', 'model']) assert.equal(checkLimits({ kind, bytes: 150 * MB }).action, 'accept', kind);
});

test('bad numbers are refused in plain words, never thrown', () => {
  for (const bytes of [-1, NaN, Infinity, 'big', undefined, null]) {
    const answer = checkLimits({ kind: 'text', bytes });
    assert.equal(answer.ok, false);
    assert.equal(answer.action, 'refuse');
    assert.match(answer.notice, /size/);
  }
  assert.equal(checkLimits({ kind: 'image', bytes: 10, width: -5, height: 10 }).action, 'refuse');
  assert.equal(checkLimits(undefined).action, 'refuse');
});

test('the notices are plain: no codes, no stack words, and they say what to do next', () => {
  const notices = [
    checkLimits({ kind: 'text', bytes: 3 * MB }).notice,
    checkLimits({ kind: 'image', bytes: 1, width: 9000, height: 100 }).notice,
    checkLimits({ kind: 'file', bytes: 300 * MB }).notice,
  ];
  for (const text of notices) {
    assert.doesNotMatch(text, /undefined|NaN|Error|ERR_|\bnull\b|[{}]/);
    assert.match(text, /[.]$/);
  }
});

test('the "no viewer yet" card names the file, its type and its size', () => {
  const card = noViewerCard({ name: 'budget.xlsx', type: 'Excel workbook', bytes: 3 * MB + 512 * 1024 });
  assert.match(card, /budget\.xlsx/);
  assert.match(card, /Excel workbook/);
  assert.match(card, /3\.5 MB/);
  assert.match(card, /no viewer yet/);
});

test('card sizes read in plain units', () => {
  const size = (bytes) => noViewerCard({ name: 'a', type: 'File', bytes }).split('\n')[1];
  assert.match(size(0), /0 bytes/);
  assert.match(size(1), /1 byte(?!s)/);
  assert.match(size(999), /999 bytes/);
  assert.match(size(2048), /2 KB/);
  assert.match(size(5 * MB), /5 MB/);
  assert.match(size(1.5 * 1024 * MB), /1\.5 GB/);
});

test('the card copes with a missing type, a missing size and a very long name', () => {
  const plain = noViewerCard({ name: 'a.bin' });
  assert.match(plain, /a\.bin/);
  assert.match(plain, /no viewer yet/);
  assert.doesNotMatch(plain, /undefined|NaN/);
  const long = noViewerCard({ name: 'x'.repeat(500) + '.zip', type: 'ZIP archive', bytes: 10 });
  assert.ok(long.split('\n')[0].length <= 90);
  assert.match(noViewerCard({ name: 'a\u0000b\nc', type: 'File', bytes: 1 }).split('\n')[0], /^a b c$/);
});
