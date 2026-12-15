// The model files of the speech engine: which ones, where they come from, and how to tell that a file is the right
// one. They are never part of this repo: `npm run voice-setup` fetches them into bridge/models/, which git ignores.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';

/**
 * The files, from models.json: { file, url, bytes, sha256 | gitBlob }. `file` is the path under the models folder.
 * Each address names one fixed commit at Hugging Face, and each file has a fingerprint: sha256 of its content, or the
 * fingerprint git gives it (SHA-1 over "blob <bytes>\0" and the content) where Hugging Face shows only that one.
 */
export const MODELS = JSON.parse(fs.readFileSync(new URL('./models.json', import.meta.url), 'utf8'));

export const megabytes = (bytes) => (bytes < 100_000 ? (bytes / 1000).toFixed(1) + ' kB' : (bytes / 1_000_000).toFixed(1) + ' MB');

/** Where an entry's file lies. A path that would leave the folder is refused. */
function placeOf(dir, entry) {
  const root = path.resolve(dir);
  const place = path.resolve(root, String(entry.file));
  if (path.isAbsolute(String(entry.file)) || !place.startsWith(root + path.sep)) throw new Error(`${entry.file}: this path lies outside the models folder.`);
  return place;
}

/** A running fingerprint of the kind the entry asks for, or null when it asks for none. */
function fingerprintOf(entry) {
  if (entry.sha256) return { hash: crypto.createHash('sha256'), expected: entry.sha256 };
  if (entry.gitBlob) return { hash: crypto.createHash('sha1').update(`blob ${entry.bytes}\0`), expected: entry.gitBlob };
  return null;
}

/** The files of `list` that are not in `dir`, or have another size there. */
export function missing(dir, list = MODELS) {
  return list.filter((entry) => {
    try { return fs.statSync(placeOf(dir, entry)).size !== entry.bytes; } catch { return true; }
  }).map((entry) => entry.file);
}

/** True when the file that lies there is the one the entry means. */
async function isRight(place, entry) {
  const print = fingerprintOf(entry);
  if (!print) return false;
  try {
    if ((await fs.promises.stat(place)).size !== entry.bytes) return false;
    for await (const chunk of fs.createReadStream(place)) print.hash.update(chunk);
    return print.hash.digest('hex') === print.expected;
  } catch { return false; }
}

async function fetchOne(entry, place, fetch, log) {
  const print = fingerprintOf(entry);
  if (!print) throw new Error(`${entry.file}: the list gives no fingerprint for this file, so it is not fetched.`);
  const part = place + '.part';
  await fs.promises.mkdir(path.dirname(place), { recursive: true });
  let out = null;
  let unwritable = null; // what the system said when the .part file could not be opened or written
  try {
    const answer = await fetch(entry.url, { redirect: 'follow' });
    if (!answer.ok || !answer.body) throw new Error(`the address answered ${answer.status}`);
    out = fs.createWriteStream(part);
    // A file that cannot be opened or written ends the fetch like any other failure: nothing waits for it forever.
    const broken = new Promise((_, reject) => out.on('error', (e) => { unwritable = e; reject(e); }));
    broken.catch(() => {});
    let size = 0;
    let told = 0;
    for await (const chunk of answer.body) {
      print.hash.update(chunk);
      size += chunk.length;
      if (unwritable) throw unwritable;
      if (!out.write(chunk)) await Promise.race([once(out, 'drain'), broken]);
      const quarter = Math.floor((4 * size) / entry.bytes);
      if (entry.bytes > 20_000_000 && quarter > told && quarter < 4) { told = quarter; log(`  ${entry.file}: ${quarter * 25}%`); }
    }
    out.end();
    await Promise.race([once(out, 'finish'), broken]);
    if (size !== entry.bytes) throw new Error(`it has ${size} bytes where ${entry.bytes} were expected (another size)`);
    if (print.hash.digest('hex') !== print.expected) throw new Error('its fingerprint differs from the expected one, so it is not the expected file');
    await fs.promises.rename(part, place);
  } catch (e) {
    if (out) { const closing = out.closed ? Promise.resolve() : once(out, 'close'); out.destroy(); await closing.catch(() => {}); }
    await fs.promises.rm(part, { force: true }).catch(() => {}); // what stands there may be no file at all
    const why = e === unwritable ? `it could not be written into the models folder. The system said: ${e.message || e}` : e.message || e;
    throw new Error(`${entry.file}: ${why}. Nothing of it was kept.`);
  }
}

/**
 * Fetches the files of `list` that are not in `dir` yet. A file is written beside its place, checked against its size
 * and fingerprint, and only then put in place, so the folder never holds a half or a wrong file.
 * @returns {Promise<{ fetched: string[], kept: string[] }>}  rejects with an error that names the file
 */
export async function fetchModels({ dir, list = MODELS, fetch = globalThis.fetch, log = () => {} }) {
  const places = list.map((entry) => placeOf(dir, entry)); // every path is looked at before anything is fetched
  const fetched = [];
  const kept = [];
  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    if (await isRight(places[i], entry)) { kept.push(entry.file); log(`${entry.file}: ${megabytes(entry.bytes)}, kept (it is there and right)`); continue; }
    log(`${entry.file}: ${megabytes(entry.bytes)}, fetching from ${new URL(entry.url).host}`);
    await fetchOne(entry, places[i], fetch, log);
    fetched.push(entry.file);
    log(`${entry.file}: fetched and checked`);
  }
  return { fetched, kept };
}

/**
 * What `npm run voice-setup` does. Prints what happens, line by line.
 * @returns {Promise<number>}  the exit code: 0 when every file is in place, 1 otherwise
 */
export async function setup({ dir, list = MODELS, fetch = globalThis.fetch, print = console.log }) {
  try {
    const absent = missing(dir, list);
    const bytes = list.filter((entry) => absent.includes(entry.file)).reduce((sum, entry) => sum + entry.bytes, 0);
    print(absent.length > 0
      ? `Speech models for the bridge: ${absent.length} of ${list.length} files to fetch, ${megabytes(bytes)}, into ${dir}`
      : `Speech models for the bridge: all ${list.length} files are here already, in ${dir}`);
    const { fetched, kept } = await fetchModels({ dir, list, fetch, log: print });
    print(`Done: ${fetched.length} fetched, ${kept.length} kept.`);
    print('Next: npm run voice-check');
    return 0;
  } catch (e) {
    print('Voice setup failed. ' + (e.message || e));
    print('Nothing else was changed. Run npm run voice-setup again to retry.');
    return 1;
  }
}
