// The sessions of each room and the chat file of each session. Sessions are kept in one file per room and saved half a
// second after the first change that is not on disk yet; chat lines are added to one JSONL file per session.
// `forget(roomId)` writes a room's waiting save, waits for the writes that have started and drops the room from memory,
// so that nothing of that room is written once it has resolved (the room goes to the trash).
// Imports only the path module, the two store files and the two shared files: no SDK, no socket, nothing of the room.
import path from 'node:path';
import { readJson, writeJson } from '../store/json-file.js';
import { appendJsonl, readJsonl } from '../store/jsonl-file.js';
import { newId, isId } from '../../shared/ids.js';
import { RECORDS } from '../../shared/protocol.js';
import { check } from '../../shared/shape.js';

/** A change is on disk at most this long after it happened (design decision 8). */
export const SAVE_MS = 500;
/** The number of messages in one `chat_history`. */
export const PAGE_SIZE = 50;
/** The usage of a session that has not worked yet. */
export const ZERO_USAGE = Object.freeze({ turns: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });

const STOPPED_LINE = 'Stopped. Send a message to go on.';
const UNKNOWN = 'The session is not known.';
const MISFIT_SESSION = 'The session does not fit its description.';
const MISFIT_MESSAGE = 'The chat message does not fit its description.';

const copyOf = (value) => structuredClone(value);
const isCount = (v) => Number.isFinite(v);

/**
 * Adds one turn's usage to a total.
 * @param {{ turns: number, inputTokens: number, outputTokens: number, costUsd: number }} total
 * @param {unknown} turn
 * @returns {{ turns: number, inputTokens: number, outputTokens: number, costUsd: number }} a new object
 */
export function addUsage(total, turn) {
  const t = { ...total };
  if (turn === null || typeof turn !== 'object') return t;
  const keys = ['turns', 'inputTokens', 'outputTokens', 'costUsd'];
  if (!keys.every((key) => isCount(turn[key]))) return t;
  return {
    turns: total.turns + turn.turns,
    inputTokens: total.inputTokens + turn.inputTokens,
    outputTokens: total.outputTokens + turn.outputTokens,
    costUsd: Math.round((total.costUsd + turn.costUsd) * 1e6) / 1e6,
  };
}

/**
 * The store of the sessions and chats of one world.
 * @param {{ dataDir: string, timer: { now(): number, after(ms: number, fn: Function): () => void }, log?: (line: string) => void }} options
 * @returns {object} load, list, get, create, put, idle, flush, forget, reserveId, append, page
 */
