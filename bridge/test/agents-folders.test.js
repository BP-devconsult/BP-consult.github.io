// Tests of the path rule for agents (break-it tests: a folder outside the list is refused however it is spelled).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { linkDir } from './links.js';
import os from 'node:os';
import path from 'node:path';
import { createFolderRule, SHUT } from '../agents/folders.js';
import { hasRawShape } from '../plain.js';

const NOT_WHOLE = 'That is not a whole folder path. Pick a folder from the list.';
const UNREACHABLE = 'The bridge cannot reach that folder. Pick a folder from the list.';
const IN_DATA = "Agents may not work in the room's data folder. Pick a folder from the list.";
const IN_CODE = "Agents may not work in the room's own code folder. Pick a folder from the list.";
const NOT_LISTED =
  'That folder is not on the list of folders agents may work in. Add it to "folders" in config.json on the PC, restart the bridge, then try again.';
const NOT_FOLDER = (n) => `Entry ${n} of "folders" in config.json is not a folder on this PC, so agents cannot use it.`;
const ENTRY_CODE = (n) => `Entry ${n} of "folders" in config.json lies inside the room's own code folder, so agents cannot use it.`;
const ENTRY_DATA = (n) => `Entry ${n} of "folders" in config.json lies inside the room's data folder, so agents cannot use it.`;

const w = path.win32;
const EXISTS = new Set([
  'c:\\', 'c:\\users', 'c:\\users\\you', 'c:\\users\\you\\projects', 'c:\\users\\you\\projects\\app',
  'c:\\users\\you\\secret', 'c:\\users\\you\\vr', 'c:\\users\\you\\vr\\bridge', 'c:\\users\\you\\vr-room-data', 'd:\\', 'd:\\work',
]);
const LINKS = new Map([
  ['c:\\users\\you\\projects\\out', 'C:\\Users\\you\\secret'],
  ['c:\\users\\you\\projects\\code', 'C:\\Users\\you\\vr'],
  ['d:\\shortcut', 'C:\\Users\\you\\projects'],
]);
function realpath(p) {
  const k = w.resolve(p).toLowerCase();
  if (LINKS.has(k)) return LINKS.get(k);
  if (EXISTS.has(k)) return w.resolve(p);
  throw Object.assign(new Error('missing'), { code: 'ENOENT' });
}
const WIN = { folders: ['C:\\Users\\you\\projects', 'D:\\work'], dataDir: 'C:\\Users\\you\\vr-room-data', checkout: 'C:\\Users\\you\\vr' };
const winRule = (where = WIN) => createFolderRule(where, { path: w, realpath });

/** The real setting: folders and links under a temp folder. */
function realSetting(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'folders-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const real = fs.realpathSync(tmp);
  for (const d of ['projects/app', 'secret', 'code/bridge', 'data']) fs.mkdirSync(path.join(tmp, d), { recursive: true });
  linkDir(path.join(tmp, 'secret'), path.join(tmp, 'projects', 'out'));
  linkDir(path.join(tmp, 'code'), path.join(tmp, 'projects', 'code'));
  const rule = createFolderRule({ folders: [path.join(tmp, 'projects')], dataDir: path.join(tmp, 'data'), checkout: path.join(tmp, 'code') });
  return { tmp, real, rule };
}

test('a folder on the list and what lies inside it are allowed, also before it exists', (t) => {
  const rule = winRule();
  assert.deepEqual(rule.check('C:\\Users\\you\\projects'), { ok: true, path: 'C:\\Users\\you\\projects' });
  assert.deepEqual(rule.check('C:\\Users\\you\\projects\\app'), { ok: true, path: 'C:\\Users\\you\\projects\\app' });
  assert.deepEqual(rule.check('C:\\Users\\you\\projects\\new\\deeper'), { ok: true, path: 'C:\\Users\\you\\projects\\new\\deeper' });
  assert.equal(rule.check('D:\\work\\x').ok, true);
  assert.deepEqual(rule.check('D:\\shortcut\\app'), { ok: true, path: 'C:\\Users\\you\\projects\\app' });
  const { tmp, real, rule: realRule } = realSetting(t);
  assert.deepEqual(realRule.check(path.join(tmp, 'projects', 'app')), { ok: true, path: path.join(real, 'projects', 'app') });
  assert.deepEqual(realRule.check(path.join(tmp, 'projects', 'new')), { ok: true, path: path.join(real, 'projects', 'new') });
});

test('on Windows, upper and lower case do not matter', () => {
  const rule = winRule();
  assert.equal(rule.check('c:\\USERS\\you\\PROJECTS\\app').ok, true);
  assert.deepEqual(rule.check('C:\\USERS\\YOU\\SECRET'), { ok: false, reason: NOT_LISTED });
});

