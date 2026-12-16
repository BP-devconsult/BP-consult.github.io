// Where the data folder is, and what a fresh one holds. It never lies inside the checkout, because the repo is public.
import nodePath from 'node:path';
import { realPathOf, isInside } from './real-path.js';
import { readJson } from './json-file.js';
import fsp from 'node:fs/promises';

/** The name of the data folder inside the user's home folder. */
export const DATA_FOLDER_NAME = 'vr-room-data';
/** The folder of the try-out world, inside the data folder. */
export const TRYOUT_FOLDER = 'tryout';
/** The folders a fresh data folder holds (store.json is written by openRooms). */
export const FRESH_FOLDERS = Object.freeze(['rooms', 'trash', 'logs']);
/** The content of a fresh store.json (the schema number is added when it is written). */
export const FRESH_STORE = Object.freeze({ homeRoomId: null, rooms: Object.freeze([]) });

const NOT_ABSOLUTE =
  'The setting "dataDir" in config.json must be a whole folder path, such as C:\\Users\\you\\vr-room-data. Fix it, then start the bridge again.';
const UNREACHABLE =
  'The bridge cannot reach its data folder. Check the setting "dataDir" in config.json, then start the bridge again.';
const INSIDE_CHECKOUT =
  "The data folder must not lie inside the bridge's code folder, because that folder is public. Set \"dataDir\" in config.json to a folder outside it, then start the bridge again.";

/**
 * Finds the data folder and checks that its real place lies outside the checkout.
 * @param {{ dataDir: string, home: string, checkout: string }} where
 * @param {{ path?: typeof nodePath, realpath?: (p: string) => string }} [opts]
 * @returns {{ dir: string } | { refused: string }}
 */
export function findDataFolder({ dataDir, home, checkout }, opts = {}) {
  const path = opts.path ?? nodePath;
  const custom = typeof dataDir === 'string' && dataDir !== '';
  if (custom && !path.isAbsolute(dataDir)) return { refused: NOT_ABSOLUTE };
  const wanted = custom ? dataDir : path.join(home, DATA_FOLDER_NAME);
  const real = realPathOf(wanted, opts);
  const realCheckout = realPathOf(checkout, opts);
  if (real === null || realCheckout === null) return { refused: UNREACHABLE };
  if (isInside(real, realCheckout, path)) return { refused: INSIDE_CHECKOUT };
  return { dir: real };
}

/**
 * Makes the data folder and its folders when missing, and reads store.json. A store.json that cannot be read is set
 * aside (by readJson); no fresh one is written here, because openRooms first looks at the rooms' own files and then
 * writes the list itself. Hand `setAside` to openRooms, which says what happened.
 * @param {string} dir what findDataFolder answered
 * @param {{ io?: { fs: typeof fsp } }} [opts]
 * @returns {Promise<{ store: object | null, setAside: string[] }>} store is null when store.json is missing or was set aside
 */
export async function prepareDataFolder(dir, opts = {}) {
  const fs = opts.io?.fs ?? fsp;
  await fs.mkdir(dir, { recursive: true });
  for (const name of FRESH_FOLDERS) await fs.mkdir(nodePath.join(dir, name), { recursive: true });
  const read = await readJson(nodePath.join(dir, 'store.json'), { io: opts.io });
  return { store: read.value, setAside: read.setAside === null ? [] : [read.setAside] };
}

/**
 * The sentence for the bridge's window and the room when a file was set aside. It never holds the folder's own path.
 * @param {string} dir the data folder
 * @param {string} file the full path of the file that was set aside
 * @returns {string}
 */
export function setAsideLine(dir, file) {
  const rel = nodePath.relative(dir, file).split(nodePath.sep).join('/');
  const name = rel.replace(/\.broken(-\d+)?$/, '');
  return `The bridge could not read ${name} in its data folder. It kept that file as ${rel} and started with a fresh one. You can go on as usual.`;
}
