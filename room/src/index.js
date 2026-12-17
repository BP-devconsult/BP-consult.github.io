import { AudioContext as SdkAudio, World, DomeGradient } from '@iwsdk/core';
import projectOptions from 'virtual:iwsdk-project';
import { ControlsSystem } from './controls-system.js';
import { HandleSystem } from './handle-system.js';
import { FrameSystem } from './frame-system.js';
import { registerAgents } from './agents/register.js';
import { registerViewer } from './viewer/register.js';
import { createWindowModel } from './windows/model.js';
import { createWindowKeeper } from './windows/keeper.js';
import { createTextTarget } from './text-target.js';
import { createSettingsBridge } from './settings-bridge.js';
import { createSettingsControls } from './viewer/settings-controls.js';
import { RoomsWindowSystem } from './rooms-window-system.js';
import { createSwitcher } from './windows/switcher.js';
import { S13_ROOM, createS13Judge, s13Placements } from './windows/s13.js';
import { addPictures } from './s13-pictures.js';
import { newId, nowTime } from '../../shared/ids.js';
import { createBox } from './keyboard/box.js';
import { mountKeyboardFrame } from './keyboard/frame.js';
import { createKeyboard } from './keyboard/recipe.js';
import { createReporter } from './keyboard/report.js';
import { createWaits } from './keyboard/waits.js';
import { HandsSystem } from './hands-system.js';
import { createFrameMeter } from './frame-meter.js';
import { createLink, REASONS } from './link.js';
import { awake, createMic } from './mic.js';
import { HOW_TO } from './controls-list.js';
import { createMicFirst } from './mic-first.js';
import { OrbSystem } from './orb-system.js';
import { createPageUi } from './page-ui.js';
import { PanelSystem } from './panel-system.js';
import { applyRenderQuality, drawingReport, renderQuality } from './render-quality.js';
import { SettingsSystem } from './settings-system.js';
import { SpaceSystem } from './space-system.js';
import { SPACES, spaceNames } from './spaces.js';
import { VoiceSystem } from './voice-system.js';
import { createVoicePlayer } from './voice/player.js';
import { createVoiceChoice, playNote, RESTART_BRIDGE } from './voice/voice-choice.js';
import { createViewerCheck } from './viewer/bridge-check.js';
import { createRoomVoice } from './voice/room-voice.js';
import { createTalk, TALK_STATUS } from './voice/talk.js';
import { sessionSupport, wireSession, withoutSessionFeature } from './xr-launch.js';

const query = new URLSearchParams(location.search);
const s13 = query.get('s13') === '1'; // the page for check S13: twenty picture windows and the frame meter, no bridge
if (query.get('layers') === '0') withoutSessionFeature('layers');
// Lines for the bridge's kbtest.log (keyboard/report.js): each keyboard use, and how each session draws.
const report = createReporter(location);

const world = await World.create(document.getElementById('scene-container'), projectOptions);
// Sharp text: no foveation and a higher render scale, set before any session starts (render-quality.js).
applyRenderQuality(world.renderer.xr, renderQuality(query));
world.registerSystem(SpaceSystem);
world.registerSystem(OrbSystem);
world.registerSystem(PanelSystem);
world.registerSystem(SettingsSystem);
world.registerSystem(ControlsSystem);
world.registerSystem(HandleSystem);
world.registerSystem(FrameSystem);
world.registerSystem(RoomsWindowSystem);
world.registerSystem(VoiceSystem);
world.registerSystem(HandsSystem);
const spaces = world.getSystem(SpaceSystem);
const orb = world.getSystem(OrbSystem);
const panel = world.getSystem(PanelSystem);
const settings = world.getSystem(SettingsSystem);
const controls = world.getSystem(ControlsSystem);
const handle = world.getSystem(HandleSystem);
const frames = world.getSystem(FrameSystem);
const roomsWindow = world.getSystem(RoomsWindowSystem);
const windows = createWindowModel({ now: () => nowTime(), newId: () => newId('placement') });
const voiceOut = world.getSystem(VoiceSystem);
const hands = world.getSystem(HandsSystem);

