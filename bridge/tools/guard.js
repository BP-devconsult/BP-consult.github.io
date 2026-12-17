// The guard of the room tools (A2-13, A2-16): the rules that the person's windows are theirs, kept on the PC and never left to the
// agent's manners. Every tool that acts in the room asks `guard(tool, target, agentId)` first and gets { ok } or { ok: false, reason }.
//   - While hands off is on, every tool is refused with one plain sentence (tools/hands.js).
//   - An agent may minimize and restore any window. Closing a window that "you" opened needs an unexpired grant of
//     close_windows for that agent. A window another agent opened may be closed.
//   - Changing the space needs the grant change_space, or the person's yes on an ask_first card.
//   - Opening more than five windows in one turn raises an ask_first card (or needs the grant open_many). A turn is a counter
//     that `endTurn(agentId)` sets back to zero. The card is never answered here: time passing, a stop or a failure to raise
//     the card are all a no, and only the person's allow lets the tool go on.
// It imports the grants and the contract's reading of an answer. It imports nothing from room/.
import { createGrants } from './grants.js';
import { HANDS_OFF } from './hands.js';
import { answerMeaning } from '../agents/runtime.js';

/** How many windows one turn may open before the person is asked. */
export const OPEN_LIMIT = 5;

/** What the guard says, in words the agent can pass on. */
export const SAY = Object.freeze({
  closeYours: 'That window was opened by the person, so closing it needs a grant from the person. You can minimize it instead. The person can give you a grant by saying, for example, "you can close windows for the next hour".',
  unknownWindow: 'The room does not know that window or who opened it, so nothing was closed. Use a window id from room_list.',
  said_no: 'The person said no, so nothing was changed.',
  noCard: 'The room could not ask the person, so nothing was changed. Say what you wanted and let the person decide.',
  withdrawn: 'The question to the person was withdrawn before it was answered, so nothing was changed.',
});

const CARDS = Object.freeze({
  space_set: { summary: 'An agent wants to change the space around you.', detail: 'Say allow to let it, or deny to keep the space as it is.' },
  place: { summary: 'An agent wants to open more than five windows in one go.', detail: 'Say allow to let it open them, or deny to keep the room as it is.' },
});

/**
 * @param {{ prefs: { get(): { grants: object[] } }, requests: { open: Function }, now?: () => number,
 *   windowsOf: (roomId: string) => Promise<object[]> | object[], roomId: string, sessionOf: (agentId: string) => string | null,
 *   signalOf?: (agentId: string) => AbortSignal | undefined, grants?: object }} parts
 *   requests is the cards module (agents/requests.js); roomId is the room of the agent; sessionOf names the chat a card belongs to
 * @returns {Function & { endTurn(agentId: string): void, grants: object }}
 */
export function createGuard({ prefs, requests, now = Date.now, windowsOf, roomId, sessionOf, signalOf = () => undefined, grants = createGrants({ prefs, now }) }) {
  const opened = new Map(); // agentId -> windows opened in this turn
  const approved = new Set(); // agentId whose turn got a yes for more windows

  /** Puts a card to the person and waits for the answer. Anything but an allow is a no. */
  async function ask(tool, agentId) {
    const sessionId = sessionOf(agentId);
    if (typeof sessionId !== 'string') return { ok: false, reason: SAY.noCard };
    const signal = signalOf(agentId);
    let answer;
    try {
      const card = CARDS[tool];
      const { answer: pending } = await requests.open({ roomId, sessionId, signal,
        request: { kind: 'ask_first', tool, summary: card.summary, detail: card.detail, risky: false, choices: [] } });
      answer = await (signal ? Promise.race([pending, new Promise((resolve) => {
        if (signal.aborted) resolve(null);
        signal.addEventListener('abort', () => resolve(null), { once: true });
      })]) : pending);
    } catch {
      return { ok: false, reason: SAY.noCard };
    }
    if (answer === null) return { ok: false, reason: SAY.withdrawn };
    const meaning = answerMeaning({ kind: 'ask_first', choices: [] }, answer);
    if (meaning === null || !meaning.allow) return { ok: false, reason: meaning?.text ? `The person said no and wrote: ${meaning.text}` : SAY.said_no };
    // Hands off may have been turned on while the card waited: an allow given before it never passes after it.
    if (prefs.get().handsOff === true) return { ok: false, reason: HANDS_OFF };
    return { ok: true };
  }

  async function guard(tool, target, agentId) {
    if (prefs.get().handsOff === true) return { ok: false, reason: HANDS_OFF };
    if (tool === 'close') {
      // Fail closed: a window that is not found, an owner that is neither the person nor an agent, or a list that cannot be read is a no.
      let found;
      try {
        found = (await windowsOf(roomId)).find((w) => w.id === target);
      } catch {
        return { ok: false, reason: SAY.unknownWindow };
      }
      const type = found?.owner?.type;
      if (type !== 'you' && type !== 'agent') return { ok: false, reason: SAY.unknownWindow };
      if (type === 'you' && !grants.isAllowed(agentId, 'close_windows')) return { ok: false, reason: SAY.closeYours };
      return { ok: true };
    }
    if (tool === 'space_set') {
      return grants.isAllowed(agentId, 'change_space') ? { ok: true } : ask('space_set', agentId);
    }
    if (tool === 'place') {
      const count = opened.get(agentId) ?? 0;
      if (count >= OPEN_LIMIT && !approved.has(agentId) && !grants.isAllowed(agentId, 'open_many')) {
        const answer = await ask('place', agentId);
        if (!answer.ok) return answer;
        approved.add(agentId);
      }
      opened.set(agentId, count + 1);
      return { ok: true };
    }
    return { ok: true };
  }
  // The turn ends here: the yes of a card lasts for one turn only. Task 25: every end of an agent turn (done, stopped, failed) must call
  // guard.endTurn(agentId), or the person's yes for more windows would carry into the next turn.
  guard.endTurn = (agentId) => { opened.delete(agentId); approved.delete(agentId); };
  guard.grants = grants;
  return guard;
}
