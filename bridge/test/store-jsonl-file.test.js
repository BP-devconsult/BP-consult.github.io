// The data folder's JSONL files only grow: one entry per line, each with its time; the newest line of an id wins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendJsonl, newestById, readJsonl } from '../store/jsonl-file.js';

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-jsonl-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const A = { t: '2026-12-16T01:00:00.000Z', id: 'rq_aaaaaaaaaa', state: 'waiting' };
const B = { t: '2026-12-16T01:00:05.000Z', id: 'rq_aaaaaaaaaa', state: 'allowed', note: 'two\nlines' };

test('an entry is one line, and entries stay in the order they were added', async (t) => {
  const file = path.join(folder(t), 'rooms', 'rm_aaaaaaaaaa', 'requests.jsonl');
  await appendJsonl(file, A);
  await appendJsonl(file, B);
  const text = fs.readFileSync(file, 'utf8');
  assert.equal(text, JSON.stringify(A) + '\n' + JSON.stringify(B) + '\n');
  assert.deepEqual(await readJsonl(file), { entries: [A, B], skipped: 0 });
});

test('an entry without a time is refused and nothing is written', async (t) => {
  const file = path.join(folder(t), 'requests.jsonl');
  for (const bad of [{}, { t: 5 }, null, [], 'text']) await assert.rejects(appendJsonl(file, bad), TypeError);
  assert.equal(fs.existsSync(file), false);
});

test('a missing file reads as no entries', async (t) => {
  assert.deepEqual(await readJsonl(path.join(folder(t), 'none.jsonl')), { entries: [], skipped: 0 });
});

test('a torn last line and lines that are no objects are skipped and counted; an empty line is not', async (t) => {
  const file = path.join(folder(t), 'requests.jsonl');
  await appendJsonl(file, A);
  fs.appendFileSync(file, '\n5\n[1]\n{"t":"2026-12-16T01:00:09.000Z","id":"rq_b');
  assert.deepEqual(await readJsonl(file), { entries: [A], skipped: 3 });
});

test('many appends at once all arrive, each on a line of its own', async (t) => {
  const file = path.join(folder(t), 'actions.jsonl');
  await Promise.all(Array.from({ length: 50 }, (_, n) => appendJsonl(file, { t: A.t, n })));
  const { entries, skipped } = await readJsonl(file);
  assert.equal(skipped, 0);
  assert.deepEqual(entries.map((e) => e.n), Array.from({ length: 50 }, (_, n) => n));
});

test('newestById keeps the newest entry of each id, in the order the ids first came', () => {
  const got = newestById([{ id: 'a', n: 1 }, { id: 'b', n: 1 }, { id: 'a', n: 2 }, { n: 9 }, { id: 5 }, { id: 'b', n: 3 }]);
  assert.deepEqual(got, [{ id: 'a', n: 2 }, { id: 'b', n: 3 }]);
});

test('an entry appended after a torn last line is read back', async (t) => {
  const file = path.join(folder(t), 'actions.jsonl');
  fs.writeFileSync(file, '{"n":1}\n{"n":2');
  await appendJsonl(file, { t: A.t, n: 3 });
  const { entries, skipped } = await readJsonl(file);
  assert.deepEqual(entries.map((e) => e.n), [1, 3]);
  assert.equal(skipped, 1);
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  assert.equal(lines.pop(), '');
  assert.equal(JSON.parse(lines.pop()).n, 3);
});

test('a file that ends in a line break gets no empty line', async (t) => {
  const file = path.join(folder(t), 'actions.jsonl');
  await appendJsonl(file, { t: A.t, n: 1 });
  await appendJsonl(file, { t: A.t, n: 2 });
  const text = fs.readFileSync(file, 'utf8');
  assert.equal(text.split('\n').length - 1, 2);
  assert.ok(!text.includes('\n\n'));
});

test('an append to an empty file starts at its first byte', async (t) => {
  const file = path.join(folder(t), 'actions.jsonl');
  fs.writeFileSync(file, '');
  await appendJsonl(file, { t: A.t, n: 1 });
  assert.ok(fs.readFileSync(file, 'utf8').startsWith('{'));
});
