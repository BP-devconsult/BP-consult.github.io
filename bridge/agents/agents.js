// The agents: their records (agents.json), starting one, sending it text, stopping it, starting fresh, changing its
// model or level, and the summary of a room. Everything an agent program does comes in through the runtime's callbacks and
// goes, in order, into the session's chat and state. Nothing here answers a card, times one out or defaults one: only the
// person's answer reaches the program (Review Focus 1). Imports no SDK, no socket and nothing of the room.
import path from 'node:path';
import { applyEvent, STOPPED_LINE, troubleNotice, lineOf, NOTICES } from './states.js';
import { addUsage } from './sessions.js';
import { levelProblem } from './permissions.js';
import { readJson, writeJson } from '../store/json-file.js';
import { plainProblem, whyOf } from '../plain.js';
import { SUMMARY_MAX } from '../rooms/new-room.js';
import { newId } from '../../shared/ids.js';
import { RECORDS } from '../../shared/protocol.js';
import { check } from '../../shared/shape.js';

/** The colors of new agents, taken in turn. */
export const COLORS = Object.freeze(['#4f8cff', '#ff8c42', '#3ecf8e', '#c77dff', '#ffd166', '#ef476f']);
/** Why a start or a change is refused, as a person reads it. */
export const START_REASONS = Object.freeze({
  name: 'Give the agent a name of 1 to 40 letters, then try again.',
  model: 'Pick a model from the list, then try again.',
});
/** The first chat line of a room that was started from another room, and the words that go before its summary in the brief. */
export const CONTEXT_NOTICE = 'This room started from another room. This is the summary that came along.';
export const CONTEXT_BRIEF = 'The person started this room from another room. This is a summary of what happened there:';
/** What the agent of a room is asked when a new room wants a summary, and how long the room waits for it. */
export const SUMMARY_REQUEST = 'Please write a short summary of our work in this room for a new room that starts from it: what we worked on, what was decided and what is still open. Write at most 200 words in plain sentences, and do not use any tools for it.';
export const SUMMARY_WAIT_MS = 60_000;
export const SUMMARY_REASONS = Object.freeze({
  noAgent: 'That room has no agent that could write a summary. Make the new room without context, or start an agent in that room first.',
  busy: 'The agent of that room is busy right now. Wait until it is done, or make the new room without context.',
  failed: 'The agent could not write the summary this time. Try again, or make the new room without context.',
  slow: 'The agent did not write the summary within a minute. Try again later, or make the new room without context.',
});

/** Why a folder is not opened to an agent, as a person reads it. */
export const FOLDER_REASONS = Object.freeze({
  unknown: 'That agent is not known to the bridge. Open the room again, then try again.',
  headsetOnly: 'Only the headset can open a folder to an agent. Put on the headset and open it there.',
  busy: 'The agent is busy right now. Wait until it is done, or stop it, then open the folder again.',
});

const NOT_OPEN = 'That chat is not open in this room. Open the room again, then try again.';
const EMPTY = 'The message is empty. Type or say something, then send it.';
const UNKNOWN_AGENT = 'That agent is not known to the bridge. Open the room again, then try again.';
const MISFIT_AGENT = 'That change does not fit the agent. Pick a value from the list, then try again.';
const PATCH_KEYS = ['name', 'model', 'permission', 'color', 'voice'];

const copyOf = (value) => structuredClone(value);
const isNameOk = (name) => typeof name === 'string' && name.trim().length >= 1 && name.trim().length <= 40;
const isModelOk = (model) => typeof model === 'string' && model.trim() !== '';

/**
 * The agents of one world.
 * @param {{ dataDir: string, runtime: object, sessions: object, requests: object, permissions: object, folderRule: object,
 *   timer: { now(): number, after(ms: number, fn: Function): () => void }, defaults: { model: string, effort: string },
 *   brief?: (agent: object, roomId: string) => { text: string, tools: object[] } | Promise<{ text: string, tools: object[] }>,
 *   roomOf?: (roomId: string) => { startedFrom: null | { roomId: string, summary: string, itemIds: string[] } } | null,
 *   log?: (line: string) => void }} parts the stores and the runtime are made by the caller
 * @returns {object} open, view, counts, start, send, seen, stop, stopAll, fresh, set, openFolder, summarize, roomRemoved, agentOf, sessionOf, onEvent, setWatched, idle, close
 */
