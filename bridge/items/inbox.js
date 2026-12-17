// The room's inbox folder (rooms/<room id>/inbox): a file put there reaches `onFile` within 2 seconds. A watcher gives the
// quick news and a check of the folder every second is the fallback, so a watcher that fails or stays silent costs nothing.
// A file waits until its size and time have stayed the same for a short while, so a half-written file is not taken.
// When onFile succeeds the file is moved into the processed folder (inbox/processed by default), so a restart delivers nothing
// twice; when onFile fails the file stays where it is and the failure is logged once.
import fsp from 'node:fs/promises';
import path from 'node:path';

/** How long a file must stay unchanged before it is taken (ms). */
export const SETTLE_MS = 400;
/** How often the folder is checked when no news comes (ms). */
export const POLL_MS = 1000;
const RECHECK_MS = 150;
const SKIP_NAME = /^(\.|~\$)|\.(tmp|part|crdownload|partial)$/i;

/**
 * Watches one inbox folder.
 * @param {{ dir: string, onFile: (file: { name: string, path: string, bytes: number }) => unknown, fsWatch?: (dir: string, listener: () => void) => { close: () => void, on?: Function },
 *   now?: () => number, processedDir?: string, io?: { fs: typeof fsp }, log?: (line: string) => void, settleMs?: number, pollMs?: number }} options
 *   fsWatch is `fs.watch` (injected so a test can make it fail); onFile may return a promise
 * @returns {{ start: () => Promise<void>, stop: () => Promise<void>, scan: () => Promise<void> }}
 */
export function createInbox({ dir, processedDir = path.join(dir, 'processed'), onFile, fsWatch, now = Date.now, io = { fs: fsp }, log = () => {}, settleMs = SETTLE_MS, pollMs = POLL_MS }) {
  const fs = io.fs ?? fsp;
  /** name -> { sig, since, done } */
  const seen = new Map();
  let watcher = null;
  let poll = null;
  let recheck = null;
  let running = false;
  let scanning = null;
  let again = false;

  async function deliver(name, size) {
    const file = { name, path: `${dir}${dir.includes('\\') ? '\\' : '/'}${name}`, bytes: size };
    try {
      await onFile(file);
    } catch {
      log(`The room could not take the file "${name}" from the inbox. Check that it is a file the room can open, then drop it in again.`);
      return;
    }
    try {
      await moveToProcessed(file.path, name);
    } catch {
      log(`The room took the file "${name}" but could not move it out of the inbox. Move it into the processed folder yourself so it is not taken twice.`);
    }
  }

  /** Moves a taken file into the processed folder; a name already there gets a number: a.txt, a-1.txt, a-2.txt. */
  async function moveToProcessed(from, name) {
    await fs.mkdir(processedDir, { recursive: true });
    const ext = path.extname(name);
    const stem = ext === '' ? name : name.slice(0, -ext.length);
    let target = path.join(processedDir, name);
    for (let n = 1; await exists(target); n++) target = path.join(processedDir, `${stem}-${n}${ext}`);
    try {
      await fs.rename(from, target);
    } catch (err) {
      if (err?.code !== 'EXDEV') throw err;
      await fs.copyFile(from, target); // another drive: copy, then remove
      await fs.unlink(from);
    }
  }

  async function exists(file) {
    try {
      await fs.stat(file);
      return true;
    } catch {
      return false;
    }
  }

  async function once() {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return; // the folder is not there (yet)
    }
    const names = new Set();
    let pending = false;
    for (const entry of entries) {
      if (!entry.isFile() || SKIP_NAME.test(entry.name)) continue;
      names.add(entry.name);
      let stat;
      try {
        stat = await fs.stat(`${dir}${dir.includes('\\') ? '\\' : '/'}${entry.name}`);
      } catch {
        continue; // taken away again
      }
      const sig = `${stat.size}:${stat.mtimeMs}`;
      const rec = seen.get(entry.name);
      if (!rec || rec.sig !== sig) {
        seen.set(entry.name, { sig, since: now(), done: false });
        pending = true;
      } else if (!rec.done) {
        if (now() - rec.since >= settleMs) {
          rec.done = true;
          if (running) await deliver(entry.name, stat.size);
        } else {
          pending = true;
        }
      }
    }
    for (const name of [...seen.keys()]) if (!names.has(name)) seen.delete(name);
    if (pending && running && recheck === null) {
      recheck = setTimeout(() => {
        recheck = null;
        scan();
      }, RECHECK_MS);
    }
  }

  /** Looks at the folder now. Scans never overlap: one asked during a scan runs right after it. */
  function scan() {
    if (scanning) {
      again = true;
      return scanning;
    }
    scanning = (async () => {
      try {
        do {
          again = false;
          await once();
        } while (again && running);
      } finally {
        scanning = null;
      }
    })();
    return scanning;
  }

  return {
    scan,

    async start() {
      if (running) return;
      running = true;
      await fs.mkdir(dir, { recursive: true });
      if (typeof fsWatch === 'function') {
        try {
          watcher = fsWatch(dir, () => { scan(); });
          watcher?.on?.('error', () => {
            log('The room could not watch its inbox folder any longer, so it checks the folder every second instead.');
            try { watcher?.close(); } catch { /* already closed */ }
            watcher = null;
          });
        } catch {
          watcher = null;
          log('The room could not watch its inbox folder, so it checks the folder every second instead.');
        }
      }
      poll = setInterval(() => { scan(); }, pollMs);
      poll.unref?.();
      await scan();
    },

    async stop() {
      running = false;
      if (poll !== null) clearInterval(poll);
      if (recheck !== null) clearTimeout(recheck);
      poll = null;
      recheck = null;
      if (watcher !== null) {
        try { watcher.close(); } catch { /* already closed */ }
        watcher = null;
      }
      if (scanning) await scanning;
    },
  };
}
