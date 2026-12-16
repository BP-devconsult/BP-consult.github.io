// Tests for a chat window after a lost link that comes back to the same room: what was missed is asked for again, and an
// answer that was half written when the link dropped is replaced by the whole one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChatWindows } from '../src/agents/chat-windows.js';
import { createChatStore } from '../src/agents/chat-store.js';
import { createRoster } from '../src/agents/roster.js';
import { createChatLog } from '../src/chat-log.js';

const ROOM = 'rm_aaaaaaaaaa';
const ADA = 'ag_aaaaaaaaaa';
const BO = 'ag_bbbbbbbbbb';
const PA = 'pl_aaaaaaaaaa';
const PB = 'pl_bbbbbbbbbb';
const S1 = 'ss_aaaaaaaaa1';
const S2 = 'ss_aaaaaaaaa2';
const S3 = 'ss_bbbbbbbbb1';
const ss = (id, agentId, createdAt, roomId = ROOM) => ({ id, agentId, roomId, state: 'idle', createdAt });
const ag = (id, name) => ({ id, name, permission: 'ask' });
const msg = (id, role, text) => ({ id, role, text, at: '2026-12-16T02:00:00.000Z' });
const settle = () => new Promise((resolve) => setImmediate(resolve));
const history = (sessionId, messages, more) => ({ ok: true, message: { type: 'chat_history', rid: 'r1', sessionId, messages, more } });

const ROOM_STATE = {
  type: 'room_state',
  room: { id: ROOM },
  sessions: [ss(S1, ADA, '2026-12-16T01:00:00.000Z'), ss(S2, ADA, '2026-12-16T02:00:00.000Z'), ss(S3, BO, '2026-12-16T02:30:00.000Z')],
  agents: [ag(ADA, 'Ada'), ag(BO, 'Bo')],
};

function make() {
  const store = createChatStore();
  const roster = createRoster();
  const asked = [];
  const replies = [];
  const chats = createChatWindows({
    store,
    roster,
    send: () => true,
    ask: (m) => new Promise((resolve) => { asked.push(m); replies.push(resolve); }),
    makeLog: () => createChatLog({ max: 200 }),
    notice: () => {},
    picked: () => {},
    drawInput: () => {},
    title: () => {},
  });
  chats.receive(ROOM_STATE);
  return { chats, store, asked, replies };
}
const texts = (chats, id) => chats.log(id).entries.map((e) => e.text);

test('a lost link in the middle of an answer: the half-written message is replaced and the missing one comes', async () => {
  const { chats, store, asked, replies } = make();
  chats.open(PA, ADA, 6);
  replies[0](history(S2, [msg(1, 'you', 'Fix the test.'), msg(2, 'agent', 'On it.')], false));
  await settle();
  chats.receive({ type: 'chat_delta', sessionId: S2, messageId: 3, text: 'The test fai' });
  assert.deepEqual(texts(chats, PA), ['Fix the test.', 'On it.', 'The test fai']);

  chats.receive(ROOM_STATE); // the link came back to the same room
  assert.deepEqual(asked.slice(1), [{ type: 'chat_more', sessionId: S2, before: null }]);
  assert.deepEqual(texts(chats, PA), ['Fix the test.', 'On it.'], 'the half-written answer is not shown as if it were whole');
  replies[1](history(S2, [msg(1, 'you', 'Fix the test.'), msg(2, 'agent', 'On it.'), msg(3, 'agent', 'The test failed on a typo.'), msg(4, 'agent', 'I fixed it.')], false));
  await settle();
  assert.deepEqual(texts(chats, PA), ['Fix the test.', 'On it.', 'The test failed on a typo.', 'I fixed it.']);
  assert.deepEqual(store.rows([S1, S2], 'Ada').map((r) => [r.id, r.writing]), [[1, false], [2, false], [3, false], [4, false]]);
  assert.equal(asked.length, 2);
});

test('a room_state of the same room asks once for each window', async () => {
  const { chats, asked, replies } = make();
  chats.open(PA, ADA, 6);
  chats.open(PB, BO, 6);
  assert.equal(asked.length, 2);
  replies[0](history(S2, [msg(1, 'you', 'Hi Ada')], false));
  replies[1](history(S3, [msg(1, 'you', 'Hi Bo')], false));
  await settle();

  chats.receive(ROOM_STATE);
  assert.deepEqual(asked.slice(2), [{ type: 'chat_more', sessionId: S2, before: null }, { type: 'chat_more', sessionId: S3, before: null }]);
  chats.receive({ type: 'session', session: ss(S2, ADA, '2026-12-16T02:00:00.000Z') });
  chats.receive({ type: 'chat_message', sessionId: S3, message: msg(2, 'agent', 'Hello.') });
  assert.equal(asked.length, 4, 'nothing is asked twice for one room_state');
  replies[2](history(S2, [msg(1, 'you', 'Hi Ada')], false));
  replies[3](history(S3, [msg(1, 'you', 'Hi Bo'), msg(2, 'agent', 'Hello.')], false));
  await settle();
  assert.equal(asked.length, 4);
  assert.deepEqual(texts(chats, PB), ['Hi Bo', 'Hello.']);
});

test('messages that were whole are kept, with no doubles', async () => {
  const { chats, asked, replies } = make();
  chats.open(PA, ADA, 6);
  replies[0](history(S2, [msg(1, 'you', 'Fix the test.'), msg(2, 'agent', 'On it.')], false));
  await settle();
  chats.receive(ROOM_STATE);
  assert.equal(asked.length, 2);
  assert.deepEqual(texts(chats, PA), ['Fix the test.', 'On it.']);
  replies[1](history(S2, [msg(1, 'you', 'Fix the test.'), msg(2, 'agent', 'Something else.'), msg(3, 'agent', 'Done.')], false));
  await settle();
  assert.deepEqual(texts(chats, PA), ['Fix the test.', 'On it.', 'Done.']);
});
