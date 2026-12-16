// The path rule for agents: the one door for every folder or file path that comes from the headset, the phone or an
// agent's room tool. A path is allowed only when its real place lies inside a listed folder, never inside the data
// folder or the checkout, however it is spelled (.., a link, another drive, upper and lower case on Windows).
import fs from 'node:fs';
import nodePath from 'node:path';
import { realPathOf, isInside } from '../store/real-path.js';

const NOT_WHOLE = 'That is not a whole folder path. Pick a folder from the list.';
const UNREACHABLE = 'The bridge cannot reach that folder. Pick a folder from the list.';
const IN_DATA = "Agents may not work in the room's data folder. Pick a folder from the list.";
const IN_CODE = "Agents may not work in the room's own code folder. Pick a folder from the list.";
const NOT_LISTED =
  'That folder is not on the list of folders agents may work in. Add it to "folders" in config.json on the PC, restart the bridge, then try again.';

/** The one sentence of a rule that cannot find the data folder or the code folder: it refuses everything. */
export const SHUT =
  'The bridge could not find its own data folder or code folder, so no agent can be started. Check "dataDir" in bridge/config.json, then start the bridge again.';

const entryNotFolder = (n) => `Entry ${n} of "folders" in config.json is not a folder on this PC, so agents cannot use it.`;
const entryInCode = (n) => `Entry ${n} of "folders" in config.json lies inside the room's own code folder, so agents cannot use it.`;
const entryInData = (n) => `Entry ${n} of "folders" in config.json lies inside the room's data folder, so agents cannot use it.`;
const entryHoldsData = (n) =>
  `Folder ${n} in "folders" of bridge/config.json holds the room's own data folder, so agents cannot work in it. List the folders inside it that agents should work in.`;
const entryHoldsCode = (n) =>
  `Folder ${n} in "folders" of bridge/config.json holds the room's own code, so agents cannot work in it. List the folders inside it that agents should work in.`;

/**
 * Makes the rule. Everything is resolved once, here.
 * @param {{ folders: string[], dataDir: string, checkout: string }} where the config's list, the data folder, the repo's root
 * @param {{ path?: typeof nodePath, realpath?: (p: string) => string, lstat?: (p: string) => unknown }} [opts]
 * @returns {{
 *   problems: string[],
 *   list(): { path: string, name: string }[],
 *   check(p: unknown): { ok: true, path: string } | { ok: false, reason: string }
 * }}
 */
export function createFolderRule({ folders, dataDir, checkout }, opts = {}) {
  const path = opts.path ?? nodePath;
  const realpath = opts.realpath ?? fs.realpathSync.native;
  const walk = { path, realpath, ...(opts.lstat ? { lstat: opts.lstat } : {}) };
  const realData = realPathOf(dataDir, walk);
  const realCheckout = realPathOf(checkout, walk);
  if (realData === null || realCheckout === null) {
    return { problems: [SHUT], list: () => [], check: () => ({ ok: false, reason: SHUT }) };
  }
  const inData = (real) => isInside(real, realData, path);
  const inCode = (real) => isInside(real, realCheckout, path);

  const problems = [];
  const listed = [];
  (folders ?? []).forEach((entry, i) => {
    const n = i + 1;
    let real = null;
    if (typeof entry === 'string' && entry !== '' && path.isAbsolute(entry)) {
      try {
        real = realpath(entry);
      } catch {
        real = null;
      }
    }
    if (typeof real !== 'string' || real === '') {
      problems.push(entryNotFolder(n));
    } else if (inCode(real)) {
      problems.push(entryInCode(n));
    } else if (inData(real)) {
      problems.push(entryInData(n));
    } else if (isInside(realCheckout, real, path)) {
      problems.push(entryHoldsCode(n));
    } else if (isInside(realData, real, path)) {
      problems.push(entryHoldsData(n));
    } else if (!listed.some((earlier) => path.relative(earlier, real) === '')) {
      listed.push(real);
    }
  });

  return {
    problems,
    list() {
      return listed.map((real) => ({ path: real, name: path.basename(real) }));
    },
    check(p) {
      if (typeof p !== 'string' || p === '' || !path.isAbsolute(p)) return { ok: false, reason: NOT_WHOLE };
      const real = realPathOf(p, walk);
      if (real === null) return { ok: false, reason: UNREACHABLE };
      if (inData(real)) return { ok: false, reason: IN_DATA };
      if (inCode(real)) return { ok: false, reason: IN_CODE };
      if (!listed.some((folder) => isInside(real, folder, path))) return { ok: false, reason: NOT_LISTED };
      return { ok: true, path: real };
    },
  };
}
