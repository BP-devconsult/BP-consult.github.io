// Turns an item into picture tiles (A2-6). The page from the templates is drawn by Chrome at the width asked for and cut
// into tiles `tileWidth` pixels wide (default 1,024, check S7's starting number) and `tileHeight` tall (default 1,024).
// Tiles are kept by (item, version, text size, width) under items/<id>/render/, so a page drawn once is reused until the item
// changes. The disk cache is not capped; the tiles held in memory are (maxTiles, default 32, the S7 starting number), and a
// tile that left memory is read from disk again when asked for.
// The tile address is `<item>/v<version>/s<size>-w<width>/<n>.png`, served as /api/items/<item>/v/<version>/tile/<n>.png?s=..&w=..
import fs from 'node:fs';
import path from 'node:path';
import { decodePng, cropPicture, encodePng, pngSize } from './png.js';
import { pageFor } from './templates.js';
import { layoutFrom } from './layout.js';

const SAFE = /^[A-Za-z0-9_-]+$/;
const SLICE_ROWS = 8192;

/** A cache that lives in memory (tests). */
export function createMemoryCache() {
  const files = new Map();
  return { async get(itemId, name) { return files.get(itemId + '/' + name) ?? null; }, async put(itemId, name, buf) { files.set(itemId + '/' + name, buf); },
    async remove(itemId) { for (const k of [...files.keys()]) if (k.startsWith(itemId + '/')) files.delete(k); } };
}

/** A cache on disk: files go to `dirOf(itemId)`, normally items/<id>/render/. */
export function createDiskCache(dirOf) {
  return {
    async get(itemId, name) {
      try { return await fs.promises.readFile(path.join(dirOf(itemId), name)); } catch { return null; }
    },
    async put(itemId, name, buf) {
      const dir = dirOf(itemId);
      await fs.promises.mkdir(dir, { recursive: true });
      const file = path.join(dir, name);
      await fs.promises.writeFile(file + '.tmp', buf);
      await fs.promises.rename(file + '.tmp', file);
    },
    async remove(itemId) { await fs.promises.rm(dirOf(itemId), { recursive: true, force: true }); },
  };
}

/**
 * @param {{ chrome: { screenshotHtml: Function, pageHeight?: Function }, cache: { get: Function, put: Function },
 *   load: (o: { roomId?: string, itemId: string, version: number }) => Promise<{ item: object, bytes: Uint8Array }>,
 *   maxTiles?: number, maxParallel?: number, tileWidth?: number, tileHeight?: number, maxPageHeight?: number,
 *   pageOf?: (item: object, bytes: Uint8Array, o: { textSize: number, width: number }) => string }} options
 */
