// The data folder's JSON files. A write goes to a temporary file that then replaces the old one, so a crash leaves
// either the old file or the new one. A file that cannot be read is set aside, never overwritten.
import fsp from 'node:fs/promises';
import path from 'node:path';

/** The schema number that the JSON files of the data folder are written with. */
export const SCHEMA = 1;

// One promise chain per file path: writes to one file happen one after the other.
const chains = new Map();

/** Runs `task` after the writes already asked for `key`. A failing task rejects only its own promise. */
export function inTurn(key, task) {
  const previous = chains.get(key) ?? Promise.resolve();
  const run = previous.then(task);
  const settled = run.catch(() => {});
  chains.set(key, settled);
  settled.then(() => {
    if (chains.get(key) === settled) chains.delete(key);
  });
  return run;
}

/** True for an object written as `{}` or `Object.create(null)`: not a list, not null, not a date. */
export function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** A copy of `value` without its own `schema` key. */
function withoutSchema(value) {
  const rest = { ...value };
  delete rest.schema;
  return rest;
}

/** The file's value when it is a plain object with a whole schema number of 1 or more; otherwise null. */
function parseFile(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isPlainObject(value)) return null;
  if (!Number.isInteger(value.schema) || value.schema < 1) return null;
  return value;
}

async function exists(fs, file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

/** Moves a broken file to the first free name of `<file>.broken`, `<file>.broken-2`, and so on. Returns that name. */
async function setAsideFile(fs, file) {
  let target = file + '.broken';
  for (let n = 2; await exists(fs, target); n++) target = `${file}.broken-${n}`;
  await fs.rename(file, target);
  return target;
}

/**
 * Writes `value` to `file` whole or not at all. The written object starts with its schema number; a `schema` key of
 * `value` is replaced. The folder is made when it is missing. Writes to one file wait for each other, in the order asked.
 * @param {string} file the full path of the JSON file
 * @param {object} value a plain object
 * @param {{ schema?: number, io?: { fs: typeof fsp } }} [opts] schema defaults to SCHEMA; io.fs replaces the file calls
 * @returns {Promise<void>} rejects with a TypeError when `value` is not a plain object
 */
export async function writeJson(file, value, opts = {}) {
  if (!isPlainObject(value)) throw new TypeError('writeJson needs a plain object');
  const body = { schema: opts.schema ?? SCHEMA, ...withoutSchema(value) };
  const text = JSON.stringify(body, null, 2) + '\n';
  const fs = opts.io?.fs ?? fsp;
  return inTurn(path.resolve(file), async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    const handle = await fs.open(tmp, 'w');
    try {
      await handle.writeFile(text, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tmp, file);
  });
}

/**
 * Reads a JSON file of the data folder. A missing file reads as nothing. A file with an older schema number is migrated
 * and saved when `migrate` is given. Any other file that cannot be used is renamed aside, and its new name is returned.
 * @param {string} file the full path of the JSON file
 * @param {{ schema?: number, migrate?: (value: object, from: number) => object, io?: { fs: typeof fsp } }} [opts]
 * @returns {Promise<{ value: object | null, setAside: string | null }>}
 */
export async function readJson(file, opts = {}) {
  const fs = opts.io?.fs ?? fsp;
  const schema = opts.schema ?? SCHEMA;
  let text;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { value: null, setAside: null };
    throw e;
  }
  const found = parseFile(text);
  if (found === null) return { value: null, setAside: await setAsideFile(fs, file) };
  const from = found.schema;
  if (from === schema) return { value: found, setAside: null };
  if (from < schema && opts.migrate) {
    const value = { schema, ...withoutSchema(opts.migrate(found, from)) };
    await writeJson(file, value, { schema, io: opts.io });
    return { value, setAside: null };
  }
  return { value: null, setAside: await setAsideFile(fs, file) };
}