test('break-it: a folder outside the list is refused however it is spelled', (t) => {
  const rule = winRule();
  const rows = [
    ['C:\\Users\\you\\secret', NOT_LISTED],
    ['C:\\Users\\you\\projects\\..\\secret', NOT_LISTED],
    ['C:\\Users\\you\\projects\\app\\..\\..\\secret\\x', NOT_LISTED],
    ['C:\\Users\\you\\projects\\out\\x', NOT_LISTED],
    ['C:\\Users\\you\\projects-evil', NOT_LISTED],
    ['E:\\projects', UNREACHABLE],
    ['D:\\elsewhere', NOT_LISTED],
    ['projects\\app', NOT_WHOLE],
    ['', NOT_WHOLE],
    [5, NOT_WHOLE],
    [null, NOT_WHOLE],
  ];
  for (const [asked, reason] of rows) {
    assert.deepEqual(rule.check(asked), { ok: false, reason }, String(asked));
    assert.ok(!reason.includes('secret'));
  }
  const { tmp, rule: realRule } = realSetting(t);
  const realRows = [
    path.join(tmp, 'secret'),
    `${tmp}/projects/../secret`,
    path.join(tmp, 'projects', 'out'),
    path.join(tmp, 'projects', 'out', 'new'),
  ];
  for (const asked of realRows) assert.deepEqual(realRule.check(asked), { ok: false, reason: NOT_LISTED }, asked);
});

test('break-it: the data folder and the code folder stay shut, also through a listed folder or a link', (t) => {
  const rule = winRule();
  assert.deepEqual(rule.check('C:\\Users\\you\\vr-room-data'), { ok: false, reason: IN_DATA });
  assert.deepEqual(rule.check('C:\\Users\\you\\vr-room-data\\rooms'), { ok: false, reason: IN_DATA });
  assert.deepEqual(rule.check('C:\\Users\\you\\vr\\bridge'), { ok: false, reason: IN_CODE });
  assert.deepEqual(rule.check('C:\\Users\\you\\projects\\code\\bridge'), { ok: false, reason: IN_CODE });
  const wide = winRule({ ...WIN, folders: ['C:\\Users\\you'] });
  assert.deepEqual(wide.check('C:\\Users\\you\\vr\\bridge'), { ok: false, reason: IN_CODE });
  assert.deepEqual(wide.check('c:\\users\\you\\VR-ROOM-DATA\\store.json'), { ok: false, reason: IN_DATA });
  assert.deepEqual(wide.check('C:\\Users\\you\\secret'), { ok: false, reason: NOT_LISTED });
  const { tmp, rule: realRule } = realSetting(t);
  assert.deepEqual(realRule.check(path.join(tmp, 'projects', 'code', 'bridge')), { ok: false, reason: IN_CODE });
});

test('the list leaves out what cannot be used, and says why without the path', () => {
  const rule = winRule({
    ...WIN,
    folders: [
      'C:\\Users\\you\\projects', 'C:\\Users\\you\\missing', 'relative\\folder', 'C:\\Users\\you\\vr\\bridge',
      'C:\\Users\\you\\vr-room-data', 'c:\\users\\you\\PROJECTS', 'D:\\shortcut', 'D:\\work',
    ],
  });
  const expected = [{ path: 'C:\\Users\\you\\projects', name: 'projects' }, { path: 'D:\\work', name: 'work' }];
  assert.deepEqual(rule.list(), expected);
  assert.deepEqual(rule.problems, [NOT_FOLDER(2), NOT_FOLDER(3), ENTRY_CODE(4), ENTRY_DATA(5)]);
  assert.ok(!JSON.stringify(rule.problems).includes('missing'));
  rule.list().push({ path: 'x', name: 'x' });
  rule.list()[0].name = 'changed';
  assert.deepEqual(rule.list(), expected);
});

test('no folders means no agent can work anywhere', () => {
  const rule = winRule({ ...WIN, folders: [] });
  assert.deepEqual(rule.list(), []);
  assert.deepEqual(rule.check('C:\\Users\\you\\projects'), { ok: false, reason: NOT_LISTED });
});

test('every sentence reads as plain words', () => {
  const all = [
    NOT_WHOLE, UNREACHABLE, IN_DATA, IN_CODE, NOT_LISTED, NOT_FOLDER(1), ENTRY_CODE(1), ENTRY_DATA(1),
    ...winRule().problems,
  ];
  const rule = winRule();
  for (const asked of ['x', 'E:\\a', 'C:\\Users\\you\\vr', 'C:\\Users\\you\\vr-room-data', 'C:\\Users\\you\\secret']) {
    const answer = rule.check(asked);
    if (!answer.ok) all.push(answer.reason);
  }
  for (const sentence of all) {
    assert.equal(hasRawShape(sentence), false, sentence);
    assert.ok(!sentence.includes('\u2014'), sentence);
    assert.ok(sentence.endsWith('.'), sentence);
  }
});

