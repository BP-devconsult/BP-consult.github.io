// The rooms of one world: the records, the home room, the list and its actions, and the trash. Each room is a folder
// rooms/<id>/ holding room.json; store.json holds the home room's id and the order the rooms were made in. A room
// that goes to the trash moves to trash/<id>/ and is removed for good after 30 days. No socket, nothing of the room.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { readJson, writeJson } from '../store/json-file.js';
import { FRESH_STORE, setAsideLine } from '../store/data-folder.js';
import { check } from '../../shared/shape.js';
import { RECORDS } from '../../shared/protocol.js';
import { isId, newId, nowTime } from '../../shared/ids.js';

/** The name of the home room when it is made. */
export const HOME_NAME = 'Home';
/** The first of the room's five spaces (the bridge may not import the room's own list). */
export const FIRST_SPACE = 'dusk';
/** The longest room name, in characters. */
export const NAME_MAX = 60;
/** How many days a room stays in the trash. */
export const TRASH_DAYS = 30;

/** Every refusal of this module, as the person reads it. */
export const REASONS = Object.freeze({
  noName: 'A room needs a name. Type a name, then try again.',
  longName: 'A room name can be at most 60 characters long. Type a shorter name, then try again.',
  gone: 'That room is not there anymore. Open the room list to see the rooms there are.',
  homeDelete: 'The home room cannot be deleted. You can rename it instead.',
  homeArchive: 'The home room cannot be archived. You can rename it instead.',
});

const roomsBack = (n) => (n === 1 ? '1 room is back' : `${n} rooms are back`);

/** The sentences of a start that found a file it could not read, as the person reads them: no path, no file content. */
export const NOTICES = Object.freeze({
  roomGone: 'The file of one room could not be read and was set aside. That room is not in the list any more. Its folder is still in the data folder.',
  rebuilt: (n) => `The list of rooms could not be read and was set aside. It was built again from the rooms' own files: ${roomsBack(n)}. You can go on as usual.`,
  missing: (n) => `The list of rooms was missing. It was built again from the rooms' own files: ${roomsBack(n)}. You can go on as usual.`,
});

const DAY_MS = 24 * 60 * 60 * 1000;
const COPY_SUFFIX = ' (copy)';
const COPY_KEEP = NAME_MAX - COPY_SUFFIX.length;

/**
 * Trims a room name and makes every run of white space one space.
 * @param {unknown} name
 * @returns {{ name: string } | { reason: string }}
 */
export function cleanName(name) {
  if (typeof name !== 'string') return { reason: REASONS.noName };
  const clean = name.trim().replace(/\s+/g, ' ');
  if (clean === '') return { reason: REASONS.noName };
  if ([...clean].length > NAME_MAX) return { reason: REASONS.longName };
  return { name: clean };
}

const withoutSchema = (value) => {
  const { schema: _schema, ...rest } = value;
  return rest;
};

/** The room record in `value` (a file's content), or null when it does not fit. */
function asRoom(value) {
  if (value === null || typeof value !== 'object') return null;
  const room = withoutSchema(value);
  return check(room, RECORDS.Room) === null ? room : null;
}

/**
 * Opens the rooms of one world.
 * @param {{ dir: string, now?: () => number, newRoomId?: () => string, log?: (line: string) => void, storeSetAside?: string | null }} options
 *   dir is the data folder of the world; storeSetAside is where prepareDataFolder put a store.json it could not read
 * @returns {Promise<object>} the rooms: homeRoomId, get, list, roomDir, create, rename, duplicate, archive, touch, remove, purgeTrash
 */
