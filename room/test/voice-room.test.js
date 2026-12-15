// What the bridge's voice messages do in the room, with stand-ins for push-to-talk, the player and the link.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomVoice, VOICE_WAIT_MS } from '../src/voice/room-voice.js';

function setup({ state = 'idle', speaking = false, micLevel = 0.3, voiceLevel = 0.7, speaks = true } = {}) {
  const log = [];
  const clock = { now: 1000 };
  const talk = {
    state,
    heard: (...a) => log.push('talk.heard ' + JSON.stringify(a)),
    answered: () => log.push('talk.answered'),
    press: (by) => log.push('talk.press ' + by),
    release: () => log.push('talk.release'),
    offline: (problem) => log.push('talk.offline ' + JSON.stringify(problem)),
  };
  const player = {
    speaking,
    start: (...a) => log.push('player.start ' + JSON.stringify(a)),
    audio: (id, pcm) => log.push(`player.audio ${id} ${pcm.length}`),
    end: (...a) => log.push('player.end ' + JSON.stringify(a)),
    stop: () => log.push('player.stop'),
    finish: () => log.push('player.finish'),
    level: () => voiceLevel,
  };
  const link = { voice: { hear: true, speak: speaks, problem: '' }, voiceStop: () => log.push('voiceStop') };
  const mic = { level: () => micLevel };
  const voice = createRoomVoice({ talk, player, link, mic, notice: (title, body) => log.push(`notice ${title} | ${body}`), now: () => clock.now });
  return { voice, talk, player, link, clock, log };
}

test('what the bridge heard goes to push-to-talk', () => {
  const t = setup();
  t.voice.heard(3, 'hello', '');
  assert.deepEqual(t.log, ['talk.heard [3,"hello",""]']);
});

test('a voice that begins is played', () => {
  const t = setup();
  t.voice.voiceStart(1, 22050, 'bridge');
  assert.deepEqual(t.log, ['player.start [1,22050]']);
});

test('while the bridge thinks, or the orb speaks, the next voice is played too', () => {
  const thinking = setup({ state: 'thinking' });
  thinking.voice.voiceStart(1, 22050, 'bridge');
  assert.deepEqual(thinking.log, ['player.start [1,22050]']);
  const speaking = setup({ speaking: true });
  speaking.voice.voiceStart(2, 22050, 'bridge');
  assert.deepEqual(speaking.log, ['player.start [2,22050]']);
});

test('no voice begins while the person talks: the bridge is told to be quiet instead', () => {
  for (const state of ['listening', 'opening']) {
    const t = setup({ state });
    t.voice.voiceStart(1, 22050, 'bridge');
    assert.deepEqual(t.log, ['voiceStop'], state);
  }
});

test('sound and the end of a voice go to the player', () => {
  const t = setup();
  t.voice.voiceAudio(1, new Int16Array(2205));
  t.voice.voiceEnd(1, '');
  assert.deepEqual(t.log, ['player.audio 1 2205', 'player.end [1]']);
});

test('a voice that ended with a problem says so', () => {
  const t = setup();
  t.voice.voiceEnd(1, 'The speech engine stopped.');
  assert.deepEqual(t.log, ['player.end [1]', 'notice Voice problem | The speech engine stopped.']);
});

test('a bridge that cannot hear any more ends the talk, and hands on its reason', () => {
  const t = setup({ state: 'listening' });
  t.voice.bridge({ hear: false, speak: true, problem: 'This engine cannot hear.' });
  assert.deepEqual(t.log, ['talk.offline "This engine cannot hear."']);
});

test('a bridge that cannot speak any more lets what has arrived play out', () => {
  const t = setup({ speaking: true });
  t.voice.bridge({ hear: true, speak: false, problem: '' });
  assert.deepEqual(t.log, ['player.finish']);
});

