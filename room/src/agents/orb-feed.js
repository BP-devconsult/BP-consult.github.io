// What the orb shows of the agents: the state of the current session, the label of its agent's permission level, and one
// chime for every session of the open room that comes to need you, finish or get into trouble. It only listens: it never
// sends anything. It reads the bridge's messages as plain objects and imports nothing but the state watch.
import { createStateWatch } from './state-look.js';

/**
 * @param {{show: (sessionId: string | null, state: string, permission: string) => void, chime: (name: string) => unknown}} options
 * @returns {{roomState(m: object): void, session(m: object): void, agent(m: object): void, agentRemoved(m: object): void, pick(agentId: string | null): void, current(): string | null}}
 */
export function createOrbFeed({ show, chime }) {
  const sessions = new Map(); // id -> session of the open room; a replaced one moves to the end
  const agents = new Map();   // id -> agent
  const watch = createStateWatch();
  let room = null;
  let picked = null;
  let shown = null;           // the three values of the last `show`

  const currentSession = () => {
    let best = null;
    if (picked === null) return null;
    for (const s of sessions.values()) {
      if (s.agentId === picked && (best === null || s.createdAt >= best.createdAt)) best = s;
    }
    return best;
  };

  const update = () => {
    const s = currentSession();
    const next = s
      ? [s.id, s.state, agents.get(s.agentId)?.permission ?? 'ask']
      : [null, 'idle', 'ask'];
    if (shown && shown[0] === next[0] && shown[1] === next[1] && shown[2] === next[2]) return;
    shown = next;
    show(next[0], next[1], next[2]);
  };

  const keep = (s) => { sessions.delete(s.id); sessions.set(s.id, s); };

  return {
    roomState(message) {
      room = message.room.id;
      sessions.clear();
      agents.clear();
      watch.clear();
      for (const a of message.agents) agents.set(a.id, a);
      for (const s of message.sessions) {
        if (s.roomId !== room) continue;
        keep(s);
        watch.see(s.id, s.state);
      }
      if (picked !== null && !agents.has(picked)) picked = null;
      update();
    },
    session(message) {
      const s = message.session;
      if (room === null || s.roomId !== room) return;
      keep(s);
      const seen = watch.see(s.id, s.state);
      if (seen.chime !== null) chime(seen.chime);
      update();
    },
    agent(message) {
      agents.set(message.agent.id, message.agent);
      update();
    },
    agentRemoved(message) {
      agents.delete(message.agentId);
      for (const [id, s] of sessions) {
        if (s.agentId !== message.agentId) continue;
        sessions.delete(id);
        watch.forget(id);
      }
      if (picked === message.agentId) picked = null;
      update();
    },
    pick(agentId) {
      picked = agentId;
      update();
    },
    current() {
      return currentSession()?.id ?? null;
    },
  };
}
