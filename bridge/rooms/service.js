// The rooms service of one world: it answers the room's messages about rooms, windows and preferences with the stores
// handed in. It holds no socket (the hub's `out` carries every message) and imports nothing of the room. No log line
// holds a name, a text or a value (rule X-12): only a connection's id and fixed words.
import { REASONS } from './rooms.js';
import { newRoomWithContext } from './new-room.js';

/** The message types this service takes. */
export const ROOM_TYPES = Object.freeze(['rooms_list', 'room_open', 'room_create', 'room_rename', 'room_duplicate', 'room_archive',
  'room_delete', 'place', 'place_remove', 'prefs']);

/** What the service uses until an agents service is handed in: no agents anywhere. */
export const NO_AGENTS = Object.freeze({
  roomView: () => ({ agents: [], sessions: [], requests: [] }),
  roomCounts: () => ({ agents: 0, waiting: 0, working: 0 }),
});

/** What the service uses until a viewer is handed in: no items, nothing to start or stop. */
export const NO_VIEWER = Object.freeze({ items: async () => [], opened: () => {}, left: () => {} });

/** The refusals of this service, as the person reads them. */
export const SAY = Object.freeze({
  notOpen: 'The bridge could not open that room. Try again, and restart the bridge on the PC if it keeps happening.',
  inUse: 'Someone has this room open right now. Go to another room first, then delete it.',
  busy: 'An agent is still working in this room. Stop it first, then delete the room.',
});

/**
 * Makes the rooms service.
 * @param {{ out: object, rooms: object, placements: object, prefs: object, agents?: object, viewer?: object, log?: (line: string) => void }} options
 *   out is `hub.outFor(world)`; rooms, placements and prefs are the stores of the same world; agents is the agents
 *   service's `{ roomView, roomCounts, roomRemoved? }`; viewer is `{ items(roomId), opened(roomId), left(roomId) }`: the
 *   items of a room for `room_state`, and the news that a room is open on some connection or that its last connection left it
 * @returns {{ types: readonly string[], handle: Function, stop: () => void }}
 */
export function createRoomsService({ out, rooms, placements, prefs, agents = NO_AGENTS, viewer = NO_VIEWER, log = () => {} }) {
  const stopHearing = prefs.onChange((preferences) => out.toAll({ type: 'prefs', preferences }));

  /** Sends the answer; an answer that is held back is replaced by a refusal, so every ask is answered. */
  function answer(conn, rid, message) {
    if (!out.toConn(conn, message)) out.toConn(conn, { type: 'refused', rid, reason: SAY.notOpen });
  }
  const refuse = (conn, rid, reason) => answer(conn, rid, { type: 'refused', rid, reason });
  /** Answers a room action: ok with the room, or refused with the reason. */
  const roomAnswer = (conn, rid, result) => (result.ok
    ? answer(conn, rid, { type: 'ok', rid, result: { room: result.room } })
    : refuse(conn, rid, result.reason));
  const others = (conn, roomId) => out.inRoom(roomId).filter((other) => other !== conn);
  /** The viewer is told that a room lost a connection; it hears `left` only when no other connection is in the room. */
  const leave = (conn, roomId) => {
    if (typeof roomId !== 'string' || others(conn, roomId).length > 0) return;
    try { Promise.resolve(viewer.left(roomId)).catch(() => log('The items of a room could not be closed.')); } catch { log('The items of a room could not be closed.'); }
  };

  const handlers = {
    async rooms_list(conn, m) {
      const list = rooms.list().map((room) => {
        const { agents: n, waiting } = agents.roomCounts(room.id);
        return { id: room.id, name: room.name, home: room.home, state: room.state, lastUsedAt: room.lastUsedAt, agents: n, waiting };
      });
      answer(conn, m.rid, { type: 'rooms', rid: m.rid, rooms: list });
    },

    async room_open(conn, m) {
      const touched = await rooms.touch(m.roomId);
      if (!touched.ok) return refuse(conn, m.rid, touched.reason);
      const list = await placements.load(m.roomId);
      let items = [];
      try {
        items = await viewer.items(m.roomId);
        await viewer.opened(m.roomId);
      } catch {
        log('The items of a room could not be read.');
      }
      const before = conn.roomId;
      conn.roomId = m.roomId;
      if (before !== null && before !== m.roomId) leave(conn, before);
      const view = agents.roomView(m.roomId);
      answer(conn, m.rid, { type: 'room_state', rid: m.rid, room: touched.room, placements: list, sessions: view.sessions, agents: view.agents,
        items, requests: view.requests, preferences: prefs.get() });
    },

    async room_create(conn, m) {
      const made = m.context === null ? await rooms.create({ name: m.name }) : await newRoomWithContext(rooms, { name: m.name, ...m.context });
      roomAnswer(conn, m.rid, made);
    },

    async room_rename(conn, m) {
      roomAnswer(conn, m.rid, await rooms.rename(m.roomId, m.name));
    },

    async room_duplicate(conn, m) {
      const made = await rooms.duplicate(m.roomId, m.name);
      if (made.ok) await placements.copyTo(m.roomId, made.room.id);
      roomAnswer(conn, m.rid, made);
    },

    async room_archive(conn, m) {
      roomAnswer(conn, m.rid, await rooms.archive(m.roomId));
    },

    async room_delete(conn, m) {
      if (rooms.get(m.roomId) === null) return refuse(conn, m.rid, REASONS.gone);
      if (m.roomId === rooms.homeRoomId()) return refuse(conn, m.rid, REASONS.homeDelete);
      if (out.inRoom(m.roomId).length > 0) return refuse(conn, m.rid, SAY.inUse);
      const { working = 0, waiting = 0 } = agents.roomCounts(m.roomId);
      if (working + waiting > 0) return refuse(conn, m.rid, SAY.busy);
      try {
        await agents.roomRemoved?.(m.roomId);
      } catch {
        log('The bridge could not close the agents of a deleted room.');
      }
      await placements.forget(m.roomId);
      const removed = await rooms.remove(m.roomId);
      if (!removed.ok) return refuse(conn, m.rid, removed.reason);
      answer(conn, m.rid, { type: 'ok', rid: m.rid, result: { roomId: m.roomId } });
    },

    async place(conn, m) {
      if (conn.roomId === null || conn.roomId !== m.placement.roomId) {
        log(`Connection ${conn.id} placed a window outside its open room, so the bridge left it out.`);
        return;
      }
      const put = await placements.put(m.placement);
      if (!put.ok) {
        log(`Connection ${conn.id} placed a window the bridge could not keep.`);
        return;
      }
      for (const other of others(conn, conn.roomId)) out.toConn(other, { type: 'placement', placement: put.placement });
    },

    async place_remove(conn, m) {
      if (conn.roomId === null) {
        log(`Connection ${conn.id} removed a window outside its open room, so the bridge left it.`);
        return;
      }
      if (await placements.remove(conn.roomId, m.placementId)) {
        for (const other of others(conn, conn.roomId)) out.toConn(other, { type: 'placement_removed', placementId: m.placementId });
      }
    },

    async prefs(conn, m) {
      const { preferences, changed } = await prefs.change(m.preferences);
      if (!changed) out.toConn(conn, { type: 'prefs', preferences });
    },
  };

  return {
    types: ROOM_TYPES,
    handle: (conn, m) => handlers[m.type](conn, m),
    closed: (conn) => leave(conn, conn.roomId),
    stop: stopHearing,
  };
}
