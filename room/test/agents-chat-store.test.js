// Tests for the chat store: one agent's chat as it is written, its messages and its older pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChatStore, FRESH_CHAT } from '../src/agents/chat-store.js';

const A = 'ss_aaaaaaaaaa';
const B = 'ss_bbbbbbbbbb';
const msg = (id, role, text, extra = {}) => ({ id, role, text, at: '2026-12-16T02:00:00.000Z', ...extra });

test('text as it is written grows one message, and the whole message replaces it', () => {
  const s = createChatStore();
  s.delta(A, 3, 'Hel');
  s.delta(A, 3, 'lo');
  assert.deepEqual(s.rows([A], 'Ada'), [{ sessionId: A, id: 3, author: 'Ada', text: 'Hello', writing: true, requestId: null }]);
  s.message(A, msg(3, 'agent', 'Hello there.'));
  assert.deepEqual(s.rows([A], 'Ada'), [{ sessionId: A, id: 3, author: 'Ada', text: 'Hello there.', writing: false, requestId: null }]);
  assert.equal(s.delta(A, 3, ' more'), false);
  assert.equal(s.rows([A], 'Ada')[0].text, 'Hello there.');
});

test('a message that comes twice shows once and tells nothing the second time', () => {
  const s = createChatStore();
  const told = [];
  s.onChange((id) => told.push(id));
  assert.equal(s.message(A, msg(1, 'you', 'Hi')), true);
  assert.equal(s.message(A, msg(1, 'you', 'Hi')), false);
  assert.equal(s.rows([A], 'Ada').length, 1);
  assert.deepEqual(told, [A]);
});

test('an older page goes in front, and a message already held is not taken again', () => {
  const s = createChatStore();
  s.message(A, msg(5, 'you', 'five'));
  s.message(A, msg(6, 'agent', 'six'));
  assert.equal(s.history(A, [msg(3, 'you', 'three'), msg(4, 'agent', 'four'), msg(5, 'you', 'OLD five')], true), true);
  assert.deepEqual(s.rows([A], 'Ada').map((r) => r.text), ['three', 'four', 'five', 'six']);
});

test('the messages read in the order of their ids, whatever order they came in', () => {
  const s = createChatStore();
  for (const id of [2, 0, 1]) s.message(A, msg(id, 'you', 't' + id));
  assert.deepEqual(s.rows([A], 'Ada').map((r) => r.id), [0, 1, 2]);
});

test('the sessions of one agent read as one chat, the newest at the bottom', () => {
  const s = createChatStore();
  assert.equal(FRESH_CHAT, 'A fresh chat starts here. The agent does not remember what came before.');
  s.message(A, msg(1, 'you', 'a1'));
  s.message(A, msg(2, 'agent', 'a2'));
  s.message(B, msg(1, 'you', 'b1'));
  const rows = s.rows([A, B], 'Ada');
  assert.deepEqual(rows.map((r) => r.text), ['a1', 'a2', FRESH_CHAT, 'b1']);
  assert.deepEqual(rows[2], { sessionId: B, id: null, author: 'Room', text: FRESH_CHAT, writing: false, requestId: null });
  const s2 = createChatStore();
  s2.message(B, msg(1, 'you', 'b1'));
  assert.deepEqual(s2.rows([A, B], 'Ada').map((r) => r.text), ['b1']);
});

test('who wrote it', () => {
  const s = createChatStore();
  s.message(A, msg(1, 'you', 'u'));
  s.message(A, msg(2, 'agent', 'g'));
  s.message(A, msg(3, 'notice', 'n', { requestId: 'rq_aaaaaaaaaa' }));
  const rows = s.rows([A], 'Ada');
  assert.deepEqual(rows.map((r) => r.author), ['You', 'Ada', 'Room']);
  assert.equal(rows[2].requestId, 'rq_aaaaaaaaaa');
  assert.equal(rows[0].requestId, null);
});

test('older pages are asked for from the newest session back, once each', () => {
  const s = createChatStore();
  assert.deepEqual(s.nextPage([A, B]), { sessionId: B, before: null });
  assert.deepEqual(s.nextPage([A, B]), { sessionId: A, before: null });
  assert.equal(s.nextPage([A, B]), null);
  s.history(B, [msg(7, 'you', 'x')], true);
  assert.deepEqual(s.nextPage([A, B]), { sessionId: B, before: 7 });
  s.history(B, [], false);
  assert.equal(s.hasMore([B]), false);
  s.pageFailed(A);
  assert.deepEqual(s.nextPage([A, B]), { sessionId: A, before: null });
  s.history(A, [], false);
  assert.equal(s.nextPage([A, B]), null);
  assert.equal(s.hasMore([A, B]), false);
});

test('what cannot be a message id is dropped', () => {
  const s = createChatStore();
  assert.equal(s.delta(A, -1, 'x'), false);
  assert.equal(s.delta(A, 1.5, 'x'), false);
  assert.equal(s.message(A, msg('7', 'you', 'x')), false);
  assert.deepEqual(s.rows([A], 'Ada'), []);
});

test('only a real change is told, once per call', () => {
  const s = createChatStore();
  const told = [];
  const off = s.onChange((id) => told.push(id));
  s.message(A, msg(1, 'agent', 'x')); // whole: a page replaces only a message still being written (Task 624)
  assert.deepEqual(told, [A]);
  assert.equal(s.history(A, [msg(1, 'agent', 'y')], true), false); // known message, `more` as it was
  assert.equal(told.length, 1);
  assert.equal(s.history(A, [], false), true); // only `more` turned
  assert.equal(told.length, 2);
  off();
  s.delta(A, 1, 'z');
  assert.equal(told.length, 2);
  const quiet = [];
  s.onChange((id) => quiet.push(id));
  s.forget(A);
  s.clear();
  assert.deepEqual(quiet, []);
  assert.deepEqual(s.rows([A], 'Ada'), []);
  assert.deepEqual(s.nextPage([A]), { sessionId: A, before: null });
});

test('history replaces a message that was still being written', () => {
  const s = createChatStore();
  s.message(A, msg(1, 'you', 'Fix the test.'));
  s.delta(A, 2, 'The test fai');
  assert.equal(s.history(A, [msg(1, 'you', 'Changed.'), msg(2, 'agent', 'The test failed.'), msg(3, 'agent', 'Fixed.')], false), true);
  assert.deepEqual(s.rows([A], 'Ada').map((r) => [r.id, r.text, r.writing]), [[1, 'Fix the test.', false], [2, 'The test failed.', false], [3, 'Fixed.', false]]);
});

test('after a lost link what was being written is dropped and the newest page is owed once', () => {
  const s = createChatStore();
  s.message(A, msg(5, 'you', 'Hi'));
  s.delta(A, 6, 'Hal');
  s.message(B, msg(1, 'you', 'Older chat'));
  s.history(A, [], false);
  s.history(B, [], false);
  assert.equal(s.nextPage([B, A]), null);
  s.relinked();
  assert.deepEqual(s.rows([A], 'Ada').map((r) => r.id), [5]);
  assert.deepEqual(s.nextPage([B, A]), { sessionId: A, before: null });
  assert.equal(s.nextPage([B, A]), null, 'owed once, for the newest session of the list');
  s.history(A, [msg(5, 'you', 'Hi'), msg(6, 'agent', 'Hello.')], true);
  assert.deepEqual(s.nextPage([B, A]), { sessionId: A, before: 5 });
});
