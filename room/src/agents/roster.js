// Who is in the open room: its agents and their sessions, as the bridge tells them. No import here, so plain Node can
// test this file.

/**
 * @returns {{
 *   roomState(message: object): void,
 *   session(message: object): boolean,
 *   agent(message: object): void,
 *   agentRemoved(message: object): void,
 *   roomId: string | null,
 *   agentRecord(agentId: string): object | null,
 *   sessionsOf(agentId: string): string[],
 *   newestOf(agentId: string): string | null,
 *   agentOf(sessionId: string): string | null,
 *   sessionRecord(sessionId: string): object | null,
 *   onChange(fn: (kind: 'room' | 'session' | 'agent' | 'removed', agentId: string | null) => void): () => void,
 * }}
 */
export function createRoster() {
  const sessions = new Map(); // id -> { record, seq }
  const agents = new Map();   // id -> record
  const listeners = new Set();
  let roomId = null;
  let arrivals = 0;
  const told = (kind, agentId) => { for (const fn of [...listeners]) fn(kind, agentId); };
  const keep = (record) => {
    const old = sessions.get(record.id);
    sessions.set(record.id, { record, seq: old ? old.seq : ++arrivals });
  };

  const roster = {
    /** The open room becomes the one of the message; what was held is dropped. */
    roomState(message) {
      roomId = message.room.id;
      sessions.clear();
      agents.clear();
      for (const a of message.agents) agents.set(a.id, a);
      for (const s of message.sessions) if (s.roomId === roomId) keep(s);
      told('room', null);
    },

    /** Keeps a session of the open room; false for any other. */
    session(message) {
      const s = message.session;
      if (roomId === null || s.roomId !== roomId) return false;
      keep(s);
      told('session', s.agentId);
      return true;
    },

    agent(message) {
      agents.set(message.agent.id, message.agent);
      told('agent', message.agent.id);
    },

    agentRemoved(message) {
      agents.delete(message.agentId);
      for (const [id, { record }] of sessions) if (record.agentId === message.agentId) sessions.delete(id);
      told('removed', message.agentId);
    },

    get roomId() { return roomId; },
    agentRecord(agentId) { return agents.get(agentId) ?? null; },

    /** The ids of an agent's sessions, oldest first. */
    sessionsOf(agentId) {
      return [...sessions.values()]
        .filter(({ record }) => record.agentId === agentId)
        .sort((a, b) => (a.record.createdAt < b.record.createdAt ? -1 : a.record.createdAt > b.record.createdAt ? 1 : a.seq - b.seq))
        .map(({ record }) => record.id);
    },

    newestOf(agentId) {
      const ids = roster.sessionsOf(agentId);
      return ids.length ? ids[ids.length - 1] : null;
    },

    /** The kept record of a session, or null for an id the roster does not hold. */
    sessionRecord(sessionId) { return sessions.get(sessionId)?.record ?? null; },

    agentOf(sessionId) { return sessions.get(sessionId)?.record.agentId ?? null; },

    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return roster;
}
