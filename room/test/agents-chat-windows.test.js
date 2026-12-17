// Tests for the rules of an agent's chat window: its layout, what it shows, what it sends and its older pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHAT_WORDS, INPUT_ROOM, chatLayout, createChatWindows, regionAt } from '../src/agents/chat-windows.js';
import { FRESH_CHAT, createChatStore } from '../src/agents/chat-store.js';
import { createRoster } from '../src/agents/roster.js';
import { createChatLog } from '../src/chat-log.js';
import { plainText } from '../src/plain-text.js';

const ROOM = 'rm_aaaaaaaaaa';
const ADA = 'ag_aaaaaaaaaa';
const BO = 'ag_bbbbbbbbbb';
const PA = 'pl_aaaaaaaaaa';
const PB = 'pl_bbbbbbbbbb';
const S1 = 'ss_aaaaaaaaa1';
const S2 = 'ss_aaaaaaaaa2';
const ss = (id, agentId, createdAt, roomId = ROOM, state = 'idle') => ({ id, agentId, roomId, state, createdAt });
const ag = (id, name, permission = 'ask') => ({ id, name, permission });
const msg = (id, role, text) => ({ id, role, text, at: '2026-12-16T02:00:00.000Z' });
const settle = () => new Promise((resolve) => setImmediate(resolve));

function makeEmpty() {
  const store = createChatStore();
  const roster = createRoster();
  const calls = { sent: [], asked: [], notices: [], picked: [], drawn: [], titles: [] };
  const env = { sent: true, replies: [] };
  const chats = createChatWindows({
    store,
    roster,
    send: (m) => { calls.sent.push(m); return env.sent; },
    ask: (m) => new Promise((resolve) => { calls.asked.push(m); env.replies.push(resolve); }),
    makeLog: () => createChatLog({ max: 200 }),
    notice: (title, body) => calls.notices.push([title, body]),
    picked: (agentId) => calls.picked.push(agentId),
    drawInput: (id) => calls.drawn.push(id),
    title: (id, name) => calls.titles.push([id, name]),
  });
  return { chats, store, roster, calls, env };
}
const ROOM_STATE = {
  type: 'room_state',
  room: { id: ROOM },
  sessions: [ss(S1, ADA, '2026-12-16T01:00:00.000Z'), ss(S2, ADA, '2026-12-16T02:00:00.000Z')],
  agents: [ag(ADA, 'Ada'), ag(BO, 'Bo')],
};
function make() {
  const parts = makeEmpty();
  parts.chats.receive(ROOM_STATE);
  return parts;
}
const history = (sessionId, messages, more) => ({ ok: true, message: { type: 'chat_history', rid: 'r1', sessionId, messages, more } });

test('the layout of a window 0.6 m wide and 0.4 m high, and a bigger one gets more pixels, not bigger letters', () => {
  const want = {
    w: 1024, h: 683, pad: 24, fontPx: 30, rowPx: 46, authorW: 888, textX: 24, textW: 888,
    tools: { x: 24, y: 20, w: 976, h: 60 }, logTop: 96, logBottom: 563, rows: 10,
    regions: [
      { name: 'input', x: 24, y: 579, w: 976, h: 80 },
      { name: 'scroll:up', x: 928, y: 96, w: 72, h: 56 },
      { name: 'scroll:down', x: 928, y: 160, w: 72, h: 56 },
    ],
  };
  assert.deepEqual(chatLayout([0.6, 0.4]), want);
  const big = chatLayout([1.2, 0.8]);
  assert.equal(big.w, 2048);
  assert.equal(big.fontPx, 30);
  assert.equal(big.rowPx, 46);
  assert.ok(big.rows > want.rows * 1.9, 'twice the size shows about twice the lines');
  assert.ok(big.textW > want.textW * 1.9, 'and longer lines');
  assert.equal(chatLayout([0.6, 0.4], 1.5).fontPx, 45);
  assert.equal(chatLayout([2.4, 0.3]).rows >= 1, true);
});

test('a point on the message line is the input, the rest is the log', () => {
  const layout = chatLayout([0.6, 0.4]);
  assert.equal(regionAt(layout, 0.5, 0.05), 'input');
  assert.equal(regionAt(layout, 0.5, 0.5), 'log');
  assert.equal(regionAt(layout, 0.01, 0.05), 'log');
});

test('a window that opens shows its agent and asks for its newest page', async () => {
  const { chats, calls, env } = make();
  chats.open(PA, ADA, 6);
  assert.deepEqual(calls.titles, [[PA, 'Ada']]);
  assert.deepEqual(calls.asked, [{ type: 'chat_more', sessionId: S2, before: null }]);
  env.replies[0](history(S2, [msg(1, 'you', 'Hi'), msg(2, 'agent', 'Hello.')], false));
  await settle();
  assert.deepEqual(chats.log(PA).entries, [{ n: 1, author: 'You', text: 'Hi' }, { n: 2, author: 'Ada', text: 'Hello.' }]);
  chats.open(PA, ADA, 6);
  assert.equal(calls.asked.length, 1);
});

