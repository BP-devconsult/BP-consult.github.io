// Which voice speaks: the bridge's list, the person's choice, and what the Settings window says about it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MOST_VOICES, RESTART_BRIDGE, VOICE_KEY, createVoiceChoice } from '../src/voice/voice-choice.js';

const AMY = { id: 'amy', name: 'Amy' }, RYAN = { id: 'ryan', name: 'Ryan' }, LESSAC = { id: 'lessac', name: 'Lessac' };

function setup({ kept, broken = false } = {}) {
  const store = new Map(kept ? [[VOICE_KEY, kept]] : []);
  const storage = {
    getItem(key) { if (broken) throw new Error('storage is off'); return store.has(key) ? store.get(key) : null; },
    setItem(key, value) { if (broken) throw new Error('storage is off'); store.set(key, String(value)); },
  };
  const sent = [];
  const link = { voicesList: () => sent.push('list'), voiceSet: (id) => sent.push('set ' + id), voiceSample: (id) => sent.push('sample ' + id) };
  let changes = 0;
  const choice = createVoiceChoice({ storage, link, onChange: () => { changes++; } });
  return { choice, sent, store, changes: () => changes };
}

test('the names the room goes by', () => {
  assert.equal(VOICE_KEY, 'claudeRoomVoice');
  assert.equal(RESTART_BRIDGE, 'Restart the bridge on the PC to finish the update.');
  assert.equal(MOST_VOICES, 4);
});

test('before the bridge is connected nothing is known, and the note says where the voices will show', () => {
  const { choice, sent } = setup();
  assert.deepEqual(choice.voices, []);
  assert.equal(choice.chosen, '');
  assert.equal(choice.supported, null);
  assert.equal(choice.note(), 'Voices show here once the bridge is connected.');
  assert.deepEqual(sent, []);
});

test('when the bridge lets the room in, the room asks for the voices', () => {
  const { choice, sent, changes } = setup();
  assert.equal(choice.ready(['voices']), false);
  assert.deepEqual(sent, ['list']);
  assert.equal(choice.supported, true);
  assert.equal(choice.note(), '', 'nothing to say while the list is on its way');
  assert.equal(changes(), 1);
});

test('with a choice kept from an earlier visit the room tells the bridge that choice, which answers with the list', () => {
  const { choice, sent } = setup({ kept: 'ryan' });
  choice.ready(['voices', 'something later']);
  assert.deepEqual(sent, ['set ryan']);
});

test('the bridge\'s list is shown, with the voice in use', () => {
  const { choice, changes } = setup();
  choice.ready(['voices']);
  choice.list([AMY, RYAN, LESSAC], 'ryan');
  assert.deepEqual(choice.voices, [AMY, RYAN, LESSAC]);
  assert.equal(choice.chosen, 'ryan');
  assert.equal(choice.note(), '');
  assert.equal(changes(), 2);
  choice.voices.push({ id: 'x', name: 'X' });
  choice.voices[0].name = 'changed';
  assert.deepEqual(choice.voices, [AMY, RYAN, LESSAC], 'the list that is handed out is a copy');
});

test('picking a voice keeps it, tells the bridge, and shows it at once', () => {
  const { choice, sent, store, changes } = setup();
  choice.ready(['voices']);
  choice.list([AMY, RYAN], 'amy');
  assert.equal(choice.choose('ryan'), true);
  assert.equal(choice.chosen, 'ryan');
  assert.equal(store.get(VOICE_KEY), 'ryan');
  assert.deepEqual(sent, ['list', 'set ryan']);
  assert.equal(changes(), 3);
});

test('a voice the bridge does not have cannot be picked or played', () => {
  const { choice, sent, store } = setup();
  choice.ready(['voices']);
  choice.list([AMY], 'amy');
  assert.equal(choice.choose('ryan'), false);
  assert.equal(choice.sample('ryan'), false);
  for (const odd of [undefined, null, '', 5, {}]) { assert.equal(choice.choose(odd), false); assert.equal(choice.sample(odd), false); }
  assert.equal(choice.chosen, 'amy');
  assert.equal(store.has(VOICE_KEY), false);
  assert.deepEqual(sent, ['list']);
});

