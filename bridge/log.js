// The bridge's own log: every line the bridge shows in its window also goes to a file of the day in the data folder's
// logs/ folder, so that a problem can be looked at later. What may be in a line is the caller's rule (rule X-12).
import nodeFs from 'node:fs/promises';
import path from 'node:path';

/** How many days a log file is kept. */
export const LOG_DAYS = 14;
/** The longest line, in characters. */
export const LINE_MAX = 300;
/** Said once in the window when the log file cannot be written. */
export const LOG_FAILED = 'The bridge could not write its log file. It goes on without it.';

const DAY_MS = 24 * 60 * 60 * 1000;
const NAME = /^bridge-(\d{4}-\d{2}-\d{2})\.log$/;

/**
 * The name of the log file of a day.
 * @param {number} ms a time in milliseconds
 * @returns {string} `bridge-<YYYY-MM-DD>.log` of the UTC date
 */
export function logFileName(ms) {
  return `bridge-${new Date(ms).toISOString().slice(0, 10)}.log`;
}

/**
 * Makes the log.
 * @param {{ dir: string, now?: () => number, echo?: (line: string) => void, fs?: object }} options dir is the data folder
 * @returns {{ line(text: unknown): void, flush(): Promise<void>, purge(): Promise<number> }}
 */
export function createLog({ dir, now = Date.now, echo = (line) => console.log(line), fs = nodeFs }) {
  const folder = path.join(dir, 'logs');
  let chain = Promise.resolve();
  let failedSaid = false;

  async function append(file, text) {
    try {
      await fs.appendFile(file, text, 'utf8');
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      await fs.mkdir(folder, { recursive: true });
      await fs.appendFile(file, text, 'utf8');
    }
  }

  return {
    line(text) {
      const clean = [...String(text).replace(/[\r\n\t]+/g, ' ')].slice(0, LINE_MAX).join('');
      echo(clean);
      const at = now();
      const file = path.join(folder, logFileName(at));
      const entry = `${new Date(at).toISOString().slice(11, 19)} ${clean}\n`;
      chain = chain.then(() => append(file, entry)).then(() => {
        failedSaid = false;
      }, () => {
        if (!failedSaid) { failedSaid = true; echo(LOG_FAILED); }
      });
    },

    flush: () => chain,

    async purge() {
      let names;
      try {
        names = await fs.readdir(folder);
      } catch {
        return 0;
      }
      const today = Date.parse(new Date(now()).toISOString().slice(0, 10) + 'T00:00:00Z');
      let removed = 0;
      for (const name of names) {
        const match = NAME.exec(name);
        if (!match) continue;
        if ((today - Date.parse(match[1] + 'T00:00:00Z')) / DAY_MS >= LOG_DAYS) {
          await fs.rm(path.join(folder, name), { force: true });
          removed += 1;
        }
      }
      return removed;
    },
  };
}