const page = createPageUi({
  spaces: spaceNames.map((name) => ({ name, label: SPACES[name].label })),
  onEnter: (kind) => micFirst.press(kind),
  onSpace: (name) => setSpace(name),
  onFloor: () => setFloor(!spaces.floor),
  onTalk: (held) => roomVoice.hold(held, 'page'),
  onPair: (code) => link.connect(code),
  onChat: (text) => textTarget.send(text),
  inSession: () => world.session != null,
});
// The space and the floor are changed here and nowhere else, whoever asks: the page's toolbar, a controller button,
// the bridge or a room.* call. So the toolbar always shows the room as it is.
function setSpace(name) {
  const known = spaces.setEnvironment(name);
  page.showSpace(spaces.space);
  settings.showSpace(spaces.space);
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
// What the person needs to know in the headset, where the page's toolbar cannot be seen: the four lines of HOW_TO.
// Said once, at the first start.
let toldHow = false;
// The frame meter (rule X-3), only behind ?fps=1: its numbers go into the panel's title once a second and into the
// keyboard log every ten seconds and when the session ends. Numbers only.
const meter = query.get('fps') === '1' || s13 ? createFrameMeter() : null;
const METER_TITLE_S = 1;
const METER_LOG_S = 10;
let meterTitleAt = null; // the frame clock's time of the last title and log write; null until the session's first frame
let meterLogAt = null;
let meterOn = false;
// `ended`: the session is over, so the meter starts from nothing; else it counts on, and only the slowest frame and the longest run start anew.
function meterLine(ended) {
  if (meter.fps > 0) report(meter.line()); // a stretch with no whole second leaves no line
  if (ended) meter.reset(); else meter.logged();
}
const session = wireSession(world, {
  onStart(mode, xrSession) {
    page.setStatus(sessionName(mode));
    if (meter) { meter.reset(); meterOn = true; meterTitleAt = meterLogAt = null; }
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
    handle.sessionStarted();
    frames.sessionStarted();
    keyboard.sessionStarted(xrSession, mode, { afterQuestion: micFirst.answerBefore() !== null });
  },
  onEnd() {
    if (meter && meterOn) { meterOn = false; meterLine(true); }
    keyboard.sessionEnded();
    settings.close();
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
  needed: () => !link.isDemo, // asked at a press, never while micFirst is made: link does not exist yet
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
  ui: { typing: (text, active) => textTarget.typing(text, active), notice: (title, body) => panel.notice(title, body) },
  send: (text) => textTarget.send(text),
  report,
});
// Key presses that reach this page after the frame's box took over mean the browser still sends the keyboard here.
addEventListener('keydown', () => keyboard.pageKey(), true);
// The waits and the look at the page's box run on the timer above and on every frame of a session.
world.onXRFrame((frame, delta, time) => {
  waits.run(); keyboard.poll();
  const verdict = s13Judge ? s13Judge.frame(time) : null;
  if (verdict) { panel.notice('Check S13', verdict.text); report(verdict.line); }
  if (!meter || !meterOn) return;
  meter.frame(time); // the SDK's own clock, in seconds and not capped
  if (meterTitleAt === null) meterTitleAt = meterLogAt = time;
  if (time - meterTitleAt >= METER_TITLE_S && meter.fps > 0) { meterTitleAt = time; panel.title(meter.text()); }
  if (time - meterLogAt >= METER_LOG_S) { meterLogAt = time; meterLine(false); }
});

// ---------- the bridge ----------
const viewerCheck = createViewerCheck();
const link = createLink({
  WebSocketCtor: window.WebSocket,
  storage: window.localStorage,
  loc: location,
  ui: {
    status: (text) => page.setStatus(text),
    log: (who, text) => page.log(who, text),
    askForCode(message) { page.askForCode(message); setLinkStatus('Not paired'); voiceChoice.offline(); },
    connected() { page.connected(); setLinkStatus('Connected'); },
    offline(seconds) { page.offline(seconds); setLinkStatus('Bridge offline'); voiceChoice.offline(); },
    voice(state) { roomVoice.bridge(state); showVoices(); },
    problem: (sentence) => page.log('Room', sentence),
    ready(features) {
      // A bridge older than the room is told to the person once, in the chat and on the page.
      const voiceOld = voiceChoice.ready(features);
      // The same sentence once: an older bridge that also lacks the viewer is not told twice.
      const viewerOld = viewerCheck.ready(features);
      if (voiceOld || viewerOld) { panel.say('Room', RESTART_BRIDGE); page.log('Room', RESTART_BRIDGE); }
    },
  },
  room: {
    say(agent, text, sessionId) { if (!sessionId) panel.say(agent, text); roomVoice.said(); },
    notice: (title, body) => panel.notice(title, body),
    setEnvironment: (name) => setSpace(name),
    heard: (id, text, problem) => roomVoice.heard(id, text, problem),
    voiceStart: (id, rate) => roomVoice.voiceStart(id, rate),
    voiceAudio: (id, pcm) => roomVoice.voiceAudio(id, pcm),
    voiceEnd(id, problem) {
      roomVoice.voiceEnd(id, problem);
      // The chat is out of sight while Settings is open: the voice's problem shows there too.
      if (problem && settings.shown) settings.showVoices(voiceChoice.voices, voiceChoice.chosen, problem);
    },
    voices: (list, voiceId) => voiceChoice.list(list, voiceId),
  },
  later: (ms, fn) => setTimeout(fn, ms),
});
const voiceChoice = createVoiceChoice({ storage: window.localStorage, link, onChange: showVoices });
function showVoices() { settings.showVoices(voiceChoice.voices, voiceChoice.chosen, voiceChoice.note(link.voice.problem)); }
showVoices();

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
settings.bind({
  space: (name) => setSpace(name),
  bring: () => { handle.bringHere(); settings.close(); },
  useVoice: (id) => voiceChoice.choose(id),
  playVoice(id) {
    const note = playNote(link.voice);
    if (note) settings.showVoices(voiceChoice.voices, voiceChoice.chosen, note); // nothing is sent: the voice cannot speak
    else voiceChoice.sample(id);
  },
});
handle.bind({ storage: window.localStorage, notice: (title, body) => panel.notice(title, body) });
const keeper = createWindowKeeper({ model: windows, frames, send: (message) => link.send(message), later: (ms, fn) => setTimeout(fn, ms), now: () => performance.now() });
for (const type of keeper.types) link.on(type, keeper.take);
const switcher = createSwitcher({ ask: link.ask, flush: keeper.flush, homeRoomId: () => link.homeRoomId, currentRoomId: () => windows.roomId, notice: (title, body) => panel.notice(title, body), openRoomsList: (how) => { const id = roomsWindow.open(); if (id !== null && how?.chooseNew) roomsWindow.list.press('create', null); return id; } });
link.on('command', (message) => switcher.command(message));
roomsWindow.bind({ model: windows, frames, ask: link.ask, askText: (question) => textTarget.askText(question), cancelText: () => textTarget.cancel(), currentRoomId: () => windows.roomId, onOpen: (roomId) => switcher.open(roomId) });
const s13Judge = s13 ? createS13Judge() : null;
function startS13() { windows.load(S13_ROOM, s13Placements(nowTime())); frames.sync(); addPictures(world, frames, windows.list().map((p) => p.id)); }
frames.bind({ model: windows, notice: (title, body) => panel.notice(title, body) });
if (s13) startS13(); // after frames.bind: the pictures hang on the bodies of frames that exist
const agents = registerAgents(world, { link, frames, windows, panel, orb, settings, handle, keyboard, page });
// The viewer: item windows, the shelf, "ask about this" and the focus the room reports (viewer/register.js).
const viewer = registerViewer(world, { link, frames, windows, panel, orb, setSpace, space: () => spaces.space, storage: window.localStorage, location, agentName: (agentId) => agents.roster.agentRecord(agentId)?.name ?? null });
const textTarget = createTextTarget({ agents, panel, deliver, later: (ms, fn) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); } });
const settingsBridge = createSettingsBridge({ settings, ask: link.ask, send: (message) => link.send(message), notice: (title, body) => panel.notice(title, body), agentName: (agentId) => agents.roster.agentRecord(agentId)?.name ?? null, offlineReason: REASONS.offline, unsureReasons: [REASONS.lost, REASONS.timeout] });
settings.bind(settingsBridge.actions);
// The room controls page of Settings: hands off, undo, the shelf, default spots and the time-limited rights (viewer/settings-controls.js).
const grantAgent = () => {
  const chats = windows.list().filter((p) => p.what.type === 'chat');
  const picked = chats.find((p) => p.id === agents.chats.target) ?? (new Set(chats.map((p) => p.what.id)).size === 1 ? chats[0] : null);
  const name = picked ? agents.roster.agentRecord(picked.what.id)?.name : null;
  return picked && name ? { id: picked.what.id, name } : null;
};
const settingsControls = createSettingsControls({ settings, send: (message) => link.send(message), notice: (title, body) => panel.notice(title, body),
  agentName: (agentId) => agents.roster.agentRecord(agentId)?.name ?? null, focusedItem: () => viewer.focusedItem(), grantAgent, openShelf: () => viewer.openShelf() });
