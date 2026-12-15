// Push-to-talk, with a stand-in microphone, link and player, and a clock that the test moves by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTalk, MAX_TALK_MS, MIC_IDLE_MS, MIN_TALK_MS, PRE_ROLL_MS, TALK_STATUS, THINK_MS } from '../src/voice/talk.js';
import { toInt16 } from '../src/voice/pcm.js';

const HOLD = 'Hold to talk | Hold A or X while you talk, and let go when you are done.';
const READY = 'Mic ready | The microphone was still starting. Hold A or X and say it again.';
const AGAIN = 'Did not catch that | Hold A or X and say it again.';
const HAND_HOW = 'Hold to talk | Pinch thumb and middle finger and hold while you talk. Let go when you are done.';
const PAGE_HOW = 'Hold to talk | Hold the button while you talk, and let go when you are done.';
const LOST_LISTENING = 'Connection lost | What you said did not reach the bridge. Say it again when the panel says Connected.';
const LOST_WAITING = 'Connection lost | The bridge went away before it answered. Say it again when the panel says Connected.';
const MUTED = 'Mic problem | The microphone was muted, so nothing was heard. Check that it is switched on, then say it again.';
const NO_ANSWER = 'No answer | The bridge did not answer.';
const MINUTE = 'Talked for a minute | That is the longest one message can be, so it was sent.';
const NO_BRIDGE = 'Not connected | The room is not connected to a bridge that can hear.';
const REASON = 'Voice is not set up on this computer. In the bridge folder run: npm install, then npm run voice-setup';
const CAN = { hear: true, speak: true, problem: '' };

/**
 * voice: what the bridge said it can do. micOn: the microphone is open already. speaking: the orb is speaking.
 * starts: whether the link takes the start of a message (false: the connection is just going).
 * early: every timer runs this many milliseconds before the clock shows its time, as a browser's timers can.
 */
function setup({ voice = CAN, micOn = true, rate = 48000, speaking = false, starts = true, early = 0 } = {}) {
  const log = [];      // what talk did, in order: 'mic.open', 'mic.close', 'player.stop', 'voiceStop', 'talkStart 1 48000', 'talkEnd 1', 'talkCancel 1'
  const sent = [];     // the sound that went to the bridge: { id, pcm }
  const seen = { states: [], notices: [], heard: [] };
  const clock = { now: 1000, timers: [] };
  const gates = [];    // the microphone's answer, held back until the test gives it
  const mic = {
    on: micOn,
    muted: false,
    onBlock: null,
    onMute: null,
    asking: null,
    rate: () => (mic.on ? rate : 0),
    open() { // like the real one: a second open while the first is under way is the same request
      log.push('mic.open');
      if (!mic.asking) mic.asking = new Promise((resolve) => gates.push((ok) => { mic.asking = null; mic.on = ok; resolve(ok); }));
      return mic.asking;
    },
    close() { log.push('mic.close'); mic.on = false; },
  };
  const link = {
    voice,
    starts,
    talkStart(id, itsRate) { log.push(`talkStart ${id} ${itsRate}`); return link.starts; },
    talkAudio(id, pcm) { sent.push({ id, pcm }); },
    talkEnd(id) { log.push(`talkEnd ${id}`); },
    talkCancel(id) { log.push(`talkCancel ${id}`); },
    voiceStop() { log.push('voiceStop'); },
  };
  const player = { speaking, stop() { log.push('player.stop'); player.speaking = false; } };
  const talk = createTalk({
    mic, link, player,
    now: () => clock.now,
    later: (ms, fn) => clock.timers.push({ at: clock.now + ms, fn }),
    ui: {
      state: (name) => seen.states.push(name),
      notice: (title, body) => seen.notices.push(title + ' | ' + body),
      heard: (text) => seen.heard.push(text),
    },
  });
  /** Moves the clock, and runs what falls due on the way, each at its own time. */
  function advance(ms) {
    const end = clock.now + ms;
    for (;;) {
      const due = clock.timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      clock.timers.splice(clock.timers.indexOf(due), 1);
      clock.now = Math.max(clock.now, due.at - early);
      due.fn();
    }
    clock.now = end;
  }
  /** A piece of sound from the microphone. Its samples all carry `mark`, so that it can be told from the others. */
  function block(mark, length = 2400) {
    const samples = new Float32Array(length).fill(mark / 1000);
    mic.onBlock(samples);
    return samples;
  }
  /** The microphone answers the question that is open. */
  async function micAnswers(ok) {
    gates.splice(0).forEach((answer) => answer(ok));
    await new Promise((resolve) => setImmediate(resolve));
  }
  /** One message: press, hold for `ms`, let go. */
  function say(ms) { talk.press(); advance(ms); talk.release(); }
  /** What talk told the bridge about messages. */
  const said = () => log.filter((line) => line.startsWith('talk'));
  return { talk, mic, link, player, log, sent, seen, clock, advance, block, micAnswers, say, said };
}

test('the limits are the plan\'s', () => {
  assert.deepEqual([MIN_TALK_MS, MAX_TALK_MS, PRE_ROLL_MS, THINK_MS, MIC_IDLE_MS], [300, 60000, 300, 20000, 120000]);
});

