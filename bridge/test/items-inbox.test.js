// The room inbox: a file dropped into the folder reaches onFile within 2 seconds, and a half-written file waits.
// Real folder and real clock; the watcher is injected so that one test can make it fail and another make it silent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInbox } from '../items/inbox.js';

function setup(t, over = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'items-inbox-'));
  const dir = path.join(root, 'rooms', 'rm_aaaaaaaaaa', 'inbox');
  const got = [];
  const log = [];
  const waiters = [];
  const onFile = async (file) => {
    got.push({ ...file, at: Date.now(), text: fs.readFileSync(file.path, 'utf8') });
    for (const w of [...waiters]) w();
  };
  const inbox = createInbox({ dir, onFile, fsWatch: fs.watch, now: Date.now, log: (line) => log.push(line), ...over });
  t.after(async () => { await inbox.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  const until = (count, ms = 3000) => new Promise((resolve, reject) => {
    const check = () => { if (got.length >= count) { clearTimeout(timer); resolve(); return true; } return false; };
    const timer = setTimeout(() => reject(new Error(`only ${got.length} of ${count} files arrived`)), ms);
    if (!check()) waiters.push(() => check());
  });
  return { root, dir, got, log, inbox, until };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('start makes the inbox folder, and a file dropped there reaches onFile within 2 seconds', async (t) => {
  const s = setup(t);
  await s.inbox.start();
  assert.ok(fs.statSync(s.dir).isDirectory());
  const t0 = Date.now();
  fs.writeFileSync(path.join(s.dir, 'plan.md'), '# Plan');
  await s.until(1);
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
  assert.equal(s.got[0].name, 'plan.md');
  assert.equal(s.got[0].path, path.join(s.dir, 'plan.md'));
  assert.equal(s.got[0].bytes, 6);
  assert.equal(s.got[0].text, '# Plan');
});

test('a file that was already there when the inbox starts is delivered once', async (t) => {
  const s = setup(t);
  fs.mkdirSync(s.dir, { recursive: true });
  fs.writeFileSync(path.join(s.dir, 'old.txt'), 'old');
  await s.inbox.start();
  await s.until(1);
  await wait(1500);
  assert.equal(s.got.length, 1);
});

test('a file that is still being written waits until it stops growing', async (t) => {
  const s = setup(t);
  await s.inbox.start();
  const file = path.join(s.dir, 'big.log');
  const fd = fs.openSync(file, 'w');
  const t0 = Date.now();
  for (let i = 0; i < 6; i++) {
    fs.writeSync(fd, `line ${i}\n`);
    await wait(150);
    assert.equal(s.got.length, 0, 'delivered while still being written');
  }
  fs.closeSync(fd);
  await s.until(1);
  assert.ok(Date.now() - t0 < 2000 + 900);
  assert.equal(s.got[0].text, 'line 0\nline 1\nline 2\nline 3\nline 4\nline 5\n');
  await wait(1200);
  assert.equal(s.got.length, 1);
});

test('three files at once all arrive, each once', async (t) => {
  const s = setup(t);
  await s.inbox.start();
  for (const n of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(path.join(s.dir, n), n);
  await s.until(3);
  await wait(1200);
  assert.deepEqual(s.got.map((g) => g.name).sort(), ['a.txt', 'b.txt', 'c.txt']);
});

test('the poll alone is enough: when the watcher fails to start, a file still arrives within 2 seconds', async (t) => {
  const s = setup(t, { fsWatch: () => { throw new Error('no watching here'); } });
  await s.inbox.start();
  const t0 = Date.now();
  fs.writeFileSync(path.join(s.dir, 'x.txt'), 'x');
  await s.until(1);
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
  assert.ok(s.log.some((line) => /checks the folder every second/.test(line)));
});

test('the poll alone is enough: when the watcher is silent, a file still arrives within 2 seconds', async (t) => {
  const s = setup(t, { fsWatch: () => ({ close() {}, on() {} }) });
  await s.inbox.start();
  const t0 = Date.now();
  fs.writeFileSync(path.join(s.dir, 'x.txt'), 'x');
  await s.until(1);
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
});

test('a watcher that fails later does not stop the inbox', async (t) => {
  let handlers = {};
  const s = setup(t, { fsWatch: () => ({ close() {}, on(name, fn) { handlers[name] = fn; } }) });
  await s.inbox.start();
  handlers.error(new Error('the folder went away'));
  fs.writeFileSync(path.join(s.dir, 'y.txt'), 'y');
  await s.until(1);
});

test('folders, hidden files and half-downloaded files are ignored; others are not', async (t) => {
  const s = setup(t);
  await s.inbox.start();
  fs.mkdirSync(path.join(s.dir, 'sub'));
  fs.writeFileSync(path.join(s.dir, '.hidden'), 'h');
  fs.writeFileSync(path.join(s.dir, 'a.crdownload'), 'p');
  fs.writeFileSync(path.join(s.dir, 'b.part'), 'p');
  fs.writeFileSync(path.join(s.dir, 'c.tmp'), 'p');
  fs.writeFileSync(path.join(s.dir, '~$d.docx'), 'p');
  fs.writeFileSync(path.join(s.dir, 'real.txt'), 'real');
  await s.until(1);
  await wait(1200);
  assert.deepEqual(s.got.map((g) => g.name), ['real.txt']);
});

test('a file written again later (a new version dropped under the same name) is delivered again', async (t) => {
  const s = setup(t);
  await s.inbox.start();
  const file = path.join(s.dir, 'n.txt');
  fs.writeFileSync(file, 'one');
  await s.until(1);
  await wait(300);
  fs.writeFileSync(file, 'two!');
  await s.until(2);
  assert.equal(s.got[1].text, 'two!');
});

test('a file that onFile cannot take is logged in plain words and not delivered again and again', async (t) => {
  let tries = 0;
  const s = setup(t, { onFile: async () => { tries++; throw new Error('boom'); } });
  await s.inbox.start();
  fs.writeFileSync(path.join(s.dir, 'bad.txt'), 'bad');
  await wait(1800);
  assert.equal(tries, 1);
  assert.ok(s.log.some((line) => /bad\.txt/.test(line) && !/boom|Error/.test(line)));
});

test('stop closes the watcher and no file arrives after it', async (t) => {
  let closed = 0;
  const s = setup(t, { fsWatch: (dir, listener) => { const w = fs.watch(dir, listener); return { close() { closed++; w.close(); }, on: (n, f) => w.on(n, f) }; } });
  await s.inbox.start();
  await s.inbox.stop();
  assert.equal(closed, 1);
  fs.writeFileSync(path.join(s.dir, 'late.txt'), 'late');
  await wait(1500);
  assert.equal(s.got.length, 0);
  await s.inbox.stop(); // a second stop is harmless
});

test('start twice does not double the deliveries', async (t) => {
  const s = setup(t);
  await s.inbox.start();
  await s.inbox.start();
  fs.writeFileSync(path.join(s.dir, 'once.txt'), 'x');
  await s.until(1);
  await wait(1200);
  assert.equal(s.got.length, 1);
});

test('a taken file is moved into inbox/processed, and a name clash gets a number', async (t) => {
  const s = setup(t);
  await s.inbox.start();
  const file = path.join(s.dir, 'n.txt');
  fs.writeFileSync(file, 'one');
  await s.until(1);
  await wait(300);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.readFileSync(path.join(s.dir, 'processed', 'n.txt'), 'utf8'), 'one');
  fs.writeFileSync(file, 'two');
  await s.until(2);
  await wait(300);
  fs.writeFileSync(file, 'three');
  await s.until(3);
  await wait(300);
  const names = fs.readdirSync(path.join(s.dir, 'processed')).sort();
  assert.deepEqual(names, ['n-1.txt', 'n-2.txt', 'n.txt']);
  assert.equal(fs.readFileSync(path.join(s.dir, 'processed', 'n-2.txt'), 'utf8'), 'three');
});

test('the processedDir option puts taken files elsewhere', async (t) => {
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'items-inbox-done-'));
  t.after(() => fs.rmSync(other, { recursive: true, force: true }));
  const s = setup(t, { processedDir: other });
  await s.inbox.start();
  fs.writeFileSync(path.join(s.dir, 'a.txt'), 'a');
  await s.until(1);
  await wait(300);
  assert.equal(fs.readFileSync(path.join(other, 'a.txt'), 'utf8'), 'a');
});

test('a file onFile cannot take stays in the inbox, logged once', async (t) => {
  const s = setup(t, { onFile: async () => { throw new Error('boom'); } });
  await s.inbox.start();
  fs.writeFileSync(path.join(s.dir, 'bad.txt'), 'bad');
  await wait(1800);
  assert.ok(fs.existsSync(path.join(s.dir, 'bad.txt')));
  assert.equal(s.log.filter((l) => /bad\.txt/.test(l)).length, 1);
});

test('after a restart nothing taken before is delivered again, and a file left unfinished is', async (t) => {
  const s = setup(t);
  await s.inbox.start();
  fs.writeFileSync(path.join(s.dir, 'done.txt'), 'done');
  await s.until(1);
  await wait(300);
  await s.inbox.stop();
  const again = [];
  const second = createInbox({ dir: s.dir, onFile: async (f) => { again.push(f.name); }, log: () => {} });
  t.after(() => second.stop());
  fs.writeFileSync(path.join(s.dir, 'new.txt'), 'new');
  await second.start();
  await wait(1800);
  assert.deepEqual(again, ['new.txt']);
});
