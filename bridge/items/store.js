// The items of one room: items/index.json, one folder per version (items/<id>/v<n>/), the last 10 versions kept, and the
// trash that holds a removed item for 30 days. The bridge is the only writer. Plain Node, no drawing code of the room.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { readJson, writeJson } from '../store/json-file.js';
import { setAsideLine } from '../store/data-folder.js';
import { check } from '../../shared/shape.js';
import { RECORDS } from '../../shared/protocol.js';
import { isId, newId as makeId, nowTime } from '../../shared/ids.js';

/** How many versions of an item stay on disk. */
export const KEEP_VERSIONS = 10;
/** How many days a removed item stays in the trash. */
export const TRASH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const KINDS = ['text', 'markdown', 'code', 'image', 'table', 'diff', 'pdf', 'page', 'video', 'screen', 'model', 'scene', 'chart', 'map',
  'taskboard', 'sketch', 'note', 'file'];
// The file name that an inline item gets, by kind.
const INLINE_NAME = { markdown: 'item.md', code: 'item.txt', image: 'item.png', table: 'item.csv', diff: 'item.diff', pdf: 'item.pdf' };
const INDEX = 'index.json';
const ITEM_FILE = 'item.json';

const DEVICE_NAME = /^(?:con|prn|aux|nul|clock\$|com[1-9]|lpt[1-9])$/i;

/** A plain file name from a path or a web address: the last part, never a way out of the folder. */
function fileNameOf(source, kind) {
  const from = source?.path ?? source?.url ?? '';
  const last = String(from).split(/[\\/]/).filter(Boolean).pop() ?? '';
  // Windows: no reserved character, no trailing dot or space, and a device name (CON, NUL, COM1 ...) with or without an extension gets a `_` first.
  let clean = last.split('?')[0].replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  if (clean === '') return INLINE_NAME[kind] ?? 'item.txt';
  if (DEVICE_NAME.test(clean.split('.')[0].replace(/ +$/, ''))) clean = '_' + clean;
  return clean.slice(0, 120);
}

/**
 * The item as the room may see it: a source path is cut to the file name. The store keeps the full path (a linked file is read
 * through it); every message that carries an item goes through this one function. Returns a copy.
 * @param {object} item
 */
export function publicItem(item) {
  const out = structuredClone(item);
  if (out?.source && typeof out.source.path === 'string') out.source.path = String(out.source.path).split(/[\\/]/).filter(Boolean).pop() ?? '';
  return out;
}

/**
 * Makes the keeper of one room's items.
 * @param {{ onGone?: (itemId: string) => Promise<unknown> | unknown, dir: string, roomId: string, trashDir?: string, now?: () => number, newId?: () => string,
 *   io?: { fs: typeof fsp }, log?: (line: string) => void }} options
 *   dir is the room's folder (`rooms/<room id>`); trashDir is the data folder's `trash` (default: `trash` inside dir)
 * @returns {object} add, addVersion, get, list, remove, purgeExpired
 */
