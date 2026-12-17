// The rules of the shelf (A2-3, A2-4, A2-20): every item of the room, newest first, in rows of name, type icon, who made it and when
// in plain words; a window of rows that scrolls; remove and open, which are messages to the bridge; and the default spots by kind.
// It holds no window and no socket. `ask(message)` is the link's ask: a promise that never rejects and answers { ok, message } or
// { ok: false, reason }. `send(message)` is the link's send for a message that is no ask (prefs); it answers false when it was not sent. The messages go without `rid`: the link adds it. Plain ESM; it imports only the shared checks of a place.
import { isPos, isRot, isSize } from '../../../shared/ids.js';

/** How many rows the shelf shows at once. */
export const ROWS_SHOWN = 6;

/** The icon key of each kind of item. The drawing system picks the picture for a key. */
export const ICONS = Object.freeze({
  text: 'text', markdown: 'text', code: 'code', image: 'picture', table: 'table', diff: 'diff', pdf: 'pdf', page: 'page', note: 'text',
});
const FALLBACK_ICON = 'file';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** When something was made, in plain words: "just now", "5 minutes ago", "yesterday", "on Nov 3, 2026". */
export function whenText(iso, nowMs) {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return 'a while ago';
  const d = nowMs - then;
  if (d < MINUTE) return 'just now';
  if (d < HOUR) return `${plural(Math.floor(d / MINUTE), 'minute')} ago`;
  if (d < DAY) return `${plural(Math.floor(d / HOUR), 'hour')} ago`;
  if (d < 2 * DAY) return 'yesterday';
  if (d < 7 * DAY) return `${Math.floor(d / DAY)} days ago`;
  const at = new Date(then);
  return `on ${MONTHS[at.getUTCMonth()]} ${at.getUTCDate()}, ${at.getUTCFullYear()}`;
}

const madeAt = (item) => {
  const first = item.versions?.[0]?.at ?? item.versions?.find((v) => v.n === item.current)?.at;
  const t = Date.parse(first);
  return Number.isNaN(t) ? 0 : t;
};
const newest = (a, b) => madeAt(b) - madeAt(a) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
const spotCopy = (spot) => ({ pos: [...spot.pos], rot: [...spot.rot], size: [...spot.size] });
const isSpot = (spot) => spot !== null && typeof spot === 'object' && isPos(spot.pos) && isRot(spot.rot) && isSize(spot.size);
const refusalOf = (answer) => (!answer.ok ? String(answer.reason) : answer.message?.type === 'refused' ? String(answer.message.reason) : null);

/**
 * @param {{ ask: (message: object) => Promise<{ ok: boolean, message?: object, reason?: string }>, send: (message: object) => boolean, now: () => number,
 *   agentName?: (agentId: string) => string | null, rowsShown?: number }} parts
 * @returns {object} the shelf: setItems, itemChanged, itemRemoved, rows, position, scrollBy, scrollTo, remove, open, setPreferences,
 *   defaultSpotFor, setDefaultSpot, askWhere, setAskWhere, whereFor, problem, onChange
 */
