// The words and shapes of the room controls in Settings (A2-14, A2-15, A2-16, A2-20): hands off, undo, grants, default spots, the shelf.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SETTINGS_WORDS, GRANT_ROWS, GRANT_RIGHTS, timeText, handsView, undoView, grantRows, nextRight, grantView, askWhereView, spotView, defaultsLine,
  handsMessage, grantMessage, grantEndMessage, askWhereMessage, saveSpotMessage, shelfView,
} from '../src/viewer/settings-view.js';

const AT = (h, m) => new Date(2026, 11, 17, h, m, 0).toISOString();
const name = (id) => ({ ag_a: 'Scout', ag_b: 'Ada' })[id] ?? null;
const spot = { pos: [0, 1.4, -1], rot: [0, 0, 0, 1], size: [0.8, 0.6] };

test('a time is written as a person says it', () => {
  assert.equal(timeText(AT(15, 40)), '3:40 PM');
  assert.equal(timeText(AT(0, 5)), '12:05 AM');
  assert.equal(timeText(AT(12, 0)), '12:00 PM');
  assert.equal(timeText('nonsense'), '');
});

test('the hands switch says what it is and what pressing does', () => {
  assert.deepEqual(handsView({ handsOff: false }), { text: 'Hands off: no', on: false, note: SETTINGS_WORDS.handsOn });
  assert.deepEqual(handsView({ handsOff: true }), { text: 'Hands off: yes', on: true, note: SETTINGS_WORDS.handsOff });
  assert.equal(handsView(null).on, false);
  assert.deepEqual(handsMessage({ handsOff: false }), { type: 'hands', off: true });
  assert.deepEqual(handsMessage({ handsOff: true }), { type: 'hands', off: false });
  assert.deepEqual(handsMessage(null), { type: 'hands', off: true });
  assert.equal(undoView().text, 'Undo last change');
  for (const text of Object.values(SETTINGS_WORDS)) if (typeof text === 'string') assert.doesNotMatch(text, /\b(handsOff|undefined|null|\{)/);
});

test('the grants are rows of agent, right in plain words and the end time', () => {
  const grants = [
    { id: 'gr_1', agentId: 'ag_a', right: 'close_windows', until: AT(15, 40) },
    { id: 'gr_2', agentId: 'ag_b', right: 'open_many', until: AT(16, 5) },
    { id: 'gr_3', agentId: 'ag_zzz', right: 'change_space', until: AT(17, 0) },
    { id: 'gr_4', agentId: 'ag_a', right: 'page_input', until: AT(18, 0) },
  ];
  const view = grantRows(grants, name);
  assert.equal(view.rows.length, GRANT_ROWS);
  assert.deepEqual(view.rows[0], { id: 'gr_1', text: 'Scout can close windows. Ends at 3:40 PM.' });
  assert.equal(view.rows[1].text, 'Ada can open more windows. Ends at 4:05 PM.');
  assert.equal(view.note, SETTINGS_WORDS.moreGrants(2));
  assert.equal(grantRows([grants[2]], name).rows[0].text, 'An agent can change the space. Ends at 5:00 PM.');
  assert.match(SETTINGS_WORDS.moreGrants(2), /2 more/);
  assert.equal(grantView({ id: 'x', name: 'A very long agent name' }, 'close_windows').hour, 'Give A very long 1 hour');
  assert.deepEqual(grantRows([], name), { rows: [], note: SETTINGS_WORDS.noGrants });
  assert.equal(grantRows([{ id: 'g', agentId: 'ag_a', right: 'page_input', until: AT(9, 0) }], name).rows[0].text, 'Scout can type into pages. Ends at 9:00 AM.');
  assert.deepEqual(grantEndMessage('gr_1'), { type: 'grant_end', grantId: 'gr_1' });
});

test('giving a grant: the right cycles, the agent is named, 15 minutes or 1 hour', () => {
  assert.deepEqual(GRANT_RIGHTS.map((r) => r.id), ['close_windows', 'open_many', 'change_space']);
  assert.equal(nextRight('close_windows'), 'open_many');
  assert.equal(nextRight('change_space'), 'close_windows');
  assert.equal(nextRight('unknown'), 'close_windows');
  assert.deepEqual(grantView({ id: 'ag_a', name: 'Scout' }, 'close_windows'),
    { right: 'Right: close windows', fifteen: 'Give Scout 15 minutes', hour: 'Give Scout 1 hour', canGive: true, note: '' });
  const none = grantView(null, 'open_many');
  assert.equal(none.canGive, false);
  assert.equal(none.note, SETTINGS_WORDS.noAgent);
  assert.equal(none.fifteen, 'Give 15 minutes');
  assert.deepEqual(grantMessage('ag_a', 'close_windows', 15), { type: 'grant', agentId: 'ag_a', right: 'close_windows', minutes: 15 });
});

test('the default spot toggle and the save button', () => {
  assert.deepEqual(askWhereView({ settings: {} }), { text: 'Use my default spot: no', on: false });
  assert.deepEqual(askWhereView({ settings: { askWhere: false } }), { text: 'Use my default spot: yes', on: true });
  assert.deepEqual(askWhereView(null), { text: 'Use my default spot: no', on: false });
  assert.deepEqual(askWhereMessage(true), { type: 'prefs', preferences: { settings: { askWhere: false } } });
  assert.deepEqual(askWhereMessage(false), { type: 'prefs', preferences: { settings: { askWhere: true } } });
  const focused = { kind: 'code', ...spot };
  assert.deepEqual(spotView(focused), { text: "Save this window's spot as default for code", canSave: true, note: '' });
  assert.deepEqual(spotView(null), { text: "Save this window's spot as default", canSave: false, note: SETTINGS_WORDS.noWindow });
  assert.deepEqual(saveSpotMessage(focused), { type: 'prefs', preferences: { defaultSpots: { code: spot } } });
  assert.equal(saveSpotMessage(null), null);
  assert.equal(defaultsLine({ defaultSpots: { code: spot, image: spot, bogus: 3 } }), 'Default spots saved for: code, image.');
  assert.equal(defaultsLine({ defaultSpots: {} }), SETTINGS_WORDS.noDefaults);
  assert.equal(defaultsLine(null), SETTINGS_WORDS.noDefaults);
});

test('the shelf button', () => {
  assert.equal(shelfView().text, 'Open the shelf');
});
