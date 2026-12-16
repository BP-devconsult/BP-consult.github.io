// The preferences store: rules, grants, settings, and what a room may change. Each test has a data folder of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FRESH_PREFERENCES, PREFERENCES_FILE, openPreferences } from '../store/preferences.js';
import { check } from '../../shared/shape.js';
import { RECORDS } from '../../shared/protocol.js';

const NOW = Date.parse('2026-12-16T02:00:00.000Z');
const AG = 'ag_aaaaaaaaaa';
const FOLDER = 'C:\\Users\\you\\projects';

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function ruleIds() {
  let n = 0;
  return () => 'ru_' + 'abcdefghij'[n++].repeat(10);
}
const open = (dir, extra = {}) => openPreferences({ dir, newRuleId: ruleIds(), now: () => NOW, ...extra });
const onDisk = (dir) => JSON.parse(fs.readFileSync(path.join(dir, PREFERENCES_FILE), 'utf8'));
const rule = (id, tool = 'Bash') => ({ id, agentId: AG, tool, folder: 'C:\\x' });

test('a fresh store holds the fresh preferences and writes nothing', async (t) => {
  const dir = folder(t);
  const prefs = await open(dir);
  assert.deepEqual(prefs.get(), { settings: {}, defaultSpots: {}, rules: [], grants: [], handsOff: false });
  assert.equal(check(prefs.get(), RECORDS.Preferences), null);
  assert.deepEqual(prefs.rules(), []);
  assert.equal(fs.existsSync(path.join(dir, PREFERENCES_FILE)), false);
  assert.equal(PREFERENCES_FILE, 'preferences.json');
  assert.ok(Object.isFrozen(FRESH_PREFERENCES.rules));
});

test('a rule is added once, kept on disk, and found again after a restart', async (t) => {
  const dir = folder(t);
  const prefs = await open(dir);
  const heard = [];
  prefs.onChange((p) => heard.push(p));
  const want = { id: 'ru_aaaaaaaaaa', agentId: AG, tool: 'Bash', folder: FOLDER };
  assert.deepEqual(await prefs.addRule({ agentId: AG, tool: 'Bash', folder: FOLDER }), want);
  assert.deepEqual(onDisk(dir), { schema: 1, settings: {}, defaultSpots: {}, rules: [want], grants: [], handsOff: false });
  assert.deepEqual(await prefs.addRule({ agentId: AG, tool: 'Bash', folder: FOLDER }), want);
  assert.equal(prefs.rules().length, 1);
  assert.equal(heard.length, 1);
  assert.deepEqual((await open(dir)).rules(), [want]);
});

test('addRule refuses what is not a rule', async (t) => {
  const dir = folder(t);
  const prefs = await open(dir);
  for (const bad of [{ agentId: 'bob', tool: 'Bash', folder: 'C:\\x' }, { agentId: AG, tool: '', folder: 'C:\\x' },
    { agentId: AG, tool: 'Bash', folder: 5 }, {}]) {
    await assert.rejects(prefs.addRule(bad), TypeError);
  }
  assert.deepEqual(prefs.rules(), []);
  assert.equal(fs.existsSync(path.join(dir, PREFERENCES_FILE)), false);
});

test('removeRule takes one rule out', async (t) => {
  const dir = folder(t);
  const prefs = await open(dir);
  await prefs.addRule({ agentId: AG, tool: 'A', folder: 'C:\\x' });
  await prefs.addRule({ agentId: AG, tool: 'B', folder: 'C:\\x' });
  let heard = 0;
  prefs.onChange(() => { heard += 1; });
  assert.equal(await prefs.removeRule('ru_aaaaaaaaaa'), true);
  assert.deepEqual(prefs.rules().map((r) => r.id), ['ru_bbbbbbbbbb']);
  assert.deepEqual(onDisk(dir).rules.map((r) => r.id), ['ru_bbbbbbbbbb']);
  assert.equal(heard, 1);
  assert.equal(await prefs.removeRule('ru_aaaaaaaaaa'), false);
  assert.equal(await prefs.removeRule('nope'), false);
  assert.equal(heard, 1);
});

test('a room may make the list of rules shorter, never longer', async (t) => {
  const prefs = await open(folder(t));
  await prefs.addRule({ agentId: AG, tool: 'A', folder: 'C:\\x' });
  await prefs.addRule({ agentId: AG, tool: 'B', folder: 'C:\\x' });
  const kept = prefs.rules()[1];
  let answer = await prefs.change({ rules: [{ id: 'ru_bbbbbbbbbb', agentId: AG, tool: 'Bash', folder: 'C:\\other' }] });
  assert.equal(answer.changed, true);
  assert.deepEqual(answer.preferences.rules, [kept]);
  answer = await prefs.change({ rules: [{ id: 'ru_bbbbbbbbbb' }, rule('ru_cccccccccc', 'Write'), 'ru_aaaaaaaaaa', null] });
  assert.equal(answer.changed, false);
  assert.deepEqual(prefs.rules(), [kept]);
  await prefs.change({ rules: [] });
  assert.deepEqual(prefs.rules(), []);
});