test('text as it is written shows in the window of its agent only', () => {
  const { chats } = make();
  chats.open(PA, ADA, 6);
  chats.open(PB, BO, 6);
  chats.receive({ type: 'chat_delta', sessionId: S2, messageId: 3, text: 'Wor' });
  assert.equal(chats.log(PA).entries.at(-1).text, 'Wor');
  chats.receive({ type: 'chat_message', sessionId: S2, message: msg(3, 'agent', 'Working on it.') });
  assert.equal(chats.log(PA).entries.at(-1).text, 'Working on it.');
  assert.deepEqual(chats.log(PB).entries, []);
  assert.equal(chats.receive({ type: 'pong', t: 1 }), false);
});

test('the texts are folded as the panel folds them', () => {
  const { chats } = make();
  chats.open(PA, ADA, 6);
  const text = 'It’s done — see “a.txt”.';
  chats.receive({ type: 'chat_message', sessionId: S2, message: msg(1, 'agent', text) });
  assert.equal(chats.log(PA).entries.at(-1).text, plainText(text));
  assert.equal(plainText(text), 'It\'s done - see "a.txt".');
});

test('scrolling to the top asks for the older page, once', async () => {
  const { chats, calls, env } = make();
  chats.open(PA, ADA, 6);
  env.replies[0](history(S2, [], true));
  await settle();
  calls.asked.length = 0;
  for (let id = 1; id <= 20; id++) chats.receive({ type: 'chat_message', sessionId: S2, message: msg(id, id % 2 ? 'you' : 'agent', 'm' + id) });
  chats.scroll(PA, -30);
  assert.deepEqual(calls.asked, [{ type: 'chat_more', sessionId: S2, before: 1 }]);
  chats.scroll(PA, -1);
  assert.deepEqual(calls.asked[1], { type: 'chat_more', sessionId: S1, before: null });
  chats.scroll(PA, -1);
  assert.equal(calls.asked.length, 2);
  env.replies[env.replies.length - 2]({ ok: false, reason: 'The bridge did not answer.' });
  await settle();
  chats.scroll(PA, -1);
  assert.deepEqual(calls.asked[2], { type: 'chat_more', sessionId: S2, before: 1 });
  assert.equal(chats.scroll('pl_nothere000', -1), 0);
});

test('picking a window tells the bridge and the orb', () => {
  const { chats, calls } = make();
  chats.open(PA, ADA, 6);
  assert.equal(chats.pick(PA), true);
  assert.deepEqual(calls.sent, [{ type: 'focus', placementId: PA }]);
  assert.deepEqual(calls.picked, [ADA]);
  assert.equal(chats.pick('pl_nothere000'), false);
  assert.equal(calls.sent.length, 1);
});

test("what is typed goes to the newest session of the window's agent", () => {
  const { chats, calls } = make();
  chats.open(PA, ADA, 6);
  const before = chats.log(PA).entries.length;
  assert.equal(chats.select(PA), true);
  assert.equal(chats.typed('Fix the test.'), true);
  assert.deepEqual(calls.sent, [{ type: 'chat', sessionId: S2, text: 'Fix the test.' }]);
  assert.deepEqual(calls.picked, [ADA]);
  assert.equal(chats.log(PA).entries.length, before);
  assert.equal(chats.typed('   '), false);
  assert.equal(calls.sent.length, 1);
  chats.select(null);
  assert.equal(chats.typed('x'), false);
  assert.equal(calls.sent.length, 1);
});

test('a message that cannot be sent is shown, so the typing is not lost', () => {
  const { chats, calls, env } = make();
  chats.open(PA, ADA, 6);
  chats.select(PA);
  env.sent = false;
  assert.equal(chats.typed('Fix it.'), false);
  assert.deepEqual(calls.notices, [['Not sent', 'You typed: Fix it.\n\nThe bridge is not connected, so it was not sent. To connect, pair on the page outside VR.']]);
});

test('an agent with no session here cannot be typed to', () => {
  const { chats, calls } = make();
  chats.receive({ type: 'agent', agent: ag('ag_cccccccccc', 'Cy') });
  chats.open(PB, 'ag_cccccccccc', 6);
  chats.select(PB);
  assert.equal(chats.typed('Hi'), false);
  assert.deepEqual(calls.notices, [['Not sent', 'This agent has no chat in this room yet. Wait a moment, then try again.']]);
  assert.deepEqual(calls.sent, []);
});