test('break-it: a link that points nowhere is refused', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'folders-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  for (const d of ['projects', 'outside', 'data', 'code']) fs.mkdirSync(path.join(tmp, d));
  try {
    fs.symlinkSync(path.join(tmp, 'outside', 'newfile'), path.join(tmp, 'projects', 'dangle'));
  } catch {
    t.skip('this system does not allow links');
    return;
  }
  const rule = createFolderRule({ folders: [path.join(tmp, 'projects')], dataDir: path.join(tmp, 'data'), checkout: path.join(tmp, 'code') });
  assert.equal(rule.check(path.join(tmp, 'projects', 'dangle')).ok, false);
  assert.equal(rule.check(path.join(tmp, 'projects', 'dangle', 'x')).ok, false);
  assert.deepEqual(rule.check(path.join(tmp, 'projects', 'dangle')), { ok: false, reason: UNREACHABLE });
  assert.equal(rule.check(path.join(tmp, 'projects', 'fine', 'x')).ok, true);

  const lstat = (p) => {
    if (w.resolve(p).toLowerCase() === 'c:\\users\\you\\projects\\dangle') return {};
    throw Object.assign(new Error('missing'), { code: 'ENOENT' });
  };
  const win = createFolderRule(WIN, { path: w, realpath, lstat });
  assert.deepEqual(win.check('C:\\Users\\you\\projects\\dangle'), { ok: false, reason: UNREACHABLE });
  assert.deepEqual(win.check('C:\\Users\\you\\projects\\dangle\\x'), { ok: false, reason: UNREACHABLE });
  assert.equal(win.check('C:\\Users\\you\\projects\\other').ok, true);
});

test('a rule that cannot find its own folders is shut', () => {
  for (const where of [{ ...WIN, dataDir: 'vr-room-data' }, { ...WIN, checkout: 'vr' }, { ...WIN, dataDir: '' }]) {
    const rule = winRule(where);
    assert.deepEqual(rule.problems, [SHUT]);
    assert.deepEqual(rule.list(), []);
    assert.deepEqual(rule.check('C:\\Users\\you\\projects'), { ok: false, reason: SHUT });
    assert.deepEqual(rule.check('C:\\Users\\you\\projects\\app'), { ok: false, reason: SHUT });
  }
  assert.equal(hasRawShape(SHUT), false);
});

test('a folder that holds the data folder or the code is not listed', () => {
  const there = new Set(['c:\\', 'c:\\users', 'c:\\users\\you', 'c:\\users\\you\\code', 'c:\\users\\you\\code\\room',
    'c:\\users\\you\\vr-room-data', 'c:\\users\\you\\projects']);
  const real = (p) => {
    if (there.has(w.resolve(p).toLowerCase())) return w.resolve(p);
    throw Object.assign(new Error('missing'), { code: 'ENOENT' });
  };
  const where = {
    folders: ['C:\\Users\\you', 'C:\\Users\\you\\code', 'C:\\', 'C:\\Users\\you\\projects', 'C:\\Users\\you\\vr-room-data', 'C:\\Users\\you\\code\\room'],
    dataDir: 'C:\\Users\\you\\vr-room-data',
    checkout: 'C:\\Users\\you\\code\\room',
  };
  const rule = createFolderRule(where, { path: w, realpath: real });
  const HOLDS_CODE = (n) => `Folder ${n} in "folders" of bridge/config.json holds the room's own code, so agents cannot work in it. List the folders inside it that agents should work in.`;
  assert.deepEqual(rule.list(), [{ path: 'C:\\Users\\you\\projects', name: 'projects' }]);
  assert.deepEqual(rule.problems, [HOLDS_CODE(1), HOLDS_CODE(2), HOLDS_CODE(3), ENTRY_DATA(5), ENTRY_CODE(6)]);
  for (const asked of ['C:\\Users\\you', 'C:\\Users\\you\\code', 'C:\\']) assert.equal(rule.check(asked).ok, false, asked);
  assert.equal(rule.check('C:\\Users\\you\\projects\\app').ok, true);
  for (const sentence of rule.problems) {
    assert.equal(hasRawShape(sentence), false, sentence);
    assert.ok(!sentence.includes('\u2014'), sentence);
  }
});
