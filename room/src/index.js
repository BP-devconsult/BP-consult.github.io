import { AudioContext as SdkAudio, World, DomeGradient } from '@iwsdk/core';
import projectOptions from 'virtual:iwsdk-project';
import { ControlsSystem } from './controls-system.js';
import { HandleSystem } from './handle-system.js';
import { createBox } from './keyboard/box.js';
import { mountKeyboardFrame } from './keyboard/frame.js';
import { createKeyboard } from './keyboard/recipe.js';
import { createReporter } from './keyboard/report.js';
import { createWaits } from './keyboard/waits.js';
import { createLink } from './link.js';
import { awake, createMic } from './mic.js';
import { createMicFirst } from './mic-first.js';
import { OrbSystem } from './orb-system.js';
import { createPageUi } from './page-ui.js';
import { PanelSystem } from './panel-system.js';
import { applyRenderQuality, drawingReport, renderQuality } from './render-quality.js';
import { SpaceSystem } from './space-system.js';
import { SPACES, nextSpace, spaceNames } from './spaces.js';
import { VoiceSystem } from './voice-system.js';
import { createVoicePlayer } from './voice/player.js';
import { createRoomVoice } from './voice/room-voice.js';
import { createTalk, TALK_STATUS } from './voice/talk.js';
import { sessionSupport, wireSession, withoutSessionFeature } from './xr-launch.js';

const query = new URLSearchParams(location.search);
if (query.get('layers') === '0') withoutSessionFeature('layers');
// Lines for the bridge's kbtest.log (keyboard/report.js): each keyboard use, and how each session draws.
const report = createReporter(location);

const world = await World.create(document.getElementById('scene-container'), projectOptions);
// Sharp text: no foveation and a higher render scale, set before any session starts (render-quality.js).
applyRenderQuality(world.renderer.xr, renderQuality(query));
world.registerSystem(SpaceSystem);
world.registerSystem(OrbSystem);
world.registerSystem(PanelSystem);
world.registerSystem(ControlsSystem);
world.registerSystem(HandleSystem);
world.registerSystem(VoiceSystem);
const spaces = world.getSystem(SpaceSystem);
const orb = world.getSystem(OrbSystem);
const panel = world.getSystem(PanelSystem);
const controls = world.getSystem(ControlsSystem);
const handle = world.getSystem(HandleSystem);
const voiceOut = world.getSystem(VoiceSystem);

const page = createPageUi({
  spaces: spaceNames.map((name) => ({ name, label: SPACES[name].label })),
  onEnter: (kind) => micFirst.press(kind),
  onSpace: (name) => setSpace(name),
  onFloor: () => setFloor(!spaces.floor),
  onTalk: (held) => roomVoice.hold(held),
  onPair: (code) => link.connect(code),
  onChat: (text) => deliver(text),
  inSession: () => world.session != null,
});
// The space and the floor are changed here and nowhere else, whoever asks: the page's toolbar, a controller button,
// the bridge or a room.* call. So the toolbar always shows the room as it is.
function setSpace(name) {
  const known = spaces.setEnvironment(name);
  page.showSpace(spaces.space);
  return known;
}
function setFloor(on) {
  const shown = spaces.setFloor(on);
  page.showFloor(shown);
  return shown;
}
// The panel's status line says what the talk button is doing while it does something (also that the microphone is
// still starting), and else how the bridge is.
let linkStatus = '';
let talkStatus = '';
function showStatus() { panel.status(talkStatus || linkStatus); }
function setLinkStatus(text) { linkStatus = text; showStatus(); }
const sessionName = (kind) => (kind === 'ar' ? 'Passthrough' : 'VR');
// What the person needs to know in the headset, where the page's toolbar cannot be seen. Said once, at the first start.
const HOW_TO = [
  'To type: point at the message box below and pull the trigger, or pinch.',
  'To move this panel: point at the grey bar under it and hold the trigger or a pinch. Same for the orb.',
  'A or X: hold and talk. B or Y: next space. Right stick: scroll.',
];
let toldHow = false;
const session = wireSession(world, {
  onStart(mode, xrSession) {
    page.setStatus(sessionName(mode));
    // How sharp the session really draws: the browser may give less than the render scale that was asked for.
    report(drawingReport(query, world.renderer.xr.getBaseLayer()));
    if (!toldHow) { toldHow = true; for (const line of HOW_TO) panel.say('Room', line); }
    // The raw events of the session, not the SDK's polled clicks: the keyboard only opens for a focus() that
    // happens inside the trigger pull itself.
    xrSession.addEventListener('select', (e) => keyboard.select(panel.barHovered(e.inputSource ? e.inputSource.handedness : undefined)));
    xrSession.addEventListener('visibilitychange', () => {
      keyboard.visibility(xrSession.visibilityState);
      // The headset's menu is up, or the headset is off the head: nobody holds the talk button on purpose now.
      if (xrSession.visibilityState !== 'visible') roomVoice.hold(false);
    });
    // A session that opened right after the page's microphone question: the keyboard watches typing in it.
    keyboard.sessionStarted(xrSession, mode, { afterQuestion: micFirst.answerBefore() !== null });
  },
  onEnd() {
    keyboard.sessionEnded();
    talk.sessionEnded(); // closes the microphone, which tells the page so
    page.setStatus('Left the room');
  },
  onRefused(kind) {
    // A tap spent on the microphone question no longer starts VR: the answer is known now, so one more press does.
    const answer = micFirst.answerBefore();
    page.setStatus(answer === 'granted'
      ? `The microphone is set. Press Enter ${kind === 'ar' ? 'passthrough' : 'VR'} again.`
      : sessionName(kind) + ' did not start. Press the button again.');
    // If the tap on the frame's button did not count as a tap on this page, this page's own buttons will. Not after
    // the question: that tap was only spent, the frame's button works again, and the keyboard needs the tap there.
    if (answer === null) page.showOwnEnterButtons(true);
    keyboard.startFailed(kind);
  },
});

