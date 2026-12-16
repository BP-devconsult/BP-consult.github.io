// The data folder's JSONL files. Each entry is one line, and lines are only ever added at the end. A crash can tear the
// last line; a torn line is skipped and counted on read, never taken for an entry.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { inTurn, isPlainObject } from './json-file.js';

/** True when the file is there, is not empty and its last byte is not a line break. */
async function endsMidLine(fs, file) {
  let handle;
  try {
    handle = await fs.open(file, 'r');
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
  try {
    const { size } = await handle.stat();
    if (size === 0) return false;
    const last = Buffer.alloc(1);
    await handle.read(last, 0, 1, size - 1);
    return last[0] !== 0x0a;
  } finally {
    await handle.close();
  }
}

/**
 * Adds `entry` as one line at the end of `file`. The folder is made when it is missing.
 * @param {string} file the full path of the JSONL file
 * @param {{ t: string }} entry a plain object with a text time `t`
 * @param {{ io?: { fs: typeof fsp } }} [opts] io.fs replaces the file calls
 * @returns {Promise<void>} rejects with a TypeError, and writes nothing, when `entry` has no text time
 */
export async function appendJsonl(file, entry, opts = {}) {
  if (!isPlainObject(entry) || typeof entry.t !== 'string') {
    throw new TypeError('appendJsonl needs a plain object with a text time "t"');
  }
  const line = JSON.stringify(entry) + '\n';
  const fs = opts.io?.fs ?? fsp;
  return inTurn(path.resolve(file), async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    // A crash can leave a last line without its line break: start on a new line so the entry is not glued to it.
    const lead = (await endsMidLine(fs, file)) ? '\n' : '';
    await fs.appendFile(file, lead + line, 'utf8');
  });
}

/** The line as a plain object, or null when it is not one. */
function parseObject(line) {
  let value;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  return isPlainObject(value) ? value : null;
}

/**
 * Reads every entry of a JSONL file, in order. A missing file has no entries. An empty line is ignored; a line that is
 * not a JSON object is left out and counted in `skipped`.
 * @param {string} file the full path of the JSONL file
 * @param {{ io?: { fs: typeof fsp } }} [opts] io.fs replaces the file calls
 * @returns {Promise<{ entries: object[], skipped: number }>}
 */
export async function readJsonl(file, opts = {}) {
  const fs = opts.io?.fs ?? fsp;
  let text;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { entries: [], skipped: 0 };
    throw e;
  }
  const entries = [];
  let skipped = 0;
  for (const line of text.split('\n')) {
    if (line === '') continue;
    const value = parseObject(line);
    if (value === null) skipped++;
    else entries.push(value);
  }
  return { entries, skipped };
}

/**
 * Keeps the newest entry of each text `id`: the last one written wins. The ids stay in the order they first came.
 * Entries without a text `id` are left out.
 * @param {object[]} entries entries in the order they were written
 * @returns {object[]} the newest entry of each id
 */
export function newestById(entries) {
  const byId = new Map();
  for (const entry of entries) {
    if (typeof entry?.id === 'string') byId.set(entry.id, entry);
  }
  return [...byId.values()];
}
