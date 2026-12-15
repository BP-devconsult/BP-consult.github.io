// Nothing private may be in this repo: it is public. This test reads every file that git tracks and looks for
// home-network addresses, full Tailscale host names, Windows user folders and key-like strings.
// A finding names the file and the line, never the value itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Lines longer than this are built or packed data (a bundle, a picture written as text): no key is looked for there. */
const LONG_LINE = 2000;

/**
 * What must not be in the repo. `key: true` marks the key-like shapes, which random packed data can show by chance.
 * A range such as 192.168.0.0/16 is no address of a computer, and neither are 127.0.0.1 and 0.0.0.0.
 */
const RULES = [
  { kind: 'a home-network address', shape: /(?<![\d.])(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01])|169\.254|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d{1,3}\.\d{1,3}(?!\d|\.\d|\/\d)/ },
  { kind: 'a full Tailscale host name', shape: /(?<![A-Za-z0-9.-])[A-Za-z0-9-]+\.[A-Za-z0-9-]+\.ts\.net\b/ },
  { kind: 'a Windows user folder', shape: /[A-Za-z]:[\\/]{1,2}Users[\\/]{1,2}(?![<{%$[(]|you\b|name\b|username\b|Public\b|Default\b)[^\\/\s<>"'`|*?:]+/i },
  { kind: 'a private key', shape: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, key: true },
  { kind: 'a key-like string', shape: /(?<![A-Za-z0-9])sk-ant-[A-Za-z0-9_-]{20,}/, key: true },
  { kind: 'a key-like string', shape: /(?<![A-Za-z0-9])sk-[A-Za-z0-9]{32,}/, key: true },
  { kind: 'a key-like string', shape: /(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9]{36,}/, key: true },
  { kind: 'a key-like string', shape: /(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]{40,}/, key: true },
  { kind: 'a key-like string', shape: /(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}(?![A-Za-z0-9])/, key: true },
  { kind: 'a key-like string', shape: /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9_-])/, key: true },
  { kind: 'a key-like string', shape: /(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,}/, key: true },
  { kind: 'a key-like string', shape: /(?<![A-Za-z0-9])tskey-[a-z]+-[A-Za-z0-9-]{10,}/, key: true },
  { kind: 'a key-like string', shape: /(?<![A-Za-z0-9])hf_[A-Za-z0-9]{30,}/, key: true },
];

/** What the rules find in a text: [{ line, kind }], line counted from 1. */
function findings(text) {
  const found = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    for (const rule of RULES) {
      if (rule.key && lines[i].length > LONG_LINE) continue;
      if (rule.shape.test(lines[i])) found.push({ line: i + 1, kind: rule.kind });
    }
  }
  return found;
}
const kinds = (text) => findings(text).map((found) => found.kind);

// The samples are put together from parts, so that this file does not hold what it looks for.
const dots = (...parts) => parts.join('.');

test('the scan finds a home-network address', () => {
  for (const address of [dots(192, 168, 1, 20), dots(10, 0, 0, 241), dots(172, 16, 5, 9), dots(172, 31, 0, 1), dots(169, 254, 10, 10), dots(100, 101, 102, 103)]) {
    assert.deepEqual(kinds(`the room is at https://${address}:8788/`), ['a home-network address'], address);
    assert.deepEqual(kinds(`It is ${address}.`), ['a home-network address'], address + ' at the end of a sentence');
  }
});

test('addresses that tell nothing about a home pass', () => {
  for (const fine of [dots(127, 0, 0, 1), dots(0, 0, 0, 0), dots(192, 168, 0, 0) + '/16', dots(10, 0, 0, 0) + '/8', dots(172, 16, 0, 0) + '/12',
    dots(8, 8, 8, 8), dots(172, 32, 0, 1), dots(100, 128, 0, 1), dots(110, 0, 0, 5), 'version ' + dots(1, 10, 0, 0, 5), dots(192, 168, 1)]) {
    assert.deepEqual(kinds(`allow ${fine} here`), [], fine);
  }
});

test('the scan finds a full Tailscale host name, and lets a placeholder pass', () => {
  assert.deepEqual(kinds('wss://' + dots('my-pc', 'tail1a2b3c', 'ts', 'net') + '/ws'), ['a full Tailscale host name']);
  assert.deepEqual(kinds('https://<computer>.<tailnet>.' + dots('ts', 'net') + '/'), []);
  assert.deepEqual(kinds('its own ' + dots('ts', 'net') + ' name, or *.' + dots('ts', 'net')), []);
});

test('the scan finds a Windows user folder, and lets a placeholder pass', () => {
  const folder = (name, slash) => ['C:', 'Users', name, 'vr-room'].join(slash);
  assert.deepEqual(kinds(folder('someone', '\\')), ['a Windows user folder']);
  assert.deepEqual(kinds(folder('someone', '/')), ['a Windows user folder']);
  assert.deepEqual(kinds(JSON.stringify(folder('someone', '\\'))), ['a Windows user folder'], 'also with doubled backslashes');
  for (const name of ['<you>', '<name>', '%USERNAME%', 'you', 'Public']) assert.deepEqual(kinds(folder(name, '\\')), [], name);
});

test('the scan finds key-like strings', () => {
  const samples = [
    '-----BEGIN ' + 'PRIVATE KEY-----',
    '-----BEGIN RSA ' + 'PRIVATE KEY-----',
    'sk-' + 'ant-' + 'a1B2'.repeat(6),
    'sk-' + 'a1B2c3D4'.repeat(4),
    'gh' + 'p_' + 'a1B2c3'.repeat(6),
    'github' + '_pat_' + 'a1B2_'.repeat(8),
    'AK' + 'IA' + 'ABCD1234'.repeat(2),
    'AI' + 'za' + 'a1B2c3D'.repeat(5),
    'xox' + 'b-' + '1234567890-abcdef',
    'tskey' + '-auth-' + 'k1L2m3N4o5P6',
    'hf' + '_' + 'a1B2c3'.repeat(5),
  ];
  for (const sample of samples) assert.equal(kinds(`key = "${sample}"`).length, 1, sample.slice(0, 6) + '...');
});

test('words that only start like a key pass, and so does packed data on a very long line', () => {
  for (const fine of ['a risk-free task-list', 'sk-short', 'ghp_short', 'the AKIAN people', 'hf_hub']) assert.deepEqual(kinds(fine), [], fine);
  const packed = 'x'.repeat(LONG_LINE) + ' AK' + 'IA' + 'ABCD1234'.repeat(2) + ' ';
  assert.deepEqual(kinds(packed), [], 'no key is looked for on a line of packed data');
  assert.deepEqual(kinds('x'.repeat(LONG_LINE) + ' ' + dots(192, 168, 1, 20)), ['a home-network address'], 'an address is found on any line');
});

test('no file that git tracks holds an address, a host name, a user folder or a key', () => {
  let listed;
  try { listed = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }); }
  catch (e) { assert.fail('This test lists the tracked files with "git ls-files", and that did not work here: ' + String(e.message).split('\n')[0]); }
  const files = listed.split('\0').filter(Boolean);
  assert.ok(files.length > 50, 'git lists the files of the repo: ' + files.length);
  const found = [];
  for (const file of files) {
    let text;
    try { text = fs.readFileSync(path.join(root, file), 'latin1'); } catch { continue; } // deleted, but not committed yet
    for (const { line, kind } of findings(text)) found.push(`${file}:${line}: ${kind}`);
  }
  assert.deepEqual(found, [], 'Take these out of the repo (the value itself is not printed here):\n' + found.join('\n'));
});
