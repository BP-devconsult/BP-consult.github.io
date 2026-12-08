// How the orb looks in each of its states.
import test from 'node:test';
import assert from 'node:assert/strict';
import { orbLook } from '../src/orb-look.js';

const look = (state, level, time) => orbLook(state, level, time, {});
const near = (a, b) => Math.abs(a - b) < 1e-9;
const times = Array.from({ length: 200 }, (_, i) => i * 0.05); // ten seconds, twenty looks a second

test('a quiet idle orb breathes close to its own size, and its glow with it', () => {
  for (const time of times) {
    const now = look('idle', 0, time);
    assert.ok(now.size >= 0.97 && now.size <= 1.03, `size ${now.size} at ${time}`);
    assert.equal(now.glow, now.size);
  }
  assert.ok(look('idle', 0, Math.PI / 4).size > 1.029, 'it does breathe');
});

test('the level makes the orb grow: 1.8 times at level 1', () => {
  assert.ok(near(look('idle', 1, 0).size, 1.8));
  assert.ok(near(look('idle', 0.5, 0).size, 1.4));
  assert.ok(near(look('speaking', 1, 0).size, 1.8));
});

test('a level outside 0 to 1, or one that is no number, is held in', () => {
  assert.ok(near(look('idle', 2, 0).size, 1.8));
  assert.ok(near(look('idle', -1, 0).size, 1));
  assert.ok(near(look('idle', 'loud', 0).size, 1));
  assert.ok(near(look('idle', NaN, 0).size, 1));
  assert.ok(near(look('idle', undefined, 0).size, 1));
});

test('while it listens the orb swells a little, even in silence', () => {
  assert.ok(near(look('listening', 0, 0).size - look('idle', 0, 0).size, 0.08));
  assert.ok(near(look('listening', 1, 0).size, 1.88), 'and follows the voice from there');
});

test('speaking and thinking keep the idle size', () => {
  for (const state of ['speaking', 'thinking']) assert.equal(look(state, 0.3, 1.7).size, look('idle', 0.3, 1.7).size, state);
});

test('thinking turns the ball four times as fast', () => {
  const idle = look('idle', 0, 0).turn;
  assert.ok(near(idle, 0.3));
  assert.ok(near(look('thinking', 0, 0).turn, idle * 4));
  for (const state of ['listening', 'speaking']) assert.equal(look(state, 0, 0).turn, idle, state);
});

test('thinking lets the glow breathe, and no other state does', () => {
  const ratios = times.map((time) => { const now = look('thinking', 0, time); return now.glow / now.size; });
  assert.ok(Math.max(...ratios) > 1.1 && Math.max(...ratios) <= 1.12 + 1e-9, String(Math.max(...ratios)));
  assert.ok(Math.min(...ratios) < 0.9 && Math.min(...ratios) >= 0.88 - 1e-9, String(Math.min(...ratios)));
  for (const state of ['idle', 'listening', 'speaking']) {
    for (const time of times) { const now = look(state, 0.4, time); assert.equal(now.glow, now.size, state); }
  }
});

test('a state it does not know looks idle', () => {
  assert.deepEqual(look('dancing', 0.2, 3), look('idle', 0.2, 3));
  assert.deepEqual(look(undefined, 0.2, 3), look('idle', 0.2, 3));
});

test('nothing new is made: the look is written into the object that was handed in', () => {
  const mine = { size: 0, glow: 0, turn: 0 };
  assert.equal(orbLook('thinking', 0.5, 2, mine), mine);
  assert.ok(mine.size > 1 && mine.glow > 0 && mine.turn > 0);
});