export function createItemStore({ dir, roomId, trashDir = path.join(dir, 'trash'), now = Date.now, newId = () => makeId('item'),
  io = { fs: fsp }, log = () => {}, onGone = async () => {} }) {
  const fs = io.fs ?? fsp;
  const itemsDir = path.join(dir, 'items');
  const indexFile = path.join(itemsDir, INDEX);
  const stamp = () => nowTime(new Date(now()));
  let chain = Promise.resolve();
  let loaded = null; // the list, once read
  /** Tells `onGone` that an item left (trashed or deleted for good); what it cleans up must never fail the removal. */
  const told = async (id) => { try { await onGone(id); } catch { log('The drawn pages of a removed item could not be deleted.'); } };

  const inTurn = (task) => {
    const run = chain.then(task);
    chain = run.catch(() => {});
    return run;
  };

  async function ensure() {
    if (loaded !== null) return loaded;
    const read = await readJson(indexFile, { io });
    if (read.setAside !== null) log(setAsideLine(dir, read.setAside));
    const found = Array.isArray(read.value?.items) ? read.value.items : [];
    const seen = new Set();
    loaded = [];
    for (const entry of found) {
      if (entry === null || typeof entry !== 'object' || check(entry, RECORDS.Item) !== null) continue;
      if (entry.roomId !== roomId || seen.has(entry.id)) continue;
      seen.add(entry.id);
      loaded.push(entry);
    }
    return loaded;
  }

  const save = (list) => writeJson(indexFile, { items: list }, { io });
  const copy = (item) => structuredClone(item);
  const folderOf = (id) => path.join(itemsDir, id);

  async function writeFile(id, n, file, bytes) {
    const where = path.join(folderOf(id), `v${n}`);
    await fs.mkdir(where, { recursive: true });
    await fs.writeFile(path.join(where, file), bytes);
  }

  const isBytes = (v) => v instanceof Uint8Array;

  /** Deletes the folders of versions that fell out of the last KEEP_VERSIONS. */
  async function dropOld(item) {
    while (item.versions.length > KEEP_VERSIONS) {
      const old = item.versions.shift();
      await fs.rm(path.join(folderOf(item.id), `v${old.n}`), { recursive: true, force: true });
    }
  }

  return {
    /**
     * Keeps a new item: its file as version 1 and its record on the shelf.
     * @param {string} kind one of the kinds of the shared description
     * @param {string} title what the shelf shows
     * @param {{ type: 'agent' | 'you', id: string | null }} madeBy
     * @param {{ type: 'copy' | 'link' | 'url' | 'inline', path?: string, url?: string }} source
     * @param {Uint8Array | null} bytes the file's content; null for a link, which keeps no copy
     * @param {{ sessionId?: string | null, language?: string | null, private?: boolean, bytesCount?: number }} [extra]
     * @returns {Promise<object>} the new Item
     */
    add(kind, title, madeBy, source, bytes, extra = {}) {
      return inTurn(async () => {
        if (!KINDS.includes(kind)) throw new TypeError('The kind of item is not one the room knows.');
        if (typeof title !== 'string' || title.trim() === '') throw new TypeError('An item needs a title.');
        const link = source?.type === 'link';
        if (!isBytes(bytes) && !(link && bytes === null)) throw new TypeError('An item needs its bytes.');
        const list = await ensure();
        const at = stamp();
        const file = fileNameOf(source, kind);
        const item = { id: newId(), roomId, kind, title: title.trim(), madeBy: { type: madeBy.type, id: madeBy.id ?? null },
          sessionId: extra.sessionId ?? null, source: { ...source }, language: extra.language ?? null,
          bytes: isBytes(bytes) ? bytes.byteLength : (extra.bytesCount ?? 0),
          versions: [{ n: 1, at, by: { type: madeBy.type, id: madeBy.id ?? null }, file }], current: 1,
          private: extra.private ?? false, createdAt: at, updatedAt: at, trashedAt: null };
        const problem = check(item, RECORDS.Item);
        if (problem !== null) throw new TypeError(`The item does not fit its description at "${problem.path}".`);
        if (!link) await writeFile(item.id, 1, file, bytes);
        list.push(item);
        await save(list);
        return copy(item);
      });
    },

    /**
     * Adds a new version of an item (and a new title when one is given). Only the last 10 versions stay; the numbers keep counting up.
     * @returns {Promise<object | null>} the changed Item, or null when there is no such item
     */
    addVersion(itemId, by, bytes, fileName, title) {
      return inTurn(async () => {
        if (!isBytes(bytes)) throw new TypeError('A version needs its bytes.');
        const list = await ensure();
        const item = list.find((entry) => entry.id === itemId);
        if (!item) return null;
        const n = item.current + 1;
        const at = stamp();
        const file = fileName ? fileNameOf({ path: fileName }, item.kind) : item.versions[item.versions.length - 1].file;
        await writeFile(item.id, n, file, bytes);
        item.versions.push({ n, at, by: { type: by.type, id: by.id ?? null }, file });
        item.current = n;
        item.bytes = bytes.byteLength;
        if (typeof title === 'string' && title.trim() !== '') item.title = title.trim();
        item.updatedAt = at;
        await dropOld(item);
        await save(list);
        return copy(item);
      });
    },

    /** @returns {Promise<object | null>} a copy of the item, or null */
    get: (itemId) => inTurn(async () => {
      const found = (await ensure()).find((entry) => entry.id === itemId);
      return found ? copy(found) : null;
    }),

    /** @returns {Promise<object[]>} every item, newest first (by when it was made) */
    list: () => inTurn(async () => {
      const list = await ensure();
      return list.map((item, at) => ({ item, at }))
        .sort((a, b) => Date.parse(b.item.createdAt) - Date.parse(a.item.createdAt) || b.at - a.at)
        .map(({ item }) => copy(item));
    }),

    /**
     * Moves an item and its files into the trash. It stays there for 30 days.
     * @returns {Promise<object | null>} the item as it was trashed (with `trashedAt`), or null when there is no such item
     */
    remove(itemId) {
      return inTurn(async () => {
        const list = await ensure();
        const at = list.findIndex((entry) => entry.id === itemId);
        if (at < 0) return null;
        const item = { ...copy(list[at]), trashedAt: stamp() };
        const target = path.join(trashDir, `${roomId}_${item.id}`);
        await fs.mkdir(trashDir, { recursive: true });
        await fs.rm(target, { recursive: true, force: true });
        try {
          await fs.rename(folderOf(item.id), target);
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error;
          await fs.mkdir(target, { recursive: true }); // a link item has no folder of its own
        }
        await writeJson(path.join(target, ITEM_FILE), { item }, { io });
        list.splice(at, 1);
        await save(list);
        await told(item.id);
        return item;
      });
    },

    /**
     * Deletes this room's trashed items that are 30 days old or older.
     * @param {number} [at] the time to judge by, in ms (default: now)
     * @returns {Promise<number>} how many were deleted
     */
    purgeExpired(at = now()) {
      return inTurn(async () => {
        let names;
        try {
          names = await fs.readdir(trashDir);
        } catch {
          return 0;
        }
        let removed = 0;
        for (const name of names) {
          if (!name.startsWith(`${roomId}_`)) continue;
          let item = null;
          try {
            item = (await readJson(path.join(trashDir, name, ITEM_FILE), { io })).value?.item ?? null;
          } catch {
            item = null;
          }
          // an entry that cannot be dated is never deleted
          if (item === null || item.roomId !== roomId || !isId(item.id, 'item') || typeof item.trashedAt !== 'string') continue;
          if (Date.parse(item.trashedAt) + TRASH_DAYS * DAY_MS > at) continue;
          await fs.rm(path.join(trashDir, name), { recursive: true, force: true });
          await told(item.id);
          removed += 1;
        }
        return removed;
      });
    },
  };
}

