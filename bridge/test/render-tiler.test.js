// The tiler: a page picture cut into tiles, kept by (item, version, size, width), with a cap on tiles held in memory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTiler, createMemoryCache, createDiskCache } from '../render/tiler.js';
import { encodePng, decodePng } from '../render/png.js';
import { createChrome, findChrome } from '../render/chrome.js';
import { pageFor } from '../render/templates.js';

/** A known picture: pixel (x, y) is (y % 251, x % 251, 7). */
function knownPng(width, height) {
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const i = (y * width + x) * 3; data[i] = y % 251; data[i + 1] = x % 251; data[i + 2] = 7; }
  return encodePng({ width, height, channels: 3, data });
}

function fakeChrome(width, height, { withSlices = false } = {}) {
  const calls = [];
  const chrome = {
    calls,
    async screenshotHtml(o) { calls.push(o); return knownPng(width, o.height ?? height); },
  };
  if (withSlices) chrome.pageHeight = async () => height;
  return chrome;
}
const load = async () => ({ item: { kind: 'text', title: 'a.txt' }, bytes: Buffer.from('hello') });
const ask = { roomId: 'room_a', itemId: 'item_a', version: 1, textSize: 28, width: 1024 };

test('a 2,500 px page becomes three tiles 1,024 wide, the last one shorter', async () => {
  const tiler = createTiler({ chrome: fakeChrome(1024, 2500), cache: createMemoryCache(), load });
  const out = await tiler.renderItem(ask);
  assert.equal(out.pageHeight, 2500);
  assert.deepEqual(out.tiles.map((t) => [t.n, t.w, t.h]), [[0, 1024, 1024], [1, 1024, 1024], [2, 1024, 452]]);
  const second = decodePng(await tiler.serve(out.tiles[1].key));
  assert.equal(second.width, 1024);
  assert.equal(second.height, 1024);
  assert.deepEqual([...second.data.subarray(0, 3)], [1024 % 251, 0, 7]);
  const last = decodePng(await tiler.serve(out.tiles[2].key));
  assert.deepEqual([...last.data.subarray(0, 3)], [2048 % 251, 0, 7]);
  assert.deepEqual([...last.data.subarray((451 * 1024 + 5) * 3, (451 * 1024 + 5) * 3 + 3)], [2499 % 251, 5, 7]);
  for (const t of out.tiles) assert.match(t.url, /^\/api\/items\/item_a\/v\/1\/tile\/\d+\.png\?/);
});

test('the tile width can be changed, and the page is drawn so that tiles come out that wide', async () => {
  const chrome = fakeChrome(512, 600);
  const tiler = createTiler({ chrome, cache: createMemoryCache(), load, tileWidth: 512, tileHeight: 256 });
  const out = await tiler.renderItem({ ...ask, width: 1024 });
  assert.equal(chrome.calls[0].width, 1024);
  assert.equal(chrome.calls[0].deviceScale, 0.5);
  assert.deepEqual(out.tiles.map((t) => [t.w, t.h]), [[512, 256], [512, 256], [512, 88]]);
});

test('a second request for the same (item, version, size, width) does not draw again; another size does', async () => {
  const chrome = fakeChrome(1024, 1500);
  const tiler = createTiler({ chrome, cache: createMemoryCache(), load });
  const a = await tiler.renderItem(ask);
  const b = await tiler.renderItem(ask);
  assert.deepEqual(a, b);
  assert.equal(chrome.calls.length, 1);
  await tiler.renderItem({ ...ask, textSize: 36 });
  await tiler.renderItem({ ...ask, version: 2 });
  await tiler.renderItem({ ...ask, width: 800 });
  assert.equal(chrome.calls.length, 4);
});

test('two requests at once draw once', async () => {
  const chrome = fakeChrome(1024, 1500);
  const tiler = createTiler({ chrome, cache: createMemoryCache(), load });
  await Promise.all([tiler.renderItem(ask), tiler.renderItem(ask)]);
  assert.equal(chrome.calls.length, 1);
});

test('tall pages are drawn in slices when Chrome can say the page height', async () => {
  const chrome = fakeChrome(1024, 10000, { withSlices: true });
  const tiler = createTiler({ chrome, cache: createMemoryCache(), load });
  const out = await tiler.renderItem(ask);
  assert.equal(out.pageHeight, 10000);
  assert.equal(out.tiles.length, 10);
  assert.ok(chrome.calls.length >= 2 && chrome.calls.every((c) => c.height <= 8192));
  assert.deepEqual(chrome.calls.map((c) => c.y), [0, 8192]);
});

