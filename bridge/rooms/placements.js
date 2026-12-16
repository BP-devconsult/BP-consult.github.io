// The windows of each room: placements.json in the room's folder. Every change goes through the autosave, so it is on
// disk within half a second. Each room has one promise chain, so a put right after a load sees what was loaded.
import path from 'node:path';
import { readJson } from '../store/json-file.js';
import { setAsideLine } from '../store/data-folder.js';
import { check } from '../../shared/shape.js';
import { RECORDS } from '../../shared/protocol.js';
import { newId } from '../../shared/ids.js';

/** The name of a room's file of windows. */
export const PLACEMENTS_FILE = 'placements.json';
/** The most windows a room holds (a room shows 20; the bound keeps a broken room from filling the disk). */
export const MAX_PLACEMENTS = 100;

/**
 * Makes the keeper of placements.
 * @param {{ roomDir: (roomId: string) => string, dataDir: string, autosave: object, log?: (line: string) => void,
 *   newPlacementId?: () => string }} options roomDir is `rooms.roomDir`; dataDir is the world's data folder
 * @returns {object} placements: load, put, remove, copyTo, forget
 */
export function createPlacements({ roomDir, dataDir, autosave, log = () => {}, newPlacementId = () => newId('placement') }) {
  /** roomId -> { chain, loading, list } */
  const rooms = new Map();
  const fileOf = (roomId) => path.join(roomDir(roomId), PLACEMENTS_FILE);

  function stateOf(roomId) {
    let state = rooms.get(roomId);
    if (!state) {
      state = { chain: Promise.resolve(), loading: null, list: [] };
      rooms.set(roomId, state);
    }
    return state;
  }

  const inTurn = (roomId, task) => {
    const state = stateOf(roomId);
    const run = state.chain.then(task);
    state.chain = run.catch(() => {});
    return run;
  };

  const save = (roomId, list) => autosave.save(fileOf(roomId), { placements: list });

  /** Reads the room's file once and keeps the list in memory. */
  function ensure(roomId) {
    const state = stateOf(roomId);
    state.loading ??= (async () => {
      const file = fileOf(roomId);
      const read = await readJson(file);
      if (read.setAside !== null) log(setAsideLine(dataDir, read.setAside));
      const found = Array.isArray(read.value?.placements) ? read.value.placements : [];
      const seen = new Set();
      const kept = [];
      for (const entry of found) {
        if (entry === null || typeof entry !== 'object' || check(entry, RECORDS.Placement) !== null) continue;
        if (entry.roomId !== roomId || seen.has(entry.id)) continue;
        seen.add(entry.id);
        kept.push(entry);
      }
      state.list = kept;
      if (kept.length !== found.length) save(roomId, kept);
    })().catch((error) => {
      state.loading = null; // a failed read is tried again by the next call
      throw error;
    });
    return state.loading.then(() => state);
  }

  return {
    load: (roomId) => inTurn(roomId, async () => structuredClone((await ensure(roomId)).list)),

    put(placement) {
      if (placement === null || typeof placement !== 'object' || check(placement, RECORDS.Placement) !== null) return Promise.resolve({ ok: false });
      const roomId = placement.roomId;
      return inTurn(roomId, async () => {
        const state = await ensure(roomId);
        const at = state.list.findIndex((entry) => entry.id === placement.id);
        if (at < 0 && state.list.length >= MAX_PLACEMENTS) return { ok: false };
        const kept = structuredClone(placement);
        if (at >= 0) state.list[at] = kept; else state.list.push(kept);
        save(roomId, state.list);
        return { ok: true, placement: structuredClone(kept), added: at < 0 };
      });
    },

    remove: (roomId, placementId) => inTurn(roomId, async () => {
      const state = await ensure(roomId);
      const at = state.list.findIndex((entry) => entry.id === placementId);
      if (at < 0) return false;
      state.list.splice(at, 1);
      save(roomId, state.list);
      return true;
    }),

    copyTo: (fromRoomId, toRoomId) => inTurn(toRoomId, async () => {
      const from = await ensure(fromRoomId);
      const to = await ensure(toRoomId);
      to.list = from.list.filter((entry) => entry.what.type !== 'chat')
        .map((entry) => ({ ...structuredClone(entry), id: newPlacementId(), roomId: toRoomId }));
      save(toRoomId, to.list);
      return structuredClone(to.list);
    }),

    forget: (roomId) => inTurn(roomId, async () => {
      await autosave.drop(fileOf(roomId));
      rooms.delete(roomId);
    }),
  };
}
