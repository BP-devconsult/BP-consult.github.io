// Tests for where a card stands on its agent's chat window: its lines and buttons laid out in canvas pixels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD_LOOK, CARD_MORE, cardLayout, cardRegions, pressOf } from '../src/agents/card-view.js';
import { cardOf } from '../src/agents/cards.js';
import { chatLayout } from '../src/agents/chat-windows.js';

const measure = (text) => text.length * 20;
const L = chatLayout([0.6, 0.4]);
const req = (over = {}) => ({
  id: 'rq_aaaaaaaaaa', t: '2026-12-16T02:00:00.000Z', roomId: 'rm_aaaaaaaaaa', sessionId: 'ss_aaaaaaaaaa', kind: 'approval',
  tool: 'Edit', summary: 'Edit notes.md', detail: 'In C:\\Users\\you\\projects\\notes', risky: false, choices: [],
  state: 'waiting', answer: null, answeredAt: null, answeredFrom: null, ...over,
});
const texts = (placed) => placed.lines.map((l) => l.text);

test('an approval card stands above the message line with its buttons in two rows', () => {
  const placed = cardLayout(L, cardOf(req(), 'Ada'), false, measure);
  assert.equal(placed.top, 107);
  assert.equal(placed.height, 440);
  assert.deepEqual(texts(placed), [
    'Ada asks for your OK.', 'Edit notes.md', 'In C:\\Users\\you\\projects\\notes',
    'Press Allow or Deny, or say "allow" or "deny".', 'To say why you deny it, answer in your own',
  ]);
  assert.deepEqual(placed.lines.map((l) => l.y), [127, 175, 223, 271, 319]);
  assert.deepEqual(placed.lines.map((l) => l.bold), [true, false, false, false, false]);
  assert.deepEqual(placed.buttons, [
    { press: 'allow', text: 'Allow', x: 44, y: 383, w: 148, h: 64, highlighted: true },
    { press: 'deny', text: 'Deny', x: 208, y: 383, w: 128, h: 64, highlighted: false },
    { press: 'always', text: 'Always allow in this folder', x: 352, y: 383, w: 588, h: 64, highlighted: false },
    { press: 'own', text: 'Answer in your own words', x: 44, y: 463, w: 528, h: 64, highlighted: false },
  ]);
});

test('a risky card keeps its warning and drops the end of the hint', () => {
  const placed = cardLayout(L, cardOf(req({ risky: true, tool: 'Bash' }), 'Ada'), false, measure);
  assert.deepEqual(texts(placed), [
    'Ada asks for your OK.', 'Edit notes.md', 'In C:\\Users\\you\\projects\\notes',
    'Take a careful look: this can delete things or', 'run a command on your computer.',
  ]);
  assert.deepEqual(placed.lines.slice(3).map((l) => l.color), [CARD_LOOK.warn, CARD_LOOK.warn]);
});

test('a question shows a button for each choice and the own-words button', () => {
  const placed = cardLayout(L, cardOf(req({ kind: 'question', choices: ['Red', 'Blue'] }), 'Ada'), false, measure);
  assert.deepEqual(placed.buttons.map((b) => b.press), [0, 1, 'own']);
  assert.equal(new Set(placed.buttons.map((b) => b.y)).size, 1);
  assert.ok(placed.buttons.every((b) => !b.highlighted));
});

test('a long summary is cut after two lines', () => {
  const summary = 'word '.repeat(40);
  const placed = cardLayout(L, cardOf(req({ summary }), 'Ada'), false, measure);
  const lines = placed.lines.filter((l) => l.text.startsWith('word'));
  assert.equal(lines.length, 2);
  assert.ok(lines[1].text.endsWith('...'));
});

test('more cards say so when there is room', () => {
  const question = cardLayout(L, cardOf(req({ kind: 'question', choices: ['Red'] }), 'Ada'), true, measure);
  const t = texts(question);
  assert.equal(t[t.indexOf(CARD_MORE) + 1], 'Press a choice, or answer in your own words.');
  assert.equal(CARD_MORE, 'More cards wait after this one.');
  const approval = texts(cardLayout(L, cardOf(req(), 'Ada'), true, measure));
  assert.deepEqual(approval.slice(-2), [CARD_MORE, 'Press Allow or Deny, or say "allow" or "deny".']);
  assert.equal(approval.length, 5);
});

test('a sent card says so in place of the warning', () => {
  const placed = cardLayout(L, cardOf(req({ risky: true }), 'Ada', true), false, measure);
  assert.ok(placed.lines.every((l) => l.color !== CARD_LOOK.warn));
  // With this measure the sentence is 62 characters wide, so it stands on two lines: read together they are the sentence.
  assert.ok(texts(placed).join(' ').includes('Your answer was sent. The card closes when the agent has it.'));
});

test('a small window still shows the title, the summary and the buttons', () => {
  const small = chatLayout([0.9, 0.3]);
  assert.equal(small.h, 341);
  assert.equal(small.logBottom, 205);
  const card = cardOf(req({ risky: true }), 'Ada');
  const placed = cardLayout(small, card, false, measure);
  assert.deepEqual(texts(placed), [
    'Ada asks for your OK.', 'Edit notes.md', 'Take a careful look: this can delete things or', 'run a command on your computer.',
  ]);
  assert.equal(placed.buttons.length, 4);
  assert.ok(placed.top < 0);
});

test('each button is a region, and each region names its press', () => {
  const placed = cardLayout(L, cardOf(req(), 'Ada'), false, measure);
  const regions = cardRegions(placed);
  assert.deepEqual(regions.map((r) => r.name), ['card:allow', 'card:deny', 'card:always', 'card:own']);
  regions.forEach((r, i) => {
    const b = placed.buttons[i];
    assert.deepEqual([r.x, r.y, r.w, r.h], [b.x, b.y, b.w, b.h]);
  });
  assert.equal(pressOf('card:1'), 1);
  assert.equal(pressOf('card:own'), 'own');
  assert.equal(pressOf('input'), null);
  assert.equal(pressOf('card:'), null);
  assert.equal(pressOf('card:maybe'), null);
});
