import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const roomDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEPT = ['public/kb.html', 'public/kbtest3.html'];
const KEPT_FOLDER = 'public/phase1/';
const KINDS = /\.(js|html|json|uikitml|css)$/;
const FRAME = 'https://bp-devconsult.github.io/BP-consult.github.io/web/kb.html';

function filesUnder(dir) {
  const all = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) all.push(...filesUnder(full));
    else all.push(full);
  }
  return all;
}

test('the room\'s own files name one outside address: the keyboard\'s helper frame', () => {
  const files = [...filesUnder(path.join(roomDir, 'src')), path.join(roomDir, 'index.html'), ...filesUnder(path.join(roomDir, 'public'))]
    .map((file) => path.relative(roomDir, file).split(path.sep).join('/'))
    .filter((name) => KINDS.test(name) && !KEPT.includes(name) && !name.startsWith(KEPT_FOLDER));
  assert.ok(files.length > 20, 'the files are found: ' + files.length);
  const found = [];
  for (const name of files) {
    for (const address of fs.readFileSync(path.join(roomDir, name), 'utf8').match(/(?:https?|wss?):\/\/[^\s'"`<>)]*/g) || []) found.push({ name, address });
  }
  for (const { name, address } of found) assert.ok(address.startsWith(FRAME), name + ' names ' + address);
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.equal(found[0].name, 'src/keyboard/frame.js');
});

test('the emulator\'s browser is started with every outside address blocked', () => {
  const text = fs.readFileSync(path.join(roomDir, 'test', 'emulator', 'harness.mjs'), 'utf8');
  assert.ok(text.includes('--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'));
});
