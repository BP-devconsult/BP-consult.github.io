// Tests for the chat windows' wiring rules: which windows a change draws again, the title of an agent that waits on a card, and an
// inbox in which a chime that throws keeps nothing from the roster.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TILE_WAITING, cardMarks, createInbox, rosterMarks, tileNote, waitingAgents, waitingChanged, windowTitle } from '../src/agents/window-marks.js';
import { TILE_CHARS } from '../src/windows/dock.js';
import { createChimer } from '../src/agents/chime.js';
import { createCards } from '../src/agents/cards.js';
import { createChatStore } from '../src/agents/chat-store.js';
import { createChatWindows } from '../src/agents/chat-windows.js';
import { createOrbFeed } from '../src/agents/orb-feed.js';
import { createRoster } from '../src/agents/roster.js';
import { createChatLog } from '../src/chat-log.js';

const ROOM = 'rm_aaaaaaaaaa';
const ADA = 'ag_aaaaaaaaaa';
const BO = 'ag_bbbbbbbbbb';
const S1 = 'ss_aaaaaaaaa1';
const S2 = 'ss_aaaaaaaaa2';
const SB = 'ss_bbbbbbbbb1';
const ss = (id, agentId, createdAt, state = 'working') => ({ id, agentId, roomId: ROOM, state, createdAt });

test('only the windows of the agent that changed are marked', () => {
  assert.equal(rosterMarks('session', ADA, ADA), true);
  assert.equal(rosterMarks('session', ADA, BO), false);
  assert.equal(rosterMarks('agent', BO, ADA), false);
  assert.equal(rosterMarks('removed', BO, BO), true);
  assert.equal(rosterMarks('room', null, ADA), true);
  assert.equal(rosterMarks('room', null, BO), true);
  // Cards: only a window whose shown card, its sent mark or its "more" changed.
  const card = (requestId, sent = false) => ({ requestId, sessionId: S1, sent });
  assert.equal(cardMarks(null, null), false);
  assert.equal(cardMarks(null, { card: card('rq_a'), more: false }), true);
  assert.equal(cardMarks({ requestId: 'rq_a', sent: false, more: false }, null), true);
  assert.equal(cardMarks({ requestId: 'rq_a', sent: false, more: false }, { card: card('rq_a'), more: false }), false);
  assert.equal(cardMarks({ requestId: 'rq_a', sent: false, more: false }, { card: card('rq_a'), more: true }), true);
  assert.equal(cardMarks({ requestId: 'rq_a', sent: false, more: false }, { card: card('rq_b'), more: false }), true);
  assert.equal(cardMarks({ requestId: 'rq_a', sent: false, more: false }, { card: card('rq_a', true), more: false }), true);
});

test('a waiting card puts needs you into the title, and its end takes it out', () => {
  const agentOf = (sessionId) => ({ [S1]: ADA, [S2]: ADA, [SB]: BO })[sessionId] ?? null;
  assert.equal(windowTitle('Ada', false), 'Ada');
  assert.equal(windowTitle('Ada', true), 'Ada needs you');
  const none = waitingAgents([], agentOf);
  const one = waitingAgents([{ sessionId: S2, sent: false }], agentOf);
  assert.deepEqual([...one], [ADA]);
  assert.deepEqual(waitingChanged(none, one), [ADA]);
  assert.deepEqual(waitingChanged(one, one), []);
  // A card whose answer was sent, or one of an unknown session, makes no agent wait.
  assert.deepEqual([...waitingAgents([{ sessionId: S2, sent: true }, { sessionId: 'ss_nothere000', sent: false }], agentOf)], []);
  const both = waitingAgents([{ sessionId: S1, sent: false }, { sessionId: SB, sent: false }], agentOf);
  assert.deepEqual(waitingChanged(one, both), [BO]);
  assert.deepEqual(waitingChanged(both, none).sort(), [ADA, BO].sort());
});

