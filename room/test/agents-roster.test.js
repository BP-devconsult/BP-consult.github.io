// Tests for the roster: the open room's agents and sessions as the bridge tells them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoster } from '../src/agents/roster.js';

const ROOM = 'rm_aaaaaaaaaa';
const OTHER = 'rm_bbbbbbbbbb';
const ADA = 'ag_aaaaaaaaaa';
const BO = 'ag_bbbbbbbbbb';
const ss = (id, agentId, createdAt, roomId = ROOM, state = 'idle') => ({ id, agentId, roomId, state, createdAt });
const ag = (id, name, permission = 'ask') => ({ id, name, permission });

const FIRST = ss('ss_aaaaaaaaa1', ADA, '2026-12-16T01:00:00.000Z');
const SECOND = ss('ss_aaaaaaaaa2', ADA, '2026-12-16T02:00:00.000Z');
const BOS = ss('ss_bbbbbbbbb1', BO, '2026-12-16T01:30:00.000Z');
const ELSEWHERE = ss('ss_cccccccccc', ADA, '2026-12-16T01:00:00.000Z', OTHER);
const state = (sessions, id = ROOM) => ({ type: 'room_state', room: { id }, sessions, agents: [ag(ADA, 'Ada'), ag(BO, 'Bo')] });

function make() {
  const roster = createRoster();
  const told = [];
  const off = roster.onChange((kind, agentId) => told.push([kind, agentId]));
  return { roster, told, off };
}

test('a room state names the room, its sessions and its agents', () => {
  const { roster, told } = make();
  roster.roomState(state([SECOND, FIRST, BOS, ELSEWHERE]));
  assert.equal(roster.roomId, ROOM);
  assert.deepEqual(roster.sessionsOf(ADA), ['ss_aaaaaaaaa1', 'ss_aaaaaaaaa2']);
  assert.equal(roster.newestOf(ADA), 'ss_aaaaaaaaa2');
  assert.equal(roster.agentOf('ss_bbbbbbbbb1'), BO);
  assert.equal(roster.agentOf('ss_cccccccccc'), null);
  assert.equal(roster.agentRecord(BO).name, 'Bo');
  assert.deepEqual(told, [['room', null]]);
});

test('a session of another room, or before any room, is not kept', () => {
  const { roster, told } = make();
  assert.equal(roster.session({ session: FIRST }), false);
  roster.roomState(state([]));
  told.length = 0;
  assert.equal(roster.session({ session: ELSEWHERE }), false);
  assert.deepEqual(told, []);
});

test('a new session of an agent comes last, a newer copy replaces the older', () => {
  const { roster, told } = make();
  roster.roomState(state([FIRST, SECOND]));
  told.length = 0;
  assert.equal(roster.session({ session: ss('ss_aaaaaaaaa3', ADA, '2026-12-16T03:00:00.000Z') }), true);
  assert.equal(roster.newestOf(ADA), 'ss_aaaaaaaaa3');
  assert.deepEqual(told, [['session', ADA]]);
  roster.session({ session: { ...FIRST, state: 'working' } });
  assert.deepEqual(roster.sessionsOf(ADA), ['ss_aaaaaaaaa1', 'ss_aaaaaaaaa2', 'ss_aaaaaaaaa3']);
});

test('an agent can change and go', () => {
  const { roster, told } = make();
  roster.roomState(state([FIRST, SECOND]));
  told.length = 0;
  roster.agent({ agent: ag(ADA, 'Ada Two') });
  assert.equal(roster.agentRecord(ADA).name, 'Ada Two');
  assert.deepEqual(told, [['agent', ADA]]);
  roster.agentRemoved({ agentId: ADA });
  assert.equal(roster.agentRecord(ADA), null);
  assert.deepEqual(roster.sessionsOf(ADA), []);
  assert.deepEqual(told.at(-1), ['removed', ADA]);
});

test('a new room state forgets the room before', () => {
  const { roster, told, off } = make();
  roster.roomState(state([FIRST, SECOND]));
  roster.roomState(state([], OTHER));
  assert.deepEqual(roster.sessionsOf(ADA), []);
  assert.equal(roster.roomId, OTHER);
  off();
  told.length = 0;
  roster.roomState(state([]));
  assert.deepEqual(told, []);
});

test('a session record can be read back', () => {
  const { roster } = make();
  roster.roomState(state([FIRST, SECOND]));
  assert.equal(roster.sessionRecord('ss_aaaaaaaaa2').state, 'idle');
  roster.session({ session: ss('ss_aaaaaaaaa2', ADA, '2026-12-16T02:00:00.000Z', ROOM, 'trouble') });
  assert.equal(roster.sessionRecord('ss_aaaaaaaaa2').state, 'trouble');
  assert.equal(roster.sessionRecord('ss_zzzzzzzzzz'), null);
  assert.equal(roster.sessionRecord(null), null);
  assert.equal(roster.sessionRecord(undefined), null);
});
