// Tests of the data folder: where it is, that it never lies inside the checkout, and what a fresh one holds.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { linkDir } from './links.js';
import os from 'node:os';
import path from 'node:path';
import { findDataFolder, prepareDataFolder, setAsideLine, TRYOUT_FOLDER } from '../store/data-folder.js';
import { realPathOf, isInside } from '../store/real-path.js';
import { writeJson } from '../store/json-file.js';
import { hasRawShape } from '../plain.js';

const WHOLE_PATH = 'The setting "dataDir" in config.json must be a whole folder path, such as C:\\Users\\you\\vr-room-data. Fix it, then start the bridge again.';
const CANNOT_REACH = 'The bridge cannot reach its data folder. Check the setting "dataDir" in config.json, then start the bridge again.';
const INSIDE = "The data folder must not lie inside the bridge's code folder, because that folder is public. Set \"dataDir\" in config.json to a folder outside it, then start the bridge again.";

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'data-folder-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the data folder is vr-room-data in the home folder unless dataDir names another', (t) => {
  const tmp = tmpDir(t);
  const real = fs.realpathSync(tmp);
  const home = path.join(tmp, 'home');
  const checkout = path.join(tmp, 'checkout');
  fs.mkdirSync(home);
  fs.mkdirSync(checkout);
  assert.deepEqual(findDataFolder({ dataDir: '', home, checkout }), { dir: path.join(real, 'home', 'vr-room-data') });
  assert.deepEqual(findDataFolder({ dataDir: path.join(tmp, 'elsewhere', 'data'), home, checkout }), {
    dir: path.join(real, 'elsewhere', 'data'),
  });
  assert.deepEqual(fs.readdirSync(home), []);
  assert.ok(!fs.existsSync(path.join(tmp, 'elsewhere')));
});

test('a relative dataDir, and one that cannot be reached, are refused', (t) => {
  const tmp = tmpDir(t);
  const home = path.join(tmp, 'home');
  const checkout = path.join(tmp, 'checkout');
  fs.mkdirSync(home);
  fs.mkdirSync(checkout);
  assert.deepEqual(findDataFolder({ dataDir: 'data', home, checkout }), { refused: WHOLE_PATH });
  const denied = () => {
    throw Object.assign(new Error('no'), { code: 'EACCES' });
  };
  assert.deepEqual(
    findDataFolder({ dataDir: 'C:\\Users\\you\\data', home, checkout }, { path: path.win32, realpath: denied }),
    { refused: CANNOT_REACH },
  );
});

test('a data folder inside the checkout is refused, through a link and through .. as well', (t) => {
  const tmp = tmpDir(t);
  const real = fs.realpathSync(tmp);
  const home = path.join(tmp, 'home');
  const checkout = path.join(tmp, 'checkout');
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(checkout, 'bridge'), { recursive: true });
  fs.mkdirSync(path.join(checkout, 'sub'));
  fs.mkdirSync(path.join(tmp, 'outside'));
  linkDir(path.join(checkout, 'sub'), path.join(tmp, 'link-in'));
  linkDir(path.join(tmp, 'outside'), path.join(checkout, 'out'));
  const refused = [
    path.join(checkout, 'bridge', 'data'),
    checkout,
    path.join(tmp, 'link-in', 'data'),
    `${tmp}/home/../checkout/x`,
  ];
  // Built by hand: path.join would take the .. out before the link is followed. On POSIX the link is followed first, so
  // link-in/.. is the checkout. Windows (the OS itself, not just Node) resolves .. textually, so link-in/../x means <tmp>/x,
  // which really is outside the checkout and is rightly accepted there; the assertion only makes sense off Windows.
  if (process.platform !== 'win32') refused.push(`${tmp}/link-in/../x`);
  for (const dataDir of refused) {
    assert.deepEqual(findDataFolder({ dataDir, home, checkout }), { refused: INSIDE }, dataDir);
  }
  assert.deepEqual(findDataFolder({ dataDir: path.join(tmp, 'checkout-data'), home, checkout }), {
    dir: path.join(real, 'checkout-data'),
  });
  assert.deepEqual(findDataFolder({ dataDir: path.join(checkout, 'out', 'data'), home, checkout }), {
    dir: path.join(real, 'outside', 'data'),
  });
});