test('playing a sample asks the bridge for it and changes no choice', () => {
  const { choice, sent, store } = setup();
  choice.ready(['voices']);
  choice.list([AMY, RYAN], 'amy');
  assert.equal(choice.sample('ryan'), true);
  assert.deepEqual(sent, ['list', 'sample ryan']);
  assert.equal(choice.chosen, 'amy');
  assert.equal(store.has(VOICE_KEY), false);
});

test('a bridge that is older than the room: the room says once to restart it, and the note keeps saying so', () => {
  const { choice, sent } = setup({ kept: 'ryan' });
  assert.equal(choice.ready(undefined), true, 'the old bridge names no features');
  assert.equal(choice.supported, false);
  assert.equal(choice.note(), RESTART_BRIDGE);
  assert.deepEqual(sent, [], 'it is asked nothing that it does not know');
  choice.offline();
  assert.equal(choice.ready([]), false, 'after a reconnect it is not said again');
  assert.equal(choice.ready('voices'), false, 'features that are no list are none');
  assert.equal(choice.note(), RESTART_BRIDGE);
  assert.equal(choice.ready(['voices']), false, 'the bridge was restarted: all is well');
  assert.equal(choice.note(), '');
  assert.deepEqual(sent, ['set ryan']);
});

test('a kept voice that the bridge no longer has: the bridge\'s own choice shows, and the kept one stays for later', () => {
  const { choice, sent, store } = setup({ kept: 'lessac' });
  choice.ready(['voices']);
  choice.list([AMY, RYAN], 'amy');
  assert.equal(choice.chosen, 'amy');
  assert.equal(store.get(VOICE_KEY), 'lessac');
  assert.deepEqual(sent, ['set lessac']);
});

test('the note says what to do when no voice is set up, and how to get more when there is only one', () => {
  const { choice } = setup();
  choice.ready(['voices']);
  choice.list([], '');
  assert.equal(choice.note(), 'Voice is not set up on the PC. On the PC, in the bridge folder, run: npm run voice-setup');
  assert.equal(choice.note("Voice is switched off in the bridge's config.json."), "Voice is switched off in the bridge's config.json.", 'the bridge\'s own reason, when it gave one');
  assert.equal(choice.note('   '), 'Voice is not set up on the PC. On the PC, in the bridge folder, run: npm run voice-setup');
  choice.list([AMY], 'amy');
  assert.equal(choice.note(), 'To add voices, run on the PC, in the bridge folder: npm run voice-setup -- ryan lessac');
  choice.list([AMY, RYAN], 'amy');
  assert.equal(choice.note('The speech engine stopped. It is starting again.'), '', 'with voices to show, a passing problem of the engine is not the note\'s business');
});

test('a list that is not what it should be is read as far as it can be', () => {
  const { choice } = setup();
  choice.ready(['voices']);
  choice.list([AMY, null, 'ryan', { id: 'x' }, { name: 'No id' }, { id: 5, name: 'Five' }, { id: ' ryan ', name: ' Ryan ' }], 'nobody');
  assert.deepEqual(choice.voices, [AMY, RYAN]);
  assert.equal(choice.chosen, '', 'a voice in use that is not in the list is not shown as chosen');
  choice.list('amy', 'amy');
  assert.deepEqual(choice.voices, []);
  choice.list([AMY, RYAN, LESSAC, { id: 'd', name: 'D' }, { id: 'e', name: 'E' }], 'e');
  assert.equal(choice.voices.length, MOST_VOICES, 'the window has room for four');
  assert.equal(choice.chosen, '');
});

test('when the connection drops the list is gone and the choice stays', () => {
  const { choice, changes } = setup();
  choice.ready(['voices']);
  choice.list([AMY, RYAN], 'ryan');
  choice.offline();
  assert.deepEqual(choice.voices, []);
  assert.equal(choice.supported, null);
  assert.equal(choice.chosen, 'ryan');
  assert.equal(choice.note(), 'Voices show here once the bridge is connected.');
  assert.equal(changes(), 3);
});

test('a browser that keeps nothing: the choice holds for this visit', () => {
  const { choice, sent } = setup({ broken: true });
  assert.equal(choice.ready(['voices']), false);
  choice.list([AMY, RYAN], 'amy');
  assert.equal(choice.choose('ryan'), true);
  assert.equal(choice.chosen, 'ryan');
  assert.deepEqual(sent, ['list', 'set ryan']);
});
