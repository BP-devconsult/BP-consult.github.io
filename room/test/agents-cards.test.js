// Tests for the cards: what an approval or question card shows and sends, and that only the person answers it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CARD_WORDS, cardOf, answerOf, createCards } from '../src/agents/cards.js';

const req = (over = {}) => ({
  id: 'rq_aaaaaaaaaa', t: '2026-12-16T02:00:00.000Z', roomId: 'rm_aaaaaaaaaa', sessionId: 'ss_aaaaaaaaaa', kind: 'approval',
  tool: 'Edit', summary: 'Edit notes.md', detail: 'In C:\\Users\\you\\projects\\notes', risky: false, choices: [],
  state: 'waiting', answer: null, answeredAt: null, answeredFrom: null, ...over,
});
const make = (send = () => true) => createCards({ send, agentName: () => 'Ada' });

test('an approval card shows what and where, with Allow, Deny and always allow', () => {
  assert.deepEqual(cardOf(req(), 'Ada'), {
    requestId: 'rq_aaaaaaaaaa', sessionId: 'ss_aaaaaaaaaa', title: 'Ada asks for your OK.', summary: 'Edit notes.md',
    detail: 'In C:\\Users\\you\\projects\\notes', risky: false, hint: CARD_WORDS.approvalHint,
    buttons: [
      { press: 'allow', text: 'Allow', highlighted: true },
      { press: 'deny', text: 'Deny', highlighted: false },
      { press: 'always', text: 'Always allow in this folder', highlighted: false },
    ],
    own: true, sent: false, note: '',
  });
});

test('on a risky card Deny is the highlighted button', () => {
  const card = cardOf(req({ risky: true, tool: 'Bash' }), 'Ada');
  assert.deepEqual(card.buttons.filter((b) => b.highlighted).map((b) => b.press), ['deny']);
  assert.equal(card.note, 'Take a careful look: this can delete things or run a command on your computer.');
});

test('a card the room tools ask has no always-allow button', () => {
  const r = req({ kind: 'ask_first' });
  assert.deepEqual(cardOf(r, 'Ada').buttons.map((b) => b.press), ['allow', 'deny']);
  assert.equal(answerOf(r, 'always'), null);
});

test('a question shows its choices and a way to answer in your own words', () => {
  const card = cardOf(req({ kind: 'question', choices: ['Red', 'Blue', 'Green'] }), 'Ada');
  assert.equal(card.title, 'Ada has a question.');
  assert.deepEqual(card.buttons, [
    { press: 0, text: 'Red', highlighted: false },
    { press: 1, text: 'Blue', highlighted: false },
    { press: 2, text: 'Green', highlighted: false },
  ]);
  assert.equal(card.own, true);
  assert.equal(card.hint, 'Press a choice, or answer in your own words.');
  const open = cardOf(req({ kind: 'question', choices: [] }), 'Ada');
  assert.deepEqual(open.buttons, []);
  assert.equal(open.hint, 'Answer in your own words.');
});

test('each press sends its answer', () => {
  const id = 'rq_aaaaaaaaaa';
  assert.deepEqual(answerOf(req(), 'allow'), { type: 'answer', requestId: id, choice: 'allow' });
  assert.deepEqual(answerOf(req(), 'deny', '  not that file  '), { type: 'answer', requestId: id, choice: 'deny', text: 'not that file' });
  assert.equal('text' in answerOf(req(), 'deny', '   '), false);
  assert.deepEqual(answerOf(req(), 'always'), { type: 'answer', requestId: id, choice: 'always' });
  const q = req({ kind: 'question', choices: ['Red', 'Blue'] });
  assert.deepEqual(answerOf(q, 1), { type: 'answer', requestId: id, choice: 1 });
  assert.deepEqual(answerOf(q, 'own', 'Purple'), { type: 'answer', requestId: id, choice: -1, text: 'Purple' });
  assert.deepEqual(answerOf(req(), 'own', 'Use the other folder'), { type: 'answer', requestId: id, choice: 'deny', text: 'Use the other folder' });
});

test('a press that does not belong on the card sends nothing', () => {
  const q = req({ kind: 'question', choices: ['Red', 'Blue', 'Green'] });
  assert.equal(answerOf(req(), 0), null);
  for (const press of [3, -1, 1.5, 'allow']) assert.equal(answerOf(q, press), null);
  assert.equal(answerOf(q, 'own', ''), null);
  assert.equal(answerOf(req(), 'own', '  '), null);
  assert.equal(answerOf(req({ state: 'allowed' }), 'allow'), null);
});

