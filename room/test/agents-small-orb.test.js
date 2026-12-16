// Tests for the small orb of a chat window: where it hangs and which state it shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SMALL_ICON_M, SMALL_ORB_M, smallOrbPlace, smallOrbState } from '../src/agents/small-orb.js';
import { BAR_HEIGHT_M } from '../src/windows/frame.js';
import { createRoster } from '../src/agents/roster.js';
import { AGENT_STATES, STATE_LOOK } from '../src/agents/state-look.js';
import { agentLook } from '../src/orb-look.js';

const ROOM = 'rm_aaaaaaaaaa';
const ADA = 'ag_aaaaaaaaaa';
const BO = 'ag_bbbbbbbbbb';
const ss = (id, agentId, createdAt, roomId = ROOM, state = 'idle') => ({ id, agentId, roomId, state, createdAt });
const ag = (id, name, permission = 'ask') => ({ id, name, permission });
const SECOND = (state) => ss('ss_aaaaaaaaa2', ADA, '2026-12-16T02:00:00.000Z', ROOM, state);

function make() {
  const roster = createRoster();
  roster.roomState({
    type: 'room_state', room: { id: ROOM }, agents: [ag(ADA, 'Ada'), ag(BO, 'Bo')],
    sessions: [ss('ss_aaaaaaaaa1', ADA, '2026-12-16T01:00:00.000Z', ROOM, 'stopped'), SECOND('working')],
  });
  return roster;
}

const near = (got, want) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-9, `${got} vs ${want}`));

test('the small orb hangs at the left end of the title bar', () => {
  near(smallOrbPlace([0.6, 0.4]), [-0.33, 0.24, 0.002]);
  near(smallOrbPlace([1.2, 0.8]), [-0.63, 0.44, 0.002]);
  near(smallOrbPlace([0.3, 0.2]), [-0.18, 0.14, 0.002]);
  const out = [0, 0, 0];
  assert.equal(smallOrbPlace([0.6, 0.4], out), out);
});

test("the ring fits the bar's height", () => {
  assert.ok(SMALL_ORB_M <= BAR_HEIGHT_M);
  assert.ok(SMALL_ICON_M < SMALL_ORB_M);
});

test('it shows the newest session of its agent', () => {
  const roster = make();
  assert.equal(smallOrbState(roster, ADA), 'working');
  roster.session({ session: SECOND('blocked') });
  assert.equal(smallOrbState(roster, ADA), 'blocked');
});

test('an agent with no session here looks idle', () => {
  const roster = make();
  assert.equal(smallOrbState(roster, BO), 'idle');
  assert.equal(smallOrbState(roster, 'ag_cccccccccc'), 'idle');
});

test('each of the six states keeps its own look', () => {
  const roster = make();
  const out = {};
  for (const state of AGENT_STATES) {
    roster.session({ session: SECOND(state) });
    const look = agentLook(smallOrbState(roster, ADA), 'ask', 0.3, out);
    assert.equal(look.ring, STATE_LOOK[state].ring);
    assert.equal(look.icon, STATE_LOOK[state].icon);
  }
});
