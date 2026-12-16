// How an agent's state reads at a glance: a ring color, a motion and an icon for each of the six states, never
// color alone, and a soft chime when an agent comes to need you, finishes or is in trouble.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_STATES, CHIMES, CHIME_GAIN, PULSE_HZ, RING_TURN, STATE_LOOK, createStateWatch, labelOf, lookOf, ringAt } from '../src/agents/state-look.js';

test('there are six states, and each has a look', () => {
  assert.deepEqual(AGENT_STATES, ['idle', 'working', 'blocked', 'done', 'trouble', 'stopped']);
  assert.deepEqual(Object.keys(STATE_LOOK), AGENT_STATES);
  for (const state of AGENT_STATES) {
    const look = STATE_LOOK[state];
    assert.match(look.ring, /^#[0-9a-f]{6}$/, state);
    assert.ok(['steady', 'turning', 'pulse'].includes(look.motion), state);
    assert.equal(typeof look.icon, 'string');
    assert.equal(typeof look.words, 'string');
    assert.equal(typeof look.chime, 'boolean');
    assert.ok(Object.isFrozen(look), state);
  }
  assert.ok(Object.isFrozen(STATE_LOOK) && Object.isFrozen(AGENT_STATES));
});

test('the looks are the ones the plan sets', () => {
  assert.deepEqual(STATE_LOOK.idle, { ring: '#9aa0aa', motion: 'steady', icon: 'none', words: '', chime: false });
  assert.deepEqual(STATE_LOOK.working, { ring: '#8fb8ff', motion: 'turning', icon: 'dots', words: 'working', chime: false });
  assert.deepEqual(STATE_LOOK.blocked, { ring: '#f2a33a', motion: 'pulse', icon: 'hand', words: 'needs you', chime: true });
  assert.deepEqual(STATE_LOOK.done, { ring: '#5fd38d', motion: 'steady', icon: 'check', words: 'done', chime: true });
  assert.deepEqual(STATE_LOOK.trouble, { ring: '#e5484d', motion: 'steady', icon: 'exclamation', words: 'trouble', chime: true });
  assert.deepEqual(STATE_LOOK.stopped, { ring: '#6b6f78', motion: 'steady', icon: 'square', words: 'stopped', chime: false });
});

test('no two states differ by color alone', () => {
  for (const a of AGENT_STATES) {
    for (const b of AGENT_STATES) {
      if (a === b) continue;
      assert.ok(STATE_LOOK[a].motion !== STATE_LOOK[b].motion || STATE_LOOK[a].icon !== STATE_LOOK[b].icon, a + ' and ' + b);
    }
  }
  assert.equal(new Set(AGENT_STATES.map((state) => STATE_LOOK[state].ring)).size, 6);
});

test('a state the room does not know looks idle', () => {
  assert.equal(lookOf('blocked'), STATE_LOOK.blocked);
  for (const odd of ['dancing', undefined, null, 5, 'toString']) assert.equal(lookOf(odd), STATE_LOOK.idle);
});

test('a steady ring stands still, a turning ring turns, a pulsing ring swells', () => {
  const out = { turn: 9, scale: 9, glow: 9 };
  assert.equal(ringAt('steady', 12.3, out), out);
  assert.deepEqual(out, { turn: 0, scale: 1, glow: 1 });
  ringAt('turning', 1, out);
  assert.ok(Math.abs(out.turn - RING_TURN) < 1e-9);
  assert.deepEqual([out.scale, out.glow], [1, 1]);
  ringAt('turning', 100, out);
  assert.ok(out.turn >= 0 && out.turn < 2 * Math.PI);
  ringAt('pulse', 0.25 / PULSE_HZ, out); // the top of the swing
  assert.ok(Math.abs(out.scale - 1.12) < 1e-9 && Math.abs(out.glow - 1) < 1e-9);
  assert.equal(out.turn, 0);
  ringAt('pulse', 0.75 / PULSE_HZ, out); // the bottom
  assert.ok(Math.abs(out.scale - 1) < 1e-9 && Math.abs(out.glow - 0.7) < 1e-9);
  ringAt('wobble', 1, out);
  assert.deepEqual(out, { turn: 0, scale: 1, glow: 1 });
});

test('the chimes are short and soft, and each has a shape of its own', () => {
  assert.deepEqual(Object.keys(CHIMES), ['blocked', 'done', 'trouble']);
  assert.deepEqual(AGENT_STATES.filter((state) => STATE_LOOK[state].chime), ['blocked', 'done', 'trouble']);
  assert.ok(CHIME_GAIN > 0 && CHIME_GAIN <= 0.2);
  for (const notes of Object.values(CHIMES)) {
    assert.ok(notes.length >= 2 && notes.length <= 3);
    let end = 0;
    for (const note of notes) {
      assert.ok(note.hz >= 200 && note.hz <= 1200);
      assert.ok(note.at >= end - 1e-9, 'the notes do not overlap');
      assert.ok(note.seconds > 0);
      end = note.at + note.seconds;
    }
    assert.ok(end <= 0.6, 'a chime is over in 0.6 s');
  }
  const rises = (notes) => notes[notes.length - 1].hz > notes[0].hz;
  assert.deepEqual([rises(CHIMES.blocked), rises(CHIMES.done), rises(CHIMES.trouble)], [true, true, false]);
  assert.notEqual(CHIMES.blocked.length, CHIMES.done.length);
});

test('No prompts wears a red label, the other levels wear none', () => {
  assert.deepEqual(labelOf('none'), { text: 'No prompts', color: '#e5484d' });
  for (const level of ['ask', 'edits', undefined, 'NONE']) assert.equal(labelOf(level), null);
});

test('the watch chimes when an agent comes to need you, finishes or is in trouble, and only then', () => {
  const watch = createStateWatch();
  const id = 'ss_aaaaaaaaaa';
  assert.deepEqual(watch.see(id, 'blocked'), { state: 'blocked', changed: true, chime: null }); // first sight: a room that opens is quiet
  assert.deepEqual(watch.see(id, 'blocked'), { state: 'blocked', changed: false, chime: null });
  assert.deepEqual(watch.see(id, 'working'), { state: 'working', changed: true, chime: null });
  assert.deepEqual(watch.see(id, 'blocked'), { state: 'blocked', changed: true, chime: 'blocked' });
  assert.deepEqual(watch.see(id, 'working'), { state: 'working', changed: true, chime: null });
  assert.deepEqual(watch.see(id, 'done'), { state: 'done', changed: true, chime: 'done' });
  assert.deepEqual(watch.see(id, 'idle'), { state: 'idle', changed: true, chime: null });
  assert.deepEqual(watch.see(id, 'trouble'), { state: 'trouble', changed: true, chime: 'trouble' });
  assert.deepEqual(watch.see(id, 'stopped'), { state: 'stopped', changed: true, chime: null });
});

test('each agent is watched by itself, an unknown state counts as idle, and a forgotten agent is new again', () => {
  const watch = createStateWatch();
  watch.see('ss_aaaaaaaaaa', 'working');
  watch.see('ss_bbbbbbbbbb', 'working');
  assert.equal(watch.see('ss_aaaaaaaaaa', 'done').chime, 'done');
  assert.deepEqual(watch.see('ss_bbbbbbbbbb', 'dancing'), { state: 'idle', changed: true, chime: null });
  watch.forget('ss_aaaaaaaaaa');
  assert.deepEqual(watch.see('ss_aaaaaaaaaa', 'trouble'), { state: 'trouble', changed: true, chime: null });
  watch.clear();
  assert.deepEqual(watch.see('ss_bbbbbbbbbb', 'blocked'), { state: 'blocked', changed: true, chime: null });
});
