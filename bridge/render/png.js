// A small PNG reader and writer for cutting a page picture into tiles. It reads what Chrome writes (8 bits a channel,
// grey, grey+alpha, RGB or RGBA, no interlacing) and writes RGB or RGBA. No packages: zlib is part of Node.
import zlib from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS = { 0: 1, 2: 3, 4: 2, 6: 4 };
const TYPE_OF = { 1: 0, 2: 4, 3: 2, 4: 6 };

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** The width and height from a PNG's header, without reading the rest. */
export function pngSize(png) {
  if (!Buffer.isBuffer(png) || png.length < 24 || !png.subarray(0, 8).equals(SIGNATURE)) throw new Error('This is not a PNG picture.');
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/** Write a picture. `data` holds width*height*channels bytes, row by row. */
export function encodePng({ width, height, channels, data }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = TYPE_OF[channels]; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) { raw[y * (stride + 1)] = 0; Buffer.from(data.buffer, data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1); }
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 3 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Read a picture: {width, height, channels, data}. */
export function decodePng(png) {
  const { width, height } = pngSize(png);
  let pos = 8;
  let depth = 0; let type = 0; let interlace = 0;
  const parts = [];
  while (pos + 8 <= png.length) {
    const len = png.readUInt32BE(pos);
    const name = png.toString('latin1', pos + 4, pos + 8);
    const body = png.subarray(pos + 8, pos + 8 + len);
    if (name === 'IHDR') { depth = body[8]; type = body[9]; interlace = body[12]; }
    else if (name === 'IDAT') parts.push(body);
    else if (name === 'IEND') break;
    pos += 12 + len;
  }
  const channels = CHANNELS[type];
  if (depth !== 8 || !channels || interlace !== 0) throw new Error('This PNG picture is in a form the room cannot cut into tiles.');
  const raw = zlib.inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = data.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? data.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? row[i - channels] : 0;
      const b = prev ? prev[i] : 0;
      const c = prev && i >= channels ? prev[i - channels] : 0;
      let v = src[i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      row[i] = v & 0xff;
    }
  }
  return { width, height, channels, data };
}

/** A rectangle of a picture, as a picture. */
export function cropPicture(pic, x, y, w, h) {
  const { channels } = pic;
  const out = Buffer.alloc(w * h * channels);
  for (let r = 0; r < h; r++) pic.data.copy(out, r * w * channels, ((y + r) * pic.width + x) * channels, ((y + r) * pic.width + x + w) * channels);
  return { width: w, height: h, channels, data: out };
}

/**
 * Scale a picture down so its long side is `maxSide`, by averaging the source pixels that fall in each new pixel (a box filter).
 * A picture that is small enough comes back as it is.
 */
export function scalePng(pic, maxSide) {
  const long = Math.max(pic.width, pic.height);
  if (long <= maxSide) return pic;
  const k = maxSide / long;
  const width = Math.max(1, Math.round(pic.width * k));
  const height = Math.max(1, Math.round(pic.height * k));
  const { channels } = pic;
  const out = Buffer.alloc(width * height * channels);
  const sum = new Float64Array(channels);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor((y * pic.height) / height);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * pic.height) / height));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * pic.width) / width);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * pic.width) / width));
      sum.fill(0);
      for (let sy = y0; sy < y1; sy++) {
        let at = (sy * pic.width + x0) * channels;
        for (let sx = x0; sx < x1; sx++) for (let c = 0; c < channels; c++) sum[c] += pic.data[at++];
      }
      const n = (y1 - y0) * (x1 - x0);
      for (let c = 0; c < channels; c++) out[(y * width + x) * channels + c] = Math.round(sum[c] / n);
    }
  }
  return { width, height, channels, data: out };
}