// The microphone question, asked in the flat page before VR (mic-first.js): Quest Browser cannot ask it inside VR.
const micFirst = createMicFirst({
  permissions: navigator.permissions,
  getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
  busy: () => world.session != null || world.sessionRequestPending === true,
  enter: (kind) => session.enter(kind),
  say: (text) => page.setStatus(text),
});

// ---------- the Quest keyboard (keyboard/recipe.js tells how and why) ----------
const waits = createWaits(() => performance.now());
setInterval(waits.run, 100);
const box = createBox(document, {
  onInput: (value) => keyboard.boxInput(value),
  onComposition: (data) => keyboard.boxComposition(data),
  onKey: (code, isEnter) => keyboard.boxKey(code, isEnter),
});
const frame = mountKeyboardFrame({
  container: document.getElementById('ui'),
  isPresenting: () => world.session != null,
  onEnter: (kind) => micFirst.press(kind),
  onMessage: (message) => keyboard.frameMessage(message),
  showOwnEnterButtons: (on) => page.showOwnEnterButtons(on),
});
const keyboard = createKeyboard({
  box, frame,
  doc: {
    hasFocus: () => document.hasFocus(),
    visibilityState: () => document.visibilityState,
    // Puts the focus back on the page itself, where it was before every round of the headset test.
    dropFocus() { const a = document.activeElement; if (a && a !== document.body) a.blur(); },
  },
  session: () => world.session || null,
  browser: () => { const ua = navigator.userAgent; return (ua.match(/OculusBrowser\/[\d.]+/) || ua.match(/Chrome\/[\d.]+/) || ['unknown'])[0]; },
  after: waits.after, cancel: waits.cancel, now: () => performance.now(),
  ui: { typing: (text, active) => panel.typing(text, active), notice: (title, body) => panel.notice(title, body) },
  send: (text) => deliver(text),
  report,
});
// Key presses that reach this page after the frame's box took over mean the browser still sends the keyboard here.
addEventListener('keydown', () => keyboard.pageKey(), true);
// The waits and the look at the page's box run on the timer above and on every frame of a session.
world.onXRFrame(() => { waits.run(); keyboard.poll(); });

// ---------- the bridge ----------
const link = createLink({
  WebSocketCtor: window.WebSocket,
  storage: window.localStorage,
  loc: location,
  ui: {
    status: (text) => page.setStatus(text),
    log: (who, text) => page.log(who, text),
    askForCode(message) { page.askForCode(message); setLinkStatus('Not paired'); },
    connected() { page.connected(); setLinkStatus('Connected'); },
    offline(seconds) { page.offline(seconds); setLinkStatus('Bridge offline'); },
    voice: (state) => roomVoice.bridge(state),
  },
  room: {
    say(agent, text) { panel.say(agent, text); roomVoice.said(); },
    notice: (title, body) => panel.notice(title, body),
    setEnvironment: (name) => setSpace(name),
    heard: (id, text, problem) => roomVoice.heard(id, text, problem),
    voiceStart: (id, rate) => roomVoice.voiceStart(id, rate),
    voiceAudio: (id, pcm) => roomVoice.voiceAudio(id, pcm),
    voiceEnd: (id, problem) => roomVoice.voiceEnd(id, problem),
  },
  later: (ms, fn) => setTimeout(fn, ms),
});