test('every state in which the room is busy with talking has its words', () => {
  // The panel's status line and the page's button show them. While the microphone is being opened nothing is
  // heard yet, and the person has to see that.
  assert.deepEqual(TALK_STATUS, { opening: 'Mic starting', listening: 'Listening', thinking: 'Thinking' });
});

// ---------- pressing ----------

test('talk starts idle and touches nothing', () => {
  const t = setup({ micOn: false });
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.log, []);
  assert.deepEqual(t.seen.states, []);
});

test('the first press opens the microphone, then listens', async () => {
  const t = setup({ micOn: false });
  t.talk.press();
  assert.equal(t.talk.state, 'opening');
  assert.deepEqual(t.said(), [], 'nothing is said to the bridge before the microphone is there');
  await t.micAnswers(true);
  assert.equal(t.talk.state, 'listening');
  assert.deepEqual(t.log, ['player.stop', 'voiceStop', 'mic.open', 'talkStart 1 48000']);
  assert.deepEqual(t.seen.states, ['opening', 'listening']);
  assert.deepEqual(t.seen.notices, []);
});

test('with the microphone open a press listens at once, at the microphone\'s rate', () => {
  const t = setup({ rate: 44100 });
  t.talk.press();
  assert.equal(t.talk.state, 'listening');
  assert.deepEqual(t.log, ['player.stop', 'voiceStop', 'talkStart 1 44100']);
});

test('a press while the button is already held changes nothing', async () => {
  const t = setup();
  t.talk.press();
  t.talk.press(); // the other hand, or the page's button
  assert.deepEqual(t.said(), ['talkStart 1 48000']);

  const opening = setup({ micOn: false });
  opening.talk.press();
  opening.talk.press();
  assert.deepEqual(opening.log, ['player.stop', 'voiceStop', 'mic.open']);
});

test('a second press while the microphone still opens listens once it is there', async () => {
  const t = setup({ micOn: false });
  t.talk.press();
  t.talk.release();
  t.talk.press();
  assert.equal(t.talk.state, 'opening');
  await t.micAnswers(true);
  assert.equal(t.talk.state, 'listening');
  assert.deepEqual(t.said(), ['talkStart 1 48000'], 'one message, not two');
  assert.deepEqual(t.seen.notices, []);
});

test('a microphone that does not open ends the press without another word', async () => {
  const t = setup({ micOn: false });
  t.talk.press();
  await t.micAnswers(false);
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.said(), []);
  assert.deepEqual(t.seen.notices, [], 'the microphone says itself why');
  assert.deepEqual(t.seen.states, ['opening', 'idle']);
});

test('a microphone whose opening goes wrong altogether ends the press too', async () => {
  const t = setup({ micOn: false });
  t.mic.open = () => Promise.reject(new Error('no microphone at all'));
  t.talk.press();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.said(), []);
});

test('a bridge that stopped hearing while the microphone opened is not talked to', async () => {
  const t = setup({ micOn: false });
  t.talk.press();
  t.link.voice = { hear: false, speak: false, problem: 'The speech engine stopped.' };
  await t.micAnswers(true);
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.said(), []);
  assert.deepEqual(t.seen.notices, ['Voice is not ready | The speech engine stopped.']);
});

test('what the bridge says while the microphone opens does not end the press', async () => {
  const t = setup();
  t.say(1500);
  t.talk.heard(1, 'hello', '');
  t.talk.answered();
  t.talk.sessionEnded(); // closes the microphone
  t.talk.press();
  t.talk.answered(); // the answer to a typed message, say
  assert.equal(t.talk.state, 'opening');
  await t.micAnswers(true);
  assert.equal(t.talk.state, 'listening');
});

test('a release while the microphone was still opening sends nothing', async () => {
  const t = setup({ micOn: false });
  t.talk.press();
  t.talk.release();
  assert.equal(t.talk.state, 'idle');
  await t.micAnswers(true);
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.said(), []);
  assert.deepEqual(t.sent, []);
  assert.deepEqual(t.seen.notices, [READY], 'the microphone is there now: the room says so, and that nothing was heard');
  t.talk.press();
  assert.equal(t.talk.state, 'listening', 'the next press listens at once');
});

test('a release while the microphone was still opening is explained the same way after a long hold', async () => {
  const t = setup({ micOn: false });
  t.talk.press();
  t.advance(5000); // the browser's question about the microphone was on the screen
  t.talk.release();
  assert.deepEqual(t.seen.notices, [], 'not before the microphone is there: it may still be refused');
  await t.micAnswers(true);
  assert.deepEqual(t.seen.notices, [READY]);
  assert.deepEqual(t.said(), []);
});