export function createShelf({ ask, send, now, agentName = () => null, rowsShown = ROWS_SHOWN }) {
  const shown = Math.max(1, Math.floor(rowsShown));
  let items = [];
  let first = 0;
  let prefs = { settings: {}, defaultSpots: {} };
  let said = '';
  const listeners = new Set();
  const changed = () => { for (const fn of [...listeners]) fn(); };
  const clamp = () => { first = Math.max(0, Math.min(first, items.length - shown)); };
  const refuse = (reason) => { said = reason; changed(); return { ok: false, reason }; };

  const rowOf = (item) => ({
    id: item.id, name: item.title, icon: ICONS[item.kind] ?? FALLBACK_ICON, kind: item.kind,
    madeBy: item.madeBy?.type === 'you' ? 'You' : (item.madeBy?.type === 'agent' && agentName(item.madeBy.id)) || 'An agent',
    when: whenText(new Date(madeAt(item)).toISOString(), now()),
  });
  const spotOf = (kind) => {
    const spots = prefs.defaultSpots;
    return typeof kind === 'string' && Object.hasOwn(spots, kind) && isSpot(spots[kind]) ? spotCopy(spots[kind]) : null;
  };
  const askWhere = () => prefs.settings.askWhere !== false;

  /** Sends a prefs message (no ask: the bridge answers with its `prefs`, and only that changes what the shelf knows). */
  function savePrefs(patch) {
    if (send({ type: 'prefs', preferences: patch }) !== true) return refuse('The bridge is not connected, so nothing was saved. Pair on the page outside VR, then try again.');
    said = '';
    changed();
    return { ok: true };
  }

  return {
    /** Replaces the whole shelf (the items of `joined` or of a new room). */
    setItems(list) { items = [...list].sort(newest); clamp(); changed(); },
    /** An item arrived or changed (the bridge's `item` message). */
    itemChanged(item) {
      const at = items.findIndex((i) => i.id === item.id);
      if (at >= 0) items[at] = item; else items.push(item);
      items.sort(newest);
      clamp();
      changed();
    },
    /** An item is gone (the bridge's `item_removed` message). */
    itemRemoved(itemId) { items = items.filter((i) => i.id !== itemId); clamp(); changed(); },
    /** The rows in view, newest first. */
    rows() { return items.slice(first, first + shown).map(rowOf); },
    position: () => ({ first, shown: Math.min(shown, items.length), total: items.length, canUp: first > 0, canDown: first + shown < items.length }),
    scrollBy(rows) { first += Math.trunc(rows); clamp(); changed(); },
    scrollTo(row) { first = Math.trunc(row); clamp(); changed(); },
    problem: () => said,

    /** Sends an item to the trash. The row goes when the bridge says yes. */
    async remove(itemId) {
      const answer = await ask({ type: 'item_remove', itemId });
      const reason = refusalOf(answer);
      if (reason !== null) return refuse(reason);
      said = '';
      items = items.filter((i) => i.id !== itemId);
      clamp();
      changed();
      return { ok: true };
    },

    /** Opens an item as a window: at `at` ({ pos, rot, size? }) when given, else where the bridge's rules say (default spot, or it asks). */
    async open(itemId, at) {
      if (at !== undefined && !(at !== null && typeof at === 'object' && isPos(at.pos) && isRot(at.rot) && (at.size === undefined || isSize(at.size)))) {
        return refuse('That is not a place in the room. Pick a spot in front of you.');
      }
      const answer = await ask({ type: 'item_open', itemId, ...(at ? { at } : {}) });
      const reason = refusalOf(answer);
      if (reason !== null) return refuse(reason);
      said = '';
      changed();
      return { ok: true, status: answer.message?.result?.asked === true ? 'asked' : 'opened' };
    },

    /** The preferences the bridge sent (null: none). */
    setPreferences(next) {
      const spots = next?.defaultSpots !== null && typeof next?.defaultSpots === 'object' ? next.defaultSpots : {};
      const settings = next?.settings !== null && typeof next?.settings === 'object' ? next.settings : {};
      prefs = { settings: { ...settings }, defaultSpots: { ...spots } };
      changed();
    },
    defaultSpotFor: spotOf,
    setDefaultSpot(kind, pos, rot, size) {
      if (!Object.hasOwn(ICONS, kind) && kind !== 'file') return refuse('Pick a kind of item for that spot.');
      if (!isSpot({ pos, rot, size })) return refuse('That is not a place in the room. Pick a spot in front of you.');
      return savePrefs({ defaultSpots: { [kind]: spotCopy({ pos, rot, size }) } });
    },
    askWhere,
    setAskWhere(on) {
      return savePrefs({ settings: { askWhere: on !== false } });
    },
    /** Where a new window of this kind goes: its default spot, else in front of the person, else (the "where?" card) the person is asked. */
    whereFor(kind) {
      const spot = spotOf(kind);
      if (spot) return { mode: 'default', spot };
      return { mode: askWhere() ? 'ask' : 'ahead' };
    },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