test('grants are taken back the same way, and a grant whose time is over is dropped at the start', async (t) => {
  const dir = folder(t);
  const grant = (id, until) => ({ id, agentId: AG, right: 'open_many', until });
  fs.writeFileSync(path.join(dir, PREFERENCES_FILE), JSON.stringify({ schema: 1, settings: {}, defaultSpots: {}, rules: [], handsOff: false,
    grants: [grant('gr_aaaaaaaaaa', '2026-12-16T03:00:00.000Z'), grant('gr_bbbbbbbbbb', '2026-12-16T01:00:00.000Z')] }));
  const prefs = await open(dir);
  assert.deepEqual(prefs.get().grants.map((g) => g.id), ['gr_aaaaaaaaaa']);
  assert.deepEqual(onDisk(dir).grants.map((g) => g.id), ['gr_aaaaaaaaaa']);
  assert.equal((await prefs.change({ grants: [] })).changed, true);
  assert.deepEqual(prefs.get().grants, []);
  assert.equal((await prefs.change({ grants: [grant('gr_cccccccccc', '2027-01-01T00:00:00.000Z')] })).changed, false);
  assert.deepEqual(prefs.get().grants, []);
});

test("settings and default spots are laid over key by key, and handsOff is not the room's to change", async (t) => {
  const dir = folder(t);
  const prefs = await open(dir);
  await prefs.change({ settings: { textSize: 1.2 } });
  const spot = { pos: [0, 1.5, -1], rot: [0, 0, 0, 1], size: [0.8, 0.6] };
  await prefs.change({ settings: { voice: 'af_heart' }, defaultSpots: { code: spot }, handsOff: true, color: 'red' });
  assert.deepEqual(prefs.get(), { settings: { textSize: 1.2, voice: 'af_heart' }, defaultSpots: { code: spot }, rules: [], grants: [], handsOff: false });
  const before = fs.statSync(path.join(dir, PREFERENCES_FILE)).mtimeMs;
  assert.equal((await prefs.change({ settings: { textSize: 1.2 } })).changed, false);
  assert.equal(fs.statSync(path.join(dir, PREFERENCES_FILE)).mtimeMs, before);
  for (const bad of [null, 5, [], { settings: 'big', rules: 'none' }]) assert.equal((await prefs.change(bad)).changed, false);
});

test('onChange hears every real change, a throwing listener does not stop the others, and it can be taken off', async (t) => {
  const prefs = await open(folder(t));
  const heard = [];
  prefs.onChange(() => { throw new Error('boom'); });
  const off = prefs.onChange((p) => heard.push({ p, now: prefs.get() }));
  await prefs.addRule({ agentId: AG, tool: 'Bash', folder: 'C:\\x' });
  await prefs.change({ settings: { a: 1 } });
  await prefs.removeRule('ru_aaaaaaaaaa');
  assert.equal(heard.length, 3);
  for (const { p, now } of heard) assert.deepEqual(p, now);
  heard[2].p.settings.a = 99;
  assert.equal(prefs.get().settings.a, 1);
  off();
  await prefs.change({ settings: { a: 2 } });
  assert.equal(heard.length, 3);
});

test('a broken preferences.json is set aside and named, and the store starts fresh', async (t) => {
  const dir = folder(t);
  fs.writeFileSync(path.join(dir, PREFERENCES_FILE), '{"rules": [');
  const log = [];
  const prefs = await open(dir, { log: (line) => log.push(line) });
  assert.deepEqual(prefs.get(), FRESH_PREFERENCES);
  assert.equal(fs.readFileSync(path.join(dir, 'preferences.json.broken'), 'utf8'), '{"rules": [');
  assert.deepEqual(log, ['The bridge could not read preferences.json in its data folder. It kept that file as preferences.json.broken and started with a fresh one. You can go on as usual.']);
});

test('parts of a file that do not fit are replaced, entries that do not fit are dropped', async (t) => {
  const dir = folder(t);
  const good = { id: 'ru_aaaaaaaaaa', agentId: AG, tool: 'Bash', folder: 'C:\\x' };
  fs.writeFileSync(path.join(dir, PREFERENCES_FILE), JSON.stringify({ schema: 1, settings: 'loud', defaultSpots: {},
    rules: [good, { id: 'ru_bbbbbbbbbb', agentId: 'nobody', tool: 'Bash', folder: 'C:\\x' }], grants: 5, handsOff: 'no' }));
  const prefs = await open(dir);
  const want = { settings: {}, defaultSpots: {}, rules: [good], grants: [], handsOff: false };
  assert.deepEqual(prefs.get(), want);
  assert.deepEqual(onDisk(dir), { schema: 1, ...want });
});

test('changes run one after the other', async (t) => {
  const dir = folder(t);
  const prefs = await open(dir);
  await Promise.all([
    prefs.addRule({ agentId: AG, tool: 'A', folder: 'C:\\x' }), // ru_aaaaaaaaaa
    prefs.addRule({ agentId: AG, tool: 'B', folder: 'C:\\x' }), // ru_bbbbbbbbbb
    prefs.addRule({ agentId: AG, tool: 'C', folder: 'C:\\x' }), // ru_cccccccccc
    prefs.removeRule('ru_bbbbbbbbbb'),
  ]);
  assert.deepEqual(prefs.rules().map((r) => r.tool), ['A', 'C']);
  assert.deepEqual(onDisk(dir).rules.map((r) => r.tool), ['A', 'C']);
});
