// Emulator tests for the voice loop in the built room: hold the talk button, talk, hear the orb answer.
// The bridge runs with the stand-in speech engine of its own tests (it "hears" facts about the sound it got and
// "speaks" a tone whose length follows the text), and Chrome plays a sound file as the microphone.
// Build first (npm run build), then:
//   node test/emulator/voice.mjs [mode ...]      (no mode: all of them)
// Modes:
//   talk     in VR, A is held for 1.5 s: the panel says Mic starting, Listening, then Thinking; what the bridge heard shows as
//            "You", the answer shows and is spoken; the orb listens, thinks, speaks and is idle again; every sample
//            the engine made is played; the voice sits on the orb, also after the orb was moved
//   tap      a short tap on A: the hint how to talk, and no message; a tap or a short answer that a slow
//            microphone missed is told as that, not as a wrong way to hold the button
//   stop     A pressed while the orb speaks: silent at once, and the bridge stops making sound
//   menu     the headset's menu comes up while A is held: the message ends there, and no new one starts by itself
//   away     the headset is taken off while A is held: the page gets no more frames, and the message still ends
//   leave    the session ends while A is held: nothing keeps listening, the message is taken back, the microphone
//            is closed, and in the next session talking works again
//   offline  the bridge goes away while the orb speaks, and again while A is held: the orb falls silent, nothing
//            keeps listening, the room says why a press does nothing, and with the bridge back talking works again
//   refused  a browser that does not give the microphone: the page and the panel say so, and nothing hangs
//   desktop  no session: the page's own button, held with the mouse, does the same as A
//   typed    a typed message is answered aloud
import { noChatLine } from '../../../bridge/agents/service.js';
import { openBrowser, loadRoom, enterVR, pair, controllers, voiceFile, chatText, runModes, startBridge, stopBridge, check, sleep, STAND_IN_ENGINE } from './harness.mjs';

const HINT = 'Room: Hold to talk: Hold A or X while you talk, and let go when you are done.';
const NOT_READY = 'Room: Mic ready: The microphone was still starting. Hold A or X and say it again.';
const near = (a, b, tol) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tol);
/** How many samples the stand-in engine speaks for a text (bridge/test/fixtures/fake-engine.js). */
const spokenSamples = (text) => Math.round(Math.min(3, text.length * 0.05) * 22050);

/**
 * Runs in the page before the room's own code:
 * notes which sound node feeds which (window.__wires) and every audio context the page makes (window.__audio),
 * lets a test hold back the session's frames (window.__frames = false, then window.__resumeFrames()), as a
 * headset does that is not on a head: a hidden session gets no frames,
 * and lets a test make the browser take its time over the microphone (window.__micWait, in milliseconds), as a
 * headset may: Chrome's stand-in microphone is there within a few thousandths of a second.
 */
function instrument() {
  if (window.top !== window) return;
  const feeds = window.__wires = new Map(); // node -> the nodes it feeds
  const connect = AudioNode.prototype.connect;
  const disconnect = AudioNode.prototype.disconnect;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (!feeds.has(this)) feeds.set(this, new Set());
    feeds.get(this).add(to);
    return connect.call(this, to, ...rest);
  };
  AudioNode.prototype.disconnect = function (...from) {
    if (from.length === 0) feeds.delete(this); else if (feeds.has(this)) feeds.get(this).delete(from[0]);
    return disconnect.apply(this, from);
  };

  window.__audio = [];
  const RealContext = window.AudioContext;
  window.AudioContext = class extends RealContext { constructor(...a) { super(...a); window.__audio.push(this); } };

  window.__frames = true;
  window.__framesRun = 0;
  const kept = [];
  const request = window.XRSession.prototype.requestAnimationFrame;
  window.XRSession.prototype.requestAnimationFrame = function (callback) {
    return request.call(this, (time, frame) => {
      if (!window.__frames) { kept.push([this, callback]); return; }
      window.__framesRun++;
      callback(time, frame);
    });
  };
  window.__resumeFrames = () => {
    window.__frames = true;
    for (const [session, callback] of kept.splice(0)) session.requestAnimationFrame(callback);
  };

  window.__micWait = 0;
  if (navigator.mediaDevices) {
    const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      if (window.__micWait > 0) await new Promise((done) => setTimeout(done, window.__micWait));
      return ask(constraints);
    };
  }
}

