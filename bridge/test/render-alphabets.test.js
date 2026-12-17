// A2-8 / S14: accents, Greek, Cyrillic, Japanese, symbols and emoji draw through the templates and Chrome: the picture is not
// blank and the text Chrome holds is exactly the text that went in. Skipped with a plain message when Chrome or a font is missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createChrome, findChrome } from '../render/chrome.js';
import { pageFor } from '../render/templates.js';
import { decodePng } from '../render/png.js';

const TITLE = "Zoë's café, naïve Ω ✓";
const LINES = [
  ['title', TITLE, null],
  ['Greek', 'Ελληνικά: Αθήνα, ΩΜΕΓΑ, αβγδ', 'el'],
  ['Cyrillic', 'Кириллица: Москва, привет, ЖЗИЙ', 'ru'],
  ['Japanese', '日本語：こんにちは、世界。カタカナ', 'ja'],
  ['emoji', 'Emoji: 😀 🎉 🚀 ❤️', null],
];

const exe = findChrome();
const hasFont = (lang) => { try { return execFileSync('fc-list', [':lang=' + lang], { encoding: 'utf8' }).trim() !== ''; } catch { return false; } };
const hasEmoji = () => { try { return /emoji/i.test(execFileSync('fc-list', [], { encoding: 'utf8' })); } catch { return false; } };

const sandbox = process.getuid?.() === 0 ? ['--no-sandbox'] : [];
const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, '\u00a0').replace(/&amp;/g, '&');

/** The text Chrome holds for the page: its own serialized DOM, read back. */
function domTextOf(html, dir) {
  const file = path.join(dir, 'p' + Math.random().toString(36).slice(2) + '.html');
  fs.writeFileSync(file, html);
  const r = spawnSync(exe, ['--headless=new', '--disable-gpu', '--user-data-dir=' + path.join(dir, 'dump-profile'), '--dump-dom', ...sandbox, 'file://' + file], { encoding: 'utf8', timeout: 30000 });
  const m = /<div class="plain"><div data-line="1">([\s\S]*?)<\/div>/.exec(r.stdout ?? '');
  return m ? unescape(m[1]) : null;
}

/** How many pixels are not the page's white. */
function inkOf(png) {
  const pic = decodePng(png);
  let ink = 0;
  for (let i = 0; i < pic.data.length; i += pic.channels) if (pic.data[i] < 235 || pic.data[i + 1] < 235 || pic.data[i + 2] < 235) ink++;
  return ink;
}

test('accents, Greek, Cyrillic, Japanese, symbols and emoji draw, and Chrome holds exactly the text that went in', { skip: exe ? false : 'No Chrome or Edge found on this machine, so the alphabet drawing test is skipped.' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'room-alpha-'));
  const chrome = createChrome({ exe, profileDir: path.join(dir, 'profile'), log: () => {}, extraArgs: sandbox });
  try {
    const inks = [];
    for (const [name, text, lang] of LINES) {
      if (lang && !hasFont(lang)) { t.diagnostic(`${name} skipped: this machine has no ${name} font.`); continue; }
      if (name === 'emoji' && !hasEmoji()) { t.diagnostic('emoji skipped: this machine has no emoji font.'); continue; }
      for (const kind of ['text']) {
        const html = pageFor({ kind, title: 'x.txt' }, Buffer.from(text, 'utf8'), { textSize: 40, width: 800, testFont: true });
        const png = await chrome.screenshotHtml({ html, width: 800, height: 120, deviceScale: 1 });
        const ink = inkOf(png);
        assert.ok(ink > 200, `${name}: the picture is blank (${ink} marked pixels)`);
        inks.push(ink);
        assert.equal(domTextOf(html, dir), text, `${name}: the text in the page is not the text that went in`);
      }
    }
    assert.ok(inks.length >= 1);
    assert.ok(new Set(inks).size === inks.length, 'each line draws differently');
  } finally {
    await chrome.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('the same text through markdown and code pages keeps every letter', { skip: exe ? false : 'No Chrome or Edge found on this machine, so the alphabet drawing test is skipped.' }, () => {
  for (const [kind, title] of [['markdown', 'a.md'], ['code', 'a.txt'], ['table', 'a.csv']]) {
    const html = pageFor({ kind, title }, Buffer.from(TITLE, 'utf8'), { testFont: true });
    assert.ok(html.includes('Zoë') && html.includes('café') && html.includes('naïve') && html.includes('Ω') && html.includes('✓'), kind);
  }
});
