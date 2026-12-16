// The bridge's own log file: one line per line shown, in order, a file for each day, and old files removed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LINE_MAX, LOG_DAYS, LOG_FAILED, createLog, logFileName } from '../log.js';

function setup(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = { ms: Date.parse('2026-12-16T02:03:04.000Z') };
  const echoed = [];
  const log = createLog({ dir, now: () => clock.ms, echo: (line) => echoed.push(line), ...extra });
  return { dir, clock, echoed, log, read: (name) => fs.readFileSync(path.join(dir, 'logs', name), 'utf8') };
}

test('a line goes to the window and to the log file of the day', async (t) => {
  const s = setup(t);
  s.log.line('Pairing code: ABCD2345');
  await s.log.flush();
  assert.deepEqual(s.echoed, ['Pairing code: ABCD2345']);
  assert.equal(s.read('bridge-2026-12-16.log'), '02:03:04 Pairing code: ABCD2345\n');
  assert.equal(logFileName(s.clock.ms), 'bridge-2026-12-16.log');
  assert.equal(LOG_DAYS, 14);
});

test('lines keep their order, and a new day starts a new file', async (t) => {
  const s = setup(t);
  for (let i = 0; i < 50; i++) s.log.line(`line ${i}`);
  await s.log.flush();
  const lines = s.read('bridge-2026-12-16.log').trimEnd().split('\n');
  assert.deepEqual(lines.map((l) => l.slice(9)), Array.from({ length: 50 }, (_, i) => `line ${i}`));
  s.clock.ms = Date.parse('2026-12-17T00:00:01.000Z');
  s.log.line('next day');
  await s.log.flush();
  assert.equal(s.read('bridge-2026-12-17.log'), '00:00:01 next day\n');
});

test('a line is one line, and not too long', async (t) => {
  const s = setup(t);
  s.log.line('one\ntwo\r\n\tthree');
  s.log.line('y'.repeat(500));
  await s.log.flush();
  assert.equal(s.echoed[0], 'one two three');
  assert.equal(s.echoed[1].length, LINE_MAX);
  const lines = s.read('bridge-2026-12-16.log').trimEnd().split('\n');
  assert.equal(lines[0], '02:03:04 one two three');
  assert.equal(lines[1], '02:03:04 ' + 'y'.repeat(LINE_MAX));
});

test('a log that cannot be written is said once, and the bridge goes on', async (t) => {
  const written = [];
  let works = false;
  const standIn = { appendFile: async (file, text) => { if (!works) throw new Error('disk'); written.push(text); }, mkdir: async () => {} };
  const s = setup(t, { fs: standIn });
  for (const text of ['a', 'b', 'c']) s.log.line(text);
  await s.log.flush();
  assert.deepEqual(s.echoed, ['a', 'b', 'c', LOG_FAILED]);
  assert.deepEqual(written, []);
  works = true;
  s.log.line('d');
  await s.log.flush();
  assert.deepEqual(written, ['02:03:04 d\n']);
  works = false;
  s.log.line('e');
  await s.log.flush();
  assert.equal(s.echoed.filter((l) => l === LOG_FAILED).length, 2);
});

test('old log files are removed after 14 days', async (t) => {
  const s = setup(t);
  assert.equal(await s.log.purge(), 0);
  fs.mkdirSync(path.join(s.dir, 'logs'));
  for (const name of ['bridge-2026-12-01.log', 'bridge-2026-12-02.log', 'bridge-2026-12-03.log', 'notes.txt']) {
    fs.writeFileSync(path.join(s.dir, 'logs', name), 'x');
  }
  assert.equal(await s.log.purge(), 2);
  assert.deepEqual(fs.readdirSync(path.join(s.dir, 'logs')).sort(), ['bridge-2026-12-03.log', 'notes.txt']);
});
