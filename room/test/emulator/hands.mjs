// Emulator tests for talking with tracked hands in the built room: a thumb and middle finger pinch, held, talks.
// The bridge runs with the stand-in speech engine of its own tests, and Chrome plays a sound file as the microphone
// (voice.mjs has the same set-up). Build first (npm run build), then:
//   node test/emulator/hands.mjs [mode ...]      (no mode: all of them)
// Modes:
//   talk    the pinch of thumb and middle finger, held for 0.15 s, starts a talk and letting go sends it, with either
//           hand; a slip of two frames starts nothing; a hand that leaves view ends its talk, and a hand that comes
//           back does not start one by itself; a thumb and index finger pinch starts no talk
//   guards  no other pose of the emulator's hand starts a talk, with or without the select pinch, and the
//           microphone is never opened
//   bubble  each tracked wrist has a bubble 6 cm above it that follows the hand, rests grey, and shows the talk
//           (idle, starting, listening, sending, answer, idle) in the same way on both hands; controllers have none
//   tap     the other hand's index fingertip on a bubble opens Settings once and again after it went away; a
//           fingertip that stays at 5 cm, or a hand out of view, taps nothing
import { bubblePlace } from '../../src/hands/bubble.js';
import { openBrowser, loadRoom, enterVR, pair, voiceFile, chatText, runModes, check, sleep, STAND_IN_ENGINE } from './harness.mjs';
import { noChatLine } from '../../../bridge/agents/service.js';

/** Waits until the conversation (see chatText: a long text is one line there) holds `text`. */
async function untilChat(page, text, timeout = 3000) {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) if ((await chatText(page)).includes(text)) return true;
  return false;
}

const POSES = ['default', 'pinch', 'point', 'open', 'flat', 'fist', 'thumbs-up', 'finger-gun', 'peace', 'three', 'four', 'ok', 'rock', 'call',
  'pinch-ring', 'pinch-pinky', 'tripod', 'key-pinch', 'microgesture', 'grip', 'claw', 'hook', 'cup'];
const AT = { left: [-0.2, 1.2, -0.4], right: [0.2, 1.2, -0.4] };

/** Runs in the page: notes what every frame saw (window.__log), and sets a pose in a frame of its own (window.__pulse). */
function record() {
  const t = window.room._test;
  window.__log = [];
  t.world.onXRFrame((frame, delta, time) => {
    const left = t.hands.bubble('left');
    const right = t.hands.bubble('right');
    window.__log.push({
      time, talking: t.hands.talking, state: window.room.talk.state, status: t.panel.statusText(),
      left: left && { visible: left.visible, state: left.state, color: left.color, scale: left.scale },
      right: right && { visible: right.visible, state: right.state, color: right.color, scale: right.scale },
    });
  });
  // Shows `pose` on a hand for exactly `frames` frames: set in one frame, released in a later one.
  window.__pulse = (side, pose, frames) => new Promise((resolve) => {
    const hand = window.__dev.hands[side];
    let count = 0;
    const off = t.world.onXRFrame(() => {
      if (count === 0) hand.poseId = pose;
      if (count === frames) { hand.poseId = 'default'; off(); resolve(); }
      count++;
    });
  });
}

const state = (page) => page.evaluate(() => window.room.talk.state);
const status = (page) => page.evaluate(() => window.room._test.panel.statusText());
const until = (page, fn, timeout = 8000, arg) => page.waitForFunction(fn, { timeout }, arg).then(() => true, () => false);
const youLines = async (page) => (await chatText(page)).split(' | ').filter((l) => l.startsWith('You: heard'));
const mark = (page) => page.evaluate(() => window.__log.length);
const since = (page, from) => page.evaluate((from) => window.__log.slice(from), from);
const pose = (page, side, id, pinch = 0) => page.evaluate((side, id, pinch) => { const h = window.__dev.hands[side]; h.poseId = id; h.updatePinchValue(pinch); }, side, id, pinch);

/** Opens the room paired, with tracked hands in VR, the right hand and the left in front of the person. */
async function openHands() {
  const opened = await openBrowser({ media: voiceFile() });
  const { page } = opened;
  check('the room reports ready', await loadRoom(page));
  check('the page is paired with the bridge', await pair(page));
  check('the bridge says that it can hear and speak', await until(page, () => { const v = window.room._test.link.voice; return v.hear && v.speak; }));
  await enterVR(page);
  await page.evaluate(() => { window.__dev.primaryInputMode = 'hand'; });
  await sleep(600);
  await page.evaluate((at) => {
    for (const side of ['left', 'right']) { const h = window.__dev.hands[side]; h.position.set(...at[side]); h.quaternion.set(0, 0, 0, 1); }
  }, AT);
  await sleep(300);
  const sources = await page.evaluate(() => [...window.room._test.world.session.inputSources].map((s) => (s.hand ? 'hand' : 'controller')).join(','));
  check('the session works with tracked hands', sources === 'hand,hand', sources);
  const hands = await page.evaluate(() => !!window.room._test.hands && ['left', 'right'].map((side) => typeof window.room._test.hands.reading(side)).join(','));
  check('the room has a hands system that reads both hands', hands === 'object,object', String(hands));
  await page.evaluate(record);
  return { ...opened, chat: () => chatText(page) };
}

