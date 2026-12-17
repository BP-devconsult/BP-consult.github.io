// What the room controls of Settings say and send (A2-14, A2-15, A2-16, A2-20): the hands switch, undo, the time-limited rights, the default
// spots of item windows and the shelf button. Plain functions: no scene, no socket; the Settings window draws what they return.

/** How many grants the window has rows for. */
export const GRANT_ROWS = 2;

/** The rights a person can give from Settings, in the order the right button cycles, with their words. */
export const GRANT_RIGHTS = Object.freeze([
  Object.freeze({ id: 'close_windows', words: 'close windows' }),
  Object.freeze({ id: 'open_many', words: 'open more windows' }),
  Object.freeze({ id: 'change_space', words: 'change the space' }),
]);
const RIGHT_WORDS = Object.freeze({ close_windows: 'close windows', open_many: 'open more windows', change_space: 'change the space', page_input: 'type into pages', start_helpers: 'start helpers' });

export const SETTINGS_WORDS = Object.freeze({
  title: 'Room controls',
  button: 'Room',
  handsOn: 'Hands are on: agents can change the room. Press to take their hands off it.',
  handsOff: 'Hands are off: no agent can change the room. Press to let them again.',
  undo: 'Undo last change',
  shelf: 'Open the shelf',
  grantsTitle: 'Agents may, for a while',
  noGrants: 'No agent has a time-limited right now. Give one below, or say "you can close windows for the next hour".',
  moreGrants: (n) => (n === 1 ? 'There is 1 more. End one to see it.' : 'There are ' + n + ' more. End one to see the next.'),
  endNow: 'End now',
  noAgent: 'Pick an agent chat window first, then press to give it a right.',
  spotsTitle: 'Where new windows open',
  noWindow: 'Point at an item window, then press Save to keep its spot.',
  noDefaults: 'No default spots are saved yet.',
  someAgent: 'An agent',
});

const isPlain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isSpot = (spot) => isPlain(spot) && Array.isArray(spot.pos) && Array.isArray(spot.rot) && Array.isArray(spot.size);

/** "3:40 PM" for a time, or '' when it is not one. */
export function timeText(iso) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const h = at.getHours();
  const m = String(at.getMinutes()).padStart(2, '0');
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
}

/** The hands switch: its text, whether it is on (hands off), and the note that says what it does. */
export function handsView(prefs) {
  const on = isPlain(prefs) && prefs.handsOff === true;
  return { text: on ? 'Hands off: yes' : 'Hands off: no', on, note: on ? SETTINGS_WORDS.handsOff : SETTINGS_WORDS.handsOn };
}

/** The message a press of the hands switch sends: the opposite of what the bridge holds. */
export const handsMessage = (prefs) => ({ type: 'hands', off: !(isPlain(prefs) && prefs.handsOff === true) });

export const undoView = () => ({ text: SETTINGS_WORDS.undo });
export const shelfView = () => ({ text: SETTINGS_WORDS.shelf });

/**
 * The grant rows (the first GRANT_ROWS) and a note: none at all, how many more, or ''.
 * @param {{ id: string, agentId: string, right: string, until: string }[]} grants
 * @param {(agentId: string) => string | null} agentName
 */
export function grantRows(grants, agentName) {
  const list = Array.isArray(grants) ? grants : [];
  const rows = list.slice(0, GRANT_ROWS).map((grant) => {
    const end = timeText(grant.until);
    return { id: grant.id, text: `${agentName(grant.agentId) ?? SETTINGS_WORDS.someAgent} can ${RIGHT_WORDS[grant.right] ?? grant.right}.${end ? ` Ends at ${end}.` : ''}` };
  });
  const left = list.length - rows.length;
  return { rows, note: list.length === 0 ? SETTINGS_WORDS.noGrants : left > 0 ? SETTINGS_WORDS.moreGrants(left) : '' };
}

/** The right after `current` in the cycle; the first for anything else. */
export function nextRight(current) {
  const at = GRANT_RIGHTS.findIndex((right) => right.id === current);
  return GRANT_RIGHTS[(at + 1) % GRANT_RIGHTS.length].id;
}

/** The give buttons for `agent` ({ id, name } or null) and the chosen right. */
export function grantView(agent, right) {
  const words = (GRANT_RIGHTS.find((r) => r.id === right) ?? GRANT_RIGHTS[0]).words;
  const who = agent ? String(agent.name).slice(0, 12).trim() + ' ' : '';
  return { right: 'Right: ' + words, fifteen: `Give ${who}15 minutes`, hour: `Give ${who}1 hour`, canGive: !!agent, note: agent ? '' : SETTINGS_WORDS.noAgent };
}

export const grantMessage = (agentId, right, minutes) => ({ type: 'grant', agentId, right, minutes });
export const grantEndMessage = (grantId) => ({ type: 'grant_end', grantId });

/** The "Use my default spot" toggle: on when new windows go to their saved spot without asking. */
export function askWhereView(prefs) {
  const on = isPlain(prefs) && isPlain(prefs.settings) && prefs.settings.askWhere === false;
  return { text: on ? 'Use my default spot: yes' : 'Use my default spot: no', on };
}

/** What a press of the toggle sends, for the new state of "use my default spot". */
export const askWhereMessage = (useDefault) => ({ type: 'prefs', preferences: { settings: { askWhere: useDefault !== true } } });

/** The save button for the focused item window ({ kind, pos, rot, size } or null). */
export function spotView(focused) {
  if (!focused || typeof focused.kind !== 'string') return { text: "Save this window's spot as default", canSave: false, note: SETTINGS_WORDS.noWindow };
  return { text: `Save this window's spot as default for ${focused.kind}`, canSave: true, note: '' };
}

/** The prefs message that keeps the focused window's spot as the default for its kind, or null without a window. */
export function saveSpotMessage(focused) {
  if (!focused || typeof focused.kind !== 'string' || !isSpot(focused)) return null;
  return { type: 'prefs', preferences: { defaultSpots: { [focused.kind]: { pos: [...focused.pos], rot: [...focused.rot], size: [...focused.size] } } } };
}

/** One line that names the kinds that have a saved spot. */
export function defaultsLine(prefs) {
  const spots = isPlain(prefs) && isPlain(prefs.defaultSpots) ? prefs.defaultSpots : {};
  const kinds = Object.keys(spots).filter((kind) => isSpot(spots[kind]));
  return kinds.length ? 'Default spots saved for: ' + kinds.join(', ') + '.' : SETTINGS_WORDS.noDefaults;
}
