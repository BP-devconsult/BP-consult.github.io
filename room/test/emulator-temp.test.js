import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { removeTempFolders, tempFolder } from './emulator/temp.mjs';

test('a temp folder is made under the system\'s temp folder, with the prefix it was asked for', () => {
  const folder = tempFolder('room-test-');
  try {
    assert.equal(path.dirname(folder), os.tmpdir());
    assert.ok(path.basename(folder).startsWith('room-test-'));
    assert.ok(fs.statSync(folder).isDirectory());
  } finally { removeTempFolders(); }
});

test('the cleanup removes every folder that was made, with what is in it, and says how many', () => {
  const one = tempFolder('room-test-'), two = tempFolder('room-test-');
  fs.writeFileSync(path.join(one, 'a.txt'), 'a');
  fs.writeFileSync(path.join(two, 'b.txt'), 'b');
  assert.equal(removeTempFolders(), 2);
  assert.equal(fs.existsSync(one), false);
  assert.equal(fs.existsSync(two), false);
});

test('a folder that is gone already does not stop the cleanup', () => {
  const gone = tempFolder('room-test-'), kept = tempFolder('room-test-');
  fs.rmSync(gone, { recursive: true });
  assert.equal(removeTempFolders(), 2);
  assert.equal(fs.existsSync(kept), false);
});

test('a second cleanup finds nothing to do', () => {
  tempFolder('room-test-');
  removeTempFolders();
  assert.equal(removeTempFolders(), 0);
});
