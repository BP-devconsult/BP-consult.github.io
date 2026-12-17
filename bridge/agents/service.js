// The agents service: the hub service that turns the room's messages (chat, cards, agent actions, voice commands) into
// calls of the agents, and what the agents and the cards do back into messages of the room and spoken sentences.
// Nothing here answers a card by itself: only a person's `answer` or a heard "allow" or "deny" does. It imports only
// the speech cutter, the fixed commands, the cards' reasons and the words for an unknown account. Every message goes out
// through `out`, never `conn.send`.
import { createSpoken } from './spoken.js';
import { matchCommand, closestName } from '../commands/fixed.js';
import { REASONS } from './requests.js';
import { UNKNOWN_ACCOUNT } from './sdk-info.js';

/** The message types this service takes. */
export const AGENT_TYPES = Object.freeze(['setup_get', 'chat', 'chat_more', 'agent_start', 'agent_set', 'agent_stop', 'agent_fresh', 'answer', 'focus', 'room_summary', 'agent_folder_open']);

/** The texts that tell the person about a message that was not taken (sent as `show_text`). */
export const NOTES = Object.freeze({
  notInRoom: Object.freeze({ title: 'Message not sent', body: 'That chat is not open in this room. Open the room again, then try again.', level: 'trouble' }),
  notSent: (reason) => ({ title: 'Message not sent', body: reason, level: 'trouble' }),
  notChanged: (reason) => ({ title: 'The change was not made', body: reason, level: 'trouble' }),
  notAnswered: (reason) => ({ title: 'The card was not answered', body: reason, level: 'trouble' }),
  handsOff: Object.freeze({ title: 'Hands off', body: 'Hands are off. No agent can change the room until you say hands on.', level: 'info' }),
  handsOn: Object.freeze({ title: 'Hands on', body: 'Hands are on. Agents can change the room again.', level: 'info' }),
  noCard: Object.freeze({ title: 'No card is waiting', body: 'No card is waiting for an answer in this room. Nothing was allowed or denied.', level: 'info' }),
});

/** What the bridge adds when a message has no chat to go to. */
export const NO_CHAT_TAIL = 'No agent chat is picked, so no agent got it. Pick an agent chat window, then say it again there.';
export const ROOM_CLOSED = 'That room is not open. Open it, then try again.';
export const NO_SESSION = 'That chat is not open in this room. Open the room again, then try again.';
/** The account of a sign-in that could not be read: one sentence, kept with the probe in sdk-info.js. */
export { UNKNOWN_ACCOUNT };

/**
 * The words for a message that has no chat to go to: what was heard, and what to do.
 * @param {string} text what was typed or heard
 * @returns {string}
 */
export function noChatLine(text) {
  const t = String(text).trim().slice(0, 500).replace(/[.!?]$/, '');
  return `I heard: ${t}. ${NO_CHAT_TAIL}`;
}

const SET_FIELDS = ['name', 'model', 'permission', 'color', 'voice'];

/**
 * The agents service of one world.
 * @param {{ out: object, agents: object, sessions: object, requests: object, permissions: object, folderRule: object,
 *   info: { account(): Promise<object>, models(): Promise<object[]> },
 *   agentOfPlacement?: (roomId: string, placementId: string) => string | null | Promise<string | null>,
 *   roomList?: () => Promise<Array<{ id: string, name: string }>>,
 *   person?: { handle(conn, message): Promise<void> } the person's own messages (hands, undo, grant) the voice commands act through,
 *   speak?: (conn: object, agentName: string, text: string) => void,
 *   agentText?: (chat: { type: 'chat', text: string }, conn: object, agentId: string | null) => Promise<string> }} parts
 *   agentText gives the words an agent is handed for a chat message (the items service adds the window looked at and the selection)
 * @returns {object} the hub service, with `heard`, `talking`, `silenced`, `roomView`, `roomCounts` and `roomRemoved` besides
 */
