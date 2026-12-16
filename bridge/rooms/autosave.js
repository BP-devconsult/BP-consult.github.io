// Autosave: a change to a file is on disk at most half a second after it happened. Each file has one timer and keeps
// only its newest value; a running timer is never started again, so a stream of changes is still written every half
// second. A write that fails is tried again; the bridge says so once. No log line holds a value.
import { writeJson } from '../store/json-file.js';

/** How long a change may wait before it is written, in milliseconds. */
export const SAVE_DELAY_MS = 500;

const FAILED_LINE = 'The bridge could not save a file in its data folder. It tries again in a moment.';

/**
 * Makes an autosave.
 * @param {{ write?: (file: string, value: object) => Promise<void>, delayMs?: number, setTimer?: Function,
 *   clearTimer?: Function, log?: (line: string) => void }} [options]
 * @returns {{ save(file: string, value: object): void, flush(): Promise<void>, drop(file: string): Promise<void>, pending(): number }}
 */
export function createAutosave({ write = writeJson, delayMs = SAVE_DELAY_MS, setTimer = setTimeout, clearTimer = clearTimeout, log = () => {} } = {}) {
  /** file -> { value, has, timer, writing, failedSaid, gen } */
  const files = new Map();

  function startTimer(file, entry) {
    entry.timer = setTimer(() => {
      entry.timer = null;
      begin(file, entry, true);
    }, delayMs);
  }

  /** Writes the file's newest value. A failure puts the value back (unless a newer one or a drop came) and, with `retry`, starts a new timer. */
  function begin(file, entry, retry) {
    const value = entry.value;
    const gen = entry.gen;
    entry.has = false;
    entry.writing = Promise.resolve()
      .then(() => write(file, value))
      .then(() => {
        entry.failedSaid = false;
      }, () => {
        if (!entry.failedSaid) { entry.failedSaid = true; log(FAILED_LINE); }
        if (entry.gen === gen) {
          if (!entry.has) { entry.value = value; entry.has = true; }
        }
      })
      .then(() => {
        entry.writing = null;
        if (entry.has && !entry.timer && retry) startTimer(file, entry);
      });
    return entry.writing;
  }

  return {
    save(file, value) {
      let entry = files.get(file);
      if (!entry) {
        entry = { value: null, has: false, timer: null, writing: null, failedSaid: false, gen: 0 };
        files.set(file, entry);
      }
      entry.value = structuredClone(value);
      entry.has = true;
      if (!entry.timer && !entry.writing) startTimer(file, entry);
    },

    async flush() {
      for (const [file, entry] of [...files]) {
        if (entry.timer) { clearTimer(entry.timer); entry.timer = null; }
        if (entry.writing) await entry.writing;
        if (entry.timer) { clearTimer(entry.timer); entry.timer = null; }
        if (entry.has) await begin(file, entry, false);
      }
    },

    async drop(file) {
      const entry = files.get(file);
      if (!entry) return;
      if (entry.timer) { clearTimer(entry.timer); entry.timer = null; }
      entry.has = false;
      entry.value = null;
      entry.gen += 1;
      if (entry.writing) await entry.writing;
      if (!entry.has && !entry.timer && !entry.writing) files.delete(file);
    },

    pending: () => [...files.values()].filter((entry) => entry.has).length,
  };
}
