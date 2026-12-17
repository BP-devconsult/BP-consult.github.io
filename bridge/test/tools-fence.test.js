// The fence token is 64 bits, new for each call, and never a string that the text holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fence, newFenceToken } from '../tools/fence.js';

test('a token is 16 hex characters and a new one each time', () => {
  const seen = new Set(Array.from({ length: 50 }, () => newFenceToken()));
  assert.equal(seen.size, 50);
  for (const t of seen) assert.match(t, /^[0-9a-f]{16}$/);
});

test('a text that holds the first token gets another', () => {
  const tokens = ['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb'];
  const out = fence('before aaaaaaaaaaaaaaaa after', () => tokens.shift());
  assert.match(out, /--- content bbbbbbbbbbbbbbbb start ---/);
});