test('a short answer of which the slow microphone caught too little is taken back, and the room says why', async () => {
  // Held for half a second, as for a "yes". The microphone needed 0.4 s of it to open.
  const t = setup({ micOn: false });
  t.talk.press();
  t.advance(400);
  await t.micAnswers(true);
  assert.equal(t.talk.state, 'listening');
  t.block(1);
  t.advance(100);
  t.talk.release();
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.said(), ['talkStart 1 48000', 'talkCancel 1'], 'a tenth of a second is no message');
  assert.deepEqual(t.seen.notices, [READY], 'this was no slip of the thumb: the hint how to hold the button would be wrong');
});

test('how long the button was held counts from the press, not from when the microphone came', async () => {
  const t = setup({ micOn: false });
  t.talk.press();
  t.advance(MIN_TALK_MS - 1); // one millisecond short of a real hold when the microphone comes
  await t.micAnswers(true);
  t.advance(1);
  t.talk.release();
  assert.deepEqual(t.said(), ['talkStart 1 48000', 'talkCancel 1']);
  assert.deepEqual(t.seen.notices, [READY]);
});

test('a tap stays a tap when the microphone had to open first', async () => {
  const t = setup({ micOn: false });
  t.talk.press();
  t.advance(100);
  await t.micAnswers(true);
  t.advance(MIN_TALK_MS - 101);
  t.talk.release();
  assert.deepEqual(t.said(), ['talkStart 1 48000', 'talkCancel 1']);
  assert.deepEqual(t.seen.notices, [HOLD], 'held for less than 0.3 s in all: the room says how to talk');
});

test('a message is sent when the microphone caught 0.3 s of it, however long it took to open', async () => {
  for (const wait of [0, 400, 5000]) {
    const t = setup({ micOn: false });
    t.talk.press();
    t.advance(wait);
    await t.micAnswers(true);
    t.advance(MIN_TALK_MS);
    t.talk.release();
    assert.equal(t.talk.state, 'thinking', 'after ' + wait);
    assert.deepEqual(t.said(), ['talkStart 1 48000', 'talkEnd 1'], 'after ' + wait);
    assert.deepEqual(t.seen.notices, [], 'after ' + wait);
  }
});

test('the hold counts from the newest press', async () => {
  const t = setup({ micOn: false });
  t.talk.press();
  t.advance(250);
  t.talk.release();
  t.advance(50);
  t.talk.press(); // the microphone is still on its way
  t.advance(50);
  await t.micAnswers(true);
  t.advance(200);
  t.talk.release(); // this press lasted 0.25 s: a tap
  assert.deepEqual(t.said(), ['talkStart 1 48000', 'talkCancel 1']);
  assert.deepEqual(t.seen.notices, [HOLD]);
});

test('with the microphone open already, a hold just under 0.3 s is a tap and nothing else', () => {
  const t = setup();
  t.say(MIN_TALK_MS - 1);
  assert.deepEqual(t.seen.notices, [HOLD]);
});

// ---------- the sound ----------

test('sound goes out only while listening', () => {
  const t = setup();
  const before = [];
  for (let k = 1; k <= 10; k++) { t.advance(50); before.push(t.block(k)); } // ten pieces of 50 ms
  assert.deepEqual(t.sent, [], 'nothing leaves before the press');
  t.talk.press();
  assert.deepEqual(t.sent.map((f) => f.id), [1, 1, 1, 1, 1, 1], 'the last 0.3 s before the press: six pieces of 50 ms');
  assert.deepEqual(t.sent.map((f) => f.pcm), before.slice(4).map(toInt16));
  assert.ok(t.sent[0].pcm instanceof Int16Array, 'as 16-bit samples');
  t.sent.length = 0;
  const during = [];
  for (let k = 11; k <= 16; k++) { t.advance(50); during.push(t.block(k)); } // 300 ms in all: a hold, no tap
  assert.deepEqual(t.sent.map((f) => f.pcm), during.map(toInt16));
  t.talk.release();
  assert.deepEqual(t.said(), ['talkStart 1 48000', 'talkEnd 1'], 'the release sent the message and did not take it back');
  t.sent.length = 0;
  t.advance(50);
  t.block(14);
  assert.deepEqual(t.sent, [], 'nothing leaves after the release');
});

test('the 0.3 s before the press are counted in sound, whatever the size of a piece and the rate', () => {
  const t = setup({ rate: 44100 });
  const before = [];
  for (let k = 1; k <= 12; k++) { t.advance(2048 / 44.1); before.push(t.block(k, 2048)); } // the recorder's pieces: 46 ms each
  t.talk.press();
  // 0.3 s are 13230 samples: six whole pieces (12288) fit, a seventh does not
  assert.deepEqual(t.sent.map((f) => f.pcm), before.slice(6).map(toInt16));
});

test('sound from longer ago than 0.3 s is never sent, even when nothing newer came', () => {
  const t = setup();
  for (let k = 1; k <= 10; k++) { t.advance(50); t.block(k); }
  t.advance(200); // the sound stood still for a moment
  t.talk.press();
  assert.deepEqual(t.sent.map((f) => f.pcm[0]), [9, 10].map((k) => toInt16([k / 1000])[0]), 'only what began in the last 0.3 s');

  const long = setup();
  for (let k = 1; k <= 10; k++) { long.advance(50); long.block(k); }
  long.advance(60_000); // the headset was off for a minute
  long.talk.press();
  assert.deepEqual(long.sent, []);
});

