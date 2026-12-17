// The paired devices, kept in devices.json of the data folder. Only a fingerprint of each token is stored, never the
// token (security rule 3). A pairing lasts a fixed number of days from the pairing, and a restart does not end it.
import crypto from 'node:crypto';
import path from 'node:path';
import { readJson, writeJson } from './json-file.js';
import { setAsideLine } from './data-folder.js';
import { newId, nowTime } from '../../shared/ids.js';
import { check } from '../../shared/shape.js';
import { RECORDS } from '../../shared/protocol.js';

/** The name of the file of paired devices inside the data folder. */
export const DEVICES_FILE = 'devices.json';

const DAY_MS = 24 * 60 * 60 * 1000;
const NAME_MAX = 60;
const SEEN_EVERY_MS = 60 * 1000;

/**
 * The fingerprint of a token: its SHA-256 as 64 lowercase hex characters.
 * @param {string} token
 * @returns {string}
 */
export function fingerprint(token) {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * The store of paired devices.
 * @param {{ dir: string, tokenDays: number, now?: () => number, newToken?: () => string, newDeviceId?: () => string,
 *   log?: (line: string) => void, io?: object }} options dir is the data folder
 * @returns {{
 *   pair(who: { kind?: string, name?: string }): Promise<{ token: string, deviceId: string, expiresAt: string }>,
 *   hello(token: unknown): Promise<object | null>,
 *   forgetAll(): Promise<number>
 * }}
 */
export function createDevices({ dir, tokenDays, now = Date.now, newToken, newDeviceId, log = () => {}, io }) {
  const file = path.join(dir, DEVICES_FILE);
  const makeToken = newToken ?? (() => crypto.randomBytes(32).toString('base64url'));
  const makeId = newDeviceId ?? (() => newId('device'));
  let chain = Promise.resolve();

  /** Runs `task` after the calls made before it. */
  function inTurn(task) {
    const run = chain.then(task);
    chain = run.catch(() => {});
    return run;
  }

  /** Reads the file fresh; drops what does not fit or has expired (and saves when it dropped). */
  async function load() {
    const read = await readJson(file, { io });
    if (read.setAside !== null) log(setAsideLine(dir, read.setAside));
    const found = Array.isArray(read.value?.devices) ? read.value.devices : [];
    const nowMs = now();
    const devices = found.filter((entry) => check(entry, RECORDS.Device) === null && Date.parse(entry.expiresAt) > nowMs);
    if (devices.length !== found.length) await save(devices);
    return devices;
  }

  const save = (devices) => writeJson(file, { devices }, { io });

  return {
    pair({ kind, name } = {}) {
      return inTurn(async () => {
        const devices = await load();
        const at = now();
        const token = makeToken();
        const device = {
          id: makeId(),
          kind: kind === 'phone' ? 'phone' : 'headset',
          name: typeof name === 'string' && name.length <= NAME_MAX ? name : '',
          tokenHash: fingerprint(token),
          pairedAt: nowTime(new Date(at)),
          expiresAt: nowTime(new Date(at + tokenDays * DAY_MS)),
          lastSeenAt: nowTime(new Date(at)),
        };
        devices.push(device);
        await save(devices);
        return { token, deviceId: device.id, expiresAt: device.expiresAt };
      });
    },

    hello(token) {
      return inTurn(async () => {
        const devices = await load();
        if (typeof token !== 'string' || token === '') return null;
        const hash = fingerprint(token);
        const device = devices.find((entry) => entry.tokenHash === hash);
        if (!device) return null;
        // Every tile of a page asks here: the time last seen is written at most once a minute, and a write that fails (a file held by
        // another program) does not turn a good token away.
        const at = now();
        if (!(at - Date.parse(device.lastSeenAt) < SEEN_EVERY_MS)) {
          device.lastSeenAt = nowTime(new Date(at));
          try { await save(devices); } catch { /* the pairing is still good; the time is written next time */ }
        }
        return { ...device };
      });
    },

    forgetAll() {
      return inTurn(async () => {
        const read = await readJson(file, { io });
        if (read.setAside !== null) log(setAsideLine(dir, read.setAside));
        const count = Array.isArray(read.value?.devices) ? read.value.devices.length : 0;
        await save([]);
        return count;
      });
    },
  };
}
