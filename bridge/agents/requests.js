// The cards that wait for the person: approvals, questions and ask-first cards. A card is answered only by `answer`,
// which a person's message reaches; nothing here sets a timer, and silence, a stop or a restart never become a yes.
// Imports only the path module, the store's JSONL file, the runtime's two checks and the shared files.
import path from 'node:path';
import { appendJsonl, readJsonl, newestById } from '../store/jsonl-file.js';
import { checkRequest, answerMeaning } from './runtime.js';
import { newId, isId } from '../../shared/ids.js';
import { RECORDS } from '../../shared/protocol.js';
import { check } from '../../shared/shape.js';

/** The reasons of a refused answer, as a person reads them (design decision 5). */
export const REASONS = Object.freeze({
  unknown: 'The bridge does not know that card. Open the room again to see the cards that wait.',
  closed: 'That card was already answered or withdrawn, so nothing changed.',
  misfit: 'That answer does not fit this card. Pick one of the buttons on the card, then try again.',
  riskyPhone: 'This card is for a risky action, so only the headset can answer it. Put on the headset to answer it there.',
});

/** The line logged when a listener of a card's change throws; the other listeners are still told. */
export const LISTENER_FAILED = 'A change of a card could not be passed on inside the bridge.';

const copyOf = (value) => structuredClone(value);

/**
 * The store of the cards of one world.
 * @param {{ dataDir: string, timer: { now(): number }, log?: (line: string) => void }} options the timer is used for now() only
 * @returns {object} open, answer, withdraw, withdrawSession, load, waiting, waitingCount, oldestWaiting, get, onChange, idle
 * (`idle()` resolves when every write the service has started has ended; it never rejects)
 */
