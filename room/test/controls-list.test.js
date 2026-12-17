// The one list of what controllers and hands do: the buttons and the help card are both made from it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONTROLS, HOW_TO, VOICE_LINES, buttonsFor, helpCard } from '../src/controls-list.js';

const LETTER = { 'a-button': 'A', 'b-button': 'B', 'x-button': 'X', 'y-button': 'Y' };
const by = (action) => CONTROLS.find((control) => control.action === action);

test('the list holds the five things a person can do, each once', () => {
  assert.deepEqual(CONTROLS.map((control) => control.action), ['talk', 'settings', 'scroll', 'select', 'move']);
});

test('A or X talks and B or Y opens Settings, by the names the controllers give their buttons', () => {
  assert.deepEqual(buttonsFor('talk'), ['a-button', 'x-button']);
  assert.deepEqual(buttonsFor('settings'), ['b-button', 'y-button']);
  assert.deepEqual(buttonsFor('scroll'), [], 'the stick is no button');
  assert.deepEqual(buttonsFor('fly'), [], 'what the room cannot do has no button');
  buttonsFor('talk').push('trigger');
  assert.deepEqual(buttonsFor('talk'), ['a-button', 'x-button'], 'a list of its own each time: changing it changes nothing');
});

test('the line of a control with buttons starts with the letters of exactly those buttons', () => {
  for (const control of CONTROLS.filter((one) => one.buttons)) {
    assert.ok(control.buttons.every((id) => LETTER[id]), control.action + ': every button is one of A, B, X, Y');
    assert.ok(control.controller.startsWith(control.buttons.map((id) => LETTER[id]).join(' or ') + ': '), control.controller);
  }
  assert.equal(by('talk').controller, 'A or X: hold and talk.');
  assert.equal(by('settings').controller, 'B or Y: Settings.');
});

test('the help card is made from the list: one group for the controllers, one for the hands', () => {
  assert.deepEqual(helpCard(), [
    { title: 'With controllers', lines: CONTROLS.map((control) => control.controller) },
    { title: 'With hands', lines: CONTROLS.filter((control) => control.hand).map((control) => control.hand) },
    { title: 'By voice (buttons: Settings, Room)', lines: [...VOICE_LINES] },
  ]);
  assert.deepEqual(helpCard()[0].lines, [
    'A or X: hold and talk.',
    'B or Y: Settings.',
    'Right stick: scroll the chat.',
    'Trigger: press what you point at.',
    'Trigger held on a grey bar: move, and turn to tilt.',
  ]);
  assert.deepEqual(helpCard()[1].lines, [
    'Thumb and middle finger: pinch and hold to talk.',
    'Bubble at your wrist: tap it for Settings.',
    'Thumb and index finger: pinch to press what you point at.',
    'Pinch held on a grey bar: move, and turn to tilt.',
  ]);
});

test('the voice commands of stage 3A.2 are on the card, in plain words', () => {
  const text = VOICE_LINES.join(' ');
  for (const phrase of ['hands off', 'hands on', 'undo that', 'open the shelf', 'you can close windows for the next hour']) assert.ok(text.includes('"' + phrase), phrase);
  assert.match(helpCard()[2].title, /Settings, Room/);
});

test('the card fits its window: five lines a group at most, sixty characters a line at most, every line a sentence', () => {
  for (const group of helpCard()) {
    assert.ok(group.lines.length >= 1 && group.lines.length <= 5, group.title + ': ' + group.lines.length + ' lines');
    for (const line of group.lines) {
      assert.ok(line.length <= 60, line + ' (' + line.length + ')');
      assert.match(line, /^[A-Z].*: .*\.$/, line);
    }
  }
});

test('the first words in the headset are made from the same lines', () => {
  assert.equal(HOW_TO.length, 4);
  assert.equal(HOW_TO[0], 'To type: point at the message box below and pull the trigger, or pinch.');
  assert.equal(HOW_TO[1], 'To move this panel: point at the grey bar under it and hold the trigger or a pinch. Turn your hand to tilt it. The orb moves the same way.');
  assert.equal(HOW_TO[2], 'A or X: hold and talk. B or Y: Settings. Right stick: scroll the chat.');
  assert.equal(HOW_TO[3], 'With hands. Thumb and middle finger: pinch and hold to talk. Bubble at your wrist: tap it for Settings.');
  assert.equal(HOW_TO[2], [by('talk').controller, by('settings').controller, by('scroll').controller].join(' '));
  assert.equal(HOW_TO[3], ['With hands.', by('talk').hand, by('settings').hand].join(' '));
});