// ---------- talking: the microphone, push-to-talk, the orb's voice, and the controller buttons ----------
const mic = createMic({
  getUserMedia: (constraints) => (navigator.mediaDevices
    ? navigator.mediaDevices.getUserMedia(constraints)
    : Promise.reject(new Error('this page may not use the microphone (that needs an https address)'))),
  // The SDK's own audio context (three.js keeps one for the page), so that the room has one and not two.
  audioContext: () => awake(SdkAudio.getContext()),
  // The recorder runs on the audio thread, so the browser loads it by its address. It lies beside this page.
  workletUrl: new URL('./capture-worklet.js', location.href).href,
  inSession: () => world.session != null,
  later: (ms, fn) => setTimeout(fn, ms),
  ui: { status: (text) => page.setStatus(text), notice: (title, body) => panel.notice(title, body) },
});
// The voice plays into the voice system's bus, which lets it come from the orb.
const player = createVoicePlayer({ context: () => SdkAudio.getContext(), output: () => voiceOut.bus });
const talk = createTalk({
  mic, link, player,
  now: () => performance.now(),
  later: (ms, fn) => setTimeout(fn, ms),
  ui: {
    state(name) {
      talkStatus = TALK_STATUS[name] || '';
      showStatus();
      page.showTalk(name);
    },
    notice: (title, body) => panel.notice(title, body),
    // What the person said, as the bridge understood it: shown like a message they typed.
    heard(text) { page.log('You', text); panel.say('You', text); },
  },
});
const roomVoice = createRoomVoice({ talk, player, link, mic, notice: (title, body) => panel.notice(title, body), now: () => performance.now() });
orb.stateSource = roomVoice.orbState;
orb.source = roomVoice.orbLevel;
controls.bind({
  talk: (held) => roomVoice.hold(held),
  nextSpace: () => setSpace(nextSpace(spaces.space)),
  scroll: (step) => panel.scroll(step),
});

/**
 * A message the person typed, with the Quest keyboard or in the page's box, goes to the bridge.
 * If it cannot be sent, the room shows it, so the typing is not lost.
 */
function deliver(text) {
  const sent = window.room.onSend ? window.room.onSend(text) !== false : false;
  if (sent) panel.say('You', text);
  else if (link.isDemo) panel.notice('Not connected', 'You typed: ' + text + '\n\nThis page is the demo without a bridge, so it was not sent.');
  else panel.notice('Not connected', 'You typed: ' + text + '\n\nThe bridge is not connected, so it was not sent. To connect, pair on the page outside VR.');
  return sent;
}

// A small API for the bridge link, the flat page and the tests.
window.room = {
  ready: true,
  get space() { return spaces.space; },
  get floor() { return spaces.floor; },
  get mode() { return session.mode; },
  setEnvironment: setSpace,
  setFloor,
  chat: panel.chat,
  say: (author, text) => panel.say(author, text),
  notice: (title, body) => panel.notice(title, body),
  /** The talk button: press() while it is held, release() when it is let go. state: 'idle', 'opening', 'listening' or 'thinking'. */
  talk: { get state() { return talk.state; }, press: () => roomVoice.hold(true), release: () => roomVoice.hold(false) },
  /** Gets every message the person typed; false means it could not be sent. The bridge link, unless a test sets its own. */
  onSend: link.isDemo ? null : link.sendChat,
  // Looks into the scene for the emulator tests.
  _test: {
    world,
    orb,
    panel,
    handle,
    keyboard,
    frame,
    box,
    link,
    deliver,
    mic,
    player,
    voice: voiceOut,
    dome() {
      const root = world.activeLevel.value;
      const read = (key) => Array.from(root.getVectorView(DomeGradient, key));
      return { sky: read('sky'), equator: read('equator'), ground: read('ground') };
    },
  },
};

const support = await sessionSupport();
page.setSupport(support);
frame.setSupport(support);
page.setStatus(support.vr || support.ar ? 'Ready' : 'No headset found (desktop preview)');
if (link.isDemo) { page.hideLink(); setLinkStatus('Demo'); } else link.connect();