/** Runs in the page: notes what the panel's status line, the orb, the page's button and the player were told. */
function watch() {
  const t = window.room._test;
  const seen = window.__seen = { status: [], orb: [], button: [], look: {}, samples: 0, pieces: 0, loudest: 0, voices: 0, firstAt: null, silentAt: null };
  const add = (list, value) => { if (list[list.length - 1] !== value) list.push(value); };
  const status = t.panel.status.bind(t.panel);
  add(seen.status, t.panel.statusText());
  t.panel.status = (text) => { add(seen.status, text); status(text); };
  const orbState = t.orb.stateSource || (() => t.orb.state);
  t.orb.stateSource = () => { const state = orbState(); add(seen.orb, state); return state; };
  const audio = t.player.audio.bind(t.player);
  t.player.audio = (id, pcm) => { seen.samples += pcm.length; seen.pieces++; if (seen.firstAt === null) seen.firstAt = performance.now(); audio(id, pcm); };
  const start = t.player.start.bind(t.player);
  t.player.start = (id, rate) => { seen.voices++; start(id, rate); };
  // How the orb is drawn in each state: the biggest and the smallest its ball was, how its glow stood to the ball
  // (smallest and largest), and how far the ball turned in how much time.
  let last = null;
  setInterval(() => {
    seen.loudest = Math.max(seen.loudest, t.player.level());
    if (seen.firstAt !== null && seen.silentAt === null && !t.player.speaking) seen.silentAt = performance.now(); // when the voice was over
    const orb = [...t.orb.queries.orbs.entities][0]?.object3D;
    const core = orb && orb.getObjectByName('core');
    const glow = orb && orb.getObjectByName('glow');
    if (!core || !glow) return;
    const now = { state: orbState(), at: performance.now(), turned: core.rotation.y };
    const of = seen.look[now.state] || (seen.look[now.state] = { size: 0, sizeLeast: 1e9, glowLeast: 1e9, glowMost: 0, turned: 0, ms: 0 });
    of.size = Math.max(of.size, core.scale.x);
    of.sizeLeast = Math.min(of.sizeLeast, core.scale.x);
    of.glowLeast = Math.min(of.glowLeast, glow.scale.x / core.scale.x);
    of.glowMost = Math.max(of.glowMost, glow.scale.x / core.scale.x);
    if (last && last.state === now.state) { of.turned += now.turned - last.turned; of.ms += now.at - last.at; }
    last = now;
  }, 20);
  const button = document.getElementById('mic');
  add(seen.button, button.textContent);
  new MutationObserver(() => add(seen.button, button.textContent)).observe(button, { childList: true, characterData: true, subtree: true });
}
const seen = (page) => page.evaluate(() => window.__seen);
const talkState = (page) => page.evaluate(() => window.room.talk.state);
const until = (page, fn, timeout = 8000, arg) => page.waitForFunction(fn, { timeout }, arg).then(() => true, () => false);
/** Waits until the conversation (see chatText: a long text is one line there) holds `text`. */
async function untilChat(page, text, timeout = 3000) {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) if ((await chatText(page)).includes(text)) return true;
  return false;
}

/** Opens the room, pairs it with the bridge and starts watching. options.vr: also enter VR. */
async function openRoom({ vr = true, ...options } = {}) {
  const opened = await openBrowser({ inject: instrument, ...options });
  const { page } = opened;
  check('the room reports ready', await loadRoom(page));
  check('the page is paired with the bridge', await pair(page));
  check('the bridge says that it can hear and speak', await until(page, () => { const v = window.room._test.link.voice; return v.hear && v.speak; }), JSON.stringify(await page.evaluate(() => window.room._test.link.voice)));
  await page.evaluate(watch);
  if (vr) await enterVR(page);
  return { ...opened, ...controllers(page), chat: () => chatText(page) };
}

/** The line of the conversation that starts with `start`, or ''. */
const line = (talk, start) => talk.split(' | ').find((l) => l.startsWith(start)) || '';

/** Checks one spoken exchange: what the bridge heard of a message of about 1.5 s, the answer, and its sound. */
async function checkExchange(page, chat) {
  check('the bridge\'s answer arrives', await until(page, () => window.room.chat.entries.some((e) => e.author === 'bridge' && e.text.startsWith('I heard: heard'))), await chat());
  const talk = await chat();
  const mine = line(talk, 'You: heard');
  const facts = mine.match(/^You: heard ([\d.]+) s at (\d+) Hz, level ([\d.]+)$/);
  const rate = await page.evaluate(() => window.room._test.mic.rate());
  check('what the bridge heard shows as yours', !!facts, talk);
  if (facts) {
    check('it heard about as long as the button was held', Number(facts[1]) >= 1.2 && Number(facts[1]) <= 2.3, facts[1]);
    check('at the rate of the page\'s audio context', Number(facts[2]) === rate && rate >= 8000, facts[2] + ' / ' + rate);
    check('and it was not silence: the microphone\'s sound came through', Number(facts[3]) > 0.02, facts[3]);
  }
  const answer = line(talk, 'bridge: I heard: heard');
  check('the bridge answers in the chat', answer === 'bridge: ' + noChatLine(mine.slice('You: '.length)), answer);
  check('the orb starts to speak', await until(page, () => window.__seen.orb.includes('speaking')), JSON.stringify((await seen(page)).orb));
  check('and is done again', await until(page, () => !window.room._test.player.speaking && window.__seen.samples > 0), JSON.stringify(await seen(page)));
  const now = await seen(page);
  const made = spokenSamples(answer.slice('bridge: '.length));
  check('every sample the engine made was played', now.samples === made, now.samples + ' of ' + made);
  check('the voice could be heard: its level rose over 0', now.loudest > 0.05, String(now.loudest));
  return now;
}

