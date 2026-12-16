// The desktop shortcut: the PowerShell text that makes it, and what the program says on a system that is not Windows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SAY, shortcutScript } from '../make-shortcut.js';
import { LOG_FAILED } from '../log.js';
import { hasRawShape } from '../plain.js';

const bridgeDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the shortcut starts node with server.js, minimized, from the bridge folder', () => {
  const script = shortcutScript({ nodePath: 'C:\\Program Files\\nodejs\\node.exe', bridgeDir: 'C:\\Users\\you\\vr\\bridge' });
  for (const part of ["GetFolderPath('Desktop')", 'WScript.Shell', "'Claude room bridge.lnk'", "TargetPath = 'C:\\Program Files\\nodejs\\node.exe'",
    "WorkingDirectory = 'C:\\Users\\you\\vr\\bridge'", 'WindowStyle = 7', `Arguments = '"server.js"'`, '.Save()']) {
    assert.ok(script.includes(part), part);
  }
  assert.ok(!script.includes('Startup'));
  assert.ok(!script.includes('RunAs'));
});

test('a quote in a path cannot break out of the script', () => {
  const script = shortcutScript({ nodePath: 'C:\\node.exe', bridgeDir: "C:\\Users\\you\\it's mine\\bridge" });
  assert.ok(script.includes("WorkingDirectory = 'C:\\Users\\you\\it''s mine\\bridge'"));
  assert.equal(script.split("it's mine").length, 1, 'the path is never written with a single quote');
});

test('on another system it says what to do instead', { skip: process.platform === 'win32' }, () => {
  const ran = spawnSync(process.execPath, ['make-shortcut.js'], { cwd: bridgeDir, encoding: 'utf8' });
  assert.equal(ran.status, 1);
  assert.equal(ran.stdout.trim(), 'The desktop shortcut can be made on Windows only. Start the bridge with npm start in the bridge folder instead.');
  assert.equal(JSON.parse(fs.readFileSync(path.join(bridgeDir, 'package.json'), 'utf8')).scripts.shortcut, 'node make-shortcut.js');
});

test('every sentence reads as plain words', () => {
  for (const sentence of [...Object.values(SAY), LOG_FAILED]) {
    assert.equal(hasRawShape(sentence), false, sentence);
    assert.ok(!sentence.includes('\u2014'), sentence);
    assert.ok(sentence.endsWith('.'), sentence);
  }
});