test('a connection that dropped does both, and a bridge that can do both changes nothing', () => {
  const gone = setup();
  gone.voice.bridge({ hear: false, speak: false, problem: '' });
  assert.deepEqual(gone.log, ['talk.offline ""', 'player.finish']);
  const fine = setup();
  fine.voice.bridge({ hear: true, speak: true, problem: '' });
  assert.deepEqual(fine.log, []);
});

test('the orb shows that it listens, speaks, thinks, or none of these', () => {
  assert.equal(setup({ state: 'idle' }).voice.orbState(), 'idle');
  assert.equal(setup({ state: 'opening' }).voice.orbState(), 'thinking', 'the microphone is not there yet: the orb shows that the room is busy, so that nobody talks into nothing');
  assert.equal(setup({ state: 'listening' }).voice.orbState(), 'listening');
  assert.equal(setup({ state: 'thinking' }).voice.orbState(), 'thinking');
  assert.equal(setup({ state: 'idle', speaking: true }).voice.orbState(), 'speaking');
  assert.equal(setup({ state: 'thinking', speaking: true }).voice.orbState(), 'speaking', 'what can be heard is what it shows');
  assert.equal(setup({ state: 'opening', speaking: true }).voice.orbState(), 'speaking', 'also while the microphone opens');
  assert.equal(setup({ state: 'listening', speaking: true }).voice.orbState(), 'listening', 'the person comes first');
});

test('the orb follows the microphone while it listens, and its own voice otherwise', () => {
  assert.equal(setup({ state: 'listening' }).voice.orbLevel(), 0.3);
  for (const state of ['idle', 'opening', 'thinking']) assert.equal(setup({ state }).voice.orbLevel(), 0.7, state);
});

test('the orb reads the state anew every time', () => {
  const t = setup();
  assert.equal(t.voice.orbState(), 'idle');
  t.talk.state = 'listening';
  assert.equal(t.voice.orbState(), 'listening');
  t.talk.state = 'idle';
  t.player.speaking = true;
  assert.equal(t.voice.orbState(), 'speaking');
});

// ---------- the bubble at the wrist ----------

test('the bubble rests while nothing goes on', () => {
  assert.equal(setup({ state: 'idle' }).voice.bubbleState(), 'idle');
});

test('the bubble shows that the microphone is starting, then that the room listens', () => {
  const t = setup({ state: 'opening' });
  assert.equal(t.voice.bubbleState(), 'starting');
  t.talk.state = 'listening';
  assert.equal(t.voice.bubbleState(), 'listening');
});

test('after the release the bubble shows "sending" until the bridge has the words, then "answer"', () => {
  const t = setup({ state: 'thinking' });
  t.talk.understood = false;
  assert.equal(t.voice.bubbleState(), 'sending');
  t.talk.understood = true;
  assert.equal(t.voice.bubbleState(), 'answer');
});

test('while the voice of an answer is due the bubble shows "answer", and it rests once the orb speaks', () => {
  const t = setup();
  t.voice.said();
  assert.equal(t.voice.bubbleState(), 'answer');
  t.voice.voiceStart(1, 22050);
  t.player.speaking = true;
  assert.equal(t.voice.bubbleState(), 'idle', 'the answer is there: the bubble rests while the orb speaks');
  const late = setup();
  late.voice.said();
  late.clock.now += VOICE_WAIT_MS;
  assert.equal(late.voice.bubbleState(), 'idle', 'the voice never came');
});

// ---------- the talk button ----------

test('the talk button, wherever it is: held is a press, let go a release', () => {
  const t = setup();
  t.voice.hold(true);
  t.voice.hold(false);
  assert.deepEqual(t.log, ['talk.press controller', 'talk.release']);
});

test('the talk button hands on who pressed it', () => {
  const t = setup();
  t.voice.hold(true, 'hand');
  t.voice.hold(true);
  assert.deepEqual(t.log, ['talk.press hand', 'talk.press controller']);
});

// ---------- between the written answer and its voice ----------

