// Fetches the picture tiles of drawn pages (A2-6). A plain image load cannot carry the pairing token, so a tile is fetched with the token in
// the Authorization header and turned into a bitmap. A tile is fetched once for every address, however many windows hold it, and a tile that
// nobody holds is aborted (while it comes) or closed (when it is there) and forgotten. The token goes only to this page's own tile addresses.
// No browser here: the fetch, the decoder and the token are handed in. Plain ESM.

const PATH = /^\/api\/items\/[A-Za-z0-9_-]+\/v\/\d+\/tile\/\d+\.png$/;

/** What the person is told when a tile does not come. */
export const WORDS = Object.freeze({
  unpaired: 'The room is not paired with the bridge. Pair on the page outside VR, then open the window again.',
  failed: 'A part of the page could not be loaded. Scroll away and back to try again.',
  offline: 'The bridge did not answer. Check that it is running on the PC, then scroll away and back.',
});

/**
 * @param {{ fetch: Function, token: () => string | null, base: string, decode: (blob: any) => Promise<{ close?: () => void }>,
 *   AbortControllerCtor?: new () => { signal: any, abort(): void } }} parts
 *   base is the address of the page; a tile address is read against it and must stay on the same origin
 * @returns {{ get(url: string): { promise: Promise<{ ok: boolean, bitmap?: object, reason?: string, released?: boolean }>, release(): void },
 *   size(): number, has(url: string): boolean }}
 */
export function createTileFetcher({ fetch, token, base, decode, AbortControllerCtor = globalThis.AbortController }) {
  const entries = new Map(); // address -> { refs, controller, promise, bitmap, letGo }

  function addressOf(url) {
    try {
      const at = new URL(String(url), base);
      const home = new URL(base);
      if (at.origin !== home.origin || !PATH.test(at.pathname) || at.username || at.password || /(^|&)token=/i.test(at.search.slice(1))) return null;
      return at;
    } catch { return null; }
  }

  async function load(at, entry) {
    const t = token();
    if (typeof t !== 'string' || t === '') return { ok: false, reason: WORDS.unpaired };
    let response;
    try {
      response = await fetch(at.href, { headers: { Authorization: `Bearer ${t}` }, signal: entry.controller.signal, credentials: 'omit', cache: 'no-store' });
    } catch {
      return entry.letGo ? { ok: false, released: true } : { ok: false, reason: WORDS.offline };
    }
    if (entry.letGo) return { ok: false, released: true };
    if (!response.ok) return { ok: false, reason: response.status === 401 ? WORDS.unpaired : WORDS.failed };
    let bitmap;
    try { bitmap = await decode(await response.blob()); } catch { return { ok: false, reason: WORDS.failed }; }
    if (entry.letGo) { bitmap?.close?.(); return { ok: false, released: true }; }
    entry.bitmap = bitmap;
    return { ok: true, bitmap };
  }

  function drop(key, entry) {
    entry.letGo = true;
    if (entries.get(key) === entry) entries.delete(key);
    entry.controller.abort();
    entry.bitmap?.close?.();
    entry.bitmap = null;
  }

  return {
    get(url) {
      const at = addressOf(url);
      if (at === null) return { promise: Promise.resolve({ ok: false, reason: WORDS.failed }), release() {} };
      const key = at.href;
      let entry = entries.get(key);
      if (!entry) {
        entry = { refs: 0, controller: new AbortControllerCtor(), promise: null, bitmap: null, letGo: false };
        entries.set(key, entry);
        const made = entry;
        made.promise = load(at, made).then((answer) => {
          // A tile that did not come is not kept, so asking again tries again.
          if (!answer.ok && entries.get(key) === made) { entries.delete(key); }
          return answer;
        });
      }
      entry.refs += 1;
      const mine = entry;
      let held = true;
      return {
        promise: mine.promise,
        release() {
          if (!held) return;
          held = false;
          mine.refs -= 1;
          if (mine.refs <= 0) drop(key, mine);
        },
      };
    },
    size: () => entries.size,
    has: (url) => { const at = addressOf(url); return at !== null && entries.has(at.href); },
  };
}
