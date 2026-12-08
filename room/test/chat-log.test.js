import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChatLog } from '../src/chat-log.js';

const filled = (count, options) => {
  const log = createChatLog(options);
  for (let i = 1; i <= count; i++) log.add(i % 2 ? 'You' : 'Claude', 'message ' + i);
  return log;
};
const numbers = (entries) => entries.map((e) => e.n);

test('add numbers entries from 1 and returns the entry', () => {
  const log = createChatLog();
  assert.deepEqual(log.add('You', 'hello'), { n: 1, author: 'You', text: 'hello' });
  assert.deepEqual(log.add('Claude', 'hi'), { n: 2, author: 'Claude', text: 'hi' });
  assert.deepEqual(numbers(log.entries), [1, 2]);
});

test('add trims the log to max and the numbering goes on', () => {
  const log = filled(5, { max: 3 });
  assert.deepEqual(numbers(log.entries), [3, 4, 5]);
});

test('add turns anything into text', () => {
  const log = createChatLog();
  assert.equal(log.add('Room', 42).text, '42');
  assert.equal(log.add('Room', null).text, '');
});

test('view(3) returns the newest three, oldest first', () => {
  assert.deepEqual(numbers(filled(6).view(3)), [4, 5, 6]);
});

test('view returns everything when there are fewer entries than rows', () => {
  assert.deepEqual(numbers(filled(2).view(8)), [1, 2]);
  assert.deepEqual(createChatLog().view(8), []);
});

test('scroll(-2, 3) moves the window two entries back', () => {
  const log = filled(6);
  assert.equal(log.scroll(-2, 3), 2);
  assert.equal(log.offset, 2);
  assert.deepEqual(numbers(log.view(3)), [2, 3, 4]);
});

test('scroll back clamps at the oldest entry', () => {
  const log = filled(6);
  assert.equal(log.scroll(-99, 3), 3);
  assert.deepEqual(numbers(log.view(3)), [1, 2, 3]);
});

test('scroll(+99, 3) clamps at the newest entry', () => {
  const log = filled(6);
  log.scroll(-2, 3);
  assert.equal(log.scroll(99, 3), 0);
  assert.deepEqual(numbers(log.view(3)), [4, 5, 6]);
});

test('a log that fits in the rows does not scroll', () => {
  const log = filled(2);
  assert.equal(log.scroll(-1, 8), 0);
});

test('add resets the offset to 0', () => {
  const log = filled(6);
  log.scroll(-2, 3);
  log.add('You', 'new');
  assert.equal(log.offset, 0);
  assert.deepEqual(numbers(log.view(3)), [5, 6, 7]);
});

test('onChange fires on add and on a scroll that moves, and stops after off()', () => {
  const log = filled(6);
  let fired = 0;
  const off = log.onChange(() => { fired++; });
  log.add('You', 'a');
  assert.equal(fired, 1);
  log.scroll(-1, 3);
  assert.equal(fired, 2);
  log.scroll(99, 3);
  assert.equal(fired, 3);
  log.scroll(99, 3); // already at the newest: nothing moved
  assert.equal(fired, 3);
  off();
  log.add('You', 'b');
  assert.equal(fired, 3);
});

const lines = (log) => log.entries.map((e) => [e.n, e.text, e.cont === true]);

test('without a wrap width a long text stays one entry', () => {
  const log = createChatLog();
  log.add('Claude', 'one two three four five six seven');
  assert.equal(log.entries.length, 1);
});

test('with a wrap width a long text becomes several lines, split at spaces, the followers marked', () => {
  const log = createChatLog({ wrap: 20 });
  const first = log.add('Claude', 'one two three four five six seven');
  assert.deepEqual(lines(log), [[1, 'one two three four', false], [2, 'five six seven', true]]);
  assert.equal(first.n, 1);
  assert.equal(log.entries[1].author, 'Claude');
});

test('a word longer than a line is cut', () => {
  const log = createChatLog({ wrap: 20 });
  log.add('You', 'x'.repeat(45));
  assert.deepEqual(log.entries.map((e) => e.text.length), [20, 20, 5]);
});

test('line breaks in the text start new lines', () => {
  const log = createChatLog({ wrap: 20 });
  log.add('Room', 'first\r\nsecond\n\nfourth');
  assert.deepEqual(lines(log), [[1, 'first', false], [2, 'second', true], [3, '', true], [4, 'fourth', true]]);
});

test('an empty text is still one line', () => {
  const log = createChatLog({ wrap: 20 });
  log.add('You', '');
  assert.deepEqual(lines(log), [[1, '', false]]);
});

test('one add fires onChange once, however many lines it makes', () => {
  const log = createChatLog({ wrap: 5 });
  let fired = 0;
  log.onChange(() => { fired++; });
  log.add('You', 'aaaa bbbb cccc');
  assert.equal(fired, 1);
  assert.equal(log.entries.length, 3);
});

test('with a measure the wrap width counts what the measure says, not characters', () => {
  // A W is twice as wide as anything else here.
  const measure = (s) => [...s].reduce((sum, ch) => sum + (ch === 'W' ? 2 : 1), 0);
  const log = createChatLog({ wrap: 10, measure });
  log.add('You', 'WWW WW ab'); // nine characters, but eleven wide up to the second word
  assert.deepEqual(log.entries.map((e) => e.text), ['WWW', 'WW ab']);
});

test('with a measure a word wider than a line is cut where it stops fitting', () => {
  const measure = (s) => [...s].reduce((sum, ch) => sum + (ch === 'W' ? 2 : 1), 0);
  const log = createChatLog({ wrap: 10, measure });
  log.add('You', 'WWWWWWWiii');
  assert.deepEqual(log.entries.map((e) => e.text), ['WWWWW', 'WWiii']);
});
