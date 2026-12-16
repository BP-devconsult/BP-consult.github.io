// The orb's feed: which session the orb shows, when every session of the open room chimes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOrbFeed } from '../src/agents/orb-feed.js';

const ROOM = 'rm_aaaaaaaaaa';
const A = 'ag_aaaaaaaaaa';
const B = 'ag_bbbbbbbbbb';
const ss = (id, agentId, state, createdAt = '2026-12-16T01:00:00.000Z', roomId = ROOM) => ({ id, agentId, roomId, state, createdAt });
const ag = (id, permission = 'ask') => ({ id, permission });
const roomState = (sessions, agents, id = ROOM) => ({ type: 'room_state', room: { id }, sessions, agents });

function make() {
  const shown = [];
  const chimed = [];
  const feed = createOrbFeed({ show: (...args) => shown.push(args), chime: (name) => chimed.push(name) });
  return { feed, shown, chimed };
}

test('opening a room is quiet, however many agents wait', () => {
  const { feed, shown, chimed } = make();
  feed.roomState(roomState([ss('ss_aaaaaaaaa1', A, 'blocked'), ss('ss_bbbbbbbbb1', B, 'done'), ss('ss_ccccccccc1', 'ag_cccccccccc', 'trouble')], [ag(A), ag(B), ag('ag_cccccccccc')]));
  assert.deepEqual(chimed, []);
  assert.deepEqual(shown, [[null, 'idle', 'ask']]);
});

test('every session of the open room chimes, also one the person is not with', () => {
  const { feed, chimed } = make();
  feed.roomState(roomState([ss('ss_aaaaaaaaa1', A, 'working'), ss('ss_bbbbbbbbb1', B, 'working')], [ag(A), ag(B)]));
  feed.pick(A);
  feed.session({ session: ss('ss_bbbbbbbbb1', B, 'done') });
  assert.deepEqual(chimed, ['done']);
  feed.session({ session: ss('ss_bbbbbbbbb1', B, 'blocked') });
  assert.deepEqual(chimed, ['done', 'blocked']);
  feed.session({ session: ss('ss_aaaaaaaaa1', A, 'trouble') });
  assert.deepEqual(chimed, ['done', 'blocked', 'trouble']);
  feed.session({ session: ss('ss_aaaaaaaaa1', A, 'idle') });
  feed.session({ session: ss('ss_bbbbbbbbb1', B, 'stopped') });
  feed.session({ session: ss('ss_bbbbbbbbb1', B, 'stopped') });
  assert.deepEqual(chimed, ['done', 'blocked', 'trouble']);
});

test("the orb shows the picked agent's newest session", () => {
  const { feed, shown, chimed } = make();
  feed.roomState(roomState([
    ss('ss_aaaaaaaaa1', A, 'idle', '2026-12-16T01:00:00.000Z'),
    ss('ss_aaaaaaaaa2', A, 'working', '2026-12-16T02:00:00.000Z'),
  ], [ag(A, 'none')]));
  feed.pick(A);
  assert.deepEqual(shown.at(-1), ['ss_aaaaaaaaa2', 'working', 'none']);
  feed.session({ session: ss('ss_aaaaaaaaa3', A, 'idle', '2026-12-16T03:00:00.000Z') });
  assert.deepEqual(shown.at(-1), ['ss_aaaaaaaaa3', 'idle', 'none']);
  assert.deepEqual(chimed, []);
  assert.equal(feed.current(), 'ss_aaaaaaaaa3');
});

test('a change of another agent moves no orb', () => {
  const { feed, shown } = make();
  feed.roomState(roomState([ss('ss_aaaaaaaaa1', A, 'working'), ss('ss_bbbbbbbbb1', B, 'working')], [ag(A), ag(B)]));
  feed.pick(A);
  const calls = shown.length;
  feed.session({ session: ss('ss_bbbbbbbbb1', B, 'idle') });
  feed.session({ session: ss('ss_bbbbbbbbb1', B, 'done') });
  assert.equal(shown.length, calls);
});

test("the label follows the agent's permission", () => {
  const { feed, shown } = make();
  feed.roomState(roomState([ss('ss_aaaaaaaaa1', A, 'blocked'), ss('ss_bbbbbbbbb1', B, 'idle')], [ag(A), ag(B)]));
  feed.pick(A);
  feed.agent({ agent: ag(A, 'none') });
  assert.deepEqual(shown.at(-1), ['ss_aaaaaaaaa1', 'blocked', 'none']);
  feed.agent({ agent: ag(A, 'ask') });
  assert.deepEqual(shown.at(-1), ['ss_aaaaaaaaa1', 'blocked', 'ask']);
  const calls = shown.length;
  feed.agent({ agent: ag(B, 'none') });
  assert.equal(shown.length, calls);
});

test('a session of another room, or before any room, is ignored', () => {
  const { feed, shown, chimed } = make();
  feed.session({ session: ss('ss_aaaaaaaaa1', A, 'done') });
  assert.deepEqual([shown.length, chimed.length], [0, 0]);
  feed.roomState(roomState([], [ag(A)]));
  feed.pick(A);
  const calls = shown.length;
  feed.session({ session: ss('ss_zzzzzzzzz1', A, 'working', '2026-12-16T01:00:00.000Z', 'rm_bbbbbbbbbb') });
  feed.session({ session: ss('ss_zzzzzzzzz1', A, 'done', '2026-12-16T01:00:00.000Z', 'rm_bbbbbbbbbb') });
  assert.deepEqual(chimed, []);
  assert.equal(shown.length, calls);
  assert.equal(feed.current(), null);
});

test('a removed agent leaves the orb, and its sessions are forgotten', () => {
  const { feed, shown, chimed } = make();
  feed.roomState(roomState([ss('ss_aaaaaaaaa1', A, 'working')], [ag(A)]));
  feed.pick(A);
  feed.agentRemoved({ agentId: A });
  assert.deepEqual(shown.at(-1), [null, 'idle', 'ask']);
  assert.equal(feed.current(), null);
  feed.session({ session: ss('ss_aaaaaaaaa1', A, 'done') });
  assert.deepEqual(chimed, []);
});

test('a new room state keeps the pick only when the agent is still there', () => {
  const { feed, chimed } = make();
  feed.roomState(roomState([ss('ss_aaaaaaaaa1', A, 'working')], [ag(A)]));
  feed.pick(A);
  feed.roomState(roomState([ss('ss_aaaaaaaaa1', A, 'working')], [ag(A)]));
  assert.equal(feed.current(), 'ss_aaaaaaaaa1');
  feed.roomState(roomState([ss('ss_bbbbbbbbb1', B, 'blocked', undefined, 'rm_bbbbbbbbbb')], [ag(B)], 'rm_bbbbbbbbbb'));
  assert.equal(feed.current(), null);
  assert.deepEqual(chimed, []);
});
