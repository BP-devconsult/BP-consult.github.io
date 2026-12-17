// The rules of a tile window (A2-6): a page drawn on the PC arrives as picture tiles. A window holds at most `maxTiles` of them (6),
// scrolls through the ones it holds without asking the PC for each step, and asks only for tiles it does not hold. A minimized window
// holds none; restoring it asks for the ones in view again. A budget shared by all windows keeps the total in memory under a cap (32)
// by letting go of the tile seen least recently in a window that is far away. Plain data in, plain data out: no import, no socket,
// no textures. The system that draws the window sends the asks and frees what is released. Units of offset, height and tileHeight are
// the same ones (meters of page, or pixels): the caller picks.

/** The most tiles one window holds, and the most the room holds in all. */
export const MAX_TILES = 6;
export const TILE_CAP = 32;

const sorted = (set) => [...set].sort((a, b) => a - b);

/**
 * The total cap on tiles, shared by every window. A tile is held by a window id and a tile number.
 * @param {{ cap?: number }} [options]
 * @returns {{ cap: number, size(): number, setFar(id: string, far: boolean): void, setVisible(id: string, tiles: number[]): void,
 *   hold(id: string, n: number): void, drop(id: string, n: number): void, dropWindow(id: string): void, register(id: string, onEvict: (n: number) => void): void }}
 */
export function createTileBudget({ cap = TILE_CAP } = {}) {
  if (!Number.isInteger(cap) || cap < 1) throw new Error('The tile cap must be a whole number of at least 1.');
  const tiles = new Map(); // `${id}/${n}` -> { id, n, seen }
  const visible = new Map(); // id -> Set of tile numbers in view
  const far = new Set();
  const onEvict = new Map();
  let clock = 0;
  const key = (id, n) => `${id}/${n}`;
  const isVisible = (t) => visible.get(t.id)?.has(t.n) === true;

  // Lets go of tiles until the cap holds. Tiles in view and the tile just taken stay, so the cap may be passed by what is in view.
  function trim(keep) {
    while (tiles.size > cap) {
      const candidates = [...tiles.values()].filter((t) => !isVisible(t) && key(t.id, t.n) !== keep);
      if (candidates.length === 0) {
        // Only tiles in view are left. The tile just taken goes too when it is not in view itself, so the cap holds for everything else.
        const taken = tiles.get(keep);
        if (taken && !isVisible(taken)) { tiles.delete(keep); onEvict.get(taken.id)?.(taken.n); }
        return;
      }
      candidates.sort((a, b) => (far.has(b.id) - far.has(a.id)) || a.seen - b.seen);
      const gone = candidates[0];
      tiles.delete(key(gone.id, gone.n));
      onEvict.get(gone.id)?.(gone.n);
    }
  }
  return {
    cap,
    size: () => tiles.size,
    register(id, fn) { onEvict.set(id, fn); },
    setFar(id, value) { if (value) far.add(id); else far.delete(id); },
    setVisible(id, list) {
      visible.set(id, new Set(list));
      for (const n of list) { const t = tiles.get(key(id, n)); if (t) t.seen = (clock += 1); }
    },
    hold(id, n) {
      tiles.set(key(id, n), { id, n, seen: (clock += 1) });
      trim(key(id, n));
    },
    drop(id, n) { tiles.delete(key(id, n)); },
    dropWindow(id) {
      for (const t of [...tiles.values()]) if (t.id === id) tiles.delete(key(t.id, t.n));
      visible.delete(id);
    },
  };
}

/**
 * @param {{ maxTiles?: number, tileHeight: number, budget?: object, id?: string, onRelease?: (tiles: number[]) => void }} options
 *   budget and id join the window to a shared budget; onRelease is told of tiles the budget took back, so they can be freed
 * @returns {{ maxTiles: number, minimized: boolean, setTileCount(n: number): void, scroll(offset: number, height: number): object,
 *   minimize(): { release: number[] }, restore(): { ask: number[] }, held(): number[] }}
 */
export function createTileWindow({ maxTiles = MAX_TILES, tileHeight, budget = null, id = 'window', onRelease = () => {} } = {}) {
  if (typeof tileHeight !== 'number' || !(tileHeight > 0)) throw new Error('The tile height must be a number above 0.');
  const limit = Math.max(1, Math.floor(maxTiles));
  const heldSet = new Set();
  let count = 0;
  let minimized = false;
  let offset = 0;
  let height = 0;
  let direction = 1;
  budget?.register(id, (n) => { heldSet.delete(n); onRelease([n]); });

  // The tiles to hold for a view: those in view first, then those ahead of the scroll (and one behind) while room is left.
  function plan() {
    if (count === 0 || height <= 0) return { visible: [], wanted: [] };
    const first = Math.min(count - 1, Math.max(0, Math.floor(offset / tileHeight)));
    const last = Math.min(count - 1, Math.max(first, Math.ceil((offset + height) / tileHeight) - 1));
    const visible = [];
    for (let n = first; n <= last && visible.length < limit; n += 1) visible.push(n);
    const wanted = [...visible];
    // Two tiles ahead for every one behind; a side that has run out gives its turns to the other.
    const ahead = [];
    const behind = [];
    for (let k = 1; k <= limit; k += 1) {
      const up = direction >= 0 ? last + k : first - k;
      const down = direction >= 0 ? first - k : last + k;
      if (up >= 0 && up < count) ahead.push(up);
      if (down >= 0 && down < count) behind.push(down);
    }
    for (let turn = 0; wanted.length < limit && (ahead.length > 0 || behind.length > 0); turn += 1) {
      const list = (turn % 3 === 2 && behind.length > 0) || ahead.length === 0 ? behind : ahead;
      const n = list.shift();
      if (!wanted.includes(n)) wanted.push(n);
    }
    return { visible, wanted };
  }

  function apply({ visible, wanted }) {
    const keep = new Set(wanted);
    const release = sorted([...heldSet].filter((n) => !keep.has(n)));
    for (const n of release) { heldSet.delete(n); budget?.drop(id, n); }
    budget?.setVisible(id, visible);
    const ask = wanted.filter((n) => !heldSet.has(n));
    for (const n of ask) { heldSet.add(n); budget?.hold(id, n); }
    // A tile the budget took back at once (the cap was full of tiles in view) is not held, and is not asked for.
    return { visible, wanted, ask: ask.filter((n) => heldSet.has(n)), release };
  }

  return {
    maxTiles: limit,
    get minimized() { return minimized; },
    setTileCount(n) { count = Number.isInteger(n) && n > 0 ? n : 0; },
    /** The window looks at `offset` .. `offset + windowHeight` of the page. Answers what is in view, what to ask the PC for and what to free. */
    scroll(at, windowHeight) {
      const next = Math.max(0, Number.isFinite(at) ? at : 0);
      if (next !== offset) direction = next > offset ? 1 : -1;
      offset = next;
      height = Number.isFinite(windowHeight) ? windowHeight : 0;
      if (minimized) return { visible: [], wanted: [], ask: [], release: [] };
      return apply(plan());
    },
    /** Lets go of every tile. */
    minimize() {
      minimized = true;
      const release = sorted(heldSet);
      heldSet.clear();
      budget?.dropWindow(id);
      return { release };
    },
    /** Asks again for the tiles in view (the rest comes with the next scroll). */
    restore() {
      minimized = false;
      const { visible } = plan();
      return { ask: apply({ visible, wanted: visible }).ask };
    },
    held: () => sorted(heldSet),
  };
}
