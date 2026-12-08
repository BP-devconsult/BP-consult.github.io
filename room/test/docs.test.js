// What the documents must tell, checked against the code. A switch that only the code knows helps nobody who
// stands in the headset, and the headset check has to carry what could not be tested from the build side.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const roomDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (...parts) => fs.readFileSync(path.join(roomDir, ...parts), 'utf8');
const headsetCheck = () => read('..', 'docs', 'HEADSET-CHECK.md');
const bridgeReadme = () => read('..', 'bridge', 'README.md');

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(full) : entry.name.endsWith('.js') ? [full] : [];
  });
}

/** The switches the room reads from its address: each .get('name') or .has('name') in a source file that reads the address. */
function addressSwitches() {
  const found = new Set();
  for (const file of sourceFiles(path.join(roomDir, 'src'))) {
    const text = fs.readFileSync(file, 'utf8');
    if (!/URLSearchParams|searchParams/.test(text)) continue;
    for (const match of text.matchAll(/\.(?:get|has)\('([\w-]+)'\)/g)) found.add(match[1]);
  }
  return [...found].sort();
}

test('every switch the room reads from its address is told in the headset check or the bridge README', () => {
  const switches = addressSwitches();
  assert.ok(switches.includes('layers'), 'the search finds the layers switch: ' + switches.join(', '));
  const told = headsetCheck() + bridgeReadme();
  for (const name of switches) assert.ok(told.includes('?' + name + '='), `?${name}= is told in a document`);
});

test('the headset check says what to do when typing fails and what to send back', () => {
  const text = headsetCheck();
  assert.match(text, /\?layers=0/);
  assert.match(text, /kbtest\.log/);
  assert.match(text, /kbtest3\.html/);
});

test('the headset check carries what the build side could not test and what changed since phase 1', () => {
  const text = headsetCheck();
  for (const [what, pattern] of [
    ['the floor against the lower edge of the panel', /floor[^.]*lower edge|lower edge[^.]*floor/i],
    ['grabbing is the trigger or a pinch, no longer the grip', /grip/i],
    ['no walking with the thumbstick any more', /walk/i],
    ['where the old room is', /`phase1\/`/],
    ['the microphone question inside VR', /microphone/i],
    ['sharp text', /sharp/i],
    ['pairing again after the bridge restart', /pair/i],
  ]) assert.match(text, pattern, what);
});

test('the bridge README sends the reader to the headset check', () => {
  assert.match(bridgeReadme(), /docs\/HEADSET-CHECK\.md/);
});