test('sound that comes all at once is cut to the newest 0.3 s', () => {
  const t = setup();
  const burst = [];
  for (let k = 1; k <= 20; k++) burst.push(t.block(k)); // a second of sound in one instant: the page had hung
  t.talk.press();
  assert.equal(t.sent.reduce((n, f) => n + f.pcm.length, 0), 14400);
  assert.deepEqual(t.sent.map((f) => f.pcm), burst.slice(14).map(toInt16));
});

test('what went out with one message is not sent again with the next', () => {
  const t = setup();
  for (let k = 1; k <= 4; k++) { t.advance(50); t.block(k); }
  t.talk.press(); // four pieces from before the press go along
  t.advance(50); t.block(5);
  t.advance(50); t.block(6);
  t.talk.release(); // a tap of a tenth of a second
  assert.equal(t.sent.length, 6);
  t.sent.length = 0;
  t.talk.press(); // at once again: nothing new came from the microphone
  assert.deepEqual(t.sent, []);
});

test('sound from before the microphone was closed is never sent', async () => {
  const t = setup();
  for (let k = 1; k <= 6; k++) { t.advance(50); t.block(k); }
  t.talk.sessionEnded(); // closes the microphone
  t.talk.press();
  t.talk.release();
  await t.micAnswers(true); // open again in the same instant, and nothing new recorded yet
  t.talk.press();
  assert.equal(t.talk.state, 'listening');
  assert.deepEqual(t.sent, []);
});

test('understood tells that the bridge has the words of the newest message', () => {
  const t = setup();
  assert.equal(t.talk.understood, false, 'at the start');
  t.talk.press();
  assert.equal(t.talk.understood, false, 'while listening');
  t.advance(1000);
  t.talk.release();
  assert.equal(t.talk.state, 'thinking');
  assert.equal(t.talk.understood, false, 'the bridge has not told the words yet');
  t.talk.heard(1, 'hello', '');
  assert.equal(t.talk.understood, true, 'the words are there and the answer is awaited');
  t.talk.press();
  assert.equal(t.talk.understood, false, 'the next press starts over');
  t.advance(1000);
  t.talk.release();
  t.talk.heard(2, '', '');
  assert.equal(t.talk.understood, false, 'no words, no answer to await');
});

// ---------- letting go ----------

test('release ends the message and waits for the answer', () => {
  const t = setup();
  t.say(1500);
  assert.equal(t.talk.state, 'thinking');
  assert.deepEqual(t.said(), ['talkStart 1 48000', 'talkEnd 1']);
  assert.deepEqual(t.seen.notices, []);
});

test('a tap is taken back and explained', () => {
  const t = setup();
  t.say(MIN_TALK_MS - 1);
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.said(), ['talkStart 1 48000', 'talkCancel 1']);
  assert.deepEqual(t.seen.notices, [HOLD]);
});

test('a tap by hand is told how to talk by hand, and a tap on the page how the page\'s button works', () => {
  const hand = setup();
  hand.talk.press('hand');
  hand.advance(MIN_TALK_MS - 1);
  hand.talk.release();
  assert.deepEqual(hand.seen.notices, [HAND_HOW]);
  const page = setup();
  page.talk.press('page');
  page.advance(MIN_TALK_MS - 1);
  page.talk.release();
  assert.deepEqual(page.seen.notices, [PAGE_HOW]);
});

test('after a late microphone and after nothing understood the hint follows the one who pressed', async () => {
  for (const [by, again] of [['hand', 'Pinch and hold, and say it again.'], ['page', 'Hold the button and say it again.']]) {
    const late = setup({ micOn: false });
    late.talk.press(by);
    late.talk.release();
    await late.micAnswers(true);
    assert.deepEqual(late.seen.notices, ['Mic ready | The microphone was still starting. ' + again], by);
    const none = setup();
    none.talk.press(by);
    none.advance(1500);
    none.talk.release();
    none.talk.heard(1, '', '');
    assert.deepEqual(none.seen.notices, ['Did not catch that | ' + again], by);
  }
});

test('a press that names nobody, or somebody the room does not know, is told as a controller\'s', () => {
  for (const by of [undefined, 'voice', null, 'toString']) {
    const t = setup();
    t.talk.press(by);
    t.advance(MIN_TALK_MS - 1);
    t.talk.release();
    assert.deepEqual(t.seen.notices, [HOLD], String(by));
  }
});

test('the hint takes the newest press that was not refused as held already', () => {
  const t = setup();
  t.talk.press('hand');
  t.talk.press('page'); // the page's button while the hand holds: refused
  t.advance(MIN_TALK_MS - 1);
  t.talk.release();
  assert.deepEqual(t.seen.notices, [HAND_HOW]);
});

test('0.3 s is long enough for a message', () => {
  const t = setup();
  t.say(MIN_TALK_MS);
  assert.equal(t.talk.state, 'thinking');
  assert.deepEqual(t.said(), ['talkStart 1 48000', 'talkEnd 1']);
});

