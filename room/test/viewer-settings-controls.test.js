// The room controls page of Settings (viewer/settings-controls.js), tested with stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSettingsControls } from '../src/viewer/settings-controls.js';

const SPOT = { pos: [0, 1.4, -1], rot: [0, 0, 0, 1], size: [0.8, 0.6] };

function setup(over = {}) {
  const calls = { shown: [], send: [], notice: [], shelf: 0 };
  const state = { sendResult: true, focused: { kind: 'code', ...SPOT }, agent: { id: 'ag_a', name: 'Scout' } };
  const controls = createSettingsControls({
    settings: { showControls: (view) => calls.shown.push(view) },
    send: (m) => { calls.send.push(m); return state.sendResult; },
    notice: (title, body) => calls.notice.push([title, body]),
    agentName: (id) => (id === 'ag_a' ? 'Scout' : null),
    focusedItem: () => state.focused,
    grantAgent: () => state.agent,
    openShelf: () => { calls.shelf += 1; return 'pl_1'; },
    ...over,
  });
  return { controls, calls, state };
}

test('opening the page draws it, also before the bridge sent any preferences', () => {
  const s = setup();
  s.controls.actions.controls();
  const view = s.calls.shown.at(-1);
  assert.equal(view.hands.on, false);
  assert.equal(view.undo.text, 'Undo last change');
  assert.deepEqual(view.grants.rows, []);
  assert.equal(view.give.canGive, true);
  assert.equal(view.spot.canSave, true);
  assert.equal(view.shelf.text, 'Open the shelf');
});

test('the hands switch, undo and the shelf send what they say', () => {
  const s = setup();
  s.controls.prefs({ handsOff: false, grants: [], settings: {}, defaultSpots: {} });
  s.controls.actions.hands();
  s.controls.prefs({ handsOff: true, grants: [], settings: {}, defaultSpots: {} });
  s.controls.actions.hands();
  s.controls.actions.undo();
  s.controls.actions.openShelf();
  assert.deepEqual(s.calls.send, [{ type: 'hands', off: true }, { type: 'hands', off: false }, { type: 'undo' }]);
  assert.equal(s.calls.shelf, 1);
  assert.equal(s.calls.shown.at(-1).hands.on, true);
});

test('grants are listed from the preferences, given for 15 minutes or 1 hour, and ended', () => {
  const s = setup();
  s.controls.prefs({ handsOff: false, settings: {}, defaultSpots: {}, grants: [{ id: 'gr_1', agentId: 'ag_a', right: 'close_windows', until: new Date(2026, 11, 17, 15, 40).toISOString() }] });
  assert.equal(s.calls.shown.at(-1).grants.rows[0].text, 'Scout can close windows. Ends at 3:40 PM.');
  s.controls.actions.giveGrant(15);
  s.controls.actions.nextRight();
  assert.equal(s.calls.shown.at(-1).give.right, 'Right: open more windows');
  s.controls.actions.giveGrant(60);
  s.controls.actions.endGrant('gr_1');
  s.controls.actions.endGrant('');
  assert.deepEqual(s.calls.send, [
    { type: 'grant', agentId: 'ag_a', right: 'close_windows', minutes: 15 },
    { type: 'grant', agentId: 'ag_a', right: 'open_many', minutes: 60 },
    { type: 'grant_end', grantId: 'gr_1' },
  ]);
});

test('no agent picked: nothing is given, and the person is told', () => {
  const s = setup();
  s.state.agent = null;
  s.controls.actions.giveGrant(15);
  assert.equal(s.calls.send.length, 0);
  assert.equal(s.calls.notice.length, 1);
  assert.match(s.calls.notice[0][1], /agent chat window/);
});

test('default spots: the toggle and the save button send prefs; no window, nothing is sent', () => {
  const s = setup();
  s.controls.prefs({ handsOff: false, settings: {}, defaultSpots: {}, grants: [] });
  s.controls.actions.toggleWhere();
  s.controls.prefs({ handsOff: false, settings: { askWhere: false }, defaultSpots: {}, grants: [] });
  s.controls.actions.toggleWhere();
  s.controls.actions.saveSpot();
  assert.deepEqual(s.calls.send, [
    { type: 'prefs', preferences: { settings: { askWhere: false } } },
    { type: 'prefs', preferences: { settings: { askWhere: true } } },
    { type: 'prefs', preferences: { defaultSpots: { code: SPOT } } },
  ]);
  s.state.focused = null;
  s.controls.actions.saveSpot();
  assert.equal(s.calls.send.length, 3);
  assert.match(s.calls.notice.at(-1)[1], /item window/);
});

test('a message that was not sent says the bridge is not connected', () => {
  const s = setup();
  s.state.sendResult = false;
  s.controls.actions.hands();
  s.controls.actions.undo();
  assert.equal(s.calls.notice.length, 2);
  assert.match(s.calls.notice[0][1], /not connected/);
});

test('odd preferences change nothing', () => {
  const s = setup();
  s.controls.prefs(null);
  s.controls.prefs([]);
  assert.equal(s.calls.shown.length, 0);
});
