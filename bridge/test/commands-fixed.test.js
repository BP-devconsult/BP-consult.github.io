// The fixed voice commands of stage 3A.1: matched from the words that were heard, without a model, forgiving small
// mishearings; a sentence that only holds a command's words goes to the agent as a message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMANDS, EXACT, MODEL_IDS, allowedSlips, closestName, distance, matchCommand, normalizeHeard } from '../commands/fixed.js';

const is = (heard, name, args = {}) => assert.deepEqual(matchCommand(heard), { name, args }, heard);
const none = (heard) => assert.equal(matchCommand(heard), null, heard);

test('the commands of stage 3A.1 and 3A.2 and nothing of a later stage', () => {
  assert.deepEqual([...new Set(COMMANDS.map((c) => c.name))], ['stop', 'allow', 'deny', 'fresh', 'rooms', 'home', 'hands_off', 'hands_on', 'undo', 'shelf', 'model']);
  assert.deepEqual(MODEL_IDS, { sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5', opus: 'claude-opus-5-5' });
  assert.ok(Object.isFrozen(COMMANDS) && Object.isFrozen(MODEL_IDS));
  for (const later of ['open example.com', 'show my pc screen', 'play intro.mp4',
    'scout stop', 'everyone stop', 'who needs me', 'what is everyone doing', 'start an agent called scout', 'next',
    'look at this', 'recenter']) none(later);
});

test('heard words are made plain before they are matched', () => {
  assert.equal(normalizeHeard('  Stop! '), 'stop');
  assert.equal(normalizeHeard("Don't stop."), 'dont stop');
  assert.equal(normalizeHeard('Okay, please stop now, thank you.'), 'stop');
  assert.equal(normalizeHeard('please'), 'please');
  assert.equal(normalizeHeard(5), '');
});

test('stop', () => {
  for (const heard of ['stop', 'Stop.', 'STOP!', 'please stop', 'stop please', 'stop now', 'okay stop', 'stop it', 'Stop that.', 'stop, stop']) is(heard, 'stop');
});

test('allow and deny', () => {
  for (const heard of ['allow', 'Allow.', 'allow it', 'allow that', 'allowed', 'a low', 'aloud', 'please allow']) is(heard, 'allow');
  for (const heard of ['deny', 'Deny!', 'deny it', 'deny that', 'denied', 'denny']) is(heard, 'deny');
});

test('start fresh, the room list and going home', () => {
  for (const heard of ['start fresh', 'Start fresh.', 'start afresh', 'start a fresh chat', 'start fesh']) is(heard, 'fresh');
  for (const heard of ['new room', 'New room.', 'a new room', 'new rooms']) is(heard, 'rooms');
  for (const heard of ['go home', 'Go home.', 'go to the home room', 'open the home room', 'go to the home rom']) is(heard, 'home');
});

test('opening a room by its name', () => {
  is('open the launch room', 'room_open', { name: 'launch' });
  is('Open the Launch Room.', 'room_open', { name: 'launch' });
  is('open my notes room', 'room_open', { name: 'notes' });
  is('open the big plan rooms', 'room_open', { name: 'big plan' });
  is('open the hope room', 'room_open', { name: 'hope' });
  none('open the room');
  none('open room');
  none('open the launch');
});

test('the models', () => {
  is('use sonnet', 'model', { model: 'claude-sonnet-5-5' });
  is('Use Haiku, please.', 'model', { model: 'claude-haiku-5-5' });
  is('use opus', 'model', { model: 'claude-opus-5-5' });
  is('use the sonnet model', 'model', { model: 'claude-sonnet-5-5' });
  is('switch to haiku', 'model', { model: 'claude-haiku-5-5' });
  is('use haikus', 'model', { model: 'claude-haiku-5-5' });
  none('use gpt');
});

test('a command inside a longer sentence is not a command', () => {
  for (const heard of ['I told him to stop that', "don't stop", 'stop the music', 'allow me to explain', 'can you deny the request later',
    'what files are in this folder', 'start fresh tomorrow with the plan', 'the new room looks nice', 'go home and rest', 'use sonnet for the tests']) none(heard);
});

test('words that only sound a little like a short command are not one', () => {
  for (const heard of ['hello', 'below', 'yellow', 'top', 'shop', 'stopping', 'any', 'tiny', 'no home', 'go hone', 'start french', 'okay', 'thank you', '', '   ']) none(heard);
  none(null);
  none(undefined);
});

test('how many slips a phrase forgives', () => {
  assert.equal(distance('stop', 'stop'), 0);
  assert.equal(distance('kitten', 'sitting'), 3);
  assert.equal(distance('', 'abc'), 3);
  assert.equal(allowedSlips('stop'), 0);
  assert.equal(allowedSlips('go home'), 0);
  assert.equal(allowedSlips('new room'), 1);
  assert.equal(allowedSlips('start fresh'), 1);
  assert.equal(allowedSlips('go to the home room'), 2);
});

test('the name a person said is matched to the closest room name', () => {
  assert.equal(closestName('launch', ['Home', 'Launch', 'Notes']), 1);
  assert.equal(closestName('lunch', ['Home', 'Launch', 'Notes']), 1);
  assert.equal(closestName('the launch room', ['Home', 'Launch']), 1);
  assert.equal(closestName('notes', ['Notes', 'notes']), 0);
  assert.equal(closestName('zebra', ['Launch', 'Notes']), -1);
  assert.equal(closestName('cat', ['bat', 'hat']), -1);
  assert.equal(closestName('plans', ['plan', 'plants']), -1);
  assert.equal(closestName('', ['Home']), -1);
  assert.equal(closestName('home', []), -1);
});

test('a question about a card is not an answer', () => {
  for (const heard of ['allow what', 'allow in', 'allow all', 'allows', 'allow this one', 'stop what', 'stop at', 'stops', 'deny why', 'deny him', 'denied it']) none(heard);
});

test('the words that answer a card still work', () => {
  for (const heard of ['stop', 'Stop.', 'please stop', 'stop it', 'stop that']) is(heard, 'stop');
  for (const heard of ['allow', 'Allow it.', 'ok allow that', 'aloud', 'a low']) is(heard, 'allow');
  for (const heard of ['deny', 'deny that please', 'denied', 'denny']) is(heard, 'deny');
  assert.deepEqual([...EXACT], ['stop', 'allow', 'deny']);
});

test('the other commands still forgive a slip', () => {
  is('start flesh', 'fresh');
  is('use sonnett', 'model', { model: 'claude-sonnet-5-5' });
});

test('open a new room opens the room list', () => {
  for (const heard of ['open a new room', 'open new room', 'please open a new room']) is(heard, 'rooms');
});

test('a long sentence that ends in room is not a room', () => {
  none('open the file that I told you about in this room');
  none('open the window on the wall of the living room');
  is('open the launch room', 'room_open', { name: 'launch' });
  is('open my weekly planning notes room', 'room_open', { name: 'weekly planning notes' });
});

test('hands off, hands on and undo (3A.2)', () => {
  for (const heard of ['hands off', 'Hands off.', 'please hands off', 'hands off please']) is(heard, 'hands_off');
  for (const heard of ['hands on', 'Hands on!', 'ok hands on']) is(heard, 'hands_on');
  for (const heard of ['undo', 'Undo that', 'undo that.', 'undo it', 'undo the last change', 'please undo that']) is(heard, 'undo');
  for (const heard of ['hands of', 'hand off', 'hands', 'undo that please change', 'I said hands off', 'hands off the table', 'undone', 'undo the whole plan',
    'we should undo that', 'hands on the wheel']) none(heard);
});

test('open the shelf and show the shelf (3A.2)', () => {
  for (const heard of ['open the shelf', 'Show the shelf.', 'show shelf', 'open shelf', 'open my shelf', 'please show the shelf', 'open the self']) is(heard, 'shelf');
  for (const heard of ['open the shelf in the kitchen', 'put it on the shelf', 'show the shelf to him', 'close the shelf']) none(heard);
});

test('a time-limited grant: you can close windows for the next hour (3A.2)', () => {
  const g = (right, minutes) => ({ right, minutes });
  is('you can close windows for the next hour', 'grant', g('close_windows', 60));
  is('You can close windows for the next hour.', 'grant', g('close_windows', 60));
  is('you can close windows for the next 30 minutes', 'grant', g('close_windows', 30));
  is('you can close windows for the next 2 hours', 'grant', g('close_windows', 120));
  is('you can close windows for the next two hours', 'grant', g('close_windows', 120));
  is('you can close windows for an hour', 'grant', g('close_windows', 60));
  is('you can close windows for half an hour', 'grant', g('close_windows', 30));
  is('you can close windows for the next minute', 'grant', g('close_windows', 1));
  is('you can close windows for the next 24 hours', 'grant', g('close_windows', 1440));
  is('you can close windows for the next 25 hours', 'grant', g('close_windows', 1500));
  is('you can open more windows for the next 15 minutes', 'grant', g('open_many', 15));
  is('you can open many windows for 10 minutes', 'grant', g('open_many', 10));
  is('you can change the space for the next hour', 'grant', g('change_space', 60));
  is('okay you can close windows for the next hour please', 'grant', g('close_windows', 60));
  for (const heard of ['you can close windows', 'you can close windows for the next', 'you can close windows for the next hour and then some',
    'you can close windows for the next 0 minutes', 'you can close windows for the next banana', 'can you close windows for the next hour',
    'I said you can close windows for the next hour', 'you can close the door for the next hour', 'you can open windows for the next hour']) none(heard);
});