export function createAgents({
  dataDir, runtime, sessions, requests, permissions, folderRule, timer, defaults,
  brief = () => ({ text: '', tools: [] }), roomOf = () => null, log = () => {},
}) {
  const file = path.join(dataDir, 'agents.json');
  let list = []; // the agents, in the order of agents.json
  let opened = null; // the promise of the read of agents.json
  const runs = new Map(); // sessionId -> run
  const handed = new WeakMap(); // run -> { count }: the texts handed to it whose turn has not ended (running or waiting)
  const chains = new Map(); // sessionId -> the tail of its promise chain
  const reserved = new Map(); // sessionId -> id of the message that is being written
  const crashes = new Map(); // sessionId -> crashes since the last good turn
  const knownRooms = new Set(); // the rooms whose sessions are loaded
  const stops = new Map(); // sessionId -> how many times it was stopped, ended or removed (a send that waits for its start looks again)
  const stopsOf = (sessionId) => stops.get(sessionId) ?? 0;
  const raiseStops = (sessionId) => stops.set(sessionId, stopsOf(sessionId) + 1);
  const listeners = new Set();
  let watched = () => false;
  const now = () => new Date(timer.now()).toISOString();

  const emit = (event) => {
    for (const fn of [...listeners]) {
      try { fn(event); } catch { log('A listener of the agents failed.'); }
    }
  };
  const find = (agentId) => list.find((a) => a.id === agentId) ?? null;
  const save = () => writeJson(file, { agents: list });

  // One chain per session: what the callbacks of a run write is written in the order the callbacks came.
  function enqueue(sessionId, task) {
    const done = (chains.get(sessionId) ?? Promise.resolve()).then(task).catch(() => {
      log('A step of an agent could not be finished.');
    });
    chains.set(sessionId, done);
    return done;
  }

  // Moves a session by one event; the record is put and told only when it is a new one.
  function apply(sessionId, event, extra = {}) {
    const before = sessions.get(sessionId);
    if (before === null) return null;
    const after = applyEvent(before, event, { now: now(), watched: watched(sessionId), ...extra });
    if (after === before) return before;
    sessions.put(after);
    emit({ type: 'session', session: sessions.get(sessionId) });
    return after;
  }

  async function writeLine(sessionId, line) {
    const message = await sessions.append(sessionId, line);
    emit({ type: 'message', sessionId, message });
    return message;
  }

  const notice = (sessionId, text, requestId) => writeLine(sessionId, requestId === undefined ? { role: 'notice', text } : { role: 'notice', text, requestId });

  // The folders opened later that the config still allows; one it no longer allows stays in the record but is not handed over.
  const allowedFolders = (agent) => (agent.folders ?? []).map((p) => folderRule.check(p)).filter((f) => f.ok).map((f) => f.path);

  async function startRun(sessionId) {
    const session = sessions.get(sessionId);
    const agent = find(session.agentId);
    const part = await brief(agent, session.roomId);
    const summary = roomOf(session.roomId)?.startedFrom?.summary;
    const first = sessions.list(session.roomId)[0]?.id === sessionId;
    const text = [part.text, first && typeof summary === 'string' && summary !== '' ? `${CONTEXT_BRIEF}\n\n${summary}` : ''].filter((s) => s !== '').join('\n\n');
    const texts = { count: 0 };
    const options = {
      cwd: agent.cwd, folders: allowedFolders(agent), model: agent.model, effort: defaults.effort, permission: agent.permission,
      resume: session.sdkSessionId, brief: text, on: makeCallbacks(sessionId, texts),
    };
    if (part.tools.length > 0) options.tools = part.tools;
    const run = await runtime.start(options);
    handed.set(run, texts);
    runs.set(sessionId, run);
    return run;
  }

  const ensureRun = async (sessionId) => runs.get(sessionId) ?? startRun(sessionId);

  async function startFailed(sessionId, error) {
    const sentence = plainProblem(whyOf(error), NOTICES.unknown);
    await notice(sessionId, sentence);
    const session = sessions.get(sessionId);
    if (session === null) return;
    sessions.put({ ...session, state: 'trouble', stateSince: now(), lastLine: lineOf(sentence) });
    emit({ type: 'session', session: sessions.get(sessionId) });
  }

  // Hands a text to the run and counts it until its turn ends.
  function handTo(run, text) {
    const texts = handed.get(run);
    if (texts) texts.count += 1;
    try {
      run.send(text);
    } catch (error) {
      if (texts) texts.count -= 1;
      throw error;
    }
  }

  function makeCallbacks(sessionId, texts) {
    return {
      sdkSession: (id) => { enqueue(sessionId, () => { const s = sessions.get(sessionId); if (s) sessions.put({ ...s, sdkSessionId: id }); }); },
      delta: (text) => {
        enqueue(sessionId, async () => {
          if (!reserved.has(sessionId)) reserved.set(sessionId, await sessions.reserveId(sessionId));
          emit({ type: 'delta', sessionId, messageId: reserved.get(sessionId), text });
        });
      },
      message: (text) => {
        enqueue(sessionId, async () => {
          const id = reserved.get(sessionId);
          reserved.delete(sessionId);
          await writeLine(sessionId, id === undefined ? { role: 'agent', text } : { id, role: 'agent', text });
          apply(sessionId, { type: 'message', text });
        });
      },
      request: (request, { signal } = {}) => {
        const session = sessions.get(sessionId);
        const agent = session && find(session.agentId);
        if (agent && permissions.covers({ agentId: agent.id, cwd: agent.cwd, request })) return Promise.resolve({ choice: 'allow' });
        return new Promise((resolve, reject) => {
          enqueue(sessionId, async () => {
            try {
              const { record, answer } = await requests.open({ roomId: session.roomId, sessionId, request, signal });
              if (record.state === 'waiting') {
                await notice(sessionId, record.summary, record.id);
                apply(sessionId, { type: 'request' });
              }
              resolve(answer); // nothing here answers it: only the person's answer settles it
            } catch (error) {
              reject(error);
            }
          });
        });
      },
      usage: (u) => {
        enqueue(sessionId, () => { const s = sessions.get(sessionId); if (s) sessions.put({ ...s, usage: addUsage(s.usage, u) }); });
      },
      trouble: (t) => {
        if (t.kind === 'crashed') texts.count = 0; // the program ended itself: nothing of it runs or waits any more
        enqueue(sessionId, async () => {
          let restarted = false;
          let dead = null;
          if (t.kind === 'crashed') {
            dead = runs.get(sessionId) ?? null;
            runs.delete(sessionId); // the program ended itself
            requests.withdrawSession(sessionId); // nothing can act on its cards any more
            const count = (crashes.get(sessionId) ?? 0) + 1;
            crashes.set(sessionId, count);
            if (count === 1) {
              try { await ensureRun(sessionId); restarted = true; } catch { restarted = false; }
            }
          }
          apply(sessionId, { type: 'trouble', trouble: t }, { restarted });
          await notice(sessionId, troubleNotice(t, { now: new Date(timer.now()), restarted }));
          // Closed last, after the run has told the end of its turn; a closed run starts nothing and only falls silent.
          if (dead !== null) await dead.close().catch(() => {});
        });
      },
      // A turn that someone else started (another Claude session wrote to this one): shown, spoken and counted like a turn of
      // the room's own, but it never answers a card: only the person's answer message does.
      outsideStart: (text) => {
        enqueue(sessionId, async () => {
          if (text) await notice(sessionId, 'A message from outside: ' + text);
          apply(sessionId, { type: 'send' });
        });
      },
      turnEnd: ({ ok, stopped, outside = false }) => {
        if (!outside) texts.count = Math.max(0, texts.count - 1);
        const more = texts.count > 0; // a text that waited runs right after this turn (design decision 26)
        enqueue(sessionId, async () => {
          if (ok) crashes.set(sessionId, 0);
          apply(sessionId, { type: 'turnEnd', ok, stopped });
          if (stopped) await notice(sessionId, STOPPED_LINE);
          emit({ type: 'turnEnd', sessionId, ok, stopped });
          if (more) apply(sessionId, { type: 'send' });
        });
      },
    };
  }

  // A card that is answered or withdrawn lets its session go on.
  const unwatchRequests = requests.onChange((record) => {
    if (record.state === 'waiting') return;
    enqueue(record.sessionId, () => { apply(record.sessionId, { type: 'settled', waiting: requests.waitingCount(record.sessionId) }); });
  });

  const roomAgents = (roomId) => {
    const ids = new Set(sessions.list(roomId).map((s) => s.agentId));
    return list.filter((a) => a.state === 'active' && ids.has(a.id));
  };
  const newestSession = (roomId, agentId) => sessions.list(roomId).filter((s) => agentId === undefined || s.agentId === agentId).at(-1) ?? null;

  async function settle() {
    for (;;) {
      const before = [...chains.values()];
      await Promise.all(before);
      const after = [...chains.values()];
      if (after.length === before.length && after.every((p, i) => p === before[i])) break;
    }
  }

  const agents = {
    onEvent(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    setWatched(fn) { watched = fn; },

    open(roomIds) {
      opened ??= (async () => {
        const { value, setAside } = await readJson(file);
        if (value === null && setAside !== null) log('The agents file could not be read and was set aside.');
        const entries = value !== null && Array.isArray(value.agents) ? value.agents : [];
        for (const entry of entries) {
          if (check(entry, RECORDS.Agent) === null) list.push(copyOf(entry));
          else log('An agent did not fit and was left out.');
        }
      })();
      return opened.then(async () => {
        for (const roomId of roomIds) {
          knownRooms.add(roomId);
          await sessions.load(roomId);
          await requests.load(roomId);
        }
      });
    },

    view(roomId) {
      return { agents: roomAgents(roomId).map(copyOf), sessions: sessions.list(roomId), requests: requests.waiting(roomId) };
    },

    counts(roomId) {
      return {
        agents: roomAgents(roomId).length,
        waiting: requests.waiting(roomId).length,
        working: sessions.list(roomId).filter((s) => s.state === 'working').length,
      };
    },

    async roomRemoved(roomId) {
      const own = sessions.list(roomId);
      const closing = [];
      const takeOut = (id) => {
        const run = runs.get(id);
        runs.delete(id);
        if (run) closing.push(run.close().catch(() => {}));
      };
      for (const s of own) {
        raiseStops(s.id);
        takeOut(s.id);
        requests.withdrawSession(s.id);
      }
      await settle();
      for (const s of own) takeOut(s.id); // a start that was under way has put its run in meanwhile
      await Promise.all(closing);
      await requests.idle();
      await settle(); // the withdrawn cards put their settled step on the chains
      for (const s of own) { chains.delete(s.id); reserved.delete(s.id); crashes.delete(s.id); stops.delete(s.id); }
      await sessions.forget(roomId);
    },

    async start({ name, cwd, model, permission, roomId, deviceKind }) {
      if (!isNameOk(name)) return { ok: false, reason: START_REASONS.name };
      const folder = folderRule.check(cwd);
      if (!folder.ok) return { ok: false, reason: folder.reason };
      if (!isModelOk(model)) return { ok: false, reason: START_REASONS.model };
      const problem = levelProblem(permission, deviceKind);
      if (problem !== null) return { ok: false, reason: problem };
      knownRooms.add(roomId);
      await sessions.load(roomId);
      const firstInRoom = sessions.list(roomId).length === 0;
      const agent = {
        id: newId('agent'), name: name.trim(), color: COLORS[list.length % COLORS.length], voice: '', model, permission, role: 'lead',
        leadId: null, canStartHelpers: false, cwd: folder.path, state: 'active', createdAt: now(),
      };
      list.push(agent);
      await save();
      const session = await sessions.create({ roomId, agentId: agent.id });
      emit({ type: 'agent', agent: copyOf(agent) });
      emit({ type: 'session', session });
      const summary = roomOf(roomId)?.startedFrom?.summary;
      if (firstInRoom && typeof summary === 'string') await notice(session.id, `${CONTEXT_NOTICE}\n\n${summary}`);
      return { ok: true, agent: copyOf(agent), session };
    },

    /** `forAgent` (optional) is what the agent is handed when it is more than the words the person said (a window looked at, a selection). */
    async send({ sessionId, text, forAgent }) {
      if (sessions.get(sessionId) === null) return { ok: false, reason: NOT_OPEN };
      if (typeof text !== 'string' || text.trim() === '') return { ok: false, reason: EMPTY };
      await enqueue(sessionId, async () => {
        const mark = stopsOf(sessionId);
        await writeLine(sessionId, { role: 'you', text });
        apply(sessionId, { type: 'send' });
        // A stop that came while the program was starting ends the turn here; the run stays for the next message.
        const stoppedMeanwhile = async () => {
          if (stopsOf(sessionId) === mark) return false;
          apply(sessionId, { type: 'turnEnd', ok: false, stopped: true });
          await notice(sessionId, STOPPED_LINE);
          emit({ type: 'turnEnd', sessionId, ok: false, stopped: true });
          return true;
        };
        try {
          let run = await ensureRun(sessionId);
          if (await stoppedMeanwhile()) return;
          try {
            handTo(run, typeof forAgent === 'string' && forAgent !== '' ? forAgent : text);
          } catch {
            runs.delete(sessionId); // the program had ended: a new one, once
            run = await startRun(sessionId);
            if (await stoppedMeanwhile()) return;
            handTo(run, typeof forAgent === 'string' && forAgent !== '' ? forAgent : text);
          }
        } catch (error) {
          await startFailed(sessionId, error);
        }
      });
      return { ok: true };
    },

    seen(sessionId) { apply(sessionId, { type: 'seen' }); },

    async stop(sessionId) {
      const session = sessions.get(sessionId);
      const run = runs.get(sessionId);
      // A text that runs or waits counts as work, also when the state reads otherwise (a stop that came before it).
      const running = run !== undefined && (handed.get(run)?.count ?? 0) > 0;
      if (session === null || (session.state !== 'working' && session.state !== 'blocked' && !running)) return;
      raiseStops(sessionId);
      apply(sessionId, { type: 'stop' });
      if (run) await run.interrupt();
    },

    async stopAll(roomId) {
      await Promise.all(sessions.list(roomId).map((s) => agents.stop(s.id)));
    },

    async fresh(sessionId) {
      const old = sessions.get(sessionId);
      if (old === null) return { ok: false, reason: NOT_OPEN };
      await agents.stop(sessionId);
      raiseStops(sessionId); // also when nothing was working: a text that waits for its start is not handed on
      await settle();
      const run = runs.get(sessionId);
      runs.delete(sessionId);
      if (run) await run.close().catch(() => {});
      requests.withdrawSession(sessionId);
      const session = await sessions.create({ roomId: old.roomId, agentId: old.agentId });
      emit({ type: 'session', session });
      return { ok: true, session };
    },

    async openFolder({ agentId, path: folderPath, deviceKind }) {
      const agent = find(agentId);
      if (agent === null || agent.state !== 'active') return { ok: false, reason: FOLDER_REASONS.unknown };
      if (deviceKind !== 'headset') return { ok: false, reason: FOLDER_REASONS.headsetOnly };
      const found = folderRule.check(folderPath);
      if (!found.ok) return { ok: false, reason: found.reason };
      if (found.path === agent.cwd || (agent.folders ?? []).includes(found.path)) return { ok: true, agent: copyOf(agent) };
      const mine = [...knownRooms].flatMap((roomId) => sessions.list(roomId)).filter((x) => x.agentId === agentId);
      if (mine.some((x) => x.state === 'working' || x.state === 'blocked')) return { ok: false, reason: FOLDER_REASONS.busy };
      // No await from here to the end of the change: nothing can start a turn in between.
      const next = { ...agent, folders: [...(agent.folders ?? []), found.path] };
      list = list.map((a) => (a.id === agentId ? next : a));
      const closing = [];
      for (const x of mine) {
        const run = runs.get(x.id);
        runs.delete(x.id);
        if (run) closing.push(run.close().catch(() => {}));
      }
      await save();
      emit({ type: 'agent', agent: copyOf(next) });
      await Promise.all(closing);
      return { ok: true, agent: copyOf(next) };
    },

    async set(agentId, patch, deviceKind) {
      const agent = find(agentId);
      if (agent === null) return UNKNOWN_AGENT;
      const change = {};
      for (const key of PATCH_KEYS) if (patch && Object.hasOwn(patch, key)) change[key] = patch[key];
      if (Object.hasOwn(change, 'name')) {
        if (!isNameOk(change.name)) return START_REASONS.name;
        change.name = change.name.trim();
      }
      if (Object.hasOwn(change, 'model') && !isModelOk(change.model)) return START_REASONS.model;
      if (Object.hasOwn(change, 'permission')) {
        const problem = levelProblem(change.permission, deviceKind);
        if (problem !== null) return problem;
      }
      const next = { ...agent, ...change };
      if (check(next, RECORDS.Agent) !== null) return MISFIT_AGENT;
      list = list.map((a) => (a.id === agentId ? next : a));
      await save();
      emit({ type: 'agent', agent: copyOf(next) });
      const live = [...runs.entries()].filter(([sessionId]) => sessions.get(sessionId)?.agentId === agentId).map(([, run]) => run);
      for (const run of live) {
        if (Object.hasOwn(change, 'model')) await run.setModel(next.model);
        if (Object.hasOwn(change, 'permission')) await run.setPermission(next.permission);
      }
      return null;
    },

    async summarize({ roomId, sessionId }) {
      const own = sessions.list(roomId);
      const session = own.find((s) => s.id === sessionId) ?? own.at(-1) ?? null;
      if (session === null) return { ok: false, reason: SUMMARY_REASONS.noAgent };
      if (session.state === 'working' || session.state === 'blocked') return { ok: false, reason: SUMMARY_REASONS.busy };
      const texts = [];
      return new Promise((resolve) => {
        let cancel = () => {};
        let off = () => {};
        const finish = (answer) => {
          off();
          cancel();
          resolve(answer);
        };
        const failed = { ok: false, reason: SUMMARY_REASONS.failed };
        off = agents.onEvent((event) => {
          if (event.type === 'message' && event.sessionId === session.id && event.message.role === 'agent') texts.push(event.message.text);
          else if (event.type === 'session' && event.session.id === session.id && event.session.state === 'trouble') finish(failed);
          else if (event.type === 'turnEnd' && event.sessionId === session.id) {
            const summary = [...texts.join('\n\n').trim()].slice(0, SUMMARY_MAX).join('');
            finish(event.ok && !event.stopped && summary !== '' ? { ok: true, summary } : failed);
          }
        });
        cancel = timer.after(SUMMARY_WAIT_MS, () => finish({ ok: false, reason: SUMMARY_REASONS.slow }));
        agents.send({ sessionId: session.id, text: SUMMARY_REQUEST }).then((sent) => { if (!sent.ok) finish(failed); });
      });
    },

    agentOf(sessionId) {
      const session = sessions.get(sessionId);
      const agent = session && find(session.agentId);
      return agent ? copyOf(agent) : null;
    },
    sessionOf(agentId, roomId) { return newestSession(roomId, agentId); },

    async idle() {
      await settle();
      await requests.idle();
      await settle();
      await sessions.idle();
    },

    async close() {
      unwatchRequests();
      const all = [...runs.values()];
      runs.clear();
      await Promise.all(all.map((run) => run.close().catch(() => {})));
      await settle();
      await requests.idle();
      await settle();
      await sessions.flush();
    },
  };

  return agents;
}