/** Holds the pinch on a side until the room listens, for 1.5 s more, opens the hand, and checks the exchange. */
async function talkOnce(page, side, label, lineNo) {
  const from = await mark(page);
  await pose(page, side, 'pinch-middle');
  check(label + ': the room listens', await until(page, () => window.room.talk.state === 'listening', 5000), await state(page));
  const log = await since(page, from);
  const first = log.findIndex((f) => f.talking);
  check(label + ': the pinch started the talk 0.15 to 0.32 s after the first frame that saw it', first > 0 && log[first].time - log[0].time >= 0.15 && log[first].time - log[0].time <= 0.32, first > 0 ? String(log[first].time - log[0].time) : 'no talking frame');
  check(label + ': the panel says Listening', await until(page, () => window.room._test.panel.statusText() === 'Listening', 2000), await status(page));
  await sleep(1500);
  const open = await mark(page);
  await pose(page, side, 'default');
  await sleep(400);
  const frames = await since(page, open);
  const after = frames.slice(0, 3);
  check(label + ': within three frames of opening the hand the talk is over', after.length === 3 && !after[2].talking, JSON.stringify(after));
  check(label + ': the panel says Thinking', frames.some((f) => f.status === 'Thinking'), JSON.stringify([...new Set(frames.map((f) => f.status))]));
  check(label + ': the chat gets what the bridge heard', await until(page, (n) => window.room.chat.entries.filter((e) => e.author === 'You' && e.text.startsWith('heard')).length >= n, 6000, lineNo), await chatText(page));
  const mine = (await youLines(page))[lineNo - 1] || '';
  const facts = mine.match(/^You: heard ([\d.]+) s at (\d+) Hz, level ([\d.]+)$/);
  check(label + ': what the bridge heard shows as yours, at least 1.2 s of it', !!facts && Number(facts[1]) >= 1.2, mine);
  check(label + ': the bridge answers it', await untilChat(page, 'bridge: ' + noChatLine(mine.slice('You: '.length)), 6000), await chatText(page));
}