export function createSessionStore({ dataDir, timer, log = () => {} }) {
  const rooms = new Map(); // roomId -> { sessions: Map, dirty: boolean, cancel: Function | null }
  const loading = new Map(); // roomId -> Promise<room>
  const roomOf = new Map(); // sessionId -> roomId
  const counters = new Map(); // sessionId -> Promise<{ next: number }>
  const writing = new Set(); // promises of file writes that have started
  const now = () => new Date(timer.now()).toISOString();
  const roomDir = (roomId) => path.join(dataDir, 'rooms', roomId);
  const sessionsFile = (roomId) => path.join(roomDir(roomId), 'sessions.json');
  const chatFile = (sessionId) => path.join(roomDir(roomOf.get(sessionId)), 'chat', `${sessionId}.jsonl`);

  function track(promise) {
    writing.add(promise);
    const done = () => writing.delete(promise);
    promise.then(done, done);
    return promise;
  }

  function write(roomId) {
    const room = rooms.get(roomId);
    room.dirty = false;
    room.cancel = null;
    const list = [...room.sessions.values()];
    return track(
      writeJson(sessionsFile(roomId), { sessions: list }).catch(() => {
        room.dirty = true;
        log(`The sessions of room ${roomId} could not be saved.`);
      }),
    );
  }

  function changed(roomId) {
    const room = rooms.get(roomId);
    room.dirty = true;
    if (room.cancel === null) room.cancel = timer.after(SAVE_MS, () => write(roomId));
  }

  async function readRoom(roomId) {
    const sessions = new Map();
    const { value, setAside } = await readJson(sessionsFile(roomId));
    if (value !== null && Array.isArray(value.sessions)) {
      for (const entry of value.sessions) {
        if (check(entry, RECORDS.Session) !== null) {
          log(`A session of room ${roomId} did not fit and was left out.`);
          continue;
        }
        const session = copyOf(entry);
        if (session.state === 'working' || session.state === 'blocked') {
          session.state = 'stopped';
          session.lastLine = STOPPED_LINE;
          session.stateSince = now();
        }
        sessions.set(session.id, session);
        roomOf.set(session.id, roomId);
      }
    } else if (value !== null || setAside !== null) {
      log(`The sessions of room ${roomId} could not be read and were set aside.`);
    }
    const room = { sessions, dirty: false, cancel: null };
    rooms.set(roomId, room);
    return room;
  }

  function open(roomId) {
    if (!isId(roomId, 'room')) throw new TypeError('The room id is not known.');
    if (rooms.has(roomId)) return Promise.resolve(rooms.get(roomId));
    if (!loading.has(roomId)) {
      loading.set(roomId, readRoom(roomId).finally(() => loading.delete(roomId)));
    }
    return loading.get(roomId);
  }

  const byCreated = (a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0);
  const known = (sessionId) => {
    const roomId = roomOf.get(sessionId);
    return roomId === undefined ? null : rooms.get(roomId).sessions.get(sessionId);
  };

  function put(session) {
    const roomId = roomOf.get(session?.id);
    if (roomId === undefined) throw new Error(UNKNOWN);
    if (check(session, RECORDS.Session) !== null) throw new TypeError(MISFIT_SESSION);
    rooms.get(roomId).sessions.set(session.id, copyOf(session));
    changed(roomId);
  }

  async function idle() {
    while (writing.size > 0) await Promise.all([...writing]);
  }

  function counter(sessionId) {
    if (!counters.has(sessionId)) {
      counters.set(
        sessionId,
        readJsonl(chatFile(sessionId)).then(({ entries }) => {
          let highest = 0;
          for (const entry of entries) if (Number.isInteger(entry.id) && entry.id > highest) highest = entry.id;
          return { next: highest + 1 };
        }),
      );
    }
    return counters.get(sessionId);
  }

  async function reserveId(sessionId) {
    if (known(sessionId) === null) throw new Error(UNKNOWN);
    const c = await counter(sessionId);
    return c.next++;
  }

  return {
    async load(roomId) {
      const room = await open(roomId);
      return [...room.sessions.values()].sort(byCreated).map(copyOf);
    },
    list(roomId) {
      const room = rooms.get(roomId);
      return room ? [...room.sessions.values()].sort(byCreated).map(copyOf) : [];
    },
    get(sessionId) {
      const session = known(sessionId);
      return session ? copyOf(session) : null;
    },
    async create({ roomId, agentId }) {
      const room = await open(roomId);
      const at = now();
      const session = {
        id: newId('session'), agentId, roomId, sdkSessionId: null, state: 'idle', stateSince: at, createdAt: at,
        lastActiveAt: at, lastLine: '', usage: { ...ZERO_USAGE },
      };
      if (check(session, RECORDS.Session) !== null) throw new TypeError(MISFIT_SESSION);
      room.sessions.set(session.id, session);
      roomOf.set(session.id, roomId);
      changed(roomId);
      return copyOf(session);
    },
    put,
    idle,
    async flush() {
      for (const [roomId, room] of rooms) {
        if (!room.dirty) continue;
        if (room.cancel !== null) room.cancel();
        write(roomId);
      }
      await idle();
    },
    async forget(roomId) {
      if (loading.has(roomId)) await loading.get(roomId).catch(() => {});
      const room = rooms.get(roomId);
      if (room === undefined) return;
      if (room.dirty) {
        room.cancel?.();
        write(roomId);
      }
      await idle();
      room.cancel?.();
      room.cancel = null;
      for (const sessionId of room.sessions.keys()) {
        roomOf.delete(sessionId);
        counters.delete(sessionId);
      }
      rooms.delete(roomId);
    },
    reserveId,
    async append(sessionId, { id, role, text, requestId }) {
      const session = known(sessionId);
      if (session === null) throw new Error(UNKNOWN);
      const at = now();
      const message = { id: id ?? 1, role, text, at };
      if (requestId !== undefined) message.requestId = requestId;
      if (check(message, RECORDS.ChatMessage) !== null) throw new TypeError(MISFIT_MESSAGE);
      if (id === undefined) message.id = await reserveId(sessionId);
      await track(appendJsonl(chatFile(sessionId), { t: at, ...message }));
      put({ ...known(sessionId), lastActiveAt: at });
      return message;
    },
    async page(sessionId, before) {
      if (known(sessionId) === null) throw new Error(UNKNOWN);
      const { entries } = await readJsonl(chatFile(sessionId));
      const byId = new Map();
      for (const entry of entries) {
        const { t, ...message } = entry;
        void t;
        if (Number.isInteger(message.id) && check(message, RECORDS.ChatMessage) === null) byId.set(message.id, message);
      }
      const ids = [...byId.keys()].filter((n) => before === null || n < before).sort((a, b) => a - b);
      const given = ids.slice(-PAGE_SIZE);
      const lowest = given.length > 0 ? given[0] : null;
      const more = lowest !== null && [...byId.keys()].some((n) => n < lowest);
      return { messages: given.map((n) => byId.get(n)), more };
    },
  };
}
