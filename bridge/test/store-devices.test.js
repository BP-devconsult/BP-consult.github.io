// Tests of the store of paired devices: fingerprints only, 30 days from the pairing, forgetting, broken files.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDevices, fingerprint } from '../store/devices.js';
import { writeJson } from '../store/json-file.js';

const START = Date.parse('2026-12-16T02:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

/** A store in a fresh temp folder, with a clock the test moves and tokens and ids handed out in order. */
function setup(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devices-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = { ms: START };
  const log = [];
  let tokens = 0;
  let ids = 0;
  const options = {
    dir,
    tokenDays: 30,
    now: () => clock.ms,
    newToken: () => `sample-token-${++tokens}`,
    newDeviceId: () => `dv_${'abcdefghij'[ids++].repeat(10)}`,
    log: (line) => log.push(line),
    ...extra,
  };
  const file = path.join(dir, 'devices.json');
  return { dir, clock, log, file, options, devices: createDevices(options), read: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
}

test('a paired device is kept with a fingerprint of its token, never the token', async (t) => {
  const s = setup(t);
  const answer = await s.devices.pair({ kind: 'headset', name: 'Quest' });
  assert.deepEqual(answer, { token: 'sample-token-1', deviceId: 'dv_aaaaaaaaaa', expiresAt: '2027-01-15T02:00:00.000Z' });
  assert.deepEqual(s.read(), {
    schema: 1,
    devices: [{
      id: 'dv_aaaaaaaaaa', kind: 'headset', name: 'Quest', tokenHash: fingerprint('sample-token-1'),
      pairedAt: '2026-12-16T02:00:00.000Z', expiresAt: '2027-01-15T02:00:00.000Z', lastSeenAt: '2026-12-16T02:00:00.000Z',
    }],
  });
  assert.ok(!fs.readFileSync(s.file, 'utf8').includes('sample-token-1'));
  assert.equal(fingerprint('sample-token-1'), crypto.createHash('sha256').update('sample-token-1', 'utf8').digest('hex'));
  assert.match(fingerprint('sample-token-1'), /^[0-9a-f]{64}$/);
});

test('a restart keeps the pairing', async (t) => {
  const s = setup(t);
  await s.devices.pair({ kind: 'headset', name: 'Quest' });
  s.clock.ms += 60 * 60 * 1000;
  const again = createDevices(s.options);
  const device = await again.hello('sample-token-1');
  assert.equal(device.id, 'dv_aaaaaaaaaa');
  assert.equal(device.lastSeenAt, '2026-12-16T03:00:00.000Z');
  assert.equal(s.read().devices[0].lastSeenAt, '2026-12-16T03:00:00.000Z');
  assert.equal(s.read().devices[0].expiresAt, '2027-01-15T02:00:00.000Z');
});

test('day 31 asks for a new code', async (t) => {
  for (const days of [30, 1]) {
    const s = setup(t, { tokenDays: days });
    await s.devices.pair({ kind: 'headset', name: 'Quest' });
    s.clock.ms = START + days * DAY - 1;
    assert.equal((await s.devices.hello('sample-token-1')).id, 'dv_aaaaaaaaaa');
    s.clock.ms = START + days * DAY;
    assert.equal(await s.devices.hello('sample-token-1'), null);
    assert.deepEqual(s.read().devices, []);
    assert.equal(await s.devices.hello('sample-token-1'), null);
  }
});

test('a wrong token, no token, or a token of another kind is not let in', async (t) => {
  const s = setup(t);
  await s.devices.pair({ kind: 'headset', name: 'Quest' });
  const before = fs.readFileSync(s.file, 'utf8');
  for (const token of ['sample-token-9', '', 5, undefined, fingerprint('sample-token-1')]) {
    assert.equal(await s.devices.hello(token), null, String(token));
  }
  assert.equal(fs.readFileSync(s.file, 'utf8'), before);
});

test('forget all devices', async (t) => {
  const s = setup(t);
  await s.devices.pair({ kind: 'headset', name: 'Quest' });
  await s.devices.pair({ kind: 'phone', name: 'Pixel' });
  assert.equal(await s.devices.forgetAll(), 2);
  assert.equal(await s.devices.hello('sample-token-1'), null);
  assert.equal(await s.devices.hello('sample-token-2'), null);
  assert.deepEqual(s.read().devices, []);
  assert.equal(await s.devices.forgetAll(), 0);
});

test('a change of the file on the PC counts at once', async (t) => {
  const s = setup(t);
  await s.devices.pair({ kind: 'headset', name: 'Quest' });
  await writeJson(s.file, { devices: [] });
  assert.equal(await s.devices.hello('sample-token-1'), null);
});

test('a broken devices.json is set aside and named, and nobody is let in until they pair again', async (t) => {
  const s = setup(t);
  fs.writeFileSync(s.file, 'not json');
  assert.equal(await s.devices.hello('sample-token-1'), null);
  assert.equal(fs.readFileSync(path.join(s.dir, 'devices.json.broken'), 'utf8'), 'not json');
  assert.deepEqual(s.log, [
    'The bridge could not read devices.json in its data folder. It kept that file as devices.json.broken and started with a fresh one. You can go on as usual.',
  ]);
  const { token } = await s.devices.pair({ kind: 'headset', name: 'Quest' });
  assert.equal((await s.devices.hello(token)).kind, 'headset');
});

test('entries that do not fit the record, and expired ones, are dropped', async (t) => {
  const s = setup(t);
  const good = {
    id: 'dv_aaaaaaaaaa', kind: 'headset', name: 'Quest', tokenHash: fingerprint('sample-token-1'),
    pairedAt: '2026-12-16T01:00:00.000Z', expiresAt: '2027-01-15T01:00:00.000Z', lastSeenAt: '2026-12-16T01:00:00.000Z',
  };
  const badHash = { ...good, id: 'dv_bbbbbbbbbb', tokenHash: 5 };
  const expired = { ...good, id: 'dv_cccccccccc', tokenHash: fingerprint('sample-token-3'), expiresAt: '2026-12-16T01:00:00.000Z' };
  await writeJson(s.file, { devices: [good, badHash, expired] });
  assert.equal((await s.devices.hello('sample-token-1')).id, 'dv_aaaaaaaaaa');
  assert.deepEqual(s.read().devices.map((d) => d.id), ['dv_aaaaaaaaaa']);
  assert.equal(await s.devices.hello('sample-token-3'), null);
});

test('kind and name are kept when they make sense', async (t) => {
  const s = setup(t);
  await s.devices.pair({ kind: 'phone', name: 'Pixel' });
  await s.devices.pair({});
  await s.devices.pair({ kind: 'tv', name: 5 });
  await s.devices.pair({ kind: 'headset', name: 'x'.repeat(61) });
  const kept = s.read().devices.map((d) => [d.kind, d.name]);
  assert.deepEqual(kept, [['phone', 'Pixel'], ['headset', ''], ['headset', ''], ['headset', '']]);
});

test('calls run one after the other', async (t) => {
  const s = setup(t);
  const answers = await Promise.all([1, 2, 3, 4, 5].map((n) => s.devices.pair({ kind: 'headset', name: `Quest ${n}` })));
  assert.equal(answers.length, 5);
  assert.deepEqual(s.read().devices.map((d) => d.name), ['Quest 1', 'Quest 2', 'Quest 3', 'Quest 4', 'Quest 5']);
});

// ---- I-8: a tile fetch calls hello for every tile; it must not rewrite the file each time ----
test('hello writes lastSeenAt at most once a minute, and a write that fails does not turn a good token away', async (t) => {
  const s = setup(t);
  const { token } = await s.devices.pair({ kind: 'headset', name: 'Quest' });
  const mtime = () => fs.statSync(s.file).mtimeMs;
  fs.utimesSync(s.file, 1, 1); // an old stamp, so that any write shows
  s.clock.ms += 30 * 1000;
  const first = await s.devices.hello(token);
  assert.equal(first.id, 'dv_aaaaaaaaaa');
  assert.equal(mtime(), 1000, 'no write within a minute');
  assert.equal(s.read().devices[0].lastSeenAt, '2026-12-16T02:00:00.000Z');
  s.clock.ms += 31 * 1000;
  await s.devices.hello(token);
  assert.ok(mtime() > 1000, 'a write after a minute');
  assert.equal(s.read().devices[0].lastSeenAt, '2026-12-16T02:01:01.000Z');
  // a file the antivirus holds: the rename fails, the token is still good
  const lock = { on: false };
  const held = setup(t, { io: { fs: { ...fs.promises, rename: async (...a) => { if (lock.on) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return fs.promises.rename(...a); } } } });
  const again = await held.devices.pair({ kind: 'headset', name: 'Quest' });
  held.clock.ms += 120 * 1000;
  lock.on = true;
  assert.equal((await held.devices.hello(again.token)).id, 'dv_aaaaaaaaaa');
});