const modes = {
  async talk() {
    const { browser, page, errors, set, chat } = await openRoom({ media: voiceFile() });
    check('before anything is said, talk is idle and the microphone closed', (await talkState(page)) === 'idle' && (await page.evaluate(() => window.room._test.mic.on)) === false);
    // The microphone takes most of a second to start, as a headset's may. Until it is there nothing is heard, and
    // the room has to show that.
    await page.evaluate(() => { window.__micWait = 800; });
    await set('right', 'a-button', 1);
    check('holding A starts the microphone', await until(page, () => window.room.talk.state === 'opening', 2000), await talkState(page));
    const starting = await page.evaluate(() => ({ panel: window.room._test.panel.statusText(), button: document.getElementById('mic').textContent, orb: window.room._test.orb.showing, mic: window.room._test.mic.on }));
    check('while it starts the panel and the page\'s button say so, and the orb shows that the room is busy', starting.panel === 'Mic starting' && starting.button === 'Mic starting' && starting.orb === 'thinking' && starting.mic === false, JSON.stringify(starting));
    check('then the room listens', await until(page, () => window.room.talk.state === 'listening'), await talkState(page));
    check('the panel says Listening', (await page.evaluate(() => window.room._test.panel.statusText())) === 'Listening');
    await page.evaluate(() => { window.__micWait = 0; });
    await sleep(1500);
    await set('right', 'a-button', 0);
    const now = await checkExchange(page, chat);
    check('the panel said that the microphone starts, then Listening, then Thinking, then how the bridge is again', now.status.join(',') === 'Connected,Mic starting,Listening,Thinking,Connected', now.status.join(','));
    check('the orb waited for the microphone, listened, thought, spoke and is idle again', now.orb.join(',') === 'idle,thinking,listening,thinking,speaking,idle', now.orb.join(','));
    check('one voice was played', now.voices === 1, String(now.voices));
    check('the page\'s own button followed along', now.button.join(',') === 'Hold to talk,Mic starting,Listening,Thinking,Hold to talk', now.button.join(','));
    const audio = await page.evaluate(() => window.__audio.map((context) => context.state).join(','));
    check('the microphone and the voice share one audio context, the SDK\'s, and it runs', audio === 'running', audio);
    const look = now.look;
    const told = JSON.stringify(look);
    const speed = (of) => (of && of.ms > 0 ? (of.turned / of.ms) * 1000 : 0); // radians a second
    check('while it listened the orb\'s ball grew with the voice at the microphone', !!look.listening && look.listening.size > 1.3, told);
    check('and shrank again in the pauses of that voice', !!look.listening && look.listening.sizeLeast < 1.2, told);
    check('and while it spoke it grew with its own voice', !!look.speaking && look.speaking.size > 1.3, told);
    check('an idle orb\'s glow keeps to its ball', !!look.idle && look.idle.glowMost - look.idle.glowLeast < 1e-6 * look.idle.glowMost, told);
    check('while it thought the glow breathed on its own', !!look.thinking && look.thinking.glowMost - look.thinking.glowLeast > 0.02 * look.idle.glowMost, told);
    check('and the ball turned about four times as fast as at rest', speed(look.idle) > 0.1 && speed(look.thinking) > 2.5 * speed(look.idle) && speed(look.thinking) < 6 * speed(look.idle), speed(look.idle) + ' and ' + speed(look.thinking) + ' radians a second');
    check('the page\'s log has both lines', await page.evaluate(() => { const log = document.getElementById('log').textContent; return log.includes('You: heard') && log.includes('bridge: I heard: heard'); }));
    check('the microphone stays open for the next message', (await page.evaluate(() => window.room._test.mic.on)) === true);

    // ---- the voice comes from the orb ----
    const where = () => page.evaluate(() => {
      const t = window.room._test;
      const orb = [...t.orb.queries.orbs.entities][0].object3D;
      const at = orb.getWorldPosition(orb.position.clone());
      const voice = t.voice.place;
      return {
        onOrb: !!voice && voice.parent === orb,
        orb: [at.x, at.y, at.z],
        voice: voice ? [voice.panner.positionX.value, voice.panner.positionY.value, voice.panner.positionZ.value] : null,
        near: voice ? voice.getRefDistance() : null, fade: voice ? voice.getRolloffFactor() : null,
      };
    });
    let place = await where();
    check('the voice hangs on the orb', place.onOrb, JSON.stringify(place));
    check('and sounds from where the orb is', !!place.voice && near(place.voice, place.orb, 0.02), JSON.stringify(place));
    check('at full strength up to 2 m, fading gently beyond', place.near === 2 && Math.abs(place.fade - 0.6) < 1e-6, JSON.stringify(place));
    // Every piece of sound the player made leads through the orb's place to the loudspeakers: none goes around it.
    const ways = await page.evaluate(() => {
      const t = window.room._test;
      const out = t.voice.listener.context.destination;
      const feeds = (node) => [...(window.__wires.get(node) || [])];
      const name = (node) => (node === t.voice.bus ? 'bus' : node === t.voice.place.panner ? 'place' : node === out ? 'out' : node.constructor.name);
      const walk = (node, way) => {
        if (node === out) return [way.join('>')];
        const next = feeds(node);
        return next.length ? next.flatMap((to) => walk(to, [...way, name(to)])) : [way.join('>') + '>nowhere'];
      };
      const pieces = [...window.__wires.keys()].filter((node) => node instanceof AudioBufferSourceNode);
      return { pieces: pieces.length, ways: [...new Set(pieces.flatMap((piece) => walk(piece, ['piece'])))] };
    });
    check('every piece of the voice goes through the orb\'s place to the ears, and none around it', ways.pieces > 0 && ways.ways.length === 1 && /^piece>AnalyserNode>bus>place>.*>out$/.test(ways.ways[0]), JSON.stringify(ways));
    await page.evaluate(() => { const orb = [...window.room._test.orb.queries.orbs.entities][0].object3D; orb.position.x -= 0.8; orb.position.y += 0.3; });
    await sleep(600);
    const moved = await where();
    check('after the orb was moved the voice is where the orb is now', !!moved.voice && near(moved.voice, moved.orb, 0.02) && Math.abs(moved.orb[0] - place.orb[0] + 0.8) < 0.02, JSON.stringify(moved));

    // ---- a second message: the microphone is open already, and the sound just before the press goes along ----
    await page.evaluate(() => { window.__seen.samples = 0; window.__seen.orb.length = 0; window.room.chat.entries.length = 0; });
    await set('left', 'x-button', 1);
    check('X on the left hand listens at once', await until(page, () => window.room.talk.state === 'listening', 2000), await talkState(page));
    await sleep(1500);
    await set('left', 'x-button', 0);
    await checkExchange(page, chat);
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async tap() {
    const { browser, page, errors, set, press, chat } = await openRoom({ media: voiceFile() });
    // The first press has to start the microphone, which takes its time here, and is over before it is there.
    await page.evaluate(() => { window.__micWait = 800; });
    await press('right', 'a-button', 120);
    check('a first tap starts the microphone', await until(page, () => window.room._test.mic.on));
    check('and the room says that the microphone was not there yet', await untilChat(page, NOT_READY), await chat());
    check('not that the button was held wrongly', !(await chat()).includes(HINT), await chat());
    await page.evaluate(() => { window.__micWait = 0; });
    await press('right', 'a-button', 120);
    check('a second tap, with the microphone open, is told how to talk', await untilChat(page, HINT), await chat());
    await sleep(600);

    // ---- a short answer, of which a slow microphone catches nothing ----
    // A is held for more than half a second, as for a "yes", and let go in the very moment the room begins to listen.
    // The page lets go itself: this computer draws the room too slowly to time a tenth of a second with a button.
    await page.evaluate(() => {
      window.room._test.mic.close();
      window.room.chat.entries.length = 0;
      window.__micWait = 600;
      const panel = window.room._test.panel;
      const status = panel.status;
      panel.status = (text) => {
        status(text);
        if (text === 'Listening') { panel.status = status; queueMicrotask(() => window.room.talk.release()); }
      };
    });
    await set('right', 'a-button', 1);
    check('with the microphone closed again, a press starts it again', await until(page, () => window.room.talk.state === 'opening', 2000), await talkState(page));
    check('the microphone was there for the last moment only: the room says why nothing came of it', await untilChat(page, NOT_READY, 5000), await chat());
    await set('right', 'a-button', 0);
    await sleep(600);
    const talk = await chat();
    check('and does not say that the button was held wrongly', !talk.includes(HINT), talk);
    check('no message came of any of it', !talk.includes('You:') && !talk.includes('bridge: I heard') && !talk.includes('Did not catch that'), talk);
    check('talk is idle', (await talkState(page)) === 'idle');
    const now = await seen(page);
    check('the bridge was never waited for, and the orb never spoke', !now.status.includes('Thinking') && !now.orb.includes('speaking'), now.status.join(',') + ' / ' + now.orb.join(','));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async stop() {
    const { browser, page, errors, set, chat } = await openRoom({ media: voiceFile() });
    const long = 'a message long enough for three seconds of the stand-in voice, which is its longest';
    await page.evaluate((text) => window.room._test.deliver(text), long);
    check('the orb speaks the answer to a typed message', await until(page, () => window.room._test.player.speaking && window.__seen.samples > 0), JSON.stringify(await seen(page)));
    await sleep(400);
    const pressedAt = Date.now();
    await set('right', 'a-button', 1);
    const silent = await until(page, () => !window.room._test.player.speaking, 300);
    const took = Date.now() - pressedAt;
    check('A pressed while the orb speaks silences it within 0.3 s', silent, silent ? 'silent after ' + took + ' ms' : 'still speaking after ' + took + ' ms');
    check('and the room listens', await until(page, () => window.room.talk.state === 'listening'), await talkState(page));
    await sleep(1200);
    const whole = spokenSamples(noChatLine(long));
    const now = await seen(page);
    check('the bridge stopped making sound: fewer samples came than the whole text has', now.samples > 0 && now.samples < whole, now.samples + ' of ' + whole);
    await set('right', 'a-button', 0);
    check('what was said meanwhile is heard and answered', await until(page, () => window.room.chat.entries.some((e) => e.author === 'bridge' && e.text.startsWith('I heard: heard'))), await chat());
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async menu() {
    const { browser, page, errors, set, chat } = await openRoom({ media: voiceFile() });
    await set('right', 'a-button', 1);
    check('holding A listens', await until(page, () => window.room.talk.state === 'listening'), await talkState(page));
    await sleep(1000);
    await page.evaluate(() => window.__dev.updateVisibilityState('visible-blurred')); // the headset's menu comes up
    check('the message ends there and goes to the bridge', await until(page, () => window.room.talk.state !== 'listening', 2000), await talkState(page));
    check('and is answered', await until(page, () => window.room.chat.entries.some((e) => e.author === 'bridge' && e.text.startsWith('I heard: heard'))), await chat());
    await page.evaluate(() => window.__dev.updateVisibilityState('visible'));
    await sleep(1500);
    check('back in the room with A still down, no new message starts by itself', (await talkState(page)) !== 'listening' && (await chat()).split('You: heard').length - 1 === 1, (await talkState(page)) + ' / ' + (await chat()));
    await set('right', 'a-button', 0);
    await sleep(300);
    await set('right', 'a-button', 1);
    check('a fresh press listens again', await until(page, () => window.room.talk.state === 'listening', 3000), await talkState(page));
    await set('right', 'a-button', 0);
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async away() {
    const { browser, page, errors, set, chat } = await openRoom({ media: voiceFile() });
    await set('right', 'a-button', 1);
    check('holding A listens', await until(page, () => window.room.talk.state === 'listening'), await talkState(page));
    await sleep(1000);
    // The headset comes off the head: the session gives the page no more frames, so nothing looks at the buttons
    // any more, and then it says that it is hidden.
    const frames = () => page.evaluate(() => window.__framesRun);
    await page.evaluate(() => { window.__frames = false; });
    await sleep(100);
    const stood = await frames();
    await sleep(300);
    check('the page gets no more frames', stood > 0 && (await frames()) === stood, stood + ' then ' + (await frames()));
    check('and still listens', (await talkState(page)) === 'listening', await talkState(page));
    await page.evaluate(() => window.__dev.updateVisibilityState('hidden'));
    check('when the session says that it is hidden, the message ends there and goes to the bridge', await until(page, () => window.room.talk.state !== 'listening', 2000), await talkState(page));
    check('and is answered', await until(page, () => window.room.chat.entries.some((e) => e.author === 'bridge' && e.text.startsWith('I heard: heard'))), await chat());
    check('all of that without a frame', (await frames()) === stood, stood + ' then ' + (await frames()));

    // ---- back on the head ----
    await page.evaluate(() => { window.__dev.updateVisibilityState('visible'); window.__resumeFrames(); });
    await sleep(1500);
    check('back on the head the frames run again', (await frames()) > stood, stood + ' then ' + (await frames()));
    check('with A still down, no new message starts by itself', (await talkState(page)) !== 'listening' && (await chat()).split('You: heard').length - 1 === 1, (await talkState(page)) + ' / ' + (await chat()));
    await set('right', 'a-button', 0);
    await sleep(300);
    await set('right', 'a-button', 1);
    check('a fresh press listens again', await until(page, () => window.room.talk.state === 'listening', 3000), await talkState(page));
    await set('right', 'a-button', 0);
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async leave() {
    const { browser, page, errors, set, chat } = await openRoom({ media: voiceFile() });
    await set('right', 'a-button', 1);
    check('holding A listens', await until(page, () => window.room.talk.state === 'listening'), await talkState(page));
    await sleep(800);
    await page.evaluate(() => window.room._test.world.session.end()); // the headset ends the session
    check('the room is out of the session', await until(page, () => window.room.mode === null, 3000));
    await sleep(1500);
    const after = await page.evaluate(() => ({ talk: window.room.talk.state, mic: window.room._test.mic.on, panel: window.room._test.panel.statusText(), orb: window.room._test.orb.showing, button: document.getElementById('mic').textContent, status: document.getElementById('status').textContent }));
    check('nothing listens any more: talk, the orb, the panel and the page\'s button are at rest', after.talk === 'idle' && after.orb === 'idle' && after.panel === 'Connected' && after.button === 'Hold to talk', JSON.stringify(after));
    check('and the microphone is closed', after.mic === false, JSON.stringify(after));
    check('the page says that the room was left: the closing microphone does not write over it', after.status === 'Left the room', after.status);
    check('what was being said is taken back: no message came of it', !(await chat()).includes('You:'), await chat());
    await set('right', 'a-button', 0);
    await sleep(300);
    check('letting go afterwards changes nothing', (await talkState(page)) === 'idle' && !(await chat()).includes('You:'), (await talkState(page)) + ' / ' + (await chat()));

    // ---- the next session ----
    await page.evaluate(() => { window.__seen.samples = 0; window.__seen.orb.length = 0; window.room.chat.entries.length = 0; });
    await enterVR(page);
    await set('right', 'a-button', 1);
    check('in the next session holding A opens the microphone again and listens', await until(page, () => window.room.talk.state === 'listening'), await talkState(page));
    await sleep(1500);
    await set('right', 'a-button', 0);
    await checkExchange(page, chat);
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async offline() {
    const { browser, page, errors, set, press, chat } = await openRoom({ media: voiceFile() });
    const look = () => page.evaluate(() => ({ talk: window.room.talk.state, speaking: window.room._test.player.speaking, panel: window.room._test.panel.statusText(), orb: window.room._test.orb.showing, voice: window.room._test.link.voice }));

    // ---- the bridge goes away while the orb speaks ----
    const long = 'a message long enough for three seconds of the stand-in voice, which is its longest';
    await page.evaluate(() => { Object.assign(window.__seen, { samples: 0, firstAt: null, silentAt: null }); });
    await page.evaluate((text) => window.room._test.deliver(text), long);
    check('the orb speaks the answer to a typed message', await until(page, () => window.room._test.player.speaking && window.__seen.samples > 0), JSON.stringify(await seen(page)));
    await sleep(300);
    stopBridge();
    check('when the bridge goes away the sound that had arrived plays to its end', await until(page, () => !window.room._test.player.speaking, 8000), JSON.stringify(await look()));
    const cut = await seen(page);
    const arrived = cut.samples / 22050;
    check('the orb spoke for as long as the sound that had arrived, less 0.15 s', cut.silentAt !== null && (cut.silentAt - cut.firstAt) / 1000 >= arrived - 0.15, (cut.silentAt - cut.firstAt) / 1000 + ' s for ' + arrived + ' s');
    check('and the voice was cut at the bridge: fewer samples arrived than the engine makes', cut.samples > 0 && cut.samples < spokenSamples(long), cut.samples + ' of ' + spokenSamples(long));
    let now = await look();
    check('and is idle, and the panel says that the bridge is offline', now.orb === 'idle' && now.panel === 'Bridge offline' && !now.voice.hear && !now.voice.speak, JSON.stringify(now));

    // ---- a press while the bridge is away ----
    await press('right', 'a-button', 600);
    check('a press while the bridge is away says why nothing happens', await untilChat(page, 'Room: Not connected: The room is not connected to a bridge that can hear.'), await chat());
    now = await look();
    check('and nothing listens', now.talk === 'idle' && (await page.evaluate(() => window.room._test.mic.on)) === false, JSON.stringify(now));

    // ---- the bridge is back: it has forgotten the room, so the room is paired again ----
    await startBridge();
    check('with the bridge back the page asks for the new code', await until(page, () => !document.getElementById('pair').hidden, 15000));
    check('and is paired again', await pair(page));
    check('the bridge can hear and speak again', await until(page, () => { const v = window.room._test.link.voice; return v.hear && v.speak; }), JSON.stringify(await look()));

    // ---- the bridge goes away while A is held ----
    await set('right', 'a-button', 1);
    check('holding A listens', await until(page, () => window.room.talk.state === 'listening'), await talkState(page));
    await sleep(800);
    stopBridge();
    check('when the bridge goes away nothing keeps listening', await until(page, () => window.room.talk.state === 'idle', 3000), JSON.stringify(await look()));
    check('and the room says that what was said did not arrive', await untilChat(page, 'Room: Connection lost: What you said did not reach the bridge. Say it again when the panel says Connected.'), await chat());
    now = await look();
    check('the orb is idle and the panel says that the bridge is offline', now.orb === 'idle' && now.panel === 'Bridge offline', JSON.stringify(now));
    await set('right', 'a-button', 0);
    await sleep(500);
    check('letting go afterwards changes nothing', (await talkState(page)) === 'idle' && !(await chat()).includes('You: heard'), (await talkState(page)) + ' / ' + (await chat()));

    // ---- and with the bridge back once more, talking works ----
    await startBridge();
    check('the page asks for the code once more', await until(page, () => !document.getElementById('pair').hidden, 15000));
    check('and is paired', await pair(page));
    check('the bridge can hear and speak', await until(page, () => { const v = window.room._test.link.voice; return v.hear && v.speak; }), JSON.stringify(await look()));
    await page.evaluate(() => { window.__seen.samples = 0; window.__seen.orb.length = 0; window.room.chat.entries.length = 0; });
    await set('right', 'a-button', 1);
    check('holding A listens again', await until(page, () => window.room.talk.state === 'listening', 3000), await talkState(page));
    await sleep(1500);
    await set('right', 'a-button', 0);
    await checkExchange(page, chat);
    // While the bridge was away the browser reports the failed connections; nothing else may go wrong.
    const other = errors.filter((e) => !/WebSocket connection to|ERR_CONNECTION_REFUSED|\/ws/.test(e));
    check('no other page errors', other.length === 0, other.slice(0, 5).join(' | '));
    return browser;
  },

  async refused() {
    // No stand-in microphone here: this Chrome has none to give.
    const { browser, page, press, chat } = await openRoom();
    await press('right', 'a-button', 600);
    await until(page, () => window.room.chat.entries.some((e) => e.text.startsWith('Mic problem')));
    const talk = await chat();
    const status = await page.evaluate(() => document.getElementById('status').textContent);
    check('the panel says that the browser did not give the microphone', talk.includes('Room: Mic problem: The browser did not give microphone access: '), talk);
    check('and the page says so too', status.startsWith('Mic failed: ') && status.length > 'Mic failed: '.length, status);
    check('nothing is left hanging: talk is idle and the microphone closed', (await talkState(page)) === 'idle' && (await page.evaluate(() => window.room._test.mic.on)) === false, await talkState(page));
    await press('right', 'a-button', 600);
    await sleep(1500);
    const again = (await chat()).split('Mic problem').length - 1;
    check('a second press asks again and reports again', again === 2, await chat());
    check('no message came of it', !(await chat()).includes('You:'), await chat());
    return browser;
  },

  async desktop() {
    const { browser, page, errors, chat } = await openRoom({ media: voiceFile(), vr: false });
    const button = await page.$('#mic');
    const box = await button.boundingBox();
    check('the page\'s button says how it is used', (await page.evaluate(() => document.getElementById('mic').textContent)) === 'Hold to talk');
    await page.evaluate(() => { window.__micWait = 400; }); // long enough for the page to draw the orb meanwhile
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    check('holding it with the mouse listens', await until(page, () => window.room.talk.state === 'listening'), await talkState(page));
    await page.evaluate(() => { window.__micWait = 0; });
    await sleep(1500);
    await page.mouse.up();
    const now = await checkExchange(page, chat);
    check('the button said that the microphone starts, then Listening, then Thinking, then how it is used again', now.button.join(',') === 'Hold to talk,Mic starting,Listening,Thinking,Hold to talk', now.button.join(','));
    check('the orb waited for the microphone, listened, thought, spoke and is idle again', now.orb.join(',') === 'idle,thinking,listening,thinking,speaking,idle', now.orb.join(','));

    const finger = await page.evaluate(() => {
      const button = document.getElementById('mic');
      const style = getComputedStyle(button);
      const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      button.dispatchEvent(menu);
      return { action: style.touchAction, select: style.userSelect, menu: menu.defaultPrevented };
    });
    check('a finger held on the button neither scrolls the page, nor selects its text, nor brings a menu up', finger.action === 'none' && finger.select === 'none' && finger.menu === true, JSON.stringify(finger));

    // Only the main mouse button talks.
    await page.mouse.down({ button: 'right' });
    await sleep(500);
    check('the right mouse button does not talk', (await talkState(page)) === 'idle', await talkState(page));
    await page.mouse.up({ button: 'right' });

    // Sliding off the button lets go as well.
    await page.evaluate(() => { window.room.chat.entries.length = 0; });
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    check('held again, it listens again', await until(page, () => window.room.talk.state === 'listening', 3000), await talkState(page));
    await sleep(800);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height + 200, { steps: 4 });
    check('sliding off the button ends the message', await until(page, () => window.room.talk.state !== 'listening', 2000), await talkState(page));
    await page.mouse.up();
    check('and it is answered', await until(page, () => window.room.chat.entries.some((e) => e.author === 'bridge' && e.text.startsWith('I heard: heard'))), await chat());

    // A touch that the browser takes away (for a gesture of its own) lets go as well.
    await until(page, () => window.room.talk.state === 'idle');
    await page.evaluate(() => { window.room.chat.entries.length = 0; });
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    check('held once more, it listens', await until(page, () => window.room.talk.state === 'listening', 3000), await talkState(page));
    await sleep(800);
    await page.evaluate(() => document.getElementById('mic').dispatchEvent(new PointerEvent('pointercancel', { bubbles: true })));
    check('a touch that the browser takes away ends the message', await until(page, () => window.room.talk.state !== 'listening', 2000), await talkState(page));
    await page.mouse.up();
    check('and it is answered too', await until(page, () => window.room.chat.entries.some((e) => e.author === 'bridge' && e.text.startsWith('I heard: heard'))), await chat());

    // A window that loses focus under a finger that is still down lets go as well.
    await until(page, () => window.room.talk.state === 'idle');
    await page.evaluate(() => { window.room.chat.entries.length = 0; });
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    check('held once more, it listens', await until(page, () => window.room.talk.state === 'listening', 3000), await talkState(page));
    await sleep(800);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    check('a window that loses focus ends the message within 2 s', await until(page, () => window.room.talk.state !== 'listening', 2000), await talkState(page));
    check('and it is answered', await until(page, () => window.room.chat.entries.some((e) => e.author === 'bridge' && e.text.startsWith('I heard: heard'))), await chat());
    await page.mouse.up();

    // A click of 100 ms is a tap: it is told how this button works.
    await until(page, () => window.room.talk.state === 'idle');
    await page.evaluate(() => { window.room.chat.entries.length = 0; });
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await sleep(100);
    await page.mouse.up();
    check('a click of 100 ms is told how the button works', await untilChat(page, 'Room: Hold to talk: Hold the button while you talk, and let go when you are done.'), await chat());
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async typed() {
    const { browser, page, errors, chat } = await openRoom({ vr: false });
    await page.type('#msg', 'hello orb');
    await page.keyboard.press('Enter');
    check('the bridge answers the typed message', await untilChat(page, 'bridge: ' + noChatLine('hello orb'), 8000), await chat());
    check('and the orb speaks the answer', await until(page, () => window.__seen.orb.includes('speaking')), JSON.stringify(await seen(page)));
    check('to its end', await until(page, () => !window.room._test.player.speaking && window.__seen.samples > 0), JSON.stringify(await seen(page)));
    const now = await seen(page);
    check('every sample the engine made was played', now.samples === spokenSamples(noChatLine('hello orb')), now.samples + ' of ' + spokenSamples(noChatLine('hello orb')));
    check('the orb thought while the voice was being made, spoke, and is idle again, without listening', now.orb.join(',') === 'idle,thinking,speaking,idle', now.orb.join(','));
    check('the microphone was never opened', (await page.evaluate(() => window.room._test.mic.on)) === false);
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },
};

// hearMs: the stand-in takes a moment to "hear", so that the thinking can be seen. firstMs: and a moment before its
// first sound, as a real engine does: what the orb shows meanwhile can be seen too. pieceMs: it makes sound two and
// a half times as fast as it plays, so a stop comes while it is still at it.
await runModes('voice', modes, { config: { speech: { engine: STAND_IN_ENGINE, settings: { hearMs: 500, firstMs: 300, pieceMs: 40 } } } });