test('the length of a message counts from when listening began, not from the press', async () => {
  const t = setup({ micOn: false });
  t.talk.press();
  t.advance(5000); // the browser's question took five seconds
  await t.micAnswers(true);
  t.advance(100);
  t.talk.release();
  assert.deepEqual(t.said(), ['talkStart 1 48000', 'talkCancel 1'], 'a tenth of a second of listening is a tap');
});

test('a release without a press does nothing', () => {
  const t = setup();
  t.talk.release();
  assert.deepEqual(t.log, []);
  assert.equal(t.talk.state, 'idle');
});

test('a minute is the limit', () => {
  const t = setup();
  t.talk.press();
  t.advance(MAX_TALK_MS - 1);
  assert.equal(t.talk.state, 'listening');
  t.advance(1);
  assert.equal(t.talk.state, 'thinking');
  assert.deepEqual(t.said(), ['talkStart 1 48000', 'talkEnd 1']);
  assert.deepEqual(t.seen.notices, [MINUTE]);
  t.block(1);
  assert.deepEqual(t.sent, [], 'what is said after the minute is not sent');
  t.talk.release(); // the thumb comes off later
  assert.equal(t.talk.state, 'thinking');
  assert.deepEqual(t.said(), ['talkStart 1 48000', 'talkEnd 1']);
});

test('the minute of an earlier message does not end a later one', () => {
  const t = setup();
  t.say(50_000);
  t.talk.press();
  t.advance(15_000); // the first message's minute is over now
  assert.equal(t.talk.state, 'listening');
  assert.deepEqual(t.seen.notices, []);
  assert.deepEqual(t.said(), ['talkStart 1 48000', 'talkEnd 1', 'talkStart 2 48000']);
});

// ---------- the orb's voice ----------

test('pressing while the orb speaks cuts it off', () => {
  const t = setup({ speaking: true });
  for (let k = 1; k <= 6; k++) { t.advance(50); t.block(k); }
  t.talk.press();
  assert.deepEqual(t.log, ['player.stop', 'voiceStop', 'talkStart 1 48000']);
  assert.deepEqual(t.sent, [], 'nothing from before the press goes along: the orb\'s own voice is in it');
});

test('a press tells the bridge to be quiet even when nothing plays yet: a voice on its way must not start', () => {
  const t = setup({ speaking: false });
  t.talk.press();
  assert.deepEqual(t.log, ['player.stop', 'voiceStop', 'talkStart 1 48000']);
});

test('a bridge that cannot speak is not told to be quiet', () => {
  const t = setup({ voice: { hear: true, speak: false, problem: '' } });
  t.talk.press();
  assert.deepEqual(t.log, ['player.stop', 'talkStart 1 48000']);
});

// ---------- a bridge that cannot hear ----------

test('no voice on the bridge: one notice with the bridge\'s reason, no microphone', () => {
  const t = setup({ voice: { hear: false, speak: false, problem: REASON }, micOn: false });
  t.talk.press();
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.seen.notices, ['Voice is not ready | ' + REASON]);
  assert.deepEqual(t.log, ['player.stop'], 'no microphone, and not a word to the bridge');
  assert.deepEqual(t.seen.states, []);
  t.talk.release();
  assert.deepEqual(t.seen.notices.length, 1);
});

test('a bridge that speaks but cannot hear goes quiet at a press, and says why it does not listen', () => {
  const t = setup({ voice: { hear: false, speak: true, problem: 'This engine cannot hear.' }, speaking: true });
  t.talk.press();
  assert.deepEqual(t.log, ['player.stop', 'voiceStop']);
  assert.deepEqual(t.seen.notices, ['Voice is not ready | This engine cannot hear.']);
});

test('not connected: nothing is recorded', () => {
  const t = setup({ voice: { hear: false, speak: false, problem: '' }, micOn: false });
  t.talk.press();
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.seen.notices, [NO_BRIDGE]);
  assert.deepEqual(t.log, ['player.stop']);
});

test('a connection that goes in the moment of the press: nothing is recorded', () => {
  const t = setup({ starts: false });
  for (let k = 1; k <= 6; k++) { t.advance(50); t.block(k); }
  t.talk.press();
  assert.equal(t.talk.state, 'idle');
  t.block(7);
  assert.deepEqual(t.sent, []);
  assert.deepEqual(t.seen.notices, [NO_BRIDGE]);
  assert.deepEqual(t.seen.states, []);
});

test('the bridge is read at every press: voice that came later is used', () => {
  const t = setup({ voice: { hear: false, speak: false, problem: REASON } });
  t.talk.press();
  t.link.voice = CAN;
  t.talk.press();
  assert.equal(t.talk.state, 'listening');
});

// ---------- what comes back ----------

test('what was heard is shown', () => {
  const t = setup();
  t.say(1500);
  t.talk.heard(1, 'hello there', '');
  assert.deepEqual(t.seen.heard, ['hello there']);
  assert.equal(t.talk.state, 'thinking', 'now the answer is awaited');
  assert.deepEqual(t.seen.notices, []);
});