export function createAgentsService({
  out, agents, sessions, requests, permissions, folderRule, info,
  agentOfPlacement = () => null, person = null, roomList = async () => [], speak = () => {}, agentText = async (message) => message.text,
}) {
  // sessionId -> { spoken, lastMessageId, quiet } for the turn that is being written. `quiet` holds the connections that
  // silenced the message being written: its later sentences are not spoken there, the next message is.
  const speakers = new Map();
  const roomOfSession = (sessionId) => sessions.get(sessionId)?.roomId ?? null;
  const inRoom = (conn, sessionId) => typeof sessionId === 'string' && sessions.get(sessionId)?.roomId === conn.roomId && conn.roomId !== null;
  // The chat a connection is with counts only while its session is in the room the connection has open.
  // The chat a device spoke with last (kept while the bridge runs, across reconnects): after a reconnect the first words go there.
  const lastByDevice = new Map();
  const remember = (conn, sessionId) => { conn.sessionId = sessionId; if (conn.device?.id && sessionId) lastByDevice.set(conn.device.id, sessionId); };
  const current = (conn) => {
    if (inRoom(conn, conn.sessionId)) return conn.sessionId;
    const last = lastByDevice.get(conn.device?.id);
    if (inRoom(conn, last)) { conn.sessionId = last; return last; }
    // Only one agent in the room: the words can only mean that one.
    if (conn.roomId !== null && conn.roomId !== undefined) {
      const { agents: list } = agents.view(conn.roomId);
      if (list.length === 1) {
        const only = agents.sessionOf(list[0].id, conn.roomId);
        if (only) { conn.sessionId = only.id; return only.id; }
      }
    }
    return null;
  };
  const note = (conn, n) => out.toConn(conn, { type: 'show_text', ...n });
  const withSession = (roomId, sessionId) => out.inRoom(roomId).filter((c) => c.sessionId === sessionId);

  agents.setWatched((sessionId) => {
    const roomId = roomOfSession(sessionId);
    return roomId !== null && withSession(roomId, sessionId).length > 0;
  });

  // Hands the sentences that are ready to the connections that are with that chat.
  function say(sessionId, sentences, quiet) {
    if (sentences.length === 0) return;
    const roomId = roomOfSession(sessionId);
    if (roomId === null) return;
    const name = agents.agentOf(sessionId)?.name ?? 'Agent';
    for (const text of sentences) {
      for (const conn of withSession(roomId, sessionId)) {
        out.toConn(conn, { type: 'say', sessionId, agent: name, text });
        if (!quiet.has(conn)) speak(conn, name, text);
      }
    }
  }

  agents.onEvent((event) => {
    switch (event.type) {
      case 'agent': out.toAll({ type: 'agent', agent: event.agent }); break;
      case 'session': out.toRoom(event.session.roomId, { type: 'session', session: event.session }); break;
      case 'delta': {
        const roomId = roomOfSession(event.sessionId);
        if (roomId === null) break;
        out.toRoom(roomId, { type: 'chat_delta', sessionId: event.sessionId, messageId: event.messageId, text: event.text });
        let speaker = speakers.get(event.sessionId);
        if (!speaker) { speaker = { spoken: createSpoken(), lastMessageId: null, quiet: new Set() }; speakers.set(event.sessionId, speaker); }
        if (speaker.lastMessageId !== null && speaker.lastMessageId !== event.messageId) {
          say(event.sessionId, speaker.spoken.push('\n\n'), speaker.quiet); // the tail of the message before
          speaker.quiet.clear();
        }
        speaker.lastMessageId = event.messageId;
        say(event.sessionId, speaker.spoken.push(event.text), speaker.quiet);
        break;
      }
      case 'message': {
        const roomId = roomOfSession(event.sessionId);
        if (roomId !== null) out.toRoom(roomId, { type: 'chat_message', sessionId: event.sessionId, message: event.message });
        break;
      }
      case 'turnEnd': {
        const speaker = speakers.get(event.sessionId);
        speakers.delete(event.sessionId);
        // Only a turn that ended well speaks its held-back tail; after a stop or a trouble nothing more is said.
        if (speaker && event.ok && !event.stopped) say(event.sessionId, speaker.spoken.end(), speaker.quiet);
        break;
      }
      default: break;
    }
  });

  requests.onChange((record) => {
    if (record.state === 'waiting') out.toRoom(record.roomId, { type: 'request', request: record });
    else out.toRoom(record.roomId, { type: 'request_closed', requestId: record.id, state: record.state });
  });

  async function chat(conn, text, sessionId, context) {
    const target = sessionId ?? current(conn);
    if (target === null || target === undefined) {
      const line = noChatLine(text);
      out.toConn(conn, { type: 'say', agent: 'bridge', text: line });
      speak(conn, 'bridge', line);
      return;
    }
    if (!inRoom(conn, target)) { note(conn, NOTES.notInRoom); return; }
    remember(conn, target);
    agents.seen(target);
    let forAgent;
    try {
      forAgent = await agentText({ type: 'chat', text, ...(context === undefined ? {} : { context }) }, conn, agents.agentOf(target)?.id ?? null);
    } catch {
      forAgent = text; // what the person looks at could not be read: the agent still gets the words
    }
    const sent = await agents.send({ sessionId: target, text, forAgent });
    if (!sent.ok) note(conn, NOTES.notSent(sent.reason));
  }

  async function answerCard(conn, requestId, choice, text) {
    const record = requests.get(requestId);
    if (record === null || record.roomId !== conn.roomId) { note(conn, NOTES.notAnswered(REASONS.unknown)); return; }
    const answered = await requests.answer({ requestId, choice, text, from: conn.device.kind });
    if (!answered.ok) { note(conn, NOTES.notAnswered(answered.reason)); return; }
    if (choice === 'always') {
      const agent = agents.agentOf(record.sessionId);
      if (agent) await permissions.remember({ agentId: agent.id, cwd: agent.cwd, request: record });
    }
  }

  async function fresh(conn, sessionId) {
    if (!inRoom(conn, sessionId)) return;
    const made = await agents.fresh(sessionId);
    if (made.ok && conn.sessionId === sessionId) conn.sessionId = made.session.id;
  }

  async function stop(conn, sessionId) {
    if (inRoom(conn, sessionId)) await agents.stop(sessionId);
  }

  async function focus(conn, placementId) {
    if (placementId === null) { conn.sessionId = null; return; }
    const agentId = await agentOfPlacement(conn.roomId, placementId);
    const session = agentId === null || agentId === undefined ? null : agents.sessionOf(agentId, conn.roomId);
    if (session === null) return;
    remember(conn, session.id);
    agents.seen(session.id);
  }

  const handlers = {
    async setup_get(conn, { rid }) {
      // Asked together, so that both wait for the same probe: a probe that runs out of time costs one wait, not two (Ruling 99).
      const [account, models] = await Promise.all([info.account().catch(() => UNKNOWN_ACCOUNT), info.models().catch(() => [])]);
      out.toConn(conn, { type: 'ok', rid, result: { folders: folderRule.list(), account, models } });
    },
    chat: (conn, message) => chat(conn, message.text, message.sessionId, message.context),
    async chat_more(conn, { rid, sessionId, before }) {
      if (!inRoom(conn, sessionId)) { out.toConn(conn, { type: 'refused', rid, reason: NO_SESSION }); return; }
      const { messages, more } = await sessions.page(sessionId, before);
      out.toConn(conn, { type: 'chat_history', rid, sessionId, messages, more });
    },
    async agent_start(conn, message) {
      if (message.roomId !== conn.roomId) { out.toConn(conn, { type: 'refused', rid: message.rid, reason: ROOM_CLOSED }); return; }
      const { name, cwd, model, permission, roomId, rid } = message;
      const made = await agents.start({ name, cwd, model, permission, roomId, deviceKind: conn.device.kind });
      if (!made.ok) { out.toConn(conn, { type: 'refused', rid, reason: made.reason }); return; }
      conn.sessionId = made.session.id;
      out.toConn(conn, { type: 'ok', rid, result: { agentId: made.agent.id, sessionId: made.session.id } });
    },
    async agent_set(conn, message) {
      const patch = {};
      for (const key of SET_FIELDS) if (Object.hasOwn(message, key)) patch[key] = message[key];
      const reason = await agents.set(message.agentId, patch, conn.device.kind);
      if (reason !== null) note(conn, NOTES.notChanged(reason));
    },
    async agent_folder_open(conn, { rid, agentId, path }) {
      if (agents.sessionOf(agentId, conn.roomId) === null) { out.toConn(conn, { type: 'refused', rid, reason: NO_SESSION }); return; }
      const answer = await agents.openFolder({ agentId, path, deviceKind: conn.device.kind });
      out.toConn(conn, answer.ok ? { type: 'ok', rid } : { type: 'refused', rid, reason: answer.reason });
    },
    async agent_stop(conn, message) {
      if (message.all === true) { await agents.stopAll(conn.roomId); return; }
      await stop(conn, message.sessionId ?? current(conn));
    },
    agent_fresh: (conn, message) => fresh(conn, message.sessionId),
    answer: (conn, message) => answerCard(conn, message.requestId, message.choice, message.text),
    focus: (conn, message) => focus(conn, message.placementId),
    async room_summary(conn, { rid, roomId }) {
      const answer = await agents.summarize({ roomId, sessionId: conn.sessionId });
      out.toConn(conn, answer.ok ? { type: 'ok', rid, result: { summary: answer.summary } } : { type: 'refused', rid, reason: answer.reason });
    },
  };

  // The commands that act on the chat the person is with; with none picked the person is told, as for any message.
  async function withChat(conn, text, act) {
    const id = current(conn);
    if (id === null) { await chat(conn, text, undefined); return; }
    await act(id);
  }

  async function answerOldest(conn, choice) {
    const waiting = requests.oldestWaiting(current(conn), conn.roomId);
    if (waiting === null) { note(conn, NOTES.noCard); return; }
    await answerCard(conn, waiting.id, choice, undefined);
  }

  return {
    types: AGENT_TYPES,
    connected() {},
    closed() {},
    handle(conn, message) { return handlers[message.type](conn, message); },

    /**
     * What the sound part heard on a connection: a fixed command, or a message to the chat the person is with.
     * @param {object} conn
     * @param {string} text
     * @returns {Promise<void>}
     */
    async heard(conn, text) {
      const found = matchCommand(text);
      if (found !== null) {
        const { name, args } = found;
        if (name === 'stop') return withChat(conn, text, (id) => stop(conn, id));
        if (name === 'fresh') return withChat(conn, text, (id) => fresh(conn, id));
        if (name === 'model') {
          return withChat(conn, text, async (id) => {
            const agent = inRoom(conn, id) ? agents.agentOf(id) : null;
            if (agent === null) return;
            const reason = await agents.set(agent.id, { model: args.model }, conn.device.kind);
            if (reason !== null) note(conn, NOTES.notChanged(reason));
          });
        }
        if (name === 'allow' || name === 'deny') return answerOldest(conn, name);
        if (person !== null && (name === 'hands_off' || name === 'hands_on')) {
          await person.handle(conn, { type: 'hands', off: name === 'hands_off' });
          return note(conn, name === 'hands_off' ? NOTES.handsOff : NOTES.handsOn);
        }
        if (person !== null && name === 'undo') return person.handle(conn, { type: 'undo' });
        if (name === 'shelf') { out.toConn(conn, { type: 'command', name: 'shelf_open', args: {} }); return undefined; }
        if (person !== null && name === 'grant') {
          return withChat(conn, text, async (id) => {
            const agent = inRoom(conn, id) ? agents.agentOf(id) : null;
            if (agent === null) return;
            await person.handle(conn, { type: 'grant', agentId: agent.id, right: args.right, minutes: args.minutes });
          });
        }
        if (name === 'rooms' || name === 'home') { out.toConn(conn, { type: 'command', name, args: {} }); return undefined; }
        if (name === 'room_open') {
          const rooms = await roomList();
          const i = closestName(args.name, rooms.map((r) => r.name));
          if (i >= 0) { out.toConn(conn, { type: 'command', name: 'room_open', args: { roomId: rooms[i].id } }); return undefined; }
        }
      }
      return chat(conn, text, undefined);
    },

    /** The person started to talk to a chat: it becomes the one they are with. */
    talking(conn, sessionId) {
      if (!inRoom(conn, sessionId)) return;
      conn.sessionId = sessionId;
      agents.seen(sessionId);
    },

    /** The person silenced the voice: the messages being written now are not spoken to them any further. */
    silenced(conn) {
      for (const [sessionId, speaker] of speakers) if (inRoom(conn, sessionId)) speaker.quiet.add(conn);
    },

    roomView: (roomId) => agents.view(roomId),
    roomCounts: (roomId) => agents.counts(roomId),
    roomRemoved: (roomId) => agents.roomRemoved(roomId),
  };
}