/**
 * Deletes the trashed items of rooms that no longer exist, 30 days after they were trashed (an item with no date is kept).
 * @param {{ trashDir: string, rooms: string[], at?: number, io?: object, onGone?: (itemId: string) => Promise<unknown> | unknown }} parts rooms are the ids that still exist
 * @returns {Promise<number>} how many were deleted
 */
export async function purgeOrphans({ trashDir, rooms, at = Date.now(), io = { fs: fsp }, onGone = async () => {} }) {
  const fs = io.fs ?? fsp;
  let names;
  try { names = await fs.readdir(trashDir); } catch { return 0; }
  const known = new Set(rooms);
  let removed = 0;
  for (const name of names) {
    const m = /^(rm_[a-z0-9]{10})_(it_[a-z0-9]{10})$/.exec(name);
    if (!m || known.has(m[1])) continue;
    let item = null;
    try { item = (await readJson(path.join(trashDir, name, ITEM_FILE), { io })).value?.item ?? null; } catch { item = null; }
    if (item === null || item.roomId !== m[1] || item.id !== m[2] || typeof item.trashedAt !== 'string') continue;
    if (Date.parse(item.trashedAt) + TRASH_DAYS * DAY_MS > at) continue;
    await fs.rm(path.join(trashDir, name), { recursive: true, force: true });
    try { await onGone(item.id); } catch { /* the pages are cleaned next time */ }
    removed += 1;
  }
  return removed;
}
