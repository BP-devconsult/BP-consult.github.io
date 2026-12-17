// Picture limits (A2-18, I-7): sizes read from headers, big PNGs scaled down, other big pictures left to Chrome, a cap on what is embedded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pictureSize } from '../render/image-size.js';
import { encodePng, decodePng, pngSize, scalePng } from '../render/png.js';
import { preparePicture, EMBED_CAP_BYTES, MAX_DECODE_PIXELS } from '../items/pictures.js';
import { pageFor } from '../render/templates.js';

const grey = (width, height, v = 200) => encodePng({ width, height, channels: 3, data: Buffer.alloc(width * height * 3, v) });
const u16 = (n) => Buffer.from([n >> 8, n & 255]);
const jpeg = (w, h) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.alloc(14, 1), // APP0 of 16 bytes
  Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08]), u16(h), u16(w), Buffer.alloc(10, 0)]);
const gif = (w, h) => Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.from([w & 255, w >> 8, h & 255, h >> 8]), Buffer.alloc(8)]);
function webpLossy(w, h) {
  const b = Buffer.alloc(40); b.write('RIFF', 0); b.write('WEBP', 8); b.write('VP8 ', 12);
  b[23] = 0x9d; b[24] = 0x01; b[25] = 0x2a; b.writeUInt16LE(w, 26); b.writeUInt16LE(h, 28); return b;
}
function webpLossless(w, h) {
  const b = Buffer.alloc(40); b.write('RIFF', 0); b.write('WEBP', 8); b.write('VP8L', 12); b[20] = 0x2f;
  const bits = (w - 1) | ((h - 1) << 14); b.writeUInt32LE(bits >>> 0, 21); return b;
}
function webpExtended(w, h) {
  const b = Buffer.alloc(40); b.write('RIFF', 0); b.write('WEBP', 8); b.write('VP8X', 12);
  b.writeUIntLE(w - 1, 24, 3); b.writeUIntLE(h - 1, 27, 3); return b;
}

test('pictureSize reads the size from the header of a PNG, JPEG, GIF and WebP, and says null for anything else', () => {
  assert.deepEqual(pictureSize(grey(7, 5)), { width: 7, height: 5, type: 'png' });
  assert.deepEqual(pictureSize(jpeg(6000, 4000)), { width: 6000, height: 4000, type: 'jpeg' });
  assert.deepEqual(pictureSize(gif(640, 480)), { width: 640, height: 480, type: 'gif' });
  assert.deepEqual(pictureSize(webpLossy(5000, 300)), { width: 5000, height: 300, type: 'webp' });
  assert.deepEqual(pictureSize(webpLossless(4097, 12)), { width: 4097, height: 12, type: 'webp' });
  assert.deepEqual(pictureSize(webpExtended(9000, 8000)), { width: 9000, height: 8000, type: 'webp' });
  assert.equal(pictureSize(Buffer.from('hello world, not a picture')), null);
  assert.equal(pictureSize(new Uint8Array(0)), null);
  assert.equal(pictureSize(Buffer.from([0xff, 0xd8, 0xff])), null, 'a cut JPEG header');
});

test('scalePng makes the long side the size asked for, keeps the look, and leaves a small picture as it was', () => {
  const big = decodePng(grey(5000, 100, 200));
  const small = scalePng(big, 4096);
  assert.equal(small.width, 4096);
  assert.equal(small.height, 82);
  assert.equal(small.data[0], 200);
  assert.deepEqual(pngSize(encodePng(small)), { width: 4096, height: 82 });
  const same = scalePng(decodePng(grey(10, 20)), 4096);
  assert.deepEqual([same.width, same.height], [10, 20]);
  // a two-colour picture averages
  const data = Buffer.alloc(4 * 1 * 3); data.fill(0); data.fill(100, 6, 12); // pixels: 0, 0, 100, 100
  const half = scalePng({ width: 4, height: 1, channels: 3, data }, 2);
  assert.deepEqual([half.width, half.height, half.data[0], half.data[3]], [2, 1, 0, 100]);
});

test('preparePicture: a small picture is kept, a big PNG is scaled and says so, a big JPEG is left to Chrome and says so', () => {
  const small = grey(100, 100);
  assert.deepEqual({ ...preparePicture(small), bytes: undefined }, { ok: true, bytes: undefined, notice: '', pageScale: false });
  const big = grey(4500, 50);
  const scaled = preparePicture(big);
  assert.equal(scaled.ok, true);
  assert.equal(pngSize(Buffer.from(scaled.bytes)).width, 4096);
  assert.match(scaled.notice, /scaled down to 4096 by 46 pixels/);
  const jpg = Buffer.concat([jpeg(6000, 4000), Buffer.alloc(1000)]);
  const left = preparePicture(jpg);
  assert.equal(left.ok, true);
  assert.equal(left.pageScale, true);
  assert.equal(Buffer.compare(Buffer.from(left.bytes), jpg), 0, 'the bytes are kept');
  assert.match(left.notice, /larger than 4,096 pixels/);
  assert.match(left.notice, /drawn smaller/);
});

test('preparePicture refuses a picture it cannot scale and that is over the cap, and a PNG too big to decode safely goes to Chrome only under the cap', () => {
  assert.equal(EMBED_CAP_BYTES, 20 * 1024 * 1024);
  const bigJpeg = Buffer.concat([jpeg(1000, 1000), Buffer.alloc(EMBED_CAP_BYTES + 1)]);
  const refused = preparePicture(bigJpeg);
  assert.equal(refused.ok, false);
  assert.match(refused.notice, /over 20 MB/);
  const bigPng = Buffer.concat([grey(3, 3), Buffer.alloc(EMBED_CAP_BYTES)]);
  assert.equal(preparePicture(bigPng).ok, false);
  assert.ok(MAX_DECODE_PIXELS >= 4096 * 4096 && MAX_DECODE_PIXELS <= 100e6);
  // a PNG header that claims more pixels than the limit is not decoded
  const header = Buffer.from(grey(10, 10)); header.writeUInt32BE(30000, 16); header.writeUInt32BE(30000, 20);
  const huge = preparePicture(header);
  assert.equal(huge.ok, true);
  assert.equal(huge.pageScale, true);
});

test('the page of a big picture carries max dimensions, and a picture over the cap is a card, never base64', () => {
  const html = pageFor({ id: 'it_aaaaaaaaaa', kind: 'image', title: 'p.jpg', versions: [], source: { type: 'copy' } }, jpeg(6000, 4000), { textSize: 1, width: 1024 });
  assert.match(html, /max-width:100%/);
  assert.match(html, /max-height:4096px/);
  const over = pageFor({ id: 'it_aaaaaaaaaa', kind: 'image', title: 'p.jpg', versions: [], source: { type: 'copy' } }, Buffer.concat([jpeg(10, 10), Buffer.alloc(EMBED_CAP_BYTES)]), { textSize: 1, width: 1024 });
  assert.ok(!over.includes('base64'), 'nothing that big is embedded');
  assert.match(over, /too large/);
});
