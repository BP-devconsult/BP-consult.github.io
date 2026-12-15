import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { MODELS, fetchModels, megabytes, missing, setup } from '../speech/models.js';

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const gitBlob = (data) => crypto.createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');
const tempDir = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'room-models-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const filesIn = (dir) => fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile()).map((f) => f.split(path.sep).join('/')).sort();

const BIG = Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * 7 + 3) % 251)); // several chunks on the wire
const SMALL = Buffer.from('a b c\nd e f\n');

/** A stand-in for the model host. `asked` lists the paths that were requested. */
async function host(t, routes) {
  const asked = [];
  const server = http.createServer((req, res) => {
    asked.push(req.url);
    const route = routes[req.url];
    if (!route) { res.writeHead(404); return res.end('not here'); }
    if (route.redirect) { res.writeHead(302, { location: route.redirect }); return res.end(); }
    if (route.breaksOff) {
      res.writeHead(200, { 'content-length': route.body.length });
      res.write(route.body.subarray(0, route.body.length / 2));
      return setTimeout(() => res.destroy(), 30);
    }
    res.writeHead(200, { 'content-length': route.body.length });
    res.end(route.body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return { at: `http://127.0.0.1:${server.address().port}`, asked };
}

test('fetches what is missing and keeps what is there', async (t) => {
  const dir = tempDir(t);
  const { at, asked } = await host(t, { '/big.bin': { body: BIG }, '/small.txt': { body: SMALL } });
  const list = [
    { file: 'one/big.bin', url: at + '/big.bin', bytes: BIG.length, sha256: sha256(BIG) },
    { file: 'two/small.txt', url: at + '/small.txt', bytes: SMALL.length, gitBlob: gitBlob(SMALL) },
  ];
  assert.deepEqual(missing(dir, list), ['one/big.bin', 'two/small.txt']);
  const lines = [];
  const first = await fetchModels({ dir, list, log: (l) => lines.push(l) });
  assert.deepEqual(first, { fetched: ['one/big.bin', 'two/small.txt'], kept: [] });
  assert.ok(fs.readFileSync(path.join(dir, 'one', 'big.bin')).equals(BIG));
  assert.ok(fs.readFileSync(path.join(dir, 'two', 'small.txt')).equals(SMALL));
  assert.deepEqual(filesIn(dir), ['one/big.bin', 'two/small.txt'], 'nothing else is left in the folder');
  assert.deepEqual(missing(dir, list), []);
  assert.ok(lines.some((l) => l.includes('big.bin')) && lines.some((l) => l.includes('small.txt')), 'each file is named: ' + lines.join(' | '));

  asked.length = 0;
  const second = await fetchModels({ dir, list, log: () => {} });
  assert.deepEqual(second, { fetched: [], kept: ['one/big.bin', 'two/small.txt'] });
  assert.deepEqual(asked, [], 'nothing is fetched a second time');
});

test('a file with another fingerprint is refused and nothing of it stays', async (t) => {
  const dir = tempDir(t);
  const { at } = await host(t, { '/big.bin': { body: BIG } });
  const list = [{ file: 'one/big.bin', url: at + '/big.bin', bytes: BIG.length, sha256: sha256(Buffer.from('something else')) }];
  await assert.rejects(fetchModels({ dir, list, log: () => {} }), (e) => /one\/big\.bin/.test(e.message) && /fingerprint/i.test(e.message));
  assert.deepEqual(filesIn(dir), []);
});

test('a file of another size than expected is refused', async (t) => {
  const dir = tempDir(t);
  const { at } = await host(t, { '/big.bin': { body: BIG } });
  const list = [{ file: 'big.bin', url: at + '/big.bin', bytes: BIG.length + 1, sha256: sha256(BIG) }];
  await assert.rejects(fetchModels({ dir, list, log: () => {} }), /big\.bin.*(size|bytes)/i);
  assert.deepEqual(filesIn(dir), []);
});

test('a file of another size counts as missing', async (t) => {
  const dir = tempDir(t);
  const { at, asked } = await host(t, { '/small.txt': { body: SMALL } });
  const list = [{ file: 'small.txt', url: at + '/small.txt', bytes: SMALL.length, sha256: sha256(SMALL) }];
  fs.writeFileSync(path.join(dir, 'small.txt'), 'cut sh');
  assert.deepEqual(missing(dir, list), ['small.txt']);
  assert.deepEqual(await fetchModels({ dir, list, log: () => {} }), { fetched: ['small.txt'], kept: [] });
  assert.deepEqual(asked, ['/small.txt']);
  assert.ok(fs.readFileSync(path.join(dir, 'small.txt')).equals(SMALL));
});

test('a file of the right size with other content is fetched again', async (t) => {
  const dir = tempDir(t);
  const { at } = await host(t, { '/small.txt': { body: SMALL } });
  const list = [{ file: 'small.txt', url: at + '/small.txt', bytes: SMALL.length, sha256: sha256(SMALL) }];
  fs.writeFileSync(path.join(dir, 'small.txt'), Buffer.alloc(SMALL.length, 120));
  assert.deepEqual(await fetchModels({ dir, list, log: () => {} }), { fetched: ['small.txt'], kept: [] });
  assert.ok(fs.readFileSync(path.join(dir, 'small.txt')).equals(SMALL));
});

test('checks both kinds of fingerprint', async (t) => {
  const dir = tempDir(t);
  const { at } = await host(t, { '/small.txt': { body: SMALL } });
  // What `git hash-object` answers for a file that holds "hello" and a line end: the test's own helper is git's way.
  assert.equal(gitBlob(Buffer.from('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a');
  await fetchModels({ dir, list: [{ file: 'a.txt', url: at + '/small.txt', bytes: SMALL.length, gitBlob: gitBlob(SMALL) }], log: () => {} });
  await assert.rejects(fetchModels({ dir, list: [{ file: 'b.txt', url: at + '/small.txt', bytes: SMALL.length, gitBlob: gitBlob(Buffer.from('other')) }], log: () => {} }), /b\.txt.*fingerprint/i);
  await assert.rejects(fetchModels({ dir, list: [{ file: 'c.txt', url: at + '/small.txt', bytes: SMALL.length }], log: () => {} }), /c\.txt.*fingerprint/i, 'an entry without a fingerprint is never taken');
  assert.deepEqual(filesIn(dir), ['a.txt']);
});

test('a download that breaks off leaves nothing', async (t) => {
  const dir = tempDir(t);
  const { at } = await host(t, { '/big.bin': { body: BIG, breaksOff: true } });
  const list = [{ file: 'one/big.bin', url: at + '/big.bin', bytes: BIG.length, sha256: sha256(BIG) }];
  await assert.rejects(fetchModels({ dir, list, log: () => {} }), /one\/big\.bin/);
  assert.deepEqual(filesIn(dir), []);
});

test('an address that answers 404 is an error that names the file', async (t) => {
  const dir = tempDir(t);
  const { at } = await host(t, {});
  const list = [{ file: 'gone.bin', url: at + '/gone.bin', bytes: 5, sha256: sha256(Buffer.from('12345')) }];
  await assert.rejects(fetchModels({ dir, list, log: () => {} }), (e) => /gone\.bin/.test(e.message) && /404/.test(e.message));
  assert.deepEqual(filesIn(dir), []);
});

test('an address that sends the reader on is followed', async (t) => {
  const dir = tempDir(t);
  const { at } = await host(t, { '/start': { redirect: '/small.txt' }, '/small.txt': { body: SMALL } });
  await fetchModels({ dir, list: [{ file: 'small.txt', url: at + '/start', bytes: SMALL.length, sha256: sha256(SMALL) }], log: () => {} });
  assert.ok(fs.readFileSync(path.join(dir, 'small.txt')).equals(SMALL));
});

test('an entry that points outside the folder is refused', async (t) => {
  const around = tempDir(t); // the models folder lies inside it, so a file that escapes still lands in the test's own folder
  const dir = path.join(around, 'models');
  const { at, asked } = await host(t, { '/small.txt': { body: SMALL } });
  for (const file of ['../escape.txt', path.join(around, 'escape.txt'), 'a/../../escape.txt']) {
    await assert.rejects(fetchModels({ dir, list: [{ file, url: at + '/small.txt', bytes: SMALL.length, sha256: sha256(SMALL) }], log: () => {} }), /outside/i, file);
  }
  assert.deepEqual(asked, [], 'nothing was fetched');
  assert.deepEqual(filesIn(around), [], 'nothing was written');
});

test('the setup command tells what it did and answers 0', async (t) => {
  const dir = tempDir(t);
  const { at } = await host(t, { '/small.txt': { body: SMALL } });
  const printed = [];
  const code = await setup({ dir, list: [{ file: 'v/small.txt', url: at + '/small.txt', bytes: SMALL.length, sha256: sha256(SMALL) }], print: (l) => printed.push(l) });
  assert.equal(code, 0);
  assert.ok(printed.some((l) => /small\.txt/.test(l) && /fetched/.test(l)), printed.join(' | '));
  assert.match(printed[printed.length - 1], /voice-check/, 'it ends with what to do next');
});

test('the setup command\'s first line names what it will fetch, and its size', async (t) => {
  const dir = tempDir(t);
  const { at } = await host(t, { '/big.bin': { body: BIG }, '/small.txt': { body: SMALL } });
  const list = [
    { file: 'one/big.bin', url: at + '/big.bin', bytes: BIG.length, sha256: sha256(BIG) },
    { file: 'two/small.txt', url: at + '/small.txt', bytes: SMALL.length, gitBlob: gitBlob(SMALL) },
  ];
  fs.mkdirSync(path.join(dir, 'two'));
  fs.writeFileSync(path.join(dir, 'two', 'small.txt'), SMALL);
  const first = [];
  assert.equal(await setup({ dir, list, print: (l) => first.push(l) }), 0);
  assert.equal(first[0], `Speech models for the bridge: 1 of 2 files to fetch, ${megabytes(BIG.length)}, into ${dir}`);
  const second = [];
  assert.equal(await setup({ dir, list, print: (l) => second.push(l) }), 0);
  assert.equal(second[0], `Speech models for the bridge: all 2 files are here already, in ${dir}`);
});

test('the setup command answers 1 and says what went wrong', async (t) => {
  const dir = tempDir(t);
  const { at } = await host(t, {});
  const printed = [];
  const code = await setup({ dir, list: [{ file: 'gone.bin', url: at + '/gone.bin', bytes: 5, sha256: sha256(Buffer.from('12345')) }], print: (l) => printed.push(l) });
  assert.equal(code, 1);
  assert.ok(printed.some((l) => /gone\.bin/.test(l) && /404/.test(l)), printed.join(' | '));
});

test('a file that cannot be written is told in plain words and nothing falls over', async (t) => {
  const dir = tempDir(t);
  fs.mkdirSync(path.join(dir, 'v', 'small.txt.part'), { recursive: true }); // a folder stands where the .part file would go
  const { at } = await host(t, { '/small.txt': { body: SMALL } });
  const stray = [];
  const note = (e) => stray.push(e);
  process.on('uncaughtException', note);
  process.on('unhandledRejection', note);
  t.after(() => { process.off('uncaughtException', note); process.off('unhandledRejection', note); });
  const printed = [];
  const code = await setup({ dir, list: [{ file: 'v/small.txt', url: at + '/small.txt', bytes: SMALL.length, sha256: sha256(SMALL) }], print: (l) => printed.push(l) });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(code, 1);
  const failure = printed.find((l) => l.startsWith('Voice setup failed. '));
  assert.ok(failure, printed.join(' | '));
  assert.match(failure, /it could not be written into the models folder/);
  assert.match(failure, /The system said: .+\. Nothing of it was kept\.$/);
  assert.deepEqual(stray, [], 'no unhandled error');
});

test('models.json: every entry has https, a size, exactly one fingerprint, and a path that stays inside the folder', () => {
  assert.equal(MODELS.length, 5);
  const seen = new Set();
  for (const entry of MODELS) {
    assert.match(entry.url, /^https:\/\/huggingface\.co\/csukuangfj\/[\w.-]+\/resolve\/[0-9a-f]{40}\/[\w.-]+$/, entry.file + ': an https address at a fixed commit');
    assert.ok(Number.isInteger(entry.bytes) && entry.bytes > 0, entry.file + ': a size');
    const prints = [entry.sha256 && /^[0-9a-f]{64}$/.test(entry.sha256), entry.gitBlob && /^[0-9a-f]{40}$/.test(entry.gitBlob)].filter(Boolean);
    assert.equal(prints.length, 1, entry.file + ': exactly one fingerprint');
    assert.match(entry.file, /^[\w.-]+\/[\w.-]+$/, entry.file + ': folder/name');
    assert.ok(entry.url.endsWith('/' + path.posix.basename(entry.file)), entry.file + ': the address ends with the file\'s name');
    assert.ok(!seen.has(entry.file)); seen.add(entry.file);
  }
  const total = MODELS.reduce((sum, e) => sum + e.bytes, 0);
  assert.equal(total, 223828412, 'the 224 MB the documents tell of');
});

test('nothing is missing in a folder that holds every file at its size', (t) => {
  const dir = tempDir(t);
  const list = [{ file: 'a/x.bin', bytes: 3 }, { file: 'b.bin', bytes: 0 }];
  fs.mkdirSync(path.join(dir, 'a'));
  fs.writeFileSync(path.join(dir, 'a', 'x.bin'), 'abc');
  assert.deepEqual(missing(dir, list), ['b.bin']);
  fs.writeFileSync(path.join(dir, 'b.bin'), '');
  assert.deepEqual(missing(dir, list), []);
  assert.deepEqual(missing(path.join(dir, 'no-such-folder'), list), ['a/x.bin', 'b.bin']);
});
