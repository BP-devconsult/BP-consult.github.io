// Tests for createChatLog's replace: the whole conversation put in place of the entries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChatLog, splitText } from '../src/chat-log.js';

const rowsOf = (n) => Array.from({ length: n }, (_, i) => ({ author: 'Ada', text: 'r' + (i + 1) }));

test('replace puts the whole conversation in place and numbers it anew', () => {
  const log = createChatLog();
  log.add('You', 'x');
  log.add('Ada', 'y');
  const same = log.entries;
  const ok = log.replace([{ author: 'You', text: 'a' }, { author: 'Ada', text: 'b' }, { author: 'Room', text: 'c' }]);
  assert.equal(ok, true);
  assert.deepEqual(log.entries, [
    { n: 1, author: 'You', text: 'a' }, { n: 2, author: 'Ada', text: 'b' }, { n: 3, author: 'Room', text: 'c' },
  ]);
  assert.equal(log.entries, same);
});

test('replace wraps long rows as add does', () => {
  const log = createChatLog({ wrap: 10 });
  log.replace([{ author: 'Ada', text: 'one two three four' }]);
  assert.deepEqual(log.entries.map((e) => e.text), ['one two', 'three four']);
  assert.equal(log.entries[1].cont, true);
  assert.equal(log.entries[0].cont, undefined);
  const small = createChatLog({ max: 2 });
  small.replace([{ author: 'A', text: '1' }, { author: 'A', text: '2' }, { author: 'A', text: '3' }]);
  assert.deepEqual(small.entries.map((e) => e.text), ['2', '3']);
});

test('the same conversation again tells nothing', () => {
  const log = createChatLog();
  const told = [];
  log.onChange((kind) => told.push(kind));
  const rows = [{ author: 'You', text: 'a' }, { author: 'Ada', text: 'b' }];
  assert.equal(log.replace(rows), true);
  assert.equal(log.replace(rows), false);
  assert.deepEqual(told, ['lines']);
});

test('a window that showed the newest still shows the newest', () => {
  const log = createChatLog();
  log.replace(rowsOf(10));
  log.replace(rowsOf(11));
  assert.deepEqual(log.view(3).map((e) => e.text), ['r9', 'r10', 'r11']);
  assert.equal(log.offset, 0);
});

test('an older page in front leaves the window where it was', () => {
  const log = createChatLog();
  log.replace(rowsOf(10));
  assert.equal(log.scroll(-4, 3), 4);
  assert.deepEqual(log.view(3).map((e) => e.text), ['r4', 'r5', 'r6']);
  log.replace([{ author: 'Ada', text: 'r-1' }, { author: 'Ada', text: 'r0' }, ...rowsOf(10)]);
  assert.equal(log.offset, 4);
  assert.deepEqual(log.view(3).map((e) => e.text), ['r4', 'r5', 'r6']);
  log.replace(rowsOf(3));
  assert.equal(log.offset, 2);
});

// A measure that counts its calls and the texts it was asked about.
function counting() {
  const seen = [];
  return { seen, measure: (line) => { seen.push(line); return line.length; } };
}
const talk = (n, last) => Array.from({ length: n }, (_, i) => ({ author: i % 2 ? 'Ada' : 'You', text: i === n - 1 && last !== undefined ? last : `message number ${i + 1} of the long evening` }));

test('replace wraps again only the entry that changed', () => {
  const c = counting();
  const log = createChatLog({ max: 400, wrap: 12, measure: c.measure });
  log.replace(talk(50, 'the answer'));
  assert.ok(c.seen.length > 50);
  c.seen.length = 0;
  log.replace(talk(50, 'the answer grows'));
  const alone = counting();
  splitText('the answer grows', 12, alone.measure);
  assert.deepEqual(c.seen, alone.seen, 'only the last entry is measured');
  c.seen.length = 0;
  log.replace(talk(50, 'the answer grows'));
  assert.deepEqual(c.seen, [], 'nothing changed, nothing is measured');
});

test('the lines are the same with and without the cache', () => {
  const steps = [talk(30, 'a'), talk(30, 'a b c d e f g h'), talk(31), talk(31, 'x'), [{ author: 'Room', text: 'fresh' }, ...talk(31, 'x')], talk(5), [{ author: 'Ada', text: '' }, { author: 'Ada', text: '' }], [{ author: 'You', text: null }, { author: 3, text: 42 }]];
  const seasoned = createChatLog({ max: 40, wrap: 10 });
  for (const rows of steps) {
    const fresh = createChatLog({ max: 40, wrap: 10 });
    fresh.replace(rows);
    seasoned.replace(rows);
    assert.deepEqual(seasoned.entries, fresh.entries);
  }
});

test('an entry that left is forgotten', () => {
  const c = counting();
  const log = createChatLog({ wrap: 12, measure: c.measure });
  const gone = { author: 'Ada', text: 'an old message that left' };
  const stays = { author: 'Ada', text: 'a message that stays' };
  log.replace([gone, stays]);
  log.replace([stays]);
  c.seen.length = 0;
  log.replace([gone, stays]);
  const alone = counting();
  splitText(gone.text, 12, alone.measure);
  assert.deepEqual(c.seen, alone.seen, 'the entry that left is wrapped anew, the one that stayed is not');
});