export async function openRooms({ dir, now = Date.now, newRoomId = () => newId('room'), log = () => {}, storeSetAside = null }) {
  const storeFile = path.join(dir, 'store.json');
  const roomDir = (id) => path.join(dir, 'rooms', id);
  const roomFile = (id) => path.join(roomDir(id), 'room.json');
  const trashDir = path.join(dir, 'trash');
  const stamp = () => nowTime(new Date(now()));

  const byId = new Map();
  let order = [];
  let homeId = null;

  /** The room in rooms/<id>/room.json when it fits, is that room and is not trashed; else null. A file that cannot be read is set aside and named. */
  async function readRoom(id) {
    const read = await readJson(roomFile(id));
    if (read.setAside !== null) log(NOTICES.roomGone);
    const room = read.value === null ? null : asRoom(read.value);
    return room !== null && room.id === id && room.state !== 'trashed' ? room : null;
  }

  /** The names of the folders in rooms/ that are named like a room, in order. */
  async function roomFolders() {
    try {
      const entries = await fsp.readdir(path.join(dir, 'rooms'), { withFileTypes: true });
      return entries.filter((e) => e.isDirectory() && isId(e.name, 'room')).map((e) => e.name).sort();
    } catch {
      return [];
    }
  }

  // 1. store.json. One that can be read is always believed, also when it lists no room. One that is missing or could
  // not be read (it was set aside, here or by prepareDataFolder) is built again from the rooms' own files, if there are any.
  const readStore = await readJson(storeFile);
  const brokenStore = readStore.setAside ?? storeSetAside;
  const folders = readStore.value === null ? await roomFolders() : [];
  let storedHome = null;
  let storeDirty = true;
  if (readStore.value === null && folders.length > 0) {
    const found = [];
    for (const id of folders) {
      const room = await readRoom(id);
      if (room !== null) found.push(room);
    }
    found.sort((x, y) => Date.parse(x.createdAt) - Date.parse(y.createdAt) || (x.id < y.id ? -1 : 1));
    for (const room of found) {
      byId.set(room.id, room);
      order.push(room.id);
    }
    // The one room that claims home stays home; when none or several claim it, the oldest is home.
    const claimed = order.filter((id) => byId.get(id).home);
    storedHome = claimed.length === 1 ? claimed[0] : (order[0] ?? null);
    log(brokenStore !== null ? NOTICES.rebuilt(order.length) : NOTICES.missing(order.length));
  } else {
    if (brokenStore !== null) log(setAsideLine(dir, brokenStore));
    const stored = readStore.value ?? { ...FRESH_STORE };
    storedHome = isId(stored.homeRoomId, 'room') ? stored.homeRoomId : null;
    const storedList = [];
    for (const id of Array.isArray(stored.rooms) ? stored.rooms : []) {
      if (isId(id, 'room') && !storedList.includes(id)) storedList.push(id);
    }
    storeDirty = readStore.value === null || stored.homeRoomId !== storedHome
      || !Array.isArray(stored.rooms) || stored.rooms.length !== storedList.length;

    // 2. each listed room's room.json
    for (const id of storedList) {
      const room = await readRoom(id);
      if (room !== null) {
        byId.set(id, room);
        order.push(id);
      } else {
        storeDirty = true;
      }
    }
  }

  // 3. exactly one home room
  const changedRooms = new Set();
  homeId = storedHome !== null && byId.has(storedHome) ? storedHome : null;
  if (homeId === null) {
    const claimed = order.filter((id) => byId.get(id).home);
    if (claimed.length === 1) {
      homeId = claimed[0];
    } else {
      const at = stamp();
      homeId = newRoomId();
      const room = { id: homeId, name: HOME_NAME, space: FIRST_SPACE, home: true, startedFrom: null, state: 'open', createdAt: at, lastUsedAt: at };
      byId.set(homeId, room);
      order = [homeId, ...order];
      changedRooms.add(homeId);
    }
    storeDirty = true;
  }
  for (const id of order) {
    const room = byId.get(id);
    const shouldBeHome = id === homeId;
    if (room.home !== shouldBeHome) { room.home = shouldBeHome; changedRooms.add(id); }
  }
  const home = byId.get(homeId);
  if (home.state !== 'open') { home.state = 'open'; changedRooms.add(homeId); }

  // 4. write what differs
  for (const id of changedRooms) await writeJson(roomFile(id), byId.get(id));
  if (storeDirty || changedRooms.size > 0) await writeJson(storeFile, { homeRoomId: homeId, rooms: order });

  let chain = Promise.resolve();
  const inTurn = (task) => {
    const run = chain.then(task);
    chain = run.catch(() => {});
    return run;
  };

  const saveStore = () => writeJson(storeFile, { homeRoomId: homeId, rooms: order });
  const gone = () => ({ ok: false, reason: REASONS.gone });
  const copy = (room) => structuredClone(room);

  /** Writes a changed copy of a listed room and then takes it. */
  async function replace(room) {
    await writeJson(roomFile(room.id), room);
    byId.set(room.id, room);
    return { ok: true, room: copy(room) };
  }

  /** Adds a new room: its file first, then the list. */
  async function add(fields) {
    const at = stamp();
    const room = { id: newRoomId(), name: fields.name, space: fields.space, home: false, startedFrom: fields.startedFrom,
      state: 'open', createdAt: at, lastUsedAt: at };
    if (check(room, RECORDS.Room) !== null) throw new TypeError('The room record does not fit.');
    await writeJson(roomFile(room.id), room);
    const before = order;
    order = [...order, room.id];
    try {
      await saveStore();
    } catch (error) {
      order = before;
      throw error;
    }
    byId.set(room.id, room);
    return { ok: true, room: copy(room) };
  }

  /** Removes the folders of trashed rooms that are old enough. */
  async function purge() {
    let names;
    try {
      names = await fsp.readdir(trashDir);
    } catch {
      return 0;
    }
    let removed = 0;
    for (const name of names) {
      let room = null;
      try {
        room = asRoom(JSON.parse(await fsp.readFile(path.join(trashDir, name, 'room.json'), 'utf8')));
      } catch {
        room = null; // missing or unreadable: nothing is deleted that cannot be dated
      }
      if (room === null || room.state !== 'trashed') continue;
      if (Date.parse(room.lastUsedAt) + TRASH_DAYS * DAY_MS > now()) continue;
      await fsp.rm(path.join(trashDir, name), { recursive: true, force: true });
      removed += 1;
    }
    return removed;
  }

  // 5. the trash
  await purge();

  return {
    homeRoomId: () => homeId,

    get: (roomId) => (isId(roomId, 'room') && byId.has(roomId) ? copy(byId.get(roomId)) : null),

    list() {
      const rank = (id) => (id === homeId ? 0 : byId.get(id).state === 'archived' ? 2 : 1);
      return order
        .map((id, at) => ({ id, at }))
        .sort((a, b) => rank(a.id) - rank(b.id)
          || (rank(a.id) === 0 ? 0 : Date.parse(byId.get(b.id).lastUsedAt) - Date.parse(byId.get(a.id).lastUsedAt))
          || a.at - b.at)
        .map(({ id }) => copy(byId.get(id)));
    },

    roomDir,

    create({ name, startedFrom = null }) {
      return inTurn(async () => {
        const clean = cleanName(name);
        if (clean.reason) return { ok: false, reason: clean.reason };
        return add({ name: clean.name, space: FIRST_SPACE, startedFrom });
      });
    },

    rename(roomId, name) {
      return inTurn(async () => {
        const room = byId.get(roomId);
        if (!room) return gone();
        const clean = cleanName(name);
        if (clean.reason) return { ok: false, reason: clean.reason };
        return replace({ ...copy(room), name: clean.name });
      });
    },

    duplicate(roomId, name) {
      return inTurn(async () => {
        const room = byId.get(roomId);
        if (!room) return gone();
        let wanted = name;
        if (name === undefined) wanted = [...room.name].slice(0, COPY_KEEP).join('').trim() + COPY_SUFFIX;
        const clean = cleanName(wanted);
        if (clean.reason) return { ok: false, reason: clean.reason };
        return add({ name: clean.name, space: room.space, startedFrom: structuredClone(room.startedFrom) });
      });
    },

    archive(roomId) {
      return inTurn(async () => {
        const room = byId.get(roomId);
        if (!room) return gone();
        if (roomId === homeId) return { ok: false, reason: REASONS.homeArchive };
        if (room.state === 'archived') return { ok: true, room: copy(room) };
        return replace({ ...copy(room), state: 'archived' });
      });
    },

    touch(roomId) {
      return inTurn(async () => {
        const room = byId.get(roomId);
        if (!room) return gone();
        return replace({ ...copy(room), state: 'open', lastUsedAt: stamp() });
      });
    },

    remove(roomId) {
      return inTurn(async () => {
        const room = byId.get(roomId);
        if (!room) return gone();
        if (roomId === homeId) return { ok: false, reason: REASONS.homeDelete };
        const trashed = { ...copy(room), state: 'trashed', lastUsedAt: stamp() };
        await writeJson(roomFile(roomId), trashed);
        await fsp.mkdir(trashDir, { recursive: true });
        let target = path.join(trashDir, roomId);
        for (let n = 2; await fsp.access(target).then(() => true, () => false); n += 1) target = path.join(trashDir, `${roomId}-${n}`);
        await fsp.rename(roomDir(roomId), target);
        order = order.filter((id) => id !== roomId);
        byId.delete(roomId);
        await saveStore();
        return { ok: true, room: copy(trashed) };
      });
    },

    purgeTrash: () => inTurn(purge),
  };
}