test('a chime that throws does not keep the session from the roster', () => {
  const store = createChatStore();
  const roster = createRoster();
  const chats = createChatWindows({
    store, roster, send: () => true, ask: () => new Promise(() => {}), makeLog: () => createChatLog(), notice: () => {}, picked: () => {},
    drawInput: () => {}, title: () => {},
  });
  const cards = createCards({ send: () => true, agentName: () => 'Ada' });
  const feed = createOrbFeed({ show: () => {}, chime: () => { throw new Error('the audio context failed'); } });
  const steps = [];
  const receive = createInbox({ chats, cards, feed, roomState: () => steps.push('room') });
  receive({
    type: 'room_state', room: { id: ROOM }, requests: [],
    agents: [{ id: ADA, name: 'Ada', permission: 'ask' }], sessions: [ss(S1, ADA, '2026-12-16T01:00:00.000Z')],
  });
  assert.deepEqual(steps, ['room']);
  // Start fresh: a new session, which then comes to done (a chime) while the person is with no chat.
  receive({ type: 'session', session: ss(S2, ADA, '2026-12-16T02:00:00.000Z', 'working') });
  assert.equal(roster.newestOf(ADA), S2, 'typing goes to the new session');
  assert.throws(() => receive({ type: 'session', session: ss(S2, ADA, '2026-12-16T02:00:00.000Z', 'done') }), /audio context failed/);
  assert.equal(roster.sessionRecord(S2).state, 'done', 'the roster has the session the chime was for');
});

test('a chime whose audio context cannot be had does not count as played, so the next one tries again', () => {
  let fail = true;
  let made = 0;
  const context = () => {
    if (fail) throw new Error('no audio');
    made++;
    return { currentTime: 0, createOscillator: () => ({ frequency: {}, connect() {}, start() {}, stop() {} }), createGain: () => ({ gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }) };
  };
  const chimer = createChimer({ context, output: () => ({}), talking: () => false, now: () => 5, chimes: { done: [{ hz: 440, at: 0, seconds: 0.2 }] }, gain: 0.1 });
  assert.throws(() => chimer.chime('done'), /no audio/);
  fail = false;
  assert.equal(chimer.chime('done'), 'played');
  assert.equal(made, 1);
});

test('the tile of a waiting agent reads Needs you, which fits a tile whole', () => {
  assert.equal(TILE_WAITING, 'Needs you');
  assert.equal(tileNote(true), 'Needs you');
  assert.equal(tileNote(false), null);
  assert.ok(TILE_WAITING.length <= TILE_CHARS, TILE_WAITING.length + ' > ' + TILE_CHARS);
});

test('a reader that throws keeps no message from the readers after it', () => {
  const seen = [];
  const chats = { receive: () => { throw new Error('the chat windows failed'); } };
  const cards = { request: (r) => seen.push(['card', r.requestId]), closed: () => seen.push(['closed']) };
  const feed = {
    roomState: () => seen.push(['feed', 'room_state']), session: (m) => seen.push(['feed', m.session.id]),
    agent: () => seen.push(['feed', 'agent']), agentRemoved: () => seen.push(['feed', 'agent_removed']),
  };
  const receive = createInbox({ chats, cards, feed, roomState: () => seen.push(['room']) });
  assert.throws(() => receive({ type: 'request', request: { requestId: 'rq_aaaaaaaaaa', sessionId: S1 } }), /chat windows failed/);
  assert.deepEqual(seen, [['card', 'rq_aaaaaaaaaa']], 'the card still came');
  seen.length = 0;
  assert.throws(() => receive({ type: 'session', session: ss(S1, ADA, '2026-12-16T01:00:00.000Z') }), /chat windows failed/);
  assert.deepEqual(seen, [['feed', S1]], 'the feed was still told');
  // The cards throw as well: the feed is still told, and the first error is the one thrown again.
  seen.length = 0;
  const cardsThrow = { request: () => { throw new Error('the cards failed'); }, closed: () => {} };
  const receive2 = createInbox({ chats: { receive: () => true }, cards: cardsThrow, feed, roomState: () => seen.push(['room']) });
  assert.throws(() => receive2({ type: 'request', request: { requestId: 'rq_bbbbbbbbbb', sessionId: S1 } }), /the cards failed/);
  const receive3 = createInbox({ chats, cards: cardsThrow, feed, roomState: () => seen.push(['room']) });
  assert.throws(() => receive3({ type: 'request', request: { requestId: 'rq_cccccccccc', sessionId: S1 } }), /chat windows failed/);
  // room_state: the room's own steps and the feed still run after a chat reader that throws.
  seen.length = 0;
  assert.throws(() => receive({ type: 'room_state', room: { id: ROOM }, requests: [], agents: [], sessions: [] }), /chat windows failed/);
  assert.deepEqual(seen, [['room'], ['feed', 'room_state']]);
});
