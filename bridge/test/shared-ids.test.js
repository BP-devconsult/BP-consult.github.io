// Tests of the shared ids, times and shapes (shared/ids.js and shared/shape.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { PREFIX, isId, isPos, isRot, isSize, isTime, newId, nowTime } from '../../shared/ids.js';
import { check, either, fields, listOf, nullable, oneOf, optional } from '../../shared/shape.js';

test('a new id is its prefix and ten lowercase letters or digits', () => {
  for (const kind of Object.keys(PREFIX)) assert.match(newId(kind), new RegExp('^' + PREFIX[kind] + '[a-z0-9]{10}$'));
  const seen = new Set();
  for (let i = 0; i < 2000; i++) seen.add(newId('room'));
  assert.equal(seen.size, 2000);
  assert.throws(() => newId('nothing'), TypeError);
});

test('a byte that would bias the draw is thrown away', () => {
  const batches = [new Uint8Array(10).fill(255), Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])];
  assert.equal(newId('room', () => batches.shift()), 'rm_abcdefghij');
});

test('isId knows the prefixes', () => {
  assert.ok(isId('rm_abcdefghij'));
  assert.ok(isId('rm_abcdefghij', 'room'));
  for (const bad of ['rm_ABCDEFGHIJ', 'rm_abc', 'xx_abcdefghij']) assert.equal(isId(bad), false);
  assert.equal(isId('rm_abcdefghij', 'agent'), false);
  assert.equal(isId(5), false);
  assert.equal(isId(null), false);
});

test('times are UTC, with or without milliseconds', () => {
  assert.equal(nowTime(new Date(0)), '1970-01-01T00:00:00.000Z');
  for (const good of ['2026-12-15T02:03:00Z', '2026-12-15T02:03:00.000Z', nowTime(new Date(0))]) assert.ok(isTime(good), good);
  for (const bad of ['2026-13-40T00:00:00Z', '2026-12-15T02:03:00+01:00', '2026-12-15 02:03:00Z', '2026-12-15', 0, null]) assert.equal(isTime(bad), false, String(bad));
});

test('a place, a turn and a size', () => {
  assert.ok(isPos([0, 1.5, -2]));
  assert.ok(isRot([0, 0, 0, 1]));
  assert.ok(isRot([0, 0.7071, 0, 0.7071]));
  assert.ok(isSize([0.9, 0.6]));
  assert.equal(isPos([0, 1]), false);
  assert.equal(isPos([0, NaN, 0]), false);
  assert.equal(isPos('0,0,0'), false);
  assert.equal(isRot([0, 0, 0, 2]), false);
  assert.equal(isSize([0, 1]), false);
  assert.equal(isSize([-1, 1]), false);
});

test('check names the field and what belongs there, never what it found', () => {
  const shape = fields({ a: 'string', b: optional('int'), c: listOf(fields({ d: 'id:room' })) });
  assert.equal(check({ a: 'x', c: [] }, shape), null);
  assert.equal(check({ a: 'x', b: 1, c: [{ d: 'rm_aaaaaaaaaa' }] }, shape), null);
  assert.deepEqual(check({ b: 1, c: [] }, shape), { path: 'a', problem: 'missing', want: 'a text' });
  const extra = check({ a: 'x', c: [], e: 1 }, shape);
  assert.equal(extra.path, 'e');
  assert.equal(extra.problem, 'extra');
  const kind = check({ a: 'x', c: [{ d: 'rm_aaaaaaaaaa' }, { d: 'secret words' }] }, shape);
  assert.deepEqual(kind, { path: 'c[1].d', problem: 'kind', want: 'an id that starts with rm_' });
  assert.ok(!JSON.stringify(kind).includes('secret words'));
});

test('nullable, either, oneOf and the plain words', () => {
  assert.equal(check(null, nullable('string')), null);
  assert.equal(check(3, either(oneOf('allow', 'deny'), 'int')), null);
  assert.equal(check(2.5, either(oneOf('allow', 'deny'), 'int')).want, 'one of: allow, deny or a whole number');
  assert.equal(check(undefined, 'any').problem, 'kind');
  assert.equal(check([], 'object').problem, 'kind');
  assert.equal(check(null, 'object').problem, 'kind');
  assert.equal(check({}, 'object'), null);
  assert.equal(check(5, nullable('string')).want, 'a text or nothing');
});