test('nothing understood: back to idle with the notice', () => {
  const t = setup();
  t.say(1500);
  t.talk.heard(1, '', '');
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.seen.notices, [AGAIN]);
  assert.deepEqual(t.seen.heard, []);
});

test('a problem from the bridge is shown', () => {
  const t = setup();
  t.say(1500);
  t.talk.heard(1, '', 'The speech engine took too long.');
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.seen.notices, ['Voice problem | The speech engine took too long.']);
  assert.deepEqual(t.seen.heard, []);
});

test('an answer ends the waiting', () => {
  const t = setup();
  t.say(1500);
  t.talk.heard(1, 'hello', '');
  t.talk.answered();
  assert.equal(t.talk.state, 'idle');
  t.advance(THINK_MS * 2);
  assert.deepEqual(t.seen.notices, [], 'the wait that was running says nothing afterwards');
});

test('an answer to something else does not end the waiting', () => {
  const t = setup();
  t.say(1500);
  t.talk.answered(); // to a typed message: this one's words are not even heard yet
  assert.equal(t.talk.state, 'thinking');
  t.talk.heard(1, 'hello', '');
  t.talk.answered();
  assert.equal(t.talk.state, 'idle');
});

test('no answer in 20 s on top of the message\'s own length ends the waiting with the notice', () => {
  const t = setup();
  t.say(1000);
  t.advance(THINK_MS + 1000 - 1);
  assert.equal(t.talk.state, 'thinking');
  t.advance(1);
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.seen.notices, [NO_ANSWER]);

  const long = setup();
  long.say(40_000); // a long message takes the engine longer
  long.advance(THINK_MS + 40_000 - 1);
  assert.equal(long.talk.state, 'thinking');
  long.advance(1);
  assert.deepEqual(long.seen.notices, [NO_ANSWER]);
});

test('words that were heard do not stretch the wait for the answer', () => {
  const t = setup();
  t.say(1000);
  t.advance(10_000);
  t.talk.heard(1, 'hello', '');
  t.advance(11_000);
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.seen.notices, [NO_ANSWER]);
});

test('words that come after the waiting was given up are still shown', () => {
  const t = setup();
  t.say(1000);
  t.advance(THINK_MS + 1000);
  t.talk.heard(1, 'late words', '');
  assert.deepEqual(t.seen.heard, ['late words']);
  assert.equal(t.talk.state, 'idle');
});

test('the wait for an earlier answer does not end a later one', () => {
  const t = setup();
  t.say(1000);     // its wait ends 21 s after it was let go
  t.advance(15_000);
  t.say(1000);
  t.advance(6_000); // the first wait is over, the second is 6 s old
  assert.equal(t.talk.state, 'thinking');
  assert.deepEqual(t.seen.notices, []);
});

test('a press while the bridge still thinks starts a new message, and the one before still gets its words', () => {
  const t = setup();
  t.say(1500);
  t.talk.press();
  assert.equal(t.talk.state, 'listening');
  t.talk.heard(1, 'first words', '');
  t.talk.answered(); // the answer to the first message
  assert.deepEqual(t.seen.heard, ['first words']);
  assert.equal(t.talk.state, 'listening');
  t.advance(1500);
  t.talk.release();
  assert.equal(t.talk.state, 'thinking');
  t.talk.heard(2, 'second words', '');
  t.talk.answered();
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.seen.heard, ['first words', 'second words']);
  assert.deepEqual(t.said(), ['talkStart 1 48000', 'talkEnd 1', 'talkStart 2 48000', 'talkEnd 2']);
});

test('the answer to an earlier message does not end the waiting for a later one', () => {
  const t = setup();
  t.say(1500);
  t.say(1500);
  t.talk.heard(1, 'first words', '');
  t.talk.answered();
  assert.equal(t.talk.state, 'thinking', 'the second message is still with the bridge');
});

test('the answer to a message whose words were heard does not end the waiting for the next one', () => {
  const t = setup();
  t.say(1500);
  t.talk.heard(1, 'first words', '');
  t.say(1500); // the second message is said before the first is answered
  t.talk.answered(); // the answer to the first
  assert.equal(t.talk.state, 'thinking');
  t.talk.heard(2, 'second words', '');
  t.talk.answered();
  assert.equal(t.talk.state, 'idle');
});

test('an earlier message that was not understood says nothing while a later one is under way', () => {
  const t = setup();
  t.say(1500);
  t.talk.press();
  t.talk.heard(1, '', '');
  assert.deepEqual(t.seen.notices, []);
  assert.equal(t.talk.state, 'listening');
});

test('a problem with an earlier message is shown and leaves the later one alone', () => {
  const t = setup();
  t.say(1500);
  t.talk.press();
  t.talk.heard(1, '', 'The speech engine took too long.');
  assert.deepEqual(t.seen.notices, ['Voice problem | The speech engine took too long.']);
  assert.equal(t.talk.state, 'listening');
});