export function createTiler({ chrome, cache, load, maxTiles = 32, tileWidth = 1024, tileHeight = 1024, maxPageHeight = 400000, maxParallel = 2, pageOf = pageFor }) {
  const memory = new Map(); // key -> Buffer, oldest first
  const running = new Map();
  // Each draw opens its own Chrome tab: only `maxParallel` pages are drawn at once, the others wait in the order they were asked.
  let active = 0;
  const waiting = [];
  const turn = () => new Promise((resolve) => { waiting.push(resolve); });
  async function queued(ask) {
    if (active >= maxParallel) await turn(); else active += 1;
    // a waiter that is let in takes over the place of the one that finished (active stays the same)
    try { return await draw(ask); } finally { if (waiting.length > 0) waiting.shift()(); else active -= 1; }
  }

  const base = (itemId, version, textSize, width) => `${itemId}/v${version}/s${textSize}-w${width}`;
  const fileName = (key) => key.slice(key.indexOf('/') + 1).replace(/\//g, '-');

  function remember(key, buf) {
    memory.delete(key);
    memory.set(key, buf);
    while (memory.size > maxTiles) memory.delete(memory.keys().next().value);
  }

  async function draw({ roomId, itemId, version, textSize, width }) {
    const prefix = base(itemId, version, textSize, width);
    const metaName = fileName(prefix) + '-meta.json';
    const saved = await cache.get(itemId, metaName);
    if (saved) {
      try {
        const meta = JSON.parse(saved.toString());
        // tiles drawn before layouts were kept are drawn again once, so that they get one
        if (meta.tileWidth === tileWidth && meta.tileHeight === tileHeight && meta.result?.layout) return meta.result;
      } catch { /* drawn again below */ }
    }
    const { item, bytes } = await load({ roomId, itemId, version });
    const html = pageOf(item, bytes, { textSize, width });
    const scale = tileWidth / width;
    const rowsPerSlice = Math.floor(SLICE_ROWS / tileHeight) * tileHeight;
    const cssSlice = rowsPerSlice / scale;
    const canMeasure = typeof chrome.measure === 'function';
    const canSlice = (canMeasure || typeof chrome.pageHeight === 'function') && Number.isInteger(cssSlice);
    let layout = { kind: 'none' };

    const tiles = [];
    let pageRows = 0;
    const addSlice = async (png, firstRow) => {
      const pic = decodePng(png);
      for (let y = 0; y < pic.height; y += tileHeight) {
        const h = Math.min(tileHeight, pic.height - y);
        const n = (firstRow + y) / tileHeight;
        const out = encodePng(cropPicture(pic, 0, y, pic.width, h));
        const key = `${prefix}/${n}.png`;
        await cache.put(itemId, fileName(key), out);
        remember(key, out);
        tiles.push({ n, key, url: `/api/items/${itemId}/v/${version}/tile/${n}.png?s=${textSize}&w=${width}`, w: pic.width, h });
      }
      pageRows = firstRow + pic.height;
    };

    const tooLong = () => Object.assign(new Error('This page is too long to draw. Ask for a shorter part of it, or split it into smaller files.'), { plain: true });
    if (canSlice) {
      let cssHeight;
      if (canMeasure) {
        const geo = await chrome.measure({ html, width });
        cssHeight = geo.height;
        layout = layoutFrom(geo, scale);
      } else cssHeight = await chrome.pageHeight({ html, width });
      if (Math.ceil(cssHeight * scale) > maxPageHeight) throw tooLong();
      for (let y = 0; y < cssHeight; y += cssSlice) {
        const h = Math.min(cssSlice, cssHeight - y);
        await addSlice(await chrome.screenshotHtml({ html, width, height: h, y, deviceScale: scale }), y * scale);
      }
    } else {
      if (canMeasure) layout = layoutFrom(await chrome.measure({ html, width }), scale);
      const png = await chrome.screenshotHtml({ html, width, deviceScale: scale });
      if (pngSize(png).height > maxPageHeight) throw tooLong();
      await addSlice(png, 0);
    }
    const result = { pageHeight: pageRows, tiles, layout };
    await cache.put(itemId, metaName, Buffer.from(JSON.stringify({ tileWidth, tileHeight, result })));
    return result;
  }

  /**
   * Draw an item, or find it drawn already.
   * @returns {Promise<{ pageHeight: number, tiles: { n: number, key: string, url: string, w: number, h: number }[], layout: object }>}
   */
  function renderItem(ask) {
    const { itemId, version, textSize, width } = ask;
    if (!SAFE.test(String(itemId))) return Promise.reject(new Error('The room does not know this item.'));
    const id = base(itemId, version, textSize, width);
    if (!running.has(id)) running.set(id, queued(ask).finally(() => running.delete(id)));
    return running.get(id);
  }

  /** Forgets every page of an item: its tiles in memory and in the cache (the item was removed). */
  async function forget(itemId) {
    if (!SAFE.test(String(itemId))) return;
    for (const key of [...memory.keys()]) if (key.startsWith(`${itemId}/`)) memory.delete(key);
    await cache.remove?.(itemId);
  }

  /** The layout of a page that was drawn before (from the saved record), or null: it never draws. */
  async function cachedLayout({ itemId, version, textSize, width }) {
    if (!SAFE.test(String(itemId))) return null;
    try {
      const saved = await cache.get(itemId, fileName(base(itemId, version, textSize, width)) + '-meta.json');
      const meta = saved ? JSON.parse(saved.toString()) : null;
      return meta?.tileWidth === tileWidth && meta.result?.layout ? meta.result.layout : null;
    } catch { return null; }
  }

  /** One tile's PNG by its key, or null when there is no such tile. */
  async function serve(key) {
    const m = /^([A-Za-z0-9_-]+)\/v(\d+)\/s([\d.]+)-w(\d+)\/(\d+)\.png$/.exec(String(key));
    if (!m) return null;
    const hit = memory.get(key);
    if (hit) { remember(key, hit); return hit; }
    const buf = await cache.get(m[1], fileName(key));
    if (buf) remember(key, buf);
    return buf;
  }

  return { renderItem, serve, cachedLayout, forget, tilesInMemory: () => memory.size };
}