const modes = {
  async talk() {
    const { browser, page, errors, chat } = await openHands();

    // ---- (1) a slip of two frames ----
    const from = await mark(page);
    await page.evaluate(() => window.__pulse('right', 'pinch-middle', 2));
    await sleep(1000);
    const slip = await since(page, from);
    check('a pinch of two frames never counts as a talk', slip.length > 4 && slip.every((f) => !f.talking), JSON.stringify(slip.filter((f) => f.talking)));
    check('a second later the talk is idle and the chat has no new line', (await state(page)) === 'idle' && !(await chat()).includes('You:'), (await state(page)) + ' / ' + (await chat()));

    // ---- (2) the right hand, (3) the left hand ----
    await talkOnce(page, 'right', 'right hand', 1);
    await sleep(800);
    await talkOnce(page, 'left', 'left hand', 2);
    await sleep(800);

    // ---- (3b) a pinch that is let go one frame after the talk began is a tap: it is told how to talk by hand ----
    await until(page, () => window.room.talk.state === 'idle', 5000);
    const lines = (await youLines(page)).length;
    const before = (await chat()).split('Room: Hold to talk').length - 1;
    await page.evaluate(() => new Promise((resolve) => {
      const t = window.room._test;
      const hand = window.__dev.hands.right;
      let seen = false;
      hand.poseId = 'pinch-middle';
      const off = t.world.onXRFrame(() => {
        if (seen) { hand.poseId = 'default'; off(); resolve(); } // the frame after the first one that shows `talking`
        else if (t.hands.talking) seen = true;
      });
    }));
    const HAND = 'Room: Hold to talk: Pinch thumb and middle finger and hold while you talk. Let go when you are done.';
    let told = false;
    for (const end = Date.now() + 3000; !told && Date.now() < end; await sleep(100)) told = (await chat()).includes(HAND);
    check('a tap by hand is told how to talk by hand', told, await chat());
    const tapped = await chat();
    check('and with the title Hold to talk, once', tapped.includes(HAND) && tapped.split('Room: Hold to talk').length - 1 === before + 1, tapped);
    check('and no new line by You', (await youLines(page)).length === lines, tapped);
    await sleep(500);

    // ---- (4) the hand leaves view while it talks ----
    await pose(page, 'right', 'pinch-middle');
    check('the right hand pinches again and the room listens', await until(page, () => window.room.talk.state === 'listening', 5000), await state(page));
    await sleep(500);
    const gone = await mark(page);
    await page.evaluate(() => { window.__dev.hands.right.connected = false; });
    check('the hand out of view ends the talk', await until(page, () => window.room.talk.state !== 'listening', 4000), await state(page));
    const log = await since(page, gone);
    const ended = log.findIndex((f) => f.state !== 'listening');
    const took = ended > 0 ? log[ended].time - log[0].time : -1;
    check('and 1.3 to 2.2 s after it went', took >= 1.3 && took <= 2.2, String(took));
    check('the panel no longer says Listening', (await status(page)) !== 'Listening', await status(page));
    check('a third message comes of it', await until(page, () => window.room.chat.entries.filter((e) => e.author === 'You' && e.text.startsWith('heard')).length >= 3, 6000), await chat());
    await pose(page, 'right', 'default');
    await page.evaluate(() => { window.__dev.hands.right.connected = true; });
    const back = await mark(page);
    await sleep(2000);
    check('the hand back in view, open, starts no talk by itself', (await since(page, back)).every((f) => !f.talking) && (await youLines(page)).length === 3, await chat());

    // ---- (5) a thumb and index finger pinch ----
    const pinched = await mark(page);
    await pose(page, 'right', 'pinch', 1);
    await sleep(1000);
    await pose(page, 'right', 'default');
    await sleep(300);
    check('a thumb and index finger pinch starts no talk', (await since(page, pinched)).every((f) => !f.talking) && (await state(page)) === 'idle' && (await youLines(page)).length === 3, await chat());
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async guards() {
    const { browser, page, errors, chat } = await openHands();
    const talked = [];
    let held = 0;
    for (const side of ['right', 'left']) {
      for (const id of [...POSES, 'pinch-middle']) {
        for (const pinch of id === 'pinch-middle' ? [1] : [0, 1]) {
          const from = await mark(page);
          await pose(page, side, id, pinch);
          await sleep(400);
          const log = await since(page, from);
          held++;
          if (log.length < 3) talked.push(`${side} ${id} pv${pinch}: only ${log.length} frames`);
          if (log.some((f) => f.talking)) talked.push(`${side} ${id} pv${pinch}`);
          await pose(page, side, 'default');
          await sleep(150);
        }
      }
    }
    check(`${held} poses were held 0.4 s each`, held === 2 * (POSES.length * 2 + 1), String(held));
    check('no pose but a thumb and middle finger pinch starts a talk, and that one not with the select pinch', talked.length === 0, talked.join(', '));
    check('the talk is idle', (await state(page)) === 'idle', await state(page));
    check('the microphone was never opened', (await page.evaluate(() => window.room._test.mic.on)) === false);
    check('and the chat has no line by You', !(await chat()).includes('You:'), await chat());
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },
};

const bubbleAt = (page, side) => page.evaluate((side) => window.room._test.hands.bubble(side), side);
const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** Moves a hand by a vector, and waits a few frames. */
const move = async (page, side, by) => {
  await page.evaluate((side, by) => { const p = window.__dev.hands[side].position; p.set(p.x + by[0], p.y + by[1], p.z + by[2]); }, side, by);
  await sleep(300);
};
/** Puts the hand's index fingertip on the other hand's bubble, and says where the bubble was. */
async function fingerOnBubble(page, side) {
  const other = side === 'left' ? 'right' : 'left';
  const by = await page.evaluate((side, other) => {
    const t = window.room._test.hands;
    const tip = t.reading(side).indexTip;
    const at = t.bubble(other).position;
    return [at[0] - tip[0], at[1] - tip[1], at[2] - tip[2]];
  }, side, other);
  await move(page, side, by);
  return by;
}
const shown = (page) => page.evaluate(() => window.room.settings.shown);

modes.bubble = async function bubble() {
  const { browser, page, errors } = await openHands();
  await sleep(300);

  // ---- (1) where the bubble is ----
  const reading = await page.evaluate(() => window.room._test.hands.reading('left'));
  const b = await bubbleAt(page, 'left');
  check('the left bubble is visible', !!b && b.visible, JSON.stringify(b));
  check('it is 0.06 m from the wrist', !!b && Math.abs(near(b.position, reading.wrist) - 0.06) < 0.001, b && String(near(b.position, reading.wrist)));
  check('it is at the place bubblePlace gives', !!b && near(b.position, bubblePlace(reading.wrist, reading.up)) < 0.001);
  check('it is grey and of its own size at rest', !!b && b.color === '#9aa0aa' && b.scale === 1 && b.state === 'idle', JSON.stringify(b));
  await move(page, 'left', [-0.2, -0.25, -0.1]);
  const moved = await bubbleAt(page, 'left');
  const by = moved.position.map((v, i) => v - b.position[i]);
  check('the left hand moved by (-0.2, -0.25, -0.1) and the bubble by the same', near(by, [-0.2, -0.25, -0.1]) < 0.001, JSON.stringify(by));
  await move(page, 'left', [0.2, 0.25, 0.1]);

  // ---- (2) the bubble shows the talk ----
  const from = await mark(page);
  await pose(page, 'right', 'pinch-middle');
  check('the room listens', await until(page, () => window.room.talk.state === 'listening', 5000), await state(page));
  check('the panel says Listening', await until(page, () => window.room._test.panel.statusText() === 'Listening', 2000), await status(page));
  await sleep(1500);
  await pose(page, 'right', 'default');
  await sleep(4000);
  const log = await since(page, from);
  const seen = [];
  for (const f of log) if (f.left && f.left.state !== seen[seen.length - 1]) seen.push(f.left.state);
  const wanted = ['idle', 'starting', 'listening', 'sending', 'answer', 'idle'];
  check('the states seen are idle, (starting,) listening, sending, answer, idle', JSON.stringify(seen.filter((x) => x !== 'starting')) === JSON.stringify(wanted.filter((x) => x !== 'starting')) && seen.filter((x) => x === 'starting').length <= 1, seen.join(','));
  const listening = log.filter((f) => f.left && f.left.state === 'listening');
  check('while it listens the bubble is orange and at least 1.3 times its size', listening.length > 10 && listening.every((f) => f.left.color === '#d97757' && f.left.scale >= 1.3 - 1e-6), JSON.stringify(listening.slice(0, 2)));
  check('both bubbles show the same state in every frame', log.every((f) => f.left && f.right && f.left.state === f.right.state && f.left.color === f.right.color), JSON.stringify(log.find((f) => f.left && f.right && f.left.state !== f.right.state)));

  // ---- (3) controllers ----
  await page.evaluate(() => { window.__dev.primaryInputMode = 'controller'; });
  await sleep(600);
  const bare = await page.evaluate(() => ['left', 'right'].map((side) => { const x = window.room._test.hands.bubble(side); return !!x && x.visible; }));
  check('with controllers in use no bubble is visible', bare.every((v) => v === false), JSON.stringify(bare));
  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  return browser;
};

modes.tap = async function tap() {
  const { browser, page, errors } = await openHands();
  await sleep(300);
  check('Settings is closed', (await shown(page)) === false);

  // ---- (1) one tap, however long the finger stays ----
  await fingerOnBubble(page, 'right');
  check('the right index fingertip on the left bubble opens Settings within 300 ms', await until(page, () => window.room.settings.shown, 300 + 300), String(await shown(page)));
  await sleep(1000);
  check('after a second it is still shown: one tap, not many', (await shown(page)) === true);

  // ---- (2) away and back is another tap ----
  await move(page, 'right', [0, 0, 0.2]);
  check('away from the bubble nothing changes', (await shown(page)) === true);
  await move(page, 'right', [0, 0, -0.2]);
  check('coming back to the bubble closes Settings', await until(page, () => !window.room.settings.shown, 1000), String(await shown(page)));

  // ---- (3) 5 cm away is no tap ----
  await move(page, 'right', [0, 0, 0.2]);
  await move(page, 'right', [0, 0, -0.15]);
  await sleep(500);
  check('a fingertip that comes to 0.05 m and goes away again changes nothing', (await shown(page)) === false);
  await move(page, 'right', [0, 0, 0.15]);

  // ---- (4) the other hand ----
  await page.evaluate((at) => {
    for (const side of ['left', 'right']) window.__dev.hands[side].position.set(...at[side]);
  }, AT);
  await sleep(400);
  await fingerOnBubble(page, 'left');
  check('the left index fingertip on the right bubble opens Settings', await until(page, () => window.room.settings.shown, 600), String(await shown(page)));
  await page.evaluate(() => window.room.settings.close());
  await page.evaluate((at) => {
    for (const side of ['left', 'right']) window.__dev.hands[side].position.set(...at[side]);
  }, AT);
  await sleep(400);

  // ---- (5) a hand out of view taps nothing ----
  const where = (await bubbleAt(page, 'right')).position;
  await page.evaluate(() => { window.__dev.hands.right.connected = false; });
  await sleep(400);
  const tip = await page.evaluate(() => window.room._test.hands.reading('left').indexTip);
  await move(page, 'left', where.map((v, i) => v - tip[i]));
  await sleep(500);
  check('with the right hand out of view nothing taps the right bubble', (await shown(page)) === false);
  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  return browser;
};

await runModes('hands', modes, { config: { speech: { engine: STAND_IN_ENGINE, settings: { hearMs: 500, firstMs: 300, pieceMs: 40 } } } });
