// Where the room's viewer parts are made and wired: the list of items, the shelf, the item windows and the shelf window, the tile fetcher
// and its budget, "ask about this", and what the room says it looks at. `room/src/index.js` calls this once and nothing else of the viewer.
import { TOKEN_KEY } from '../link.js';
import { headOf } from '../head.js';
import { createAsk } from './ask.js';
import { orbSpot } from './item-view.js';
import { createFocusSender, gazeTarget } from './focus.js';
import { ItemWindowSystem } from './item-window-system.js';
import { createItems } from './items.js';
import { createShelf } from './shelf.js';
import { ShelfSystem } from './shelf-system.js';
import { SHELF_SIZE } from './shelf-view.js';
import { createTileBudget } from './tile-window.js';
import { createTileFetcher } from './tile-fetch.js';

/** Where a new shelf window opens, before "bring here" puts it in front of the person. */
const SHELF_SPOT = Object.freeze({ pos: [-0.6, 1.4, -1.2], rot: [0, 0, 0, 1] });

/**
 * @param {object} world the IWSDK world
 * @param {{ link: object, frames: object, windows: object, panel: object, orb: object, setSpace: (name: string) => string | boolean, space?: () => string | null,
 *   storage: Storage, location: { href: string }, agentName?: (agentId: string) => string | null }} parts
 * @returns {{ openShelf: () => string | null, focusedItem: () => object | null, scroll: (rows: number) => boolean, offset: () => number | null, items: object, shelf: object,
 *   ask: object, budget: object, fetcher: object, itemSystem: object, shelfSystem: object, focus: object, receive: (message: object) => void,
 *   command: (message: object) => void }}
 */
export function registerViewer(world, parts) {
  const { link, frames, windows, panel, orb, setSpace, storage, location, agentName, space = () => null } = parts;
  world.registerSystem(ItemWindowSystem);
  world.registerSystem(ShelfSystem);
  const itemSystem = world.getSystem(ItemWindowSystem);
  const shelfSystem = world.getSystem(ShelfSystem);
  const items = createItems();
  const ask = createAsk();
  const budget = createTileBudget();
  const fetcher = createTileFetcher({
    fetch: (url, options) => window.fetch(url, options),
    token: () => { try { return storage.getItem(TOKEN_KEY); } catch { return null; } },
    base: location.href,
    decode: (blob) => createImageBitmap(blob),
  });
  const shelf = createShelf({ ask: (message) => link.ask(message), send: (message) => link.send(message), now: () => Date.now(), agentName: agentName ?? (() => null) });
  const notice = (title, body) => panel.notice(title, body);

  // The list of items feeds the shelf; the windows read it themselves.
  items.onChange((kind, what) => {
    if (kind === 'all') shelf.setItems(items.list());
    else if (kind === 'changed') shelf.itemChanged(items.get(what.id));
    else if (kind === 'removed') shelf.itemRemoved(what.id);
  });
  const receive = (message) => {
    items.receive(message);
    if ((message.type === 'room_state' || message.type === 'prefs') && message.preferences) shelf.setPreferences(message.preferences);
    if (message.type === 'room_state') { focus.forget(); ask.clear(); }
  };
  for (const type of ['room_state', 'item', 'item_removed', 'prefs']) link.on(type, receive);

  // What the person marked rides on the next chat message, once (link.js adds it).
  link.setChatContext({ get: () => ask.context(), sent: () => ask.sent() });

  // What the room looks at, at most twice a second: the window a ray points at, else the one the head faces.
  const focus = createFocusSender({ send: (message) => link.send(message), now: () => performance.now() });
  const headNow = { position: [0, 0, 0], forward: [0, 0, -1] };
  let lastItem = null; // the item window last pointed at or faced: Settings saves its spot while the person looks at Settings
  function tick() {
    const pointer = itemSystem.pointer() ?? shelfSystem.pointer();
    const open = [];
    for (const p of windows.list()) if (p.state === 'open') open.push({ id: p.id, pos: p.pos });
    const head = headOf(world, headNow);
    const target = pointer ? pointer.placementId : gazeTarget(head, open);
    if (target && windows.get(target)?.what.type === 'item') lastItem = target;
    focus.update(target, pointer, head, space()); // the head goes along: the bridge keeps what agents place 0.6 m away and in front
  }

  /** The item window the person last looked at or pointed at, as { kind, pos, rot, size } for a default spot, or null when it is gone. */
  function focusedItem() {
    const placement = lastItem ? windows.get(lastItem) : null;
    if (!placement || placement.what.type !== 'item') return null;
    const item = items.get(placement.what.id);
    return item ? { kind: item.kind, pos: [...placement.pos], rot: [...placement.rot], size: [...placement.size] } : null;
  }

  itemSystem.bind({ frames, windows, items, ask: (message, options) => link.ask(message, options), fetcher, budget, askAbout: ask, notice, headOf: () => headOf(world, headNow), tick });
  shelfSystem.bind({ frames, windows, shelf, notice, now: () => Date.now() });

  /** Opens the shelf in front of the person, or brings the one that is open (also a minimized one). Null when no room is open or the room is full. */
  function openShelf() {
    let id = windows.list().find((p) => p.what.type === 'shelf')?.id;
    if (id) {
      if (windows.get(id).state === 'minimized') frames.restore(id);
      windows.touch(id);
    } else {
      const made = windows.open({ what: { type: 'shelf', id: null }, pos: [...SHELF_SPOT.pos], rot: [...SHELF_SPOT.rot], size: [...SHELF_SIZE] });
      if (made.refused || !made.placement) return null;
      id = made.placement.id;
    }
    frames.bringHere(id, 0);
    return id;
  }

  /** Moves the orb to a place the bridge named (an agent's `orb_move`). The place is held inside the room box, as a window's is (orbSpot). */
  function moveOrb(pos) {
    const spot = orbSpot(pos);
    if (spot === null) return false;
    for (const entity of orb.queries.orbs.entities) {
      if (entity.object3D) { entity.object3D.position.set(spot[0], spot[1], spot[2]); return true; }
    }
    return false;
  }

  /** What the bridge says an agent did that the room shows: `space_set`, `orb_move`, `point` and `shelf_open` (the voice command "open the shelf"). Other commands are the room list's. */
  function command(message) {
    const args = message.args ?? {};
    if (message.name === 'space_set' && typeof args.space === 'string') setSpace(args.space);
    else if (message.name === 'orb_move') moveOrb(args.pos);
    else if (message.name === 'shelf_open') openShelf();
    else if (message.name === 'point' && typeof args.windowId === 'string') itemSystem.pointAt(args.windowId, args.at, args.seconds);
  }
  link.on('command', command);

  return {
    openShelf, focusedItem, command, receive, items, shelf, ask, budget, fetcher, itemSystem, shelfSystem, focus,
    /** The right stick: the item window or the shelf under a ray scrolls; false when a ray is on neither. */
    scroll: (rows) => itemSystem.stick(rows) || shelfSystem.stick(rows),
    /** What the stick's glide needs to know: how many lines or rows are left below, or null when no ray is on an item window or the shelf. */
    offset: () => itemSystem.offset() ?? shelfSystem.offset(),
  };
}
