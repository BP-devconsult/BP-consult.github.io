// The viewer in one world (stage 3A.2, task 25): everything the items, the tools and the drawing need, joined to the stores of a world.
//   - the items service and the person's messages (grant, grant_end, hands, undo) as hub services,
//   - for each room one items store, one guard (ends its turn when an agent's turn ends), one undo, and an inbox watcher that runs
//     only while a connection has the room open,
//   - the 13 viewer tools of every agent (`toolsFor`), whose window changes, new items and orb, point and space changes are told to the room,
//   - the drawn tiles (the tiler on a lazy Chrome) and `tileServe` for the HTTPS route.
// It holds no socket: every message goes out through `out` (`hub.outFor(world)`). It imports nothing from room/.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createItemsService } from './service.js';
import { createPersonService } from './person.js';
import { createItemStore, publicItem, purgeOrphans } from './store.js';
import { createInbox } from './inbox.js';
import { kindOf } from './kinds.js';
import { checkLimits, noViewerCard, LIMITS } from './limits.js';
import { preparePicture } from './pictures.js';
import { createViewerTools } from '../tools/index.js';
import { createGuard } from '../tools/guard.js';
import { createHands } from '../tools/hands.js';
import { createGrants } from '../tools/grants.js';
import { createUndo } from '../tools/undo.js';
import { createActionsLog } from '../tools/actions-log.js';
import { createFsReader } from '../tools/show.js';
import { versionReader } from '../tools/item-read.js';
import { createTiler, createDiskCache } from '../render/tiler.js';
import { isInside } from '../store/real-path.js';

const NOT_YOURS = 'That file is not in a folder you work in. Show a file from your own folders, or ask the person to add the folder.';
const LINK_NOTE = 'This file is over 200 MB, so the inbox cannot take it. Put it in a folder an agent works in and ask the agent to show it.';
const TOO_BIG_TO_READ = 'This file is over 200 MB, so the room does not read it. Ask the agent to work on the part you need, or open it on your PC.';
const NO_FILE = 'The room could not read that file. Check that it is not open in another program, then drop it in again.';

/**
 * @param {{ out: object, dataDir: string, rooms: { roomDir(id: string): string, list(): Array<{ id: string }>, get(id: string): object | null },
 *   placements: object, prefs: object, requests: object,
 *   agents: { onEvent(fn: Function): () => void, sessionOf(agentId: string, roomId: string): { id: string } | null },
 *   sessions: { get(sessionId: string): { roomId: string, agentId: string } | null },
 *   folderRule: { check(p: unknown): { ok: boolean, path?: string, reason?: string } },
 *   chrome: { screenshotHtml: Function, pageHeight?: Function }, onFocus?: (conn: object, message: object) => unknown,
 *   inbox?: { settleMs?: number, pollMs?: number }, fsWatch?: Function, now?: () => number, log?: (line: string) => void }} parts
 *   out is `hub.outFor(world)`; dataDir is the world's data folder (its trash and render folders are in it); agents and sessions are
 *   the agents of the world; chrome is `lazyChrome(provider.get)`
 * @returns {object} itemsService, personService, hooks { items, opened, left } for the rooms service, toolsFor, tileServe, purgeAll, storeOf, undoOf, guardOf, stop
 */
