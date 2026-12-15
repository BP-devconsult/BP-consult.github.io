// Everything the room shows or says is plain English and says what to do next: no codes, no stack lines, no
// "undefined". This test reads the sentences in the room's and the bridge's sources and checks each against the
// shapes that only the system writes (bridge/plain.js keeps that list, and uses it when the bridge runs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasRawShape } from '../../bridge/plain.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKIP = new Set(['node_modules', 'test', 'models', 'phase1', 'scene-assets']);

/** The files under `dir` (given from the repo's root) whose names end in one of `endings`. */
function filesIn(dir, endings) {
  const found = [];
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const file = dir + '/' + entry.name;
    if (entry.isDirectory()) found.push(...filesIn(file, endings));
    else if (endings.some((ending) => entry.name.endsWith(ending))) found.push(file);
  }
  return found.sort();
}

/**
 * The sentences in a script: every text in quotes that is at least 12 characters long and has a space in it.
 * Comments do not count, and what a `${...}` puts into a text is left out.
 */
function sentencesOfScript(source) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|\s)\/\/.*$/gm, '$1');
  const found = [];
  const quoted = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g;
  for (let match; (match = quoted.exec(code));) {
    const text = (match[1] ?? match[2] ?? match[3]).replace(/\$\{[^{}]*\}/g, ' ').replace(/\\(['"`])/g, '$1').replace(/\s+/g, ' ').trim();
    if (text.length >= 12 && text.includes(' ')) found.push(text);
  }
  return found;
}

/** The sentences in a page or a panel file: every text between two tags. Scripts and styles do not count. */
function sentencesOfMarkup(source) {
  const markup = source.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ');
  const found = [];
  for (const match of markup.matchAll(/>([^<>]+)</g)) {
    const text = match[1].replace(/\s+/g, ' ').trim();
    if (/[A-Za-z]/.test(text)) found.push(text);
  }
  return found;
}

test('the scan reads the sentences out of a script, and leaves comments and code alone', () => {
  const script = [
    "// a comment's apostrophe, and a word like null in it",
    "const a = 'Hold A or X while you talk.'; // undefined is only said in this comment",
    'const b = "The bridge is not connected.";',
    'const c = `Pairing is locked for ${seconds} s, ${x ? null : 1} more`;',
    "const d = x === 'a' ? null : 'b';",
    "const e = 'The bridge\\'s window shows the code.';",
    "/* a block comment with 'quotes in it' and NaN */",
    "const f = 'short one';",
    "const g = 'https://example.com/a path with spaces';",
  ].join('\n');
  assert.deepEqual(sentencesOfScript(script), [
    'Hold A or X while you talk.',
    'The bridge is not connected.',
    'Pairing is locked for s, more',
    "The bridge's window shows the code.",
    'https://example.com/a path with spaces',
  ]);
});

test('the scan reads the texts out of a panel file', () => {
  const panel = '<style>.a { color: null; }</style>\n<!-- undefined -->\n<div class="x"><span id="title">Claude room</span>\n  <span>Type a message</span></div>';
  assert.deepEqual(sentencesOfMarkup(panel), ['Claude room', 'Type a message']);
});

test('no sentence in the room or the bridge reads as if the system wrote it', () => {
  const scripts = [...filesIn('room/src', ['.js']), ...filesIn('bridge', ['.js'])];
  const pages = [...filesIn('room/public/ui', ['.uikitml']), 'room/index.html'];
  for (const must of ['room/src/link.js', 'room/src/voice/talk.js', 'room/src/mic.js', 'bridge/server.js', 'bridge/voice.js', 'bridge/speech/index.js', 'room/public/ui/main-panel.uikitml']) {
    assert.ok(scripts.includes(must) || pages.includes(must), 'the scan reads ' + must);
  }
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  const all = [];
  for (const file of scripts) for (const text of sentencesOfScript(read(file))) all.push({ file, text });
  for (const file of pages) for (const text of sentencesOfMarkup(read(file))) all.push({ file, text });
  assert.ok(all.length >= 150, 'the scan finds the sentences: ' + all.length);
  const raw = all.filter(({ text }) => hasRawShape(text)).map(({ file, text }) => `${file}: ${text}`);
  assert.deepEqual(raw, [], 'Say these in plain words:\n' + raw.join('\n'));
});