test('on Windows, upper and lower case, links and other drives do not fool the rule', () => {
  const w = path.win32;
  const existing = ['c:\\', 'c:\\users', 'c:\\users\\you', 'c:\\users\\you\\vr', 'd:\\'];
  const realpath = (p) => {
    const k = w.resolve(p).toLowerCase();
    if (k === 'd:\\link') return 'C:\\Users\\you\\vr\\bridge';
    if (existing.includes(k)) return w.resolve(p);
    throw Object.assign(new Error('missing'), { code: 'ENOENT' });
  };
  const where = { home: 'C:\\Users\\you', checkout: 'C:\\Users\\you\\vr' };
  const find = (dataDir) => findDataFolder({ dataDir, ...where }, { path: w, realpath });
  for (const dataDir of ['c:\\USERS\\you\\VR\\data', 'C:\\Users\\you\\vr', 'D:\\link\\data']) {
    assert.deepEqual(find(dataDir), { refused: INSIDE }, dataDir);
  }
  assert.deepEqual(find('D:\\vr-room-data'), { dir: 'D:\\vr-room-data' });
  assert.deepEqual(find('C:\\Users\\you\\vr-data'), { dir: 'C:\\Users\\you\\vr-data' });
  assert.deepEqual(find('C:\\Users\\you\\vr\\..\\vr-room-data'), { dir: 'C:\\Users\\you\\vr-room-data' });
  assert.deepEqual(find('E:\\data'), { refused: CANNOT_REACH });
  assert.deepEqual(find(''), { dir: 'C:\\Users\\you\\vr-room-data' });
});

test('isInside and realPathOf at their edges', () => {
  assert.equal(isInside('/a/b', '/a/b'), true);
  assert.equal(isInside('/a/b/c', '/a/b'), true);
  assert.equal(isInside('/a/b/..c', '/a/b'), true);
  assert.equal(isInside('/a/bc', '/a/b'), false);
  assert.equal(isInside('/a', '/a/b'), false);
  assert.equal(isInside('D:\\a', 'C:\\a', path.win32), false);
  assert.equal(isInside('c:\\A\\b', 'C:\\a', path.win32), true);
  assert.equal(realPathOf('relative'), null);
  assert.equal(realPathOf(''), null);
  assert.equal(realPathOf(5), null);
});

test('a link that points nowhere cannot be resolved', (t) => {
  const w = path.win32;
  const there = new Set(['c:\\', 'c:\\users', 'c:\\users\\you', 'c:\\users\\you\\out']);
  const links = new Set(['c:\\users\\you\\out\\dang']);
  const key = (p) => w.resolve(p).toLowerCase();
  const stand = {
    path: w,
    realpath(p) {
      if (there.has(key(p))) return w.resolve(p);
      throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    },
    lstat(p) {
      if (there.has(key(p)) || links.has(key(p))) return {};
      throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    },
  };
  assert.equal(realPathOf('C:\\Users\\you\\out\\dang', stand), null);
  assert.equal(realPathOf('C:\\Users\\you\\out\\dang\\data', stand), null);
  assert.equal(realPathOf('C:\\Users\\you\\out\\new\\deeper', stand), 'C:\\Users\\you\\out\\new\\deeper');
  const odd = { ...stand, lstat: () => { throw Object.assign(new Error('no'), { code: 'EACCES' }); } };
  assert.equal(realPathOf('C:\\Users\\you\\out\\new', odd), null);

  const tmp = tmpDir(t);
  const real = fs.realpathSync(tmp);
  fs.mkdirSync(path.join(tmp, 'out'));
  fs.mkdirSync(path.join(tmp, 'co'));
  try {
    linkDir(path.join(tmp, 'co', 'new'), path.join(tmp, 'out', 'dang'));
  } catch {
    t.skip('this system does not allow links');
    return;
  }
  assert.equal(realPathOf(path.join(tmp, 'out', 'dang')), null);
  assert.equal(realPathOf(path.join(tmp, 'out', 'dang', 'data')), null);
  assert.equal(realPathOf(path.join(tmp, 'out', 'missing', 'x')), path.join(real, 'out', 'missing', 'x'));
  assert.deepEqual(findDataFolder({ dataDir: path.join(tmp, 'out', 'dang', 'data'), home: tmp, checkout: path.join(tmp, 'co') }), {
    refused: CANNOT_REACH,
  });
});

