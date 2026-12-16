// How the orb looks for an agent's state: ring, motion, icon, words and the red label, apart from the talk look.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentLook, orbLook } from '../src/orb-look.js';
import { AGENT_STATES, PULSE_HZ, RING_TURN, STATE_LOOK } from '../src/agents/state-look.js';

const fresh = () => ({});

test('each state gives its ring, motion and icon, and the talk look stays apart', () => {
  const before = orbLook('listening', 0, 0, {});
  const out = fresh();
  for (const state of AGENT_STATES) {
    const got = agentLook(state, 'ask', 0.3, out);
    assert.equal(got, out);
    assert.equal(got.ring, STATE_LOOK[state].ring, state);
    assert.equal(got.icon, STATE_LOOK[state].icon, state);
    assert.equal(got.words, STATE_LOOK[state].words, state);
  }
  assert.ok(Math.abs(agentLook('working', 'ask', 1, out).turn - RING_TURN) < 1e-9);
  assert.ok(Math.abs(agentLook('blocked', 'ask', 0.25 / PULSE_HZ, out).scale - 1.12) < 1e-9);
  assert.deepEqual(orbLook('listening', 0, 0, {}), before);
});

test('No prompts wears the red label', () => {
  const out = fresh();
  agentLook('idle', 'none', 0, out);
  assert.equal(out.label, 'No prompts');
  assert.equal(out.labelColor, '#e5484d');
  for (const level of ['ask', 'edits']) {
    agentLook('idle', level, 0, out);
    assert.equal(out.label, '');
    assert.equal(out.labelColor, '');
  }
});

test('a state the orb does not know looks idle', () => {
  const out = agentLook('dancing', undefined, 0, fresh());
  assert.equal(out.ring, STATE_LOOK.idle.ring);
  assert.equal(out.icon, 'none');
});

test('agentLook makes nothing new', () => {
  const out = fresh();
  agentLook('idle', 'ask', 0, out);
  const keys = Object.keys(out);
  assert.equal(keys.length, 8);
  for (let i = 0; i < 1000; i++) {
    assert.equal(agentLook(AGENT_STATES[i % 6], 'ask', i / 10, out), out);
  }
  assert.deepEqual(Object.keys(out), keys);
});