test('the message line shows the typing with a caret, and the invitation otherwise', () => {
  const { chats, calls } = make();
  chats.open(PA, ADA, 6);
  assert.equal(chats.inputLine(PA), 'Pull the trigger here to type.');
  assert.equal(CHAT_WORDS.invite, 'Pull the trigger here to type.');
  chats.select(PA);
  chats.typing('Hello', true);
  assert.equal(chats.inputLine(PA), 'Hello|');
  assert.deepEqual(calls.drawn, [PA]);
  chats.typing('Hello', true);
  assert.deepEqual(calls.drawn, [PA]);
  chats.typing('a'.repeat(50), true);
  assert.equal(chats.inputLine(PA), '...' + 'a'.repeat(INPUT_ROOM - 3) + '|');
  chats.typing('', false);
  assert.equal(chats.inputLine(PA), 'Pull the trigger here to type.');
});

test('a fresh start shows the fresh-chat row, and a rename the new title', () => {
  const { chats, calls } = make();
  chats.open(PA, ADA, 6);
  chats.receive({ type: 'chat_message', sessionId: S2, message: msg(1, 'you', 'Hi') });
  chats.receive({ type: 'session', session: ss('ss_aaaaaaaaa3', ADA, '2026-12-16T03:00:00.000Z') });
  chats.receive({ type: 'chat_message', sessionId: 'ss_aaaaaaaaa3', message: msg(1, 'agent', 'Fresh hello.') });
  assert.deepEqual(chats.log(PA).entries.slice(-2).map((e) => e.text), [FRESH_CHAT, 'Fresh hello.']);
  chats.receive({ type: 'agent', agent: ag(ADA, 'Ada Two') });
  assert.deepEqual(calls.titles.at(-1), [PA, 'Ada Two']);
});

test('another room clears what the windows held', () => {
  const { chats, store } = make();
  chats.open(PA, ADA, 6);
  chats.receive({ type: 'chat_message', sessionId: S2, message: msg(1, 'you', 'Hi') });
  assert.equal(chats.log(PA).entries.length, 1);
  chats.receive({ type: 'room_state', room: { id: 'rm_bbbbbbbbbb' }, sessions: [], agents: [ag(ADA, 'Ada')] });
  assert.deepEqual(chats.log(PA).entries, []);
  assert.deepEqual(store.rows([S2], 'Ada'), []);
});

test('a window opened before the roster knows the room asks for its newest page when the roster learns it', async () => {
  const { chats, calls, env } = makeEmpty();
  chats.open(PA, ADA, 6);
  assert.deepEqual(calls.asked, []);
  chats.receive(ROOM_STATE);
  assert.deepEqual(calls.asked, [{ type: 'chat_more', sessionId: S2, before: null }]);
  env.replies[0](history(S2, [msg(1, 'you', 'hello'), msg(2, 'agent', 'hi')], false));
  await settle();
  assert.deepEqual(chats.log(PA).entries.map((e) => e.text), ['hello', 'hi']);
  chats.receive({ type: 'session', session: ss(S2, ADA, '2026-12-16T02:00:00.000Z', ROOM, 'working') });
  assert.equal(calls.asked.length, 1);
});

test('a session that comes after the window makes the window ask, once', () => {
  const { chats, calls } = makeEmpty();
  chats.receive({ type: 'room_state', room: { id: ROOM }, sessions: [], agents: [ag(ADA, 'Ada')] });
  chats.open(PA, ADA, 6);
  assert.deepEqual(calls.asked, []);
  chats.receive({ type: 'session', session: ss(S1, ADA, '2026-12-16T01:00:00.000Z') });
  assert.deepEqual(calls.asked, [{ type: 'chat_more', sessionId: S1, before: null }]);
  chats.receive({ type: 'session', session: ss(S1, ADA, '2026-12-16T01:00:00.000Z') });
  assert.equal(calls.asked.length, 1);
});

test('a new room makes an open window ask again, and a page of the room before is not kept', async () => {
  const { chats, store, calls, env } = make();
  chats.open(PA, ADA, 6);
  assert.equal(calls.asked.length, 1);
  assert.equal(calls.asked[0].sessionId, S2);
  chats.receive({
    type: 'room_state',
    room: { id: 'rm_bbbbbbbbbb' },
    sessions: [ss('ss_bbbbbbbbb1', ADA, '2026-12-16T03:00:00.000Z', 'rm_bbbbbbbbbb')],
    agents: [ag(ADA, 'Ada')],
  });
  assert.equal(calls.asked.length, 2);
  assert.deepEqual(calls.asked[1], { type: 'chat_more', sessionId: 'ss_bbbbbbbbb1', before: null });
  env.replies[0](history(S2, [msg(1, 'you', 'old room')], false));
  await settle();
  assert.deepEqual(store.rows([S2], 'Ada'), []);
  assert.deepEqual(chats.log(PA).entries, []);
  env.replies[1](history('ss_bbbbbbbbb1', [msg(1, 'you', 'new room')], false));
  await settle();
  assert.deepEqual(chats.log(PA).entries.map((e) => e.text), ['new room']);
});