test('a message the bridge refuses at its start ends the listening', () => {
  const t = setup();
  t.talk.press();
  t.talk.heard(1, '', 'The bridge cannot take sound at this rate.');
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.seen.notices, ['Voice problem | The bridge cannot take sound at this rate.']);
  t.block(1);
  assert.deepEqual(t.sent, []);
  t.talk.release();
  assert.deepEqual(t.said(), ['talkStart 1 48000'], 'neither ended nor taken back: the bridge never took it');
});

// ---------- a microphone that is only muted ----------

test('nothing understood because the microphone was muted: the room says that, and closes the microphone', () => {
  const t = setup();
  t.talk.press();
  t.advance(1500);
  t.mic.onMute(); // the track told `mute` while the room listened
  t.talk.release();
  t.talk.heard(1, '', '');
  assert.deepEqual(t.seen.notices, [MUTED]);
  assert.equal(t.talk.state, 'idle');
  assert.ok(t.log.includes('mic.close'));
  assert.equal(t.mic.on, false);
});

test('a mute that did not cost the words changes nothing', () => {
  const t = setup();
  t.talk.press();
  t.advance(1500);
  t.mic.onMute();
  t.talk.release();
  t.talk.heard(1, 'hello', '');
  assert.deepEqual(t.seen.heard, ['hello']);
  assert.deepEqual(t.seen.notices, []);
  assert.ok(!t.log.includes('mic.close'));
  assert.equal(t.mic.on, true);
});

test('a mute while nobody listens does not count for the next message', () => {
  const t = setup();
  t.mic.onMute();
  t.say(1500);
  t.talk.heard(1, '', '');
  assert.deepEqual(t.seen.notices, [AGAIN]);
});

test('a press on a muted microphone asks for a fresh one', () => {
  const t = setup();
  t.mic.muted = true;
  t.talk.press();
  assert.deepEqual(t.log.slice(-2), ['mic.close', 'mic.open']);
  assert.equal(t.talk.state, 'opening');
});

test('a microphone that is muted when listening starts counts as muted for that message', async () => {
  const t = setup({ micOn: false });
  t.talk.press();
  t.mic.muted = true; // the new microphone came up muted
  await t.micAnswers(true);
  assert.equal(t.talk.state, 'listening');
  t.advance(1500);
  t.talk.release();
  t.talk.heard(1, '', '');
  assert.deepEqual(t.seen.notices, [MUTED]);
  assert.ok(t.log.includes('mic.close'));
});

// ---------- the connection, the session, and the idle microphone ----------

test('the connection dropping ends listening and waiting', () => {
  const t = setup();
  t.talk.press();
  t.advance(500);
  t.talk.offline();
  assert.equal(t.talk.state, 'idle');
  t.block(1);
  assert.deepEqual(t.sent, []);
  t.talk.release();
  assert.deepEqual(t.said(), ['talkStart 1 48000'], 'nothing is sent into a connection that is gone');
  assert.deepEqual(t.seen.notices, [LOST_LISTENING]);

  const waiting = setup();
  waiting.say(1500);
  waiting.talk.offline();
  assert.equal(waiting.talk.state, 'idle');
  waiting.advance(THINK_MS * 2);
  assert.deepEqual(waiting.seen.notices, [LOST_WAITING], 'and no "No answer" later');
});

test('the connection dropping while the microphone opens: nothing listens when it comes', async () => {
  const t = setup({ micOn: false });
  t.talk.press();
  t.talk.offline();
  assert.equal(t.talk.state, 'idle');
  await t.micAnswers(true);
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.said(), []);
  assert.deepEqual(t.seen.notices, [LOST_LISTENING], 'no hint how to talk to a bridge that is gone');
});

test('a bridge that stops hearing in the middle of a message says so, with its reason', () => {
  const t = setup();
  t.talk.press();
  t.advance(500);
  t.talk.offline('The speech engine stopped.');
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.seen.notices, ['Voice is not ready | What you said was not heard. The speech engine stopped.']);

  const waiting = setup();
  waiting.say(1500);
  waiting.talk.offline('The speech engine stopped.');
  assert.equal(waiting.talk.state, 'idle');
  assert.deepEqual(waiting.seen.notices, [], 'the bridge tells about that message itself');
});

test('a connection that drops while nothing is said says nothing', () => {
  const t = setup();
  t.talk.offline();
  t.talk.offline('The speech engine stopped.');
  assert.deepEqual(t.seen.notices, []);
  assert.deepEqual(t.seen.states, []);
});

test('leaving the session takes the message back and closes the microphone', () => {
  const t = setup();
  t.talk.press();
  t.advance(2000);
  t.talk.sessionEnded();
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.log.slice(-2), ['talkCancel 1', 'mic.close']);
  assert.deepEqual(t.seen.notices, []);
  t.talk.release();
  assert.deepEqual(t.said(), ['talkStart 1 48000', 'talkCancel 1']);
});

test('leaving the session while nothing is said closes the microphone', () => {
  const t = setup();
  t.talk.sessionEnded();
  assert.deepEqual(t.log, ['mic.close']);
  assert.deepEqual(t.seen.states, []);
});