test('an answer in writing tells push-to-talk that the answer came', () => {
  const t = setup();
  t.voice.said();
  assert.deepEqual(t.log, ['talk.answered']);
});

test('from the written answer to its first sound the orb keeps thinking, then it speaks, then it rests', () => {
  const t = setup(); // push-to-talk is idle again as soon as the answer is written
  assert.equal(t.voice.orbState(), 'idle');
  t.voice.said();
  assert.equal(t.voice.orbState(), 'thinking', 'the voice is being made');
  t.clock.now += 300;
  assert.equal(t.voice.orbState(), 'thinking');
  t.voice.voiceStart(1, 22050);
  t.player.speaking = true;
  assert.equal(t.voice.orbState(), 'speaking');
  t.player.speaking = false;
  assert.equal(t.voice.orbState(), 'idle', 'the wait ended when the voice began');
});

test('a bridge that does not speak: after a written answer the orb rests at once', () => {
  const t = setup({ speaks: false });
  t.voice.said();
  assert.equal(t.voice.orbState(), 'idle');
  assert.deepEqual(t.log, ['talk.answered']);
});

test('whether the bridge speaks is looked up when the answer comes', () => {
  const t = setup({ speaks: false });
  t.link.voice = { hear: true, speak: true, problem: '' };
  t.voice.said();
  assert.equal(t.voice.orbState(), 'thinking');
});

test('a voice that never comes: the orb waits six seconds for it and no longer', () => {
  assert.equal(VOICE_WAIT_MS, 6000);
  const t = setup();
  t.voice.said();
  t.clock.now += VOICE_WAIT_MS - 1;
  assert.equal(t.voice.orbState(), 'thinking');
  t.clock.now += 1;
  assert.equal(t.voice.orbState(), 'idle');
});

test('a second written answer waits its own six seconds', () => {
  const t = setup();
  t.voice.said();
  t.clock.now += 4000;
  t.voice.said();
  t.clock.now += 4000;
  assert.equal(t.voice.orbState(), 'thinking');
  t.clock.now += 2000;
  assert.equal(t.voice.orbState(), 'idle');
});

test('a voice that ends before it began ends the wait', () => {
  const t = setup();
  t.voice.said();
  t.voice.voiceEnd(1, 'The speech engine stopped.');
  assert.equal(t.voice.orbState(), 'idle');
});

test('a bridge that stops speaking ends the wait', () => {
  const t = setup();
  t.voice.said();
  t.voice.bridge({ hear: true, speak: false, problem: '' });
  assert.equal(t.voice.orbState(), 'idle');
});

test('a bridge that only stops hearing leaves the wait as it is', () => {
  const t = setup();
  t.voice.said();
  t.voice.bridge({ hear: false, speak: true, problem: '' });
  assert.equal(t.voice.orbState(), 'thinking');
});

test('pressing the talk button ends the wait: the press stops the voice it waited for', () => {
  const t = setup();
  t.voice.said();
  t.voice.hold(true); // a tap: push-to-talk is idle again right after
  assert.equal(t.voice.orbState(), 'idle');
});

test('letting go of the talk button leaves the wait as it is', () => {
  const t = setup();
  t.voice.said();
  t.voice.hold(false);
  assert.equal(t.voice.orbState(), 'thinking');
});

test('a voice that is refused because the person talks ends the wait too', () => {
  const t = setup();
  t.voice.said();
  t.talk.state = 'listening';
  t.voice.voiceStart(1, 22050);
  t.talk.state = 'idle';
  assert.equal(t.voice.orbState(), 'idle');
});

test('while it waits for its voice the orb still shows the person first, and its own voice before the wait', () => {
  const t = setup();
  t.voice.said();
  t.talk.state = 'listening';
  assert.equal(t.voice.orbState(), 'listening');
  t.talk.state = 'idle';
  t.player.speaking = true; // an earlier answer still plays
  assert.equal(t.voice.orbState(), 'speaking');
});
