// The Chrome that draws pages, started only when the first page is drawn and closed when the bridge stops (A2-6, check S3).
// With no Chrome or Edge on the PC the answer is one plain sentence, and nothing is started. The profile folder is the
// bridge's own (chrome-profile in the data folder), so none of the person's sign-ins are in it.
import path from 'node:path';
import { findChrome as findChromeAt, createChrome as makeChrome } from './chrome.js';

/** What the person is told when the PC has no browser the room can use. */
export const NO_CHROME_SAY = 'The PC has no Chrome or Edge the room can use. Install Chrome and try again.';

/** The error for NO_CHROME_SAY: `plain` says the sentence may be shown as it is. */
const noChrome = () => Object.assign(new Error(NO_CHROME_SAY), { plain: true });

/**
 * @param {{ dataDir: string, find?: () => string | null, create?: (o: { exe: string, profileDir: string, log?: Function, extraArgs?: string[] }) => object, log?: (line: string) => void, env?: object }} options
 *   find and create are `findChrome` and `createChrome` (tests give fakes)
 * @returns {{ get(): Promise<object>, close(): Promise<void>, started(): boolean }} get answers the one shared chrome
 */
export function createChromeProvider({ dataDir, find = findChromeAt, create = makeChrome, log = () => {}, env = process.env }) {
  // BRIDGE_CHROME_ARGS: extra switches for the Chrome, separated by spaces (a test machine that runs as root needs --no-sandbox). Unset on a PC.
  const extraArgs = String(env.BRIDGE_CHROME_ARGS ?? '').split(' ').filter(Boolean);
  let chrome = null;
  let closed = false;
  return {
    async get() {
      if (closed) throw noChrome();
      if (chrome !== null) return chrome;
      const exe = find();
      if (!exe) throw noChrome();
      chrome = create({ exe, profileDir: path.join(dataDir, 'chrome-profile'), log, ...(extraArgs.length > 0 ? { extraArgs } : {}) });
      return chrome;
    },
    started: () => chrome !== null,
    async close() {
      closed = true;
      const c = chrome;
      chrome = null;
      if (c) await c.close();
    },
  };
}

/**
 * The part of a chrome that the tiler uses, started when it is first used. Pass `provider.get` as `get`.
 * @param {() => Promise<object>} get
 */
export function lazyChrome(get) {
  return {
    screenshotHtml: async (page) => (await get()).screenshotHtml(page),
    pageHeight: async (page) => (await get()).pageHeight(page),
  };
}
