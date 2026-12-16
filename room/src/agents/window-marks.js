// Plain rules of the chat windows' wiring: which windows a change draws again, what a window's title and its dock tile read while its
// agent waits on a card, and the order in which a message from the bridge is read. No import here, so plain Node can test this file.

/**
 * The title of an agent's chat window: its name, or "<name> needs you" while a card of that agent waits.
 * @param {string} name
 * @param {boolean} waiting
 */
export function windowTitle(name, waiting) {
  return waiting ? name + ' needs you' : name;
}

/** What the dock tile of a chat window reads while a card of its agent waits: short enough to fit a tile whole. */
export const TILE_WAITING = 'Needs you';

/**
 * The text a chat window's dock tile shows in place of its title: TILE_WAITING while a card of its agent waits, else null (the title).
 * @param {boolean} waiting
 * @returns {string | null}
 */
export function tileNote(waiting) {
  return waiting ? TILE_WAITING : null;
}

/**
 * The agents that have a card waiting for the person: a card whose answer was not sent yet.
 * @param {{sessionId: string, sent?: boolean}[]} cards what `cards.list()` gives
 * @param {(sessionId: string) => string | null} agentOf the roster's `agentOf`
 * @returns {Set<string>}
 */
export function waitingAgents(cards, agentOf) {
  const out = new Set();
  for (const card of cards) {
    if (card.sent) continue;
    const agentId = agentOf(card.sessionId);
    if (agentId !== null) out.add(agentId);
  }
  return out;
}

/**
 * The agents whose waiting changed between two sets of `waitingAgents`.
 * @param {Set<string>} before
 * @param {Set<string>} now
 * @returns {string[]}
 */
export function waitingChanged(before, now) {
  const out = [];
  for (const id of before) if (!now.has(id)) out.push(id);
  for (const id of now) if (!before.has(id)) out.push(id);
  return out;
}

/**
 * Whether a change of the roster draws a window again: a new room draws every window, any other change only the windows of its agent.
 * @param {'room' | 'session' | 'agent' | 'removed'} kind
 * @param {string | null} agentId the agent the change is about
 * @param {string} windowAgentId the agent of the window
 */
export function rosterMarks(kind, agentId, windowAgentId) {
  return kind === 'room' || windowAgentId === agentId;
}

/**
 * Whether a change of the cards draws a window again: the card it shows (by request id), its "sent" mark or whether another
 * waits after it changed.
 * @param {{requestId: string, sent: boolean, more: boolean} | null} drawn what the window showed when it was last drawn
 * @param {{card: {requestId: string, sent?: boolean}, more: boolean} | null} next what it would show now
 */
export function cardMarks(drawn, next) {
  if (!drawn || !next) return drawn !== next;
  return drawn.requestId !== next.card.requestId || drawn.more !== next.more || drawn.sent !== (next.card.sent === true);
}

/**
 * The inbox of the room's agent parts: the chat windows and the roster read every message first, then the cards, then the room's
 * own steps of a `room_state`, and the orb's feed last. Each reader runs in its own try, so a reader that throws (a chime, a chat
 * window) keeps the message from none of the readers after it; the first error is thrown again once the last reader ran.
 * @param {{chats: {receive(m: object): boolean}, cards: object, feed: object, roomState: (m: object) => void}} parts
 * @returns {(message: object) => void}
 */
export function createInbox({ chats, cards, feed, roomState }) {
  return (message) => {
    let failed = false;
    let first;
    const read = (fn) => {
      try {
        fn();
      } catch (error) {
        if (!failed) { failed = true; first = error; }
      }
    };
    read(() => chats.receive(message));
    read(() => {
      if (message.type === 'request') cards.request(message.request);
      else if (message.type === 'request_closed') cards.closed(message.requestId, message.state);
      else if (message.type === 'room_state') roomState(message);
    });
    read(() => {
      switch (message.type) {
        case 'room_state': feed.roomState(message); break;
        case 'session': feed.session(message); break;
        case 'agent': feed.agent(message); break;
        case 'agent_removed': feed.agentRemoved(message); break;
        default: break;
      }
    });
    if (failed) throw first;
  };
}
