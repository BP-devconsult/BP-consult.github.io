// The data folder's JSON files: written whole or not at all, with a schema number, and never lost to a broken file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SCHEMA, readJson, writeJson } from '../store/json-file.js';

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-json-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('a written file starts with the schema number, uses two-space indents and ends with a line break', async (t) => {
  const file = path.join(folder(t), 'deep', 'store.json');
  await writeJson(file, { homeRoomId: 'rm_aaaaaaaaaa', schema: 99 });
  assert.equal(SCHEMA, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), '{\n  "schema": 1,\n  "homeRoomId": "rm_aaaaaaaaaa"\n}\n');
  assert.deepEqual(await readJson(file), { value: { schema: 1, homeRoomId: 'rm_aaaaaaaaaa' }, setAside: null });
});

test('a write that stops before the rename leaves the old file', async (t) => {
  const file = path.join(folder(t), 'store.json');
  await writeJson(file, { n: 1 });
  const failing = { ...fsp, rename: async () => { throw new Error('the power went out'); } };
  await assert.rejects(writeJson(file, { n: 2 }, { io: { fs: failing } }));
  assert.deepEqual((await readJson(file)).value, { schema: 1, n: 1 });
  await writeJson(file, { n: 3 }); // neither the failed write nor its leftover .tmp holds up the next one
  assert.deepEqual((await readJson(file)).value, { schema: 1, n: 3 });
});

test('a missing file reads as nothing, and nothing is set aside', async (t) => {
  assert.deepEqual(await readJson(path.join(folder(t), 'none.json')), { value: null, setAside: null });
});

test('an older schema number is migrated and saved', async (t) => {
  const file = path.join(folder(t), 'preferences.json');
  fs.writeFileSync(file, JSON.stringify({ schema: 1, voice: 'amy' }));
  const got = await readJson(file, { schema: 2, migrate: (value, from) => ({ ...value, from, textSize: 1 }) });
  assert.deepEqual(got, { value: { schema: 2, voice: 'amy', from: 1, textSize: 1 }, setAside: null });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { schema: 2, voice: 'amy', from: 1, textSize: 1 });
});

test('a file that is not JSON is renamed to <name>.broken and setAside names it', async (t) => {
  const file = path.join(folder(t), 'store.json');
  fs.writeFileSync(file, '{"schema": 1, "rooms": [');
  assert.deepEqual(await readJson(file), { value: null, setAside: file + '.broken' });
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.readFileSync(file + '.broken', 'utf8'), '{"schema": 1, "rooms": [');
});

test('a second broken file does not overwrite the first', async (t) => {
  const file = path.join(folder(t), 'store.json');
  fs.writeFileSync(file, 'first');
  await readJson(file);
  fs.writeFileSync(file, 'second');
  assert.equal((await readJson(file)).setAside, file + '.broken-2');
  assert.equal(fs.readFileSync(file + '.broken', 'utf8'), 'first');
  assert.equal(fs.readFileSync(file + '.broken-2', 'utf8'), 'second');
});

test('a newer schema number, no schema number, a schema that is no whole number and a list are set aside', async (t) => {
  const dir = folder(t);
  const texts = ['{"schema": 5}', '{"rooms": []}', '{"schema": 1.5}', '{"schema": 0}', '{"schema": "1"}', '[1, 2]', '"text"', 'null'];
  for (let i = 0; i < texts.length; i++) {
    const file = path.join(dir, `f${i}.json`);
    fs.writeFileSync(file, texts[i]);
    assert.deepEqual(await readJson(file), { value: null, setAside: file + '.broken' }, texts[i]);
  }
});

test('an older file with no way to migrate it is set aside', async (t) => {
  const file = path.join(folder(t), 'store.json');
  fs.writeFileSync(file, '{"schema": 1}');
  assert.deepEqual(await readJson(file, { schema: 2 }), { value: null, setAside: file + '.broken' });
});

test('writes to one file happen one after the other, and the last one asked wins', async (t) => {
  const file = path.join(folder(t), 'placements.json');
  await Promise.all([1, 2, 3, 4, 5].map((n) => writeJson(file, { n })));
  assert.deepEqual((await readJson(file)).value, { schema: 1, n: 5 });
  assert.equal(fs.existsSync(file + '.tmp'), false);
});

test('what is not a plain object cannot be written', async (t) => {
  const file = path.join(folder(t), 'x.json');
  for (const bad of [null, [1], 'text', 5, undefined]) await assert.rejects(writeJson(file, bad), TypeError);
  assert.equal(fs.existsSync(file), false);
});