export function createViewer({ out, dataDir, rooms, placements, prefs, requests, agents, sessions, folderRule, chrome, onFocus, inbox = {},
  fsWatch = fs.watch, now = Date.now, log = () => {} }) {
  const actions = createActionsLog({ roomDir: rooms.roomDir });
  const hands = createHands({ prefs });
  const grants = createGrants({ prefs });
  const reader = createFsReader();
  const readFrom = (roomId) => versionReader(rooms.roomDir(roomId));
  const stores = new Map();
  const kits = new Map(); // roomId -> { guard, undo }
  const inboxes = new Map(); // roomId -> the running inbox watcher
  const turns = new Map(); // agentId -> AbortController of the agent's running turn
  const spaces = new Map();
  const orbs = new Map();
  let stopped = false;

  const storeOf = (roomId) => {
    if (!stores.has(roomId)) {
      stores.set(roomId, createItemStore({ dir: rooms.roomDir(roomId), roomId, trashDir: path.join(dataDir, 'trash'), now, log,
        // the drawn pages of an item go with it (a private item's pages must not stay on disk)
        onGone: (itemId) => tiler.forget(itemId) }));
    }
    return stores.get(roomId);
  };

  // ---------- what the room hears ----------
  const toRoom = (roomId, message) => out.toRoom(roomId, message);
  /** The items store that tells the room about each item that is added. */
  const announcedStore = (roomId) => {
    const store = storeOf(roomId);
    return { ...store, async add(...args) { const item = await store.add(...args); toRoom(roomId, { type: 'item', item: publicItem(item) }); return item; } };
  };
  /** The placements that tell the room about each window that is put or removed. */
  const announcedPlacements = (roomId) => ({
    ...placements,
    async put(placement) {
      const put = await placements.put(placement);
      if (put.ok) toRoom(roomId, { type: 'placement', placement: put.placement });
      return put;
    },
    async remove(forRoom, placementId) {
      const gone = await placements.remove(forRoom, placementId);
      if (gone) toRoom(forRoom, { type: 'placement_removed', placementId });
      return gone;
    },
  });
  const announce = (roomId) => (change) => toRoom(roomId, change.placement ? { type: 'placement', placement: change.placement } : { type: 'placement_removed', placementId: change.placementId });
  // The space, the orb and a pointing finger are the room's to draw: they go as `command` messages. The bridge remembers the last space
  // and orb place it was told, so that undo can put them back.
  const roomParts = (roomId) => ({
    // The room says which space it shows with its focus; the newer of that and the last change made here is the space now.
    getSpace: () => {
      const told = itemsService.spaceSeenFor(roomId);
      const made = spaces.get(roomId);
      if (told && (!made || told.at >= made.at)) return told.space;
      return made?.space ?? rooms.get(roomId)?.space ?? 'dusk';
    },
    setSpace: (_id, space) => { spaces.set(roomId, { space, at: now() }); toRoom(roomId, { type: 'command', name: 'space_set', args: { space } }); },
    getOrb: (agentId) => orbs.get(agentId) ?? null,
    setOrb: (agentId, pos) => { orbs.set(agentId, pos); toRoom(roomId, { type: 'command', name: 'orb_move', args: { agentId, pos } }); },
    point: ({ agentId, windowId, at, seconds }) => { toRoom(roomId, { type: 'command', name: 'point', args: { agentId, windowId, at, seconds } }); },
  });

  // ---------- the guard and undo of each room ----------
  function kitOf(roomId) {
    let kit = kits.get(roomId);
    if (!kit) {
      const guard = createGuard({ prefs, requests, now, windowsOf: (id) => placements.load(id), roomId,
        sessionOf: (agentId) => agents.sessionOf(agentId, roomId)?.id ?? null,
        signalOf: (agentId) => { if (!turns.has(agentId)) turns.set(agentId, new AbortController()); return turns.get(agentId).signal; } });
      const undo = createUndo({ roomId, actions, placements, room: roomParts(roomId), announce: announce(roomId) });
      kit = { guard, undo };
      kits.set(roomId, kit);
    }
    return kit;
  }
  // Every end of an agent's turn (done, stopped or failed) ends the guard's turn: the person's yes for more windows never carries on,
  // and a question that still waits is withdrawn.
  const stopHearingTurns = agents.onEvent((event) => {
    if (event.type !== 'turnEnd') return;
    const session = sessions.get(event.sessionId);
    if (!session) return;
    kits.get(session.roomId)?.guard.endTurn(session.agentId);
    turns.get(session.agentId)?.abort();
    turns.delete(session.agentId);
  });

  // ---------- paths an agent may read ----------
  const foldersOf = (agent) => ({
    check(p) {
      const found = folderRule.check(p);
      if (!found.ok) return found;
      const roots = [agent.cwd, ...(agent.folders ?? [])].map((f) => folderRule.check(f)).filter((f) => f.ok).map((f) => f.path);
      return roots.some((root) => isInside(found.path, root, path)) ? found : { ok: false, reason: NOT_YOURS };
    },
  });
  const readLinkedBy = (folders) => async (item) => {
    const allowed = folders.check(item.source?.path);
    if (!allowed.ok) return undefined;
    // A linked file is over 200 MB by definition: it is never read whole (a plain answer says so; the same rule for every reader).
    const st = await reader.stat(allowed.path);
    if (st.size > LIMITS.linkBytes) throw Object.assign(new Error(TOO_BIG_TO_READ), { plain: true });
    return reader.read(allowed.path);
  };
  const world = { check: (p) => folderRule.check(p) };

  // ---------- drawn pages ----------
  const readItemBytes = async (roomId, item, version) => {
    const entry = item.versions.find((v) => v.n === version);
    if (!entry) throw new Error('That version is not kept.');
    if (item.source.type === 'link') {
      const bytes = await readLinkedBy(world)(item);
      if (!bytes) throw new Error('That file cannot be read.');
      return bytes;
    }
    return readFrom(roomId)(item, entry);
  };
  const tiler = createTiler({ chrome, cache: createDiskCache((itemId) => path.join(dataDir, 'render', itemId)),
    load: async ({ roomId, itemId, version }) => {
      const item = await storeOf(roomId).get(itemId);
      if (!item) throw new Error('The room does not know this item.');
      return { item, bytes: await readItemBytes(roomId, item, version) };
    } });
  const renderer = async (ask) => {
    const drawn = await tiler.renderItem(ask);
    return { pageHeight: drawn.pageHeight, tiles: drawn.tiles.map(({ n, url, w, h }) => ({ n, url, w, h })), layout: drawn.layout };
  };

  // ---------- the services ----------
  const send = (to, message) => {
    if (to && typeof to.send === 'function') out.toConn(to, message);
    else toRoom(to.roomId, message);
  };
  const itemsService = createItemsService({ send, itemsOf: storeOf, placements, prefs, requests, renderer, onFocus, log,
    readBytes: async (item, n) => { try { return await readItemBytes(item.roomId, item, n); } catch (e) { if (e?.plain) throw e; return undefined; } } });
  const personService = createPersonService({ out, grants, hands, undoOf: (roomId) => kitOf(roomId).undo });

  // ---------- the inbox of an open room ----------
  async function takeFile(roomId, file) {
    const head = await reader.read(file.path, 4096);
    const kind = kindOf(file.name, head);
    const limit = checkLimits({ kind, bytes: file.bytes });
    if (limit.action === 'refuse' || limit.action === 'link') {
      toRoom(roomId, { type: 'show_text', title: 'The file was not added', body: limit.action === 'link' ? LINK_NOTE : limit.notice, level: 'trouble' });
      throw new Error('The file was not taken.');
    }
    let bytes;
    try { bytes = await reader.read(file.path); } catch { toRoom(roomId, { type: 'show_text', title: 'The file was not added', body: NO_FILE, level: 'trouble' }); throw new Error('The file was not read.'); }
    let told = '';
    if (kind === 'image') {
      const picture = preparePicture(bytes);
      if (!picture.ok) { toRoom(roomId, { type: 'show_text', title: 'The file was not added', body: picture.notice, level: 'trouble' }); throw new Error('The file was not taken.'); }
      bytes = picture.bytes;
      told = picture.notice;
    }
    // The shelf keeps the name only: no folder of the PC goes to the room.
    const item = await storeOf(roomId).add(kind, file.name, { type: 'you', id: null }, { type: 'copy', path: file.name }, bytes,
      { language: kind === 'code' ? file.name.split('.').pop().toLowerCase() : null, bytesCount: bytes.byteLength });
    toRoom(roomId, { type: 'item', item: publicItem(item) });
    if (told) toRoom(roomId, { type: 'show_text', title: 'The picture was made smaller', body: told, level: 'info' });
    if (kind === 'file') toRoom(roomId, { type: 'show_text', title: 'No viewer yet', body: noViewerCard({ name: file.name, type: 'File', bytes: bytes.byteLength }), level: 'info' });
  }

  return {
    itemsService,
    personService,
    storeOf,
    guardOf: (roomId) => kitOf(roomId).guard,
    undoOf: (roomId) => kitOf(roomId).undo,

    /** What the rooms service asks: the items for `room_state`, and the news that a room is open or left. */
    hooks: {
      items: async (roomId) => (await storeOf(roomId).list()).map(publicItem),
      async opened(roomId) {
        if (stopped || inboxes.has(roomId)) return;
        const watcher = createInbox({ dir: path.join(rooms.roomDir(roomId), 'inbox'), onFile: (file) => takeFile(roomId, file), fsWatch, now, log, ...inbox });
        inboxes.set(roomId, watcher);
        await watcher.start();
      },
      async left(roomId) {
        const watcher = inboxes.get(roomId);
        inboxes.delete(roomId);
        if (watcher) await watcher.stop();
      },
    },

    /**
     * The viewer tools of one agent in one room, in the contract form (join them with the room tools in the brief).
     * @param {{ id: string, cwd: string, folders?: string[] }} agent
     * @param {string} roomId
     * @returns {object[]} the 13 tools; undo is the person's and is not among them
     */
    toolsFor(agent, roomId) {
      const kit = kitOf(roomId);
      const folders = foldersOf(agent);
      return createViewerTools({ roomId, agentId: agent.id, sessionId: agents.sessionOf(agent.id, roomId)?.id ?? null,
        items: announcedStore(roomId), folders, reader, placements: announcedPlacements(roomId), room: roomParts(roomId), actions, guard: kit.guard,
        hands, grants, readVersion: readFrom(roomId), readLinked: readLinkedBy(folders), now,
        updateItem: (...args) => itemsService.updateItem(...args),
        headPose: () => itemsService.headPoseFor(roomId),
        // the measured lines of the page as the room drew it (1,024 wide), so that `scroll` and `point` count the same lines
        layoutOf: (item, version, textSize) => tiler.cachedLayout({ roomId, itemId: item.id, version, textSize, width: 1024 }) });
    },

    /** One tile by its key, or null; the HTTPS route calls this. */
    tileServe: (key) => tiler.serve(key),

    /** Deletes trashed items of 30 days or more in every room. @returns {Promise<number>} how many */
    async purgeAll(at) {
      let n = 0;
      for (const { id } of rooms.list()) {
        try { n += await storeOf(id).purgeExpired(at); } catch { log('The trash of a room could not be cleaned.'); }
      }
      // the trash of rooms that were deleted is nobody's store any more
      try { n += await purgeOrphans({ trashDir: path.join(dataDir, 'trash'), rooms: rooms.list().map((r) => r.id), at: at ?? now(), onGone: (itemId) => tiler.forget(itemId) }); } catch { log('The trash of a deleted room could not be cleaned.'); }
      return n;
    },

    /** Stops the inboxes and withdraws what waits; the Chrome is closed by its provider. */
    async stop() {
      stopped = true;
      stopHearingTurns();
      for (const c of turns.values()) c.abort();
      turns.clear();
      const running = [...inboxes.values()];
      inboxes.clear();
      await Promise.all(running.map((w) => w.stop().catch(() => {})));
    },
  };
}