test('a fresh data folder holds rooms, trash and logs, and no store.json until the rooms are opened', async (t) => {
  const dir = path.join(tmpDir(t), 'data');
  const answer = await prepareDataFolder(dir);
  assert.deepEqual(answer, { store: null, setAside: [] });
  assert.deepEqual(fs.readdirSync(dir).sort(), ['logs', 'rooms', 'trash']);
});

test('a second start keeps what is there', async (t) => {
  const dir = path.join(tmpDir(t), 'data');
  await prepareDataFolder(dir);
  await writeJson(path.join(dir, 'store.json'), { homeRoomId: 'rm_aaaaaaaaaa', rooms: ['rm_aaaaaaaaaa'] });
  fs.mkdirSync(path.join(dir, 'rooms', 'rm_aaaaaaaaaa'));
  fs.writeFileSync(path.join(dir, 'rooms', 'rm_aaaaaaaaaa', 'room.json'), '{}');
  const again = await prepareDataFolder(dir);
  assert.deepEqual(again, { store: { schema: 1, homeRoomId: 'rm_aaaaaaaaaa', rooms: ['rm_aaaaaaaaaa'] }, setAside: [] });
  assert.ok(fs.existsSync(path.join(dir, 'rooms', 'rm_aaaaaaaaaa', 'room.json')));
});

test('a broken store.json at the start is set aside and named, and no fresh one is written before the rooms are opened', async (t) => {
  const dir = path.join(tmpDir(t), 'data');
  fs.mkdirSync(dir);
  const broken = '{"schema": 1, "rooms": [';
  fs.writeFileSync(path.join(dir, 'store.json'), broken);
  const answer = await prepareDataFolder(dir);
  assert.deepEqual(answer, { store: null, setAside: [path.join(dir, 'store.json.broken')] });
  assert.equal(fs.existsSync(path.join(dir, 'store.json')), false, 'openRooms writes the new list, after it has looked');
  assert.equal(fs.readFileSync(path.join(dir, 'store.json.broken'), 'utf8'), broken);
  const line = setAsideLine(dir, path.join(dir, 'store.json.broken'));
  assert.equal(
    line,
    'The bridge could not read store.json in its data folder. It kept that file as store.json.broken and started with a fresh one. You can go on as usual.',
  );
  assert.ok(!line.includes(dir));
  assert.equal(hasRawShape(line), false);

  fs.writeFileSync(path.join(dir, 'store.json'), broken);
  const second = await prepareDataFolder(dir);
  assert.deepEqual(second.setAside, [path.join(dir, 'store.json.broken-2')]);
  assert.ok(setAsideLine(dir, second.setAside[0]).includes('store.json.broken-2'));

  const nested = setAsideLine(dir, path.join(dir, 'rooms', 'rm_aaaaaaaaaa', 'room.json.broken'));
  assert.ok(nested.includes('rooms/rm_aaaaaaaaaa/room.json in'));
  assert.ok(nested.includes('rooms/rm_aaaaaaaaaa/room.json.broken'));
});

test('a write that stopped before its rename leaves the last good store', async (t) => {
  const dir = path.join(tmpDir(t), 'data');
  fs.mkdirSync(dir);
  await writeJson(path.join(dir, 'store.json'), { homeRoomId: 'rm_aaaaaaaaaa', rooms: [] });
  fs.writeFileSync(path.join(dir, 'store.json.tmp'), '{"schema": 1, "homeRo');
  const answer = await prepareDataFolder(dir);
  assert.deepEqual(answer, { store: { schema: 1, homeRoomId: 'rm_aaaaaaaaaa', rooms: [] }, setAside: [] });
});

test('the try-out world gets a data folder of its own inside the real one', async (t) => {
  const dir = path.join(tmpDir(t), 'data');
  assert.equal(TRYOUT_FOLDER, 'tryout');
  await prepareDataFolder(dir);
  await prepareDataFolder(path.join(dir, TRYOUT_FOLDER));
  assert.deepEqual(fs.readdirSync(path.join(dir, TRYOUT_FOLDER)).sort(), ['logs', 'rooms', 'trash']);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['logs', 'rooms', 'trash', 'tryout']);
});