test('memory holds at most maxTiles; evicted tiles still come from the disk cache', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'room-tiles-'));
  try {
    const tiler = createTiler({ chrome: fakeChrome(1024, 5000), cache: createDiskCache((id) => path.join(dir, id, 'render')), load, maxTiles: 3 });
    const out = await tiler.renderItem(ask);
    assert.equal(out.tiles.length, 5);
    assert.ok(tiler.tilesInMemory() <= 3);
    assert.ok(fs.existsSync(path.join(dir, 'item_a', 'render')));
    const first = decodePng(await tiler.serve(out.tiles[0].key));
    assert.equal(first.height, 1024);
    assert.ok(tiler.tilesInMemory() <= 3);
    // a new tiler (the bridge restarted) finds the pictures on disk and does not draw
    const chrome2 = fakeChrome(1024, 5000);
    const again = createTiler({ chrome: chrome2, cache: createDiskCache((id) => path.join(dir, id, 'render')), load });
    assert.deepEqual(await again.renderItem(ask), out);
    assert.equal(chrome2.calls.length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('serve says plainly when a tile is unknown, and never leaves the render folder', async () => {
  const tiler = createTiler({ chrome: fakeChrome(1024, 100), cache: createMemoryCache(), load });
  assert.equal(await tiler.serve('item_a/v1/s28-w1024/9.png'), null);
  assert.equal(await tiler.serve('../../etc/passwd'), null);
});

test('a page too tall to draw gives a plain notice', async () => {
  const tiler = createTiler({ chrome: fakeChrome(1024, 5000), cache: createMemoryCache(), load, maxPageHeight: 4000 });
  await assert.rejects(tiler.renderItem(ask), (e) => /too long/.test(e.message) && e.plain === true); // plain: the room shows the sentence as it is
});

const exe = findChrome();
test('a 50-page text through the templates and a real Chrome gives the expected tiles', { skip: exe ? false : 'No Chrome or Edge found on this machine, so the real drawing test is skipped.' }, async () => {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'room-chrome-'));
  const chrome = createChrome({ exe, profileDir, log: () => {}, extraArgs: process.getuid?.() === 0 ? ['--no-sandbox'] : [] });
  try {
    // One "page" is about 45 lines of 28 px text at 1.5 line height; 50 pages of lines.
    const lines = Array.from({ length: 50 * 45 }, (_, i) => `Line ${i + 1}: the quick brown fox jumps over the lazy dog.`).join('\n');
    const tiler = createTiler({
      chrome, cache: createMemoryCache(),
      load: async () => ({ item: { kind: 'text', title: 'long.txt' }, bytes: Buffer.from(lines) }),
      pageOf: (item, bytes, o) => pageFor(item, bytes, { ...o, testFont: true }),
    });
    await chrome.start();
    const t0 = Date.now();
    const out = await tiler.renderItem(ask);
    const ms = Date.now() - t0;
    assert.equal(out.tiles.length, Math.ceil(out.pageHeight / 1024));
    assert.ok(out.tiles.length > 60, 'a 50-page text is many tiles, got ' + out.tiles.length);
    assert.ok(out.tiles.every((t) => t.w === 1024 && t.h <= 1024));
    assert.equal(out.tiles.reduce((s, t) => s + t.h, 0), out.pageHeight);
    const png = await tiler.serve(out.tiles[0].key);
    assert.equal(decodePng(png).width, 1024);
    console.log(`# ${out.tiles.length} tiles in ${ms} ms (${Math.round(ms / out.tiles.length)} ms a tile)`);
  } finally {
    await chrome.close();
    fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

// Geometry (A2-10): the tiler asks Chrome to measure the page once and keeps the layout with the tiles.
function measuringChrome(height, geo) {
  const calls = { measure: [], shots: 0 };
  return {
    calls,
    async measure(o) { calls.measure.push(o); return { height, ...geo }; },
    async screenshotHtml(o) { calls.shots += 1; return knownPng(o.width * (o.deviceScale ?? 1), Math.round((o.height ?? height) * (o.deviceScale ?? 1))); },
  };
}
const codeGeo = { kind: 'lines', total: 3, lines: [{ line: 1, span: 1, top: 20, bottom: 50 }, { line: 2, span: 1, top: 50, bottom: 90 }, { line: 3, span: 1, top: 90, bottom: 110 }] };

test('the layout from a fake Chrome comes out scaled by the tile scale, with the tiles', async () => {
  const chrome = measuringChrome(1500, codeGeo);
  const tiler = createTiler({ chrome, cache: createMemoryCache(), load, tileWidth: 512, tileHeight: 512 });
  const out = await tiler.renderItem({ ...ask, width: 1024 });
  assert.deepEqual(out.layout, { kind: 'lines', lineTops: [10, 25, 45] });
  assert.equal(chrome.calls.measure.length, 1);
  assert.equal(chrome.calls.measure[0].width, 1024);
  assert.equal(out.pageHeight, 750);
});

test('the layout is cached with the tiles: a second ask measures nothing, even with a new tiler on the same cache', async () => {
  const cache = createMemoryCache();
  const first = measuringChrome(1500, codeGeo);
  const a = await createTiler({ chrome: first, cache, load }).renderItem(ask);
  const second = measuringChrome(1500, { kind: 'none' });
  const b = await createTiler({ chrome: second, cache, load }).renderItem(ask);
  assert.deepEqual(b.layout, a.layout);
  assert.equal(second.calls.measure.length, 0);
  assert.equal(second.calls.shots, 0);
});

test('a table is measured into row tops and column lefts; a Chrome that cannot measure gives layout none', async () => {
  const geo = { kind: 'rows', rows: [{ row: 0, top: 40, bottom: 80 }, { row: 1, top: 80, bottom: 120 }], cols: [40, 400], right: 980 };
  const out = await createTiler({ chrome: measuringChrome(300, geo), cache: createMemoryCache(), load }).renderItem(ask);
  assert.deepEqual(out.layout, { kind: 'rows', rowTops: [40, 80], colLefts: [40, 400], rowBottom: 120, colRight: 980 });
  const plain = await createTiler({ chrome: fakeChrome(1024, 600), cache: createMemoryCache(), load }).renderItem(ask);
  assert.deepEqual(plain.layout, { kind: 'none' });
});

test('tiles cached before layouts existed are drawn again once', async () => {
  const cache = createMemoryCache();
  await cache.put('item_a', 's28-w1024'.replace(/^/, 'v1-') + '-meta.json', Buffer.from(JSON.stringify({ tileWidth: 1024, tileHeight: 1024, result: { pageHeight: 10, tiles: [] } })));
  const chrome = measuringChrome(1000, codeGeo);
  const out = await createTiler({ chrome, cache, load }).renderItem(ask);
  assert.equal(chrome.calls.measure.length, 1);
  assert.equal(out.layout.kind, 'lines');
});

// ---- I-8: twenty windows must not open twenty Chrome tabs at once ----
test('at most two different pages are drawn at the same time; the rest wait their turn and all finish', async () => {
  let now = 0;
  let most = 0;
  const chrome = { async screenshotHtml(o) { now += 1; most = Math.max(most, now); await new Promise((r) => setTimeout(r, 15)); now -= 1; return knownPng(1024, o.height ?? 100); } };
  const tiler = createTiler({ chrome, cache: createMemoryCache(), load });
  const outs = await Promise.all(Array.from({ length: 7 }, (_, i) => tiler.renderItem({ ...ask, itemId: `item_${i}` })));
  assert.equal(outs.length, 7);
  assert.ok(outs.every((o) => o.tiles.length === 1));
  assert.equal(most, 2);
});

test('a draw that fails does not hold up the queue', async () => {
  let n = 0;
  const chrome = { async screenshotHtml(o) { n += 1; if (n <= 2) throw new Error('boom'); return knownPng(1024, 100); } };
  const tiler = createTiler({ chrome, cache: createMemoryCache(), load });
  const results = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => tiler.renderItem({ ...ask, itemId: `item_${i}` })));
  assert.deepEqual(results.map((r) => r.status), ['rejected', 'rejected', 'fulfilled', 'fulfilled', 'fulfilled']);
});

test('cachedLayout gives the layout of a page that was drawn, and null for one that was not', async () => {
  const chrome = { ...fakeChrome(1024, 300), measure: async () => ({ height: 300, kind: 'lines', total: 2, lines: [{ line: 1, span: 1, top: 10, bottom: 40 }, { line: 2, span: 1, top: 60, bottom: 90 }], rows: [], cols: [], right: 0 }) };
  const tiler = createTiler({ chrome, cache: createMemoryCache(), load });
  assert.equal(await tiler.cachedLayout(ask), null);
  await tiler.renderItem(ask);
  assert.deepEqual(await tiler.cachedLayout(ask), { kind: 'lines', lineTops: [10, 60] });
  assert.equal(await tiler.cachedLayout({ ...ask, itemId: 'item_b' }), null);
  assert.equal(await tiler.cachedLayout({ ...ask, itemId: '../x' }), null);
});
