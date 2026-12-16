// What an approval or question card shows and sends, and the cards of the open room.
// Only the person answers a card: this module has no timer, no clock and no default answer, and its one
// call to the room's link is in `press`. No import here, so this file can be unit-tested with plain Node.

export const CARD_WORDS = Object.freeze({
  allow: 'Allow',
  deny: 'Deny',
  always: 'Always allow in this folder',
  own: 'Answer in your own words',
  approvalTitle: (agent) => agent + ' asks for your OK.',
  questionTitle: (agent) => agent + ' has a question.',
  approvalHint: 'Press Allow or Deny, or say "allow" or "deny". To say why you deny it, answer in your own words.',
  questionHint: 'Press a choice, or answer in your own words.',
  openHint: 'Answer in your own words.',
  risky: 'Take a careful look: this can delete things or run a command on your computer.',
  sent: 'Your answer was sent. The card closes when the agent has it.',
});

/**
 * What a card shows.
 * @param {object} request a `Request` of shared/protocol.js
 * @param {string} agentName
 * @param {boolean} [sent] the person has pressed and the bridge has not closed the card yet
 * @returns {{requestId: string, sessionId: string, title: string, summary: string, detail: string, risky: boolean,
 *   hint: string, buttons: {press: 'allow' | 'deny' | 'always' | number, text: string, highlighted: boolean}[],
 *   own: boolean, sent: boolean, note: string}}
 */
export function cardOf(request, agentName, sent = false) {
  const question = request.kind === 'question';
  const button = (press, text, highlighted = false) => ({ press, text, highlighted });
  let buttons;
  if (question) {
    buttons = request.choices.map((text, i) => button(i, text));
  } else {
    buttons = [
      button('allow', CARD_WORDS.allow, !request.risky),
      button('deny', CARD_WORDS.deny, request.risky),
    ];
    if (request.kind === 'approval') buttons.push(button('always', CARD_WORDS.always));
  }
  let note = '';
  if (sent) note = CARD_WORDS.sent;
  else if (request.risky) note = CARD_WORDS.risky;
  let hint = CARD_WORDS.approvalHint;
  if (question) hint = request.choices.length ? CARD_WORDS.questionHint : CARD_WORDS.openHint;
  return {
    requestId: request.id,
    sessionId: request.sessionId,
    title: question ? CARD_WORDS.questionTitle(agentName) : CARD_WORDS.approvalTitle(agentName),
    summary: request.summary,
    detail: request.detail,
    risky: request.risky,
    hint,
    buttons,
    own: true,
    sent,
    note,
  };
}

/**
 * The `answer` message a press sends, or null when that press does not belong on this card.
 * @param {object} request a `Request`
 * @param {'allow' | 'deny' | 'always' | number | 'own'} press
 * @param {string} [text]
 */
export function answerOf(request, press, text) {
  if (request.state !== 'waiting') return null;
  const requestId = request.id;
  const words = typeof text === 'string' ? text.trim() : '';
  if (request.kind === 'question') {
    if (press === 'own') return words ? { type: 'answer', requestId, choice: -1, text: words } : null;
    if (Number.isInteger(press) && press >= 0 && press < request.choices.length) return { type: 'answer', requestId, choice: press };
    return null;
  }
  if (press === 'allow') return { type: 'answer', requestId, choice: 'allow' };
  if (press === 'deny') return words ? { type: 'answer', requestId, choice: 'deny', text: words } : { type: 'answer', requestId, choice: 'deny' };
  if (press === 'always') return request.kind === 'approval' ? { type: 'answer', requestId, choice: 'always' } : null;
  if (press === 'own') return words ? { type: 'answer', requestId, choice: 'deny', text: words } : null;
  return null;
}

/**
 * The cards of the room that is open.
 * @param {{send: (message: object) => boolean, agentName: (sessionId: string) => string}} link
 */
export function createCards({ send, agentName }) {
  const held = new Map(); // request id -> { request, sent, order }
  const listeners = new Set();
  let order = 0;
  const key = () => JSON.stringify(list());
  const list = () => [...held.values()]
    .sort((a, b) => (a.request.t < b.request.t ? -1 : a.request.t > b.request.t ? 1 : a.order - b.order))
    .map((c) => cardOf(c.request, agentName(c.request.sessionId), c.sent));
  const told = () => { for (const fn of [...listeners]) fn(); };
  // Runs a change and tells it when what `list()` gives is not the same any more.
  const changing = (fn) => {
    const before = key();
    fn();
    const changed = key() !== before;
    if (changed) told();
    return changed;
  };

  return {
    /** A `request` from the bridge: a waiting one is put in (its sent mark stays), one in another state takes its card away. */
    request(request) {
      return changing(() => {
        if (request.state !== 'waiting') { held.delete(request.id); return; }
        const old = held.get(request.id);
        held.set(request.id, { request, sent: old ? old.sent : false, order: old ? old.order : order++ });
      });
    },

    /** `request_closed`: the only message that takes a card away besides `request`, `reload` and `clear`. */
    closed(requestId) {
      return changing(() => { held.delete(requestId); });
    },

    /** The requests of a `room_state`: the waiting ones become the cards, and every sent mark is cleared. Sends nothing. */
    reload(requests) {
      changing(() => {
        held.clear();
        for (const request of requests) {
          if (request.state === 'waiting') held.set(request.id, { request, sent: false, order: order++ });
        }
      });
    },

    /** The person pressed. Returns whether an answer was sent. */
    press(requestId, press, text) {
      const card = held.get(requestId);
      if (!card) return false;
      const answer = answerOf(card.request, press, text);
      if (!answer || !send(answer)) return false;
      changing(() => { card.sent = true; });
      return true;
    },

    list,

    /** The oldest waiting card of the session, else of the room, else null. */
    oldest(sessionId) {
      const cards = list();
      const own = cards.find((c) => c.sessionId === sessionId);
      return (own ?? cards[0])?.requestId ?? null;
    },

    clear() { held.clear(); },

    /** Calls `fn` after each change of what `list()` gives. Returns a function that stops it. */
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