test('leaving the session while the microphone opens: it is closed and nothing listens', async () => {
  const t = setup({ micOn: false });
  t.talk.press();
  t.talk.sessionEnded();
  assert.equal(t.talk.state, 'idle');
  assert.equal(t.log.at(-1), 'mic.close');
  await t.micAnswers(true); // even if a microphone still came
  assert.equal(t.talk.state, 'idle');
  assert.deepEqual(t.said(), []);
  assert.deepEqual(t.seen.notices, []);
});

test('leaving the session does not take back a message that is already with the bridge', () => {
  const t = setup();
  t.say(1500);
  t.talk.sessionEnded();
  assert.equal(t.talk.state, 'thinking');
  assert.deepEqual(t.said(), ['talkStart 1 48000', 'talkEnd 1']);
  assert.equal(t.log.at(-1), 'mic.close');
  t.talk.heard(1, 'hello', '');
  assert.deepEqual(t.seen.heard, ['hello']);
});

test('a microphone that the session\'s end closed is not closed again two minutes later', () => {
  const t = setup();
  t.say(1500);
  t.talk.sessionEnded();
  t.advance(MIC_IDLE_MS * 2);
  assert.equal(t.log.filter((line) => line === 'mic.close').length, 1);
});

test('two minutes without talking close the microphone', () => {
  const t = setup();
  t.say(1500);
  t.talk.heard(1, 'hello', '');
  t.talk.answered();
  t.advance(MIC_IDLE_MS - 1);
  assert.ok(!t.log.includes('mic.close'));
  t.advance(1);
  assert.equal(t.log.at(-1), 'mic.close');
  t.advance(MIC_IDLE_MS * 3);
  assert.equal(t.log.filter((line) => line === 'mic.close').length, 1, 'a closed microphone is not closed again');
});

test('a timer that runs a moment before the clock shows two minutes still closes the microphone', () => {
  // In Chrome a setTimeout can run while performance.now() shows 0.1 ms less than its delay.
  const t = setup({ early: 0.1 });
  t.say(1500);
  t.talk.heard(1, 'hello', '');
  t.talk.answered();
  t.advance(MIC_IDLE_MS - 1);
  assert.ok(!t.log.includes('mic.close'));
  t.advance(1);
  assert.equal(t.log.at(-1), 'mic.close');
  t.advance(MIC_IDLE_MS * 3);
  assert.equal(t.log.filter((line) => line === 'mic.close').length, 1);
});

test('talking again starts the two minutes anew', () => {
  const t = setup();
  t.say(1500);
  t.advance(100_000);
  t.say(1500);
  t.advance(100_000);
  assert.ok(!t.log.includes('mic.close'), 'the first message\'s two minutes are over, the second\'s are not');
  t.advance(20_000);
  assert.equal(t.log.filter((line) => line === 'mic.close').length, 1);
});

test('the microphone is not closed under a held button', () => {
  const t = setup();
  t.say(1500);
  t.advance(MIC_IDLE_MS - 1000);
  t.talk.press();
  t.advance(5000); // the two minutes since the first message are over while the second is being said
  assert.ok(!t.log.includes('mic.close'));
  assert.equal(t.talk.state, 'listening');
});

test('a tap, a refused message and a dropped connection start the two minutes too', () => {
  for (const end of ['tap', 'refused', 'offline']) {
    const t = setup();
    t.talk.press();
    t.advance(100);
    if (end === 'tap') t.talk.release();
    if (end === 'refused') t.talk.heard(1, '', 'The bridge cannot take sound at this rate.');
    if (end === 'offline') t.talk.offline();
    t.advance(MIC_IDLE_MS - 1);
    assert.ok(!t.log.includes('mic.close'), end);
    t.advance(1);
    assert.equal(t.log.at(-1), 'mic.close', end);
  }
});

test('a microphone that came after the button was let go closes after two minutes as well', async () => {
  const t = setup({ micOn: false });
  t.talk.press();
  t.talk.release();
  await t.micAnswers(true);
  t.advance(MIC_IDLE_MS - 1);
  assert.ok(!t.log.includes('mic.close'));
  t.advance(1);
  assert.equal(t.log.at(-1), 'mic.close');
});

test('a microphone that came after the connection dropped closes after two minutes as well', async () => {
  const t = setup({ micOn: false });
  t.talk.press();
  t.talk.offline();
  await t.micAnswers(true);
  t.advance(MIC_IDLE_MS);
  assert.equal(t.log.at(-1), 'mic.close');
});

test('every state change is told to the ui once', async () => {
  const t = setup({ micOn: false });
  t.talk.press();                    // opening
  await t.micAnswers(true);          // listening
  t.advance(1500);
  t.talk.release();                  // thinking
  t.talk.heard(1, 'hello', '');      // still thinking
  t.talk.answered();                 // idle
  t.talk.answered();
  t.talk.release();
  t.talk.offline();                  // nothing new
  t.talk.press();
  t.talk.press();                    // listening, told once
  t.talk.offline();                  // idle
  assert.deepEqual(t.seen.states, ['opening', 'listening', 'thinking', 'idle', 'listening', 'idle']);
  assert.equal(t.talk.state, 'idle');
});