test('a card closes only when the bridge says so', () => {
  const sent = [];
  const cards = make((m) => { sent.push(m); return true; });
  cards.request(req());
  cards.request(req({ id: 'rq_bbbbbbbbbb', t: '2026-12-16T02:00:01.000Z' }));
  cards.request(req({ id: 'rq_cccccccccc', t: '2026-12-16T02:00:02.000Z' }));
  assert.equal(cards.press('rq_aaaaaaaaaa', 'allow'), true);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], { type: 'answer', requestId: 'rq_aaaaaaaaaa', choice: 'allow' });
  assert.equal(cards.list()[0].sent, true);
  assert.equal(cards.list()[0].note, CARD_WORDS.sent);
  assert.equal(cards.list().length, 3);
  cards.closed('rq_aaaaaaaaaa', 'allowed');
  assert.deepEqual(cards.list().map((c) => c.requestId), ['rq_bbbbbbbbbb', 'rq_cccccccccc']);
  cards.closed('rq_bbbbbbbbbb', 'answered');
  cards.request(req({ id: 'rq_cccccccccc', state: 'denied' }));
  assert.deepEqual(cards.list(), []);
});

// How this test fails when the rule is taken out: a timer that denies or allows a card after a while, a default
// answer given at `reload` or `clear`, or an answer repeated at a reconnect would each call `send`, and the count
// below would be above 0; a timer or a clock in the module would also be found in its text.
test('nothing answers by itself', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  let calls = 0;
  const send = () => { calls++; return true; };
  const three = [
    req({ id: 'rq_aaaaaaaaaa', risky: true, tool: 'Bash' }),
    req({ id: 'rq_bbbbbbbbbb', kind: 'question', choices: ['Red', 'Blue'] }),
    req({ id: 'rq_cccccccccc', kind: 'ask_first' }),
  ];
  const cards = createCards({ send, agentName: () => 'Ada' });
  three.forEach((r) => cards.request(r));
  t.mock.timers.tick(24 * 60 * 60 * 1000);
  cards.reload([]);
  cards.reload(three);
  three.forEach((r) => cards.request(r));
  cards.clear();
  const fresh = createCards({ send, agentName: () => 'Ada' });
  fresh.reload(three);
  fresh.closed('rq_zzzzzzzzzz', 'allowed');
  fresh.press('rq_zzzzzzzzzz', 'allow');
  assert.equal(calls, 0);
  const source = fs.readFileSync(new URL('../src/agents/cards.js', import.meta.url), 'utf8');
  for (const word of ['setTimeout', 'setInterval', 'Date', 'performance', 'requestAnimationFrame']) {
    assert.equal(source.includes(word), false, word);
  }
  assert.equal(source.split('send(').length - 1, 1);
});

test('a lost answer can be given again after a reconnect', () => {
  const cards = make();
  cards.request(req());
  cards.press('rq_aaaaaaaaaa', 'allow');
  assert.equal(cards.list()[0].sent, true);
  cards.reload([req()]);
  assert.equal(cards.list()[0].sent, false);
  const refused = make(() => false);
  refused.request(req());
  assert.equal(refused.press('rq_aaaaaaaaaa', 'allow'), false);
  assert.equal(refused.list()[0].sent, false);
});

test('the cards are listed oldest first, and the oldest of a session is found', () => {
  const cards = make();
  cards.request(req({ id: 'rq_aaaaaaaaaa', t: '2026-12-16T02:00:02.000Z' }));
  cards.request(req({ id: 'rq_bbbbbbbbbb', t: '2026-12-16T02:00:00.000Z', sessionId: 'ss_bbbbbbbbbb' }));
  cards.request(req({ id: 'rq_cccccccccc', t: '2026-12-16T02:00:01.000Z' }));
  assert.deepEqual(cards.list().map((c) => c.requestId), ['rq_bbbbbbbbbb', 'rq_cccccccccc', 'rq_aaaaaaaaaa']);
  assert.equal(cards.oldest('ss_aaaaaaaaaa'), 'rq_cccccccccc');
  assert.equal(cards.oldest('ss_bbbbbbbbbb'), 'rq_bbbbbbbbbb');
  assert.equal(cards.oldest('ss_cccccccccc'), 'rq_bbbbbbbbbb');
  assert.equal(make().oldest(), null);
});

test('a change is told, nothing else is', () => {
  const cards = make();
  let told = 0;
  cards.onChange(() => told++);
  cards.request(req());
  assert.equal(told, 1);
  assert.equal(cards.press('rq_aaaaaaaaaa', 'allow'), true);
  assert.equal(told, 2);
  cards.closed('rq_zzzzzzzzzz', 'allowed');
  assert.equal(cards.press('rq_zzzzzzzzzz', 'allow'), false);
  assert.equal(cards.press('rq_aaaaaaaaaa', 0), false);
  assert.equal(told, 2);
  cards.closed('rq_aaaaaaaaaa', 'allowed');
  assert.equal(told, 3);
  cards.reload([req()]);
  assert.equal(told, 4);
});