settings.bind(settingsControls.actions);
link.on('room_state', (message) => { settingsBridge.prefs(message.preferences); settingsControls.prefs(message.preferences); });
link.on('prefs', (message) => { settingsBridge.prefs(message.preferences); settingsControls.prefs(message.preferences); });
setSpace(spaces.space); // marks the space in use in the page and in Settings
panel.bind({ settings: () => settings.toggle(), faceMe: () => handle.faceMe(), rooms: () => switcher.command({ type: 'command', name: 'rooms', args: {} }) });
orb.stateSource = roomVoice.orbState;
orb.source = roomVoice.orbLevel;
hands.bind({ talk: (held) => roomVoice.hold(held, 'hand') });
hands.bind({
  state: () => roomVoice.bubbleState(),
  level: () => (talk.state === 'listening' ? mic.level() : 0),
  tap: () => settings.toggle(),
});
controls.bind({
  talk: (held) => roomVoice.hold(held, 'controller'),
  settings: () => settings.toggle(),
  scroll: (rows) => { if (!agents.scroll(rows) && !viewer.scroll(rows)) panel.glide(rows); },
  offset: () => agents.offset() ?? viewer.offset() ?? panel.chat.offset,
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

const TRYOUT_LINE = 'This is the try-out room. Its agents are a scripted stand-in and use none of your plan.';

// A small API for the bridge link, the flat page and the tests.
window.room = {
  ready: true,
  get space() { return spaces.space; },
  get floor() { return spaces.floor; },
  get mode() { return session.mode; },
  setEnvironment: setSpace,
  setFloor,
  /** The Settings window: shown, page ('main' or 'help'), open(), close(), toggle(). */
  settings: {
    get shown() { return settings.shown; },
    get page() { return settings.page; },
    open: () => settings.open(),
    close: () => settings.close(),
    toggle: () => settings.toggle(),
  },
  chat: panel.chat,
  /** Opens the shelf in front of the person (or brings the one that is open); the window id, or null. A button for it comes with the settings task. */
  openShelf: () => viewer.openShelf(),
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
    settings,
    handle,
    keeper,
    roomsWindow,
    switcher,
    startS13,
    windows,
    frames,
    agents,
    viewer,
    textTarget,
    settingsBridge,
    keyboard,
    frame,
    box,
    link,
    deliver,
    mic,
    player,
    voice: voiceOut,
    hands,
    meter,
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
if (link.isDemo) { page.hideLink(); setLinkStatus('Demo'); } else if (!s13) { if (link.agent === 'fake') panel.say('Room', TRYOUT_LINE); link.connect(); }
