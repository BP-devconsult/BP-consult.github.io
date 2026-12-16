// When a press on a chat window counts (Review Focus 1, "never a stray press"): it began and ended on the same region, and a press on a
// card's button also began on that same card, which had been up for a moment and whose answer was not sent yet. Nothing here answers
// a card or makes a timer: it only says no to a press. No import here, so this file can be unit-tested with plain Node.

/** A card's buttons count only from this long (ms) after the card was first drawn in the window. */
export const CARD_LIVE_MS = 600;

/**
 * Whether a press counts.
 * @param {{region: string, cardId: string | null} | null | undefined} down what was under the pointer at pointerdown: the region and the
 *   id of the card the window showed (null when none); null when the pointer did not go down on this window
 * @param {string | undefined} region the region under the pointer at pointerup
 * @param {{requestId: string, sent: boolean, since: number} | null} card the card the window shows at pointerup, with its "sent" mark and
 *   when it was first drawn (ms, the same clock as `now`); null when none
 * @param {number} now the time of the press, in ms
 */
export function pressCounts(down, region, card, now) {
  if (!down || typeof region !== 'string' || down.region !== region) return false;
  if (!region.startsWith('card:')) return true;
  if (!card || down.cardId !== card.requestId) return false;
  if (card.sent) return false;
  return now - card.since >= CARD_LIVE_MS;
}
