// Tests for when a press on a chat window counts: the same region at down and up, the same card, a card up for a moment and not sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD_LIVE_MS, pressCounts } from '../src/agents/card-press.js';

const A = 'rq_aaaaaaaaaa';
const B = 'rq_bbbbbbbbbb';
const cardA = (extra = {}) => ({ requestId: A, sent: false, since: 1000, ...extra });

test('a press that began on the log does not answer a card that came up before the release', () => {
  assert.equal(pressCounts({ region: 'log', cardId: null }, 'card:allow', cardA(), 9000), false);
  assert.equal(pressCounts({ region: 'log', cardId: null }, 'card:always', cardA(), 9000), false);
  // Down on the spot where the button now is, but before the card was there: still not this card's press.
  assert.equal(pressCounts({ region: 'card:allow', cardId: null }, 'card:allow', cardA(), 9000), false);
  assert.equal(pressCounts(null, 'card:allow', cardA(), 9000), false);
});

test('a press on a card whose answer was sent does nothing', () => {
  assert.equal(pressCounts({ region: 'card:allow', cardId: A }, 'card:allow', cardA({ sent: true }), 9000), false);
  assert.equal(pressCounts({ region: 'card:deny', cardId: A }, 'card:deny', cardA({ sent: true }), 9000), false);
  assert.equal(pressCounts({ region: 'card:own', cardId: A }, 'card:own', cardA({ sent: true }), 9000), false);
  assert.equal(pressCounts({ region: 'card:allow', cardId: A }, 'card:allow', cardA(), 9000), true);
});

test('a press in the first 600 ms after the card showed does nothing, and a press after that answers', () => {
  assert.equal(CARD_LIVE_MS, 600);
  const down = { region: 'card:allow', cardId: A };
  assert.equal(pressCounts(down, 'card:allow', cardA(), 1000), false);
  assert.equal(pressCounts(down, 'card:allow', cardA(), 1599), false);
  assert.equal(pressCounts(down, 'card:allow', cardA(), 1600), true);
  assert.equal(pressCounts({ region: 'card:1', cardId: A }, 'card:1', cardA(), 1700), true);
});

test('the next card in the same place is not answered by a double press', () => {
  // The first press of the double press began on card A; A closed and B stands in its place at the release.
  const cardB = { requestId: B, sent: false, since: 5000 };
  assert.equal(pressCounts({ region: 'card:allow', cardId: A }, 'card:allow', cardB, 5100), false);
  // The second press began on B, but B has not been up for a moment.
  assert.equal(pressCounts({ region: 'card:allow', cardId: B }, 'card:allow', cardB, 5300), false);
  // Read and pressed after a moment: it counts.
  assert.equal(pressCounts({ region: 'card:allow', cardId: B }, 'card:allow', cardB, 5700), true);
});

test('a press that slid from one button to another does nothing', () => {
  assert.equal(pressCounts({ region: 'tool:stop', cardId: null }, 'tool:fresh', null, 9000), false);
  assert.equal(pressCounts({ region: 'card:deny', cardId: A }, 'card:allow', cardA(), 9000), false);
  assert.equal(pressCounts({ region: 'scroll:up', cardId: null }, 'scroll:down', null, 9000), false);
  assert.equal(pressCounts({ region: 'log', cardId: null }, 'input', null, 9000), false);
  // The same region at down and up still works, with or without a card shown.
  assert.equal(pressCounts({ region: 'tool:stop', cardId: null }, 'tool:stop', null, 9000), true);
  assert.equal(pressCounts({ region: 'scroll:up', cardId: A }, 'scroll:up', cardA(), 9000), true);
  assert.equal(pressCounts({ region: 'log', cardId: null }, 'log', cardA(), 9000), true);
  assert.equal(pressCounts({ region: 'input', cardId: null }, 'input', null, 9000), true);
});