export function createRequests({ dataDir, timer, log = () => {} }) {
  const records = new Map(); // requestId -> record
  const seqOf = new Map(); // requestId -> order of opening, for equal times
  const resolvers = new Map(); // requestId -> resolve of its answer promise (only `answer` calls it)
  const unwatch = new Map(); // requestId -> function that takes the abort listener off
  const loaded = new Set();
  const loading = new Map();
  const listeners = new Set();
  let seq = 0;
  const now = () => new Date(timer.now()).toISOString();
  const fileOf = (roomId) => path.join(dataDir, 'rooms', roomId, 'requests.jsonl');
  const older = (a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : seqOf.get(a.id) - seqOf.get(b.id));
  const hold = (record) => {
    records.set(record.id, record);
    seqOf.set(record.id, (seq += 1));
  };
  const tell = (record) => {
    for (const fn of [...listeners]) {
      try {
        fn(copyOf(record));
      } catch {
        log(LISTENER_FAILED);
      }
    }
  };
  const writes = new Set(); // the writes that have started and not ended
  const write = (roomId, record) => {
    const done = appendJsonl(fileOf(roomId), record);
    const tracked = done.then(() => {}, () => {}).finally(() => writes.delete(tracked));
    writes.add(tracked);
    return done;
  };

  async function readRoom(roomId) {
    const { entries, skipped } = await readJsonl(fileOf(roomId));
    const newest = newestById(entries);
    const fit = newest.filter((entry) => check(entry, RECORDS.Request) === null);
    const leftOut = skipped + (entries.filter((e) => typeof e.id !== 'string').length) + (newest.length - fit.length);
    if (leftOut > 0) log(`Some cards of room ${roomId} could not be read and were left out.`);
    for (const record of fit) hold(record);
    loaded.add(roomId);
    // A card that waited before a restart can never hear its answer: it is withdrawn, never answered.
    for (const record of fit) {
      if (record.state !== 'waiting') continue;
      record.state = 'withdrawn';
      await write(roomId, record);
    }
  }

  function load(roomId) {
    if (!isId(roomId, 'room')) return Promise.reject(new TypeError('The room id is not known.'));
    if (!loaded.has(roomId) && !loading.has(roomId)) {
      loading.set(roomId, readRoom(roomId).finally(() => loading.delete(roomId)));
    }
    return (loading.get(roomId) ?? Promise.resolve()).then(() => inRoom(roomId));
  }

  function inRoom(roomId) {
    return [...records.values()].filter((r) => r.roomId === roomId).sort(older).map(copyOf);
  }

  async function close(record, changes) {
    Object.assign(record, changes);
    unwatch.get(record.id)?.();
    unwatch.delete(record.id);
    const snapshot = copyOf(record);
    try {
      await write(record.roomId, snapshot);
    } catch {
      log(`A card of room ${record.roomId} could not be saved.`);
    }
    tell(snapshot);
    return snapshot;
  }

  function withdraw(requestId) {
    const record = records.get(requestId);
    if (!record || record.state !== 'waiting') return false;
    resolvers.delete(requestId); // never called: the agent hears nothing
    close(record, { state: 'withdrawn' });
    return true;
  }

  return {
    async open({ roomId, sessionId, request, signal }) {
      const problem = checkRequest(request);
      if (problem !== null) throw new TypeError(problem);
      await load(roomId);
      const aborted = signal?.aborted === true;
      const record = {
        id: newId('request'), t: now(), roomId, sessionId, kind: request.kind, tool: request.tool, summary: request.summary,
        detail: request.detail, risky: request.risky, choices: [...request.choices], state: aborted ? 'withdrawn' : 'waiting',
        answer: null, answeredAt: null, answeredFrom: null,
      };
      hold(record);
      const shown = copyOf(record);
      let answer = new Promise(() => {});
      if (!aborted) {
        answer = new Promise((resolve) => resolvers.set(record.id, resolve));
        if (signal) {
          const onAbort = () => withdraw(record.id);
          signal.addEventListener('abort', onAbort, { once: true });
          unwatch.set(record.id, () => signal.removeEventListener('abort', onAbort));
        }
      }
      await write(roomId, shown);
      tell(shown);
      return { record: shown, answer };
    },
    async answer({ requestId, choice, text, from }) {
      const record = records.get(requestId);
      if (!record) return { ok: false, reason: REASONS.unknown };
      if (record.state !== 'waiting') return { ok: false, reason: REASONS.closed };
      const given = text === undefined ? { choice } : { choice, text };
      if (answerMeaning(record, given) === null || (choice === 'always' && record.kind !== 'approval')) {
        return { ok: false, reason: REASONS.misfit };
      }
      if (record.risky && from !== 'headset') return { ok: false, reason: REASONS.riskyPhone };
      const state = record.kind === 'question' ? 'answered' : choice === 'deny' ? 'denied' : 'allowed';
      const resolve = resolvers.get(requestId);
      resolvers.delete(requestId);
      const snapshot = await close(record, { state, answer: given, answeredAt: now(), answeredFrom: from });
      resolve?.(copyOf(given));
      return { ok: true, record: snapshot, choice };
    },
    withdraw,
    withdrawSession(sessionId) {
      let count = 0;
      for (const record of [...records.values()].sort(older)) {
        if (record.sessionId === sessionId && withdraw(record.id)) count += 1;
      }
      return count;
    },
    load,
    waiting(roomId) {
      return [...records.values()].filter((r) => r.roomId === roomId && r.state === 'waiting').sort(older).map(copyOf);
    },
    waitingCount(sessionId) {
      let n = 0;
      for (const r of records.values()) if (r.sessionId === sessionId && r.state === 'waiting') n += 1;
      return n;
    },
    oldestWaiting(sessionId, roomId) {
      const waiting = [...records.values()].filter((r) => r.state === 'waiting').sort(older);
      const found = waiting.find((r) => sessionId !== null && r.sessionId === sessionId) ?? waiting.find((r) => r.roomId === roomId);
      return found ? copyOf(found) : null;
    },
    async idle() {
      while (writes.size > 0) await Promise.all([...writes]);
    },
    get(requestId) {
      const record = records.get(requestId);
      return record ? copyOf(record) : null;
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
