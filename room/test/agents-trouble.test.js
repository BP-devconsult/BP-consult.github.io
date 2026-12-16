// Tests for the trouble notice of a chat window and for the list of buttons that stand for the voice commands.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMAND_BUTTONS, TROUBLE_WORDS, troubleLayout, troubleText } from '../src/agents/trouble.js';
import { chatLayout } from '../src/agents/chat-windows.js';
import { plainText } from '../src/plain-text.js';
import { COMMANDS } from '../../bridge/commands/fixed.js';

const measure = (text) => text.length * 20;
const L = chatLayout([0.6, 0.4]);

test("a session in trouble shows the bridge's own words", () => {
  const line = 'Claude Code on your computer is not signed in. Sign in on your computer, then send your message again.';
  assert.equal(troubleText({ state: 'trouble', lastLine: line }), line);
  assert.equal(troubleText({ state: 'trouble', lastLine: '  ' }), TROUBLE_WORDS.fallback);
  assert.equal(troubleText({ state: 'idle', lastLine: line }), '');
  assert.equal(troubleText(null), '');
});

test('the texts are folded as the chat folds them', () => {
  const lastLine = 'It’s not working.\nTry again.';
  assert.equal(troubleText({ state: 'trouble', lastLine }), plainText(lastLine).replace(/\n/g, ' '));
});

test('the box stands right above the message line', () => {
  assert.deepEqual(troubleLayout(L, 'x'.repeat(10), measure), { top: 547 - 88, height: 88, lines: [{ text: 'xxxxxxxxxx', y: 479 }] });
  assert.equal(troubleLayout(L, '', measure), null);
});

test('a long notice is cut after three lines', () => {
  const placed = troubleLayout(L, Array(100).fill('word').join(' '), measure);
  assert.equal(placed.lines.length, 3);
  assert.ok(placed.lines[2].text.endsWith('...'));
  assert.equal(placed.height, 184);
});

test('every voice command of the bridge has a button in the room', () => {
  const names = [...new Set(COMMANDS.map((c) => c.name))].sort();
  assert.deepEqual(Object.keys(COMMAND_BUTTONS).sort(), names);
  for (const text of Object.values(COMMAND_BUTTONS)) assert.ok(/ on |, or /.test(text) && text.length > 8, text);
});
