// One drawing test per type (markdown, code, table, diff, image) against saved pictures in test/fixtures/render/.
// A page is drawn with the test font (generic fonts only) at a small size and compared pixel for pixel with the saved picture.
// To make the saved pictures again after a change to the templates (look at them before you commit them):
//   cd bridge && UPDATE_RENDER_FIXTURES=1 node --test test/render-fixtures.test.js
// They were made with Google Chrome for Testing 158 on Linux; another Chrome or other installed fonts can move a pixel, in which
// case the test writes the picture it drew next to the system's temporary folder and says where.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createChrome, findChrome } from '../render/chrome.js';
import { pageFor } from '../render/templates.js';
import { decodePng, encodePng } from '../render/png.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(HERE, 'fixtures', 'render');
const UPDATE = process.env.UPDATE_RENDER_FIXTURES === '1';
const MAX_BYTES = 60 * 1024;
const W = 480;
const H = 300;

const smallPicture = (() => {
  const w = 96; const h = 64; const data = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 3; data[i] = x * 2; data[i + 1] = y * 3; data[i + 2] = (x + y) % 2 ? 200 : 40; }
  return encodePng({ width: w, height: h, channels: 3, data });
})();

const CASES = {
  markdown: [{ kind: 'markdown', title: 'a.md' }, '# Notes\n\nSome **bold**, *italic* and `code` words.\n\n- one\n- two\n\n> a quote\n\n```js\nconst a = 1;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n'],
  code: [{ kind: 'code', title: 'a.js', language: 'javascript' }, '// add two numbers\nfunction add(a, b) {\n  return a + b; /* sum */\n}\nconst s = "total";\nconsole.log(add(1, 2), s);\n'],
  table: [{ kind: 'table', title: 'a.csv' }, 'name,city,note\nAda,London,"likes ""maths"", and tea"\nGrace,"New York",ok\n'],
  diff: [{ kind: 'diff', title: 'a.diff' }, 'diff --git a/f.txt b/f.txt\n--- a/f.txt\n+++ b/f.txt\n@@ -1,4 +1,4 @@\n keep this\n-old line\n+new line\n same\n-gone\n'],
  image: [{ kind: 'image', title: 'a.png' }, smallPicture],
};

// The saved pictures depend on the fonts of the machine that drew them; env.json records its platform. On another platform
// only the checks that do not depend on fonts run (size, not blank, kinds differ).
const ENV_FILE = path.join(DIR, 'env.json');
const readEnv = () => { try { return JSON.parse(fs.readFileSync(ENV_FILE, 'utf8')); } catch { return null; } };
const pixelsComparable = () => (UPDATE ? true : readEnv()?.platform === process.platform);

const exe = findChrome();
test('drawing tests against saved pictures', { skip: exe ? false : 'No Chrome or Edge found on this machine, so the saved-picture drawing tests are skipped.' }, async (t) => {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'room-fixtures-'));
  const chrome = createChrome({ exe, profileDir, log: () => {}, extraArgs: process.getuid?.() === 0 ? ['--no-sandbox'] : [] });
  const hashes = new Map();
  try {
    for (const [name, [item, content]] of Object.entries(CASES)) {
      await t.test(name, async () => {
        const html = pageFor(item, Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'), { textSize: 20, width: W, testFont: true });
        const drawn = decodePng(await chrome.screenshotHtml({ html, width: W, height: H, deviceScale: 1 }));
        // keep the files small: no alpha channel
        const rgb = Buffer.alloc(drawn.width * drawn.height * 3);
        for (let i = 0, j = 0; i < drawn.data.length; i += drawn.channels, j += 3) { rgb[j] = drawn.data[i]; rgb[j + 1] = drawn.data[i + 1]; rgb[j + 2] = drawn.data[i + 2]; }
        const picture = { width: drawn.width, height: drawn.height, channels: 3, data: rgb };
        // on every platform: the picture has the expected size, is not blank, and differs from the other kinds
        assert.deepEqual([drawn.width, drawn.height], [W, H], `${name} was not drawn at ${W} x ${H}.`);
        assert.ok(rgb.some((b) => b !== rgb[0]), `${name} was drawn blank.`);
        const hash = createHash('sha256').update(rgb).digest('hex');
        assert.ok(!hashes.has(hash), `${name} was drawn the same as ${hashes.get(hash)}.`);
        hashes.set(hash, name);
        const file = path.join(DIR, name + '.png');
        if (UPDATE) {
          fs.mkdirSync(DIR, { recursive: true });
          fs.writeFileSync(file, encodePng(picture));
          fs.writeFileSync(ENV_FILE, JSON.stringify({ platform: process.platform }, null, 2) + '\n');
        }
        if (!pixelsComparable()) {
          t.diagnostic(`The saved pictures were drawn on ${readEnv()?.platform ?? 'an unknown platform'} with its fonts, so ${name} is not compared pixel for pixel on ${process.platform}.`);
          return;
        }
        assert.ok(fs.existsSync(file), `The saved picture ${name}.png is missing. Make it with UPDATE_RENDER_FIXTURES=1.`);
        assert.ok(fs.statSync(file).size < MAX_BYTES, `${name}.png is over 60 KB.`);
        const saved = decodePng(fs.readFileSync(file));
        const same = saved.width === picture.width && saved.height === picture.height && saved.data.equals(picture.data);
        if (!same) {
          const out = path.join(os.tmpdir(), `drawn-${name}.png`);
          fs.writeFileSync(out, encodePng(picture));
          assert.fail(`${name} no longer draws like its saved picture. The new picture is at ${out}. If the change is wanted, run with UPDATE_RENDER_FIXTURES=1.`);
        }
      });
    }
  } finally {
    await chrome.close();
    fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
