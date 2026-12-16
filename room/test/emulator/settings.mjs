// Emulator tests for the Settings window in the built room. Build first (npm run build), then:
//   node test/emulator/settings.mjs [mode ...]      (no mode: all of them)
// Modes:
//   open     the window is hidden at the start; B, Y and the chat panel's button open it 0.9 m in front of the person,
//            level with where they look and 0.1 m under the eyes, upright and facing the head, also after the head
//            turned; B again and its Close button shut it; the end of the session shuts it
//   spaces   a press on a space button changes the room and the page's picker; the button of the space in use is marked,
//            also when the space is changed from outside
//   help     the help button shows the help page, made from the list of controls, and Back returns; opening shows the main page
//   press    a button held for a long time acts once; a press slid off the button does nothing; B held down toggles once;
//            a pinch held for a long time presses too
//   voices   the window lists the bridge's two voices with the one in use marked; Play speaks a sample in that voice and
//            chooses nothing; Use chooses, keeps the choice in the browser, and the answers are in that voice, also after a reload
//   novoice  a bridge with no voice: the window says it needs the bridge, then says the bridge's own reason; Space still works
//   nospeak  a bridge whose engine hears but cannot speak: the window lists the voices, and Play on the first one says
//            why it is silent, in the window's note, while the orb stays silent
//   agents   the Agents button opens a page that shows how Claude Code is signed in, the models, the always-allowed rules with a Remove button each, and Forget all devices in two steps; one press forgets nothing
//   oldbridge  a bridge older than the room (its ready names no features): the room says once, in the chat and on the page,
//            that the bridge needs a restart, keeps Settings usable, and does not say it again when it connects anew
import { openBrowser, loadRoom, enterVR, controllers, runModes, check, sleep, aim, pair, startBridge, stopBridge, STAND_IN_ENGINE } from './harness.mjs';
import { helpCard } from '../../src/controls-list.js';
import { RESTART_BRIDGE } from '../../src/voice/voice-choice.js';
import { TONES, toneOf } from '../../../bridge/test/fixtures/fake-engine.js';
import { spaceNames } from '../../src/spaces.js';
import { MIN_DISTANCE_M } from '../../src/windows/pose.js';

const deg = (rad) => (rad * 180) / Math.PI;

// A bridge that can hear and speak and has two voices; the modes that start another bridge put this one back.
const BRIDGE = { config: { speech: { engine: STAND_IN_ENGINE, settings: { hearMs: 500, firstMs: 300, pieceMs: 40, voices: [{ id: 'amy', name: 'Amy' }, { id: 'ryan', name: 'Ryan' }] } } } };

/** Runs in the page before the room's code: hands the room every message as it came, except that a `ready` loses its features. */
function oldBridge() {
  if (window.top !== window) return;
  const Real = window.WebSocket;
  window.__sockets = [];
  window.WebSocket = class extends Real {
    constructor(...a) { super(...a); window.__sockets.push(this); }
    get onmessage() { return super.onmessage; }
    set onmessage(handler) {
      super.onmessage = handler && ((event) => {
        if (typeof event.data === 'string') {
          const m = JSON.parse(event.data);
          if (m && m.type === 'ready') { delete m.features; return handler.call(this, { data: JSON.stringify(m) }); }
        }
        return handler.call(this, event);
      });
    }
  };
}

/** Runs in the page: keeps every piece of sound that reaches the orb, one group for each voice that starts. */
function keepSound() {
  const t = window.room._test;
  window.__said = [];
  const start = t.player.start.bind(t.player);
  t.player.start = (id, rate) => { window.__said.push({ rate, pcm: [] }); start(id, rate); };
  const audio = t.player.audio.bind(t.player);
  t.player.audio = (id, pcm) => { const group = window.__said[window.__said.length - 1]; if (group) group.pcm.push(...pcm); audio(id, pcm); };
}

/**
 * Opens the room and enters VR with a real tap on the helper frame's button, as on the headset.
 * `beforeVR(page)` runs on the flat page first (pairing, for one).
 */
async function enterRoom({ inject = null, beforeVR = null } = {}) {
  const opened = await openBrowser({ inject });
  const { page } = opened;
  check('the room reports ready', await loadRoom(page));
  if (beforeVR) await beforeVR(page);
  const frame = await enterVR(page);
  const pads = controllers(page);

  const look = () => page.evaluate(() => window.room._test.settings.look());
  const where = (of, id) => page.evaluate((of, id) => window.room._test[of].where(id), of, id);
  const space = () => page.evaluate(() => window.room.space);
  const shown = () => page.evaluate(() => window.room.settings.shown);
  /** Points the right controller at an element and pulls the trigger for `hold` ms. */
  async function press(of, id, { hold = 150, side = 'right' } = {}) {
    await aim(page, side, await where(of, id));
    await sleep(300);
    await pads.set(side, 'trigger', 1);
    await sleep(hold);
    await pads.set(side, 'trigger', 0);
    await sleep(300);
  }
  const pressIn = (id, options) => press('settings', id, options);
  /** Where the window stands, and where the head is, read from the page. */
  const geometry = () => page.evaluate(() => {
    const t = window.room._test;
    const head = t.world.input.xr.xrOrigin.head;
    head.updateWorldMatrix(true, false);
    const e = head.matrixWorld.elements;
    const w = t.settings.panel;
    return {
      head: [e[12], e[13], e[14]], forward: [-e[8], -e[9], -e[10]],
      at: w.position.toArray(), turn: w.quaternion.toArray(),
      // Which way the window's face looks: its +Z, turned.
      face: (() => { const q = w.quaternion; return [2 * (q.x * q.z + q.w * q.y), 2 * (q.y * q.z - q.w * q.x), 1 - 2 * (q.x * q.x + q.y * q.y)]; })(),
    };
  });
  return { ...opened, frame, ...pads, look, where, space, shown, press, pressIn, geometry };
}

/** The angle in degrees between two ways, seen from above. */
function levelAngle(a, b) {
  const x = Math.atan2(a[0], a[2]) - Math.atan2(b[0], b[2]);
  return Math.abs(deg(Math.atan2(Math.sin(x), Math.cos(x))));
}

const modes = {
  async open() {
    const { browser, page, errors, press, set, geometry, shown, look, space, where } = await enterRoom();
    const sleepFrames = () => sleep(300);
    check('at the start the window is not shown', (await shown()) === false);
    await set('right', 'b-button', 1); await sleep(250); await set('right', 'b-button', 0); await sleepFrames();
    check('B opens it on its main page', (await shown()) === true && (await look()).page === 'main', JSON.stringify(await look()));
    const check3 = async (label) => {
      const g = await geometry();
      const dx = g.at[0] - g.head[0], dy = g.at[1] - g.head[1], dz = g.at[2] - g.head[2];
      const level = Math.hypot(dx, dz);
      check(label + ': its middle is 0.9 m away, level', Math.abs(level - 0.9) <= 0.03, level.toFixed(3));
      check(label + ': and 0.1 m under the head', Math.abs(-dy - 0.1) <= 0.03, dy.toFixed(3));
      const fwdLevel = Math.hypot(g.forward[0], g.forward[2]);
      check(label + ': straight ahead of where the head looks', levelAngle([dx, 0, dz], [g.forward[0] / fwdLevel, 0, g.forward[2] / fwdLevel]) < 3, levelAngle([dx, 0, dz], g.forward).toFixed(2));
      check(label + ': its face looks at the head', levelAngle(g.face, [-dx, 0, -dz]) < 3, levelAngle(g.face, [-dx, 0, -dz]).toFixed(2));
      check(label + ': it stands upright', Math.abs(g.turn[0]) < 1e-3 && Math.abs(g.turn[2]) < 1e-3, JSON.stringify(g.turn));
      return { level, g };
    };
    await check3('at the start');
    await set('right', 'b-button', 1); await sleep(250); await set('right', 'b-button', 0); await sleepFrames();
    check('B again closes it', (await shown()) === false);
    await set('left', 'y-button', 1); await sleep(250); await set('left', 'y-button', 0); await sleepFrames();
    check('Y on the left controller opens it', (await shown()) === true);
    await press('settings', 'st-close');
    check('a press on Close closes it', (await shown()) === false);
    await press('panel', 'open-settings');
    check('a press on the chat panel\'s Settings button opens it', (await shown()) === true);
    await press('settings', 'st-close');
    check('and it closes again', (await shown()) === false);

    // The head turned 120 degrees to the left: the window comes to where the person looks now.
    await page.evaluate(() => { const h = (120 * Math.PI) / 360; window.__dev.quaternion.set(0, Math.sin(h), 0, Math.cos(h)); });
    await sleep(300);
    await set('right', 'b-button', 1); await sleep(250); await set('right', 'b-button', 0); await sleepFrames();
    check('B opens it after the head turned', (await shown()) === true);
    const { level, g } = await check3('after the head turned');
    check('and it is not closer than the least distance', Math.hypot(g.at[0] - g.head[0], g.at[1] - g.head[1], g.at[2] - g.head[2]) >= MIN_DISTANCE_M);
    const ahead = levelAngle([g.at[0] - g.head[0], 0, g.at[2] - g.head[2]], g.forward);
    check('and inside the forward 200 degrees', ahead <= 100, ahead.toFixed(1) + ' degrees, ' + level.toFixed(2) + ' m');
    // open() while it is shown does nothing: no jump in view.
    await page.evaluate(() => { const h = (40 * Math.PI) / 360; window.__dev.quaternion.set(0, Math.sin(h), 0, Math.cos(h)); });
    await sleep(300);
    const titleBefore = await where('settings', 'st-title');
    await page.evaluate(() => window.room.settings.open());
    await sleep(300);
    const titleAfter = await where('settings', 'st-title');
    check('open() while it is shown leaves the window where it is, and shown', Math.hypot(...titleBefore.map((v, i) => v - titleAfter[i])) <= 0.001 && (await shown()) === true, JSON.stringify([titleBefore, titleAfter]));
    check('the space is still dusk after all of this', (await space()) === 'dusk', await space());

    await page.evaluate(() => window.room._test.world.session.end());
    await page.waitForFunction(() => window.room.mode === null, { timeout: 5000 }).catch(() => {});
    await sleep(300);
    check('ending the session closes it', (await shown()) === false);
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async spaces() {
    const { browser, page, errors, pressIn, look, space } = await enterRoom();
    await page.evaluate(() => window.room.settings.open());
    await sleep(500);
    const on = async () => (await look()).spaces.filter((s) => s.on).map((s) => s.name).join(',');
    const picker = () => page.evaluate(() => document.getElementById('space').value);
    check('the window lists the five spaces by name', JSON.stringify((await look()).spaces.map((s) => s.text)) === JSON.stringify(spaceNames.map((n) => n[0].toUpperCase() + n.slice(1))), JSON.stringify((await look()).spaces));
    check('the space in use, dusk, is marked', (await on()) === 'dusk', await on());
    await pressIn('st-space-' + (spaceNames.indexOf('ocean') + 1));
    check('a press on Ocean changes the room', (await space()) === 'ocean', await space());
    check('the page\'s picker shows it', (await picker()) === 'ocean', await picker());
    check('and only that button is marked', (await on()) === 'ocean', await on());
    await page.evaluate(() => window.room.setEnvironment('night'));
    await sleep(300);
    check('a space changed from outside is marked at once', (await on()) === 'night', await on());
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async help() {
    const { browser, page, errors, pressIn, look } = await enterRoom();
    await page.evaluate(() => window.room.settings.open());
    await sleep(500);
    await pressIn('st-help');
    let now = await look();
    check('a press on Help shows the help page', now.page === 'help', now.page);
    check('and the button now reads Back', now.helpButton === 'Back', now.helpButton);
    check('the help page says what the list of controls says', JSON.stringify(now.help) === JSON.stringify(helpCard()), JSON.stringify(now.help));
    await pressIn('st-help');
    now = await look();
    check('Back returns to the main page, and the button reads Help', now.page === 'main' && now.helpButton === 'Help', JSON.stringify(now));
    await pressIn('st-help');
    await page.evaluate(() => { window.room.settings.close(); window.room.settings.open(); });
    await sleep(300);
    check('opened again, it shows the main page', (await look()).page === 'main', (await look()).page);
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async press() {
    const { browser, page, errors, set, pressIn, look, space, shown, where } = await enterRoom();
    const open = async () => { await page.evaluate(() => { window.room.settings.close(); window.room.settings.open(); }); await sleep(500); };
    await open();
    await pressIn('st-help', { hold: 800 });
    check('a trigger held for 800 ms on Help switches the page once', (await look()).page === 'help', (await look()).page);

    await open();
    await aim(page, 'right', await where('settings', 'st-help'));
    await sleep(300);
    await set('right', 'trigger', 1);
    await sleep(200);
    await aim(page, 'right', [3, 1.5, -0.2]); // the ray leaves the window
    await sleep(300);
    await set('right', 'trigger', 0);
    await sleep(300);
    check('a press that slid off the button changes nothing', (await look()).page === 'main', (await look()).page);

    await aim(page, 'right', await where('settings', 'st-space-' + (spaceNames.indexOf('ocean') + 1)));
    await sleep(300);
    await set('right', 'trigger', 1);
    await sleep(200);
    await aim(page, 'right', await where('settings', 'st-space-' + (spaceNames.indexOf('night') + 1)));
    await sleep(300);
    await set('right', 'trigger', 0);
    await sleep(300);
    check('a press moved from one button to another acts on neither', (await space()) === 'dusk', await space());

    await open();
    await set('right', 'b-button', 1);
    const seen = [];
    for (let i = 0; i < 6; i++) { await sleep(200); seen.push(await shown()); }
    await set('right', 'b-button', 0);
    await sleep(300);
    seen.push(await shown());
    check('B held down for 1.2 s closes the window once and it stays closed', seen.every((v) => v === false), seen.join(','));

    await page.evaluate(() => { window.__dev.primaryInputMode = 'hand'; });
    await sleep(600);
    await open();
    await aim(page, 'right', await where('settings', 'st-space-' + (spaceNames.indexOf('dawn') + 1)), { hands: true });
    await sleep(400);
    await page.evaluate(() => window.__dev.hands.right.updatePinchValue(1));
    await sleep(800);
    await page.evaluate(() => window.__dev.hands.right.updatePinchValue(0));
    await sleep(400);
    check('a pinch held for 800 ms on Dawn changes the space to dawn', (await space()) === 'dawn', await space());
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async voices() {
    const { browser, page, errors, pressIn, look } = await enterRoom({ beforeVR: async (page) => { check('the page is paired with the bridge', await pair(page)); await page.evaluate(keepSound); } });
    const until = (fn, timeout = 5000) => page.waitForFunction(fn, { timeout }).then(() => true, () => false);
    const entries = () => page.evaluate(() => window.room.chat.entries.length);
    const kept = () => page.evaluate(() => window.localStorage.getItem('claudeRoomVoice'));
    /** The tone of the last voice the orb played, once it has fallen silent. */
    const tone = async () => {
      check('the orb falls silent again', await until(() => !window.room._test.player.speaking, 15000));
      const said = await page.evaluate(() => window.__said[window.__said.length - 1]);
      return said ? toneOf(Int16Array.from(said.pcm), 22050) : 0;
    };
    const near = (value, want) => Math.abs(value - want) <= 15;
    await page.evaluate(() => window.room.settings.open());
    check('the window lists Amy in use and Ryan', await until(() => window.room._test.settings.look().voices.length === 2), JSON.stringify(await look()));
    const first = await look();
    check('Amy is in use and marked, Ryan is not', JSON.stringify(first.voices) === JSON.stringify([{ name: 'Amy', use: 'In use', on: true }, { name: 'Ryan', use: 'Use', on: false }]), JSON.stringify(first.voices));
    check('there is no note with two voices', first.note === '', first.note);

    const lines = await entries();
    await pressIn('st-voice-play-2');
    check('Play on Ryan makes the orb speak within 3 s', await until(() => window.room._test.player.speaking, 3000));
    const sample = await tone();
    check('and it speaks in Ryan\'s tone', near(sample, TONES.ryan), String(sample));
    check('the chat has no new line', (await entries()) === lines, String((await entries()) - lines));
    check('Amy is still in use, and nothing is kept', (await look()).voices[0].on === true && (await kept()) === null, JSON.stringify([(await look()).voices, await kept()]));

    await pressIn('st-voice-use-2');
    const now = await look();
    check('Use on Ryan marks Ryan and not Amy', JSON.stringify(now.voices) === JSON.stringify([{ name: 'Amy', use: 'Use', on: false }, { name: 'Ryan', use: 'In use', on: true }]), JSON.stringify(now.voices));
    check('and the browser keeps ryan', (await kept()) === 'ryan', String(await kept()));
    await page.evaluate(() => { window.__said.length = 0; window.room._test.deliver('hello'); });
    check('a typed message is answered aloud', await until(() => window.__said.length > 0 && window.room._test.player.speaking, 5000));
    const typed = await tone();
    check('in Ryan\'s tone', near(typed, TONES.ryan), String(typed));

    // The page is loaded anew: the bridge forgot the choice, the room tells it again.
    check('the room loads anew', await loadRoom(page));
    await page.evaluate(keepSound);
    await page.evaluate(() => window.room.settings.open());
    check('after a reload Ryan is in use again', await until(() => { const v = window.room._test.settings.look().voices; return v.length === 2 && v[1].on; }, 5000), JSON.stringify((await look()).voices));
    await page.evaluate(() => { window.__said.length = 0; window.room._test.deliver('hello again'); });
    check('another typed message is answered aloud', await until(() => window.__said.length > 0 && window.room._test.player.speaking, 5000));
    const again = await tone();
    check('in Ryan\'s tone after the reload', near(again, TONES.ryan), String(again));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async novoice() {
    stopBridge();
    await sleep(1200);
    await startBridge({ config: { speech: { engine: 'none' } } });
    let browser = null;
    try {
      const room = await enterRoom({
        beforeVR: async (page) => {
          await page.evaluate(() => window.room.settings.open());
          await sleep(300);
          const before = await page.evaluate(() => window.room._test.settings.look());
          check('before pairing the note says that voices need the bridge', before.note === 'Voices show here once the bridge is connected.', before.note);
          check('and there are no voice rows', before.voices.length === 0, JSON.stringify(before.voices));
          await page.evaluate(() => window.room.settings.close());
          check('the page is paired with the bridge', await pair(page));
        },
      });
      browser = room.browser;
      const { page, errors, pressIn, look, space } = room;
      await page.evaluate(() => window.room.settings.open());
      await sleep(500);
      const now = await look();
      check('after pairing there are still no rows', now.voices.length === 0, JSON.stringify(now.voices));
      check('and the note is the bridge\'s own reason', now.note === 'Voice is switched off in the bridge\'s config.json.', now.note);
      await pressIn('st-space-' + (spaceNames.indexOf('ocean') + 1));
      check('a press on Ocean still changes the space', (await space()) === 'ocean', await space());
      check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    } finally {
      stopBridge();
      await sleep(1200);
      await startBridge(BRIDGE);
    }
    return browser;
  },

  async nospeak() {
    stopBridge();
    await sleep(1200);
    await startBridge({ config: { speech: { engine: STAND_IN_ENGINE, settings: { hearMs: 500, only: 'hear', voices: [{ id: 'amy', name: 'Amy' }, { id: 'ryan', name: 'Ryan' }] } } } });
    let browser = null;
    try {
      const room = await enterRoom({ beforeVR: async (page) => { check('the page is paired with the bridge', await pair(page)); } });
      browser = room.browser;
      const { page, errors, pressIn, look } = room;
      await page.evaluate(() => window.room.settings.open());
      check('the window lists the voices', await page.waitForFunction(() => window.room._test.settings.look().voices.length === 2, { timeout: 5000 }).then(() => true, () => false), JSON.stringify(await look()));
      await sleep(500); // the bridge has told the room that its voice cannot speak
      await pressIn('st-voice-play-1');
      let spoke = false;
      for (let i = 0; i < 15; i++) { if (await page.evaluate(() => window.room._test.player.speaking)) spoke = true; await sleep(100); }
      check('the orb stays silent for 1.5 s after Play', !spoke);
      const note = (await look()).note;
      check('and the Settings note says why', typeof note === 'string' && note.trim() !== '', JSON.stringify(note));
      check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    } finally {
      stopBridge();
      await sleep(1200);
      await startBridge(BRIDGE);
    }
    return browser;
  },

  async agents() {
    const { browser, page, errors, pressIn, look, where } = await enterRoom();
    await page.evaluate(() => window.room.settings.open());
    await sleep(500);
    await page.evaluate(() => {
      const calls = { setup: 0, removed: [], forgot: 0 };
      window.__calls = calls;
      window.room._test.settings.bind({ setup: () => { calls.setup++; }, removeRule: (id) => calls.removed.push(id), forgetDevices: () => { calls.forgot++; } });
    });
    const calls = () => page.evaluate(() => window.__calls);
    const result = {
      folders: [{ path: 'C:\\Users\\you\\projects', name: 'projects' }],
      account: { kind: 'plan', label: 'Claude Max' },
      models: [{ id: 'claude-opus-5-5', name: 'Opus 5.5' }, { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5' }],
    };
    const rule = (i, tool = 'Edit', folder = 'C:\\Users\\you\\projects\\notes') => ({ id: 'r' + i, agentId: 'ag_aaaaaaaaaa', tool, folder });
    const showRules = (rules) => page.evaluate((rules) => window.room._test.settings.showRules(rules, () => 'Ada'), rules);

    await pressIn('st-agents');
    let now = await look();
    check('a press on Agents shows the Agents page', now.page === 'agents', now.page);
    check('and asks the bridge once', (await calls()).setup === 1, JSON.stringify(await calls()));
    check('and says it is asking', now.agents.signIn === 'Asking the bridge. One moment.', now.agents.signIn);
    check('the Help button reads Back', now.helpButton === 'Back', now.helpButton);
    await pressIn('st-help');
    now = await look();
    check('a press on Back returns to the main page', now.page === 'main' && now.helpButton === 'Help', JSON.stringify([now.page, now.helpButton]));
    await pressIn('st-help');
    check('on the help page the Agents button is not shown', (await look()).page === 'help' && !(await page.evaluate(() => window.room._test.settings.agentsButtonEl.properties.peek().display !== 'none')), JSON.stringify(await look()));
    await pressIn('st-help');
    await pressIn('st-agents');

    await page.evaluate((result) => window.room._test.settings.showSetup({ status: 'ready', result }), result);
    now = await look();
    check('the sign-in line says the plan', now.agents.signIn === 'Claude Code on your computer is signed in with your Claude plan: Claude Max.', now.agents.signIn);
    check('and the models line lists both', now.agents.models === 'Agents can use these models: Opus 5.5, Sonnet 5.5.', now.agents.models);

    await showRules([rule(1), rule(2), rule(3), rule(4), rule(5)]);
    now = await look();
    check('five rules show three texts', now.agents.rules.length === 3 && now.agents.rules[0] === 'Ada may use Edit in notes without asking.', JSON.stringify(now.agents.rules));
    check('and the note of two more', now.agents.rulesNote === 'There are 2 more. Remove one to see the next.', now.agents.rulesNote);
    await pressIn('st-rule-remove-2');
    check('a press on the second Remove calls removeRule with that rule', JSON.stringify((await calls()).removed) === '["r2"]', JSON.stringify(await calls()));

    // The worst case: five long rules, so that three rule texts, the note of two more, Refresh and the confirm note stand on the page together.
    await showRules([rule(1, 'T'.repeat(20), 'C:\\Users\\you\\' + 'f'.repeat(30)), rule(2, 'T'.repeat(20), 'C:\\Users\\you\\' + 'g'.repeat(30)), rule(3, 'T'.repeat(20), 'C:\\Users\\you\\' + 'h'.repeat(30)), rule(4, 'T'.repeat(20), 'C:\\Users\\you\\' + 'i'.repeat(30)), rule(5, 'T'.repeat(20), 'C:\\Users\\you\\' + 'j'.repeat(30))]);
    await pressIn('st-forget');
    const title = await where('settings', 'st-title');
    for (const id of ['st-forget-note', 'st-forget-yes']) {
      const at = await where('settings', id);
      const down = title[1] - at[1];
      check(id + ' lies inside the panel\'s 60 cm', down > 0 && down < 0.57, down.toFixed(3));
    }
    await pressIn('st-forget-keep');
    check('Keep them brings back Forget all devices', JSON.stringify((await look()).agents.forgetButtons) === '["Forget all devices"]', JSON.stringify((await look()).agents));

    await pressIn('st-forget');
    now = await look();
    check('one press on Forget all devices forgets nothing', (await calls()).forgot === 0, JSON.stringify(await calls()));
    check('and shows the two answers', JSON.stringify(now.agents.forgetButtons) === '["Yes, forget them","Keep them"]', JSON.stringify(now.agents.forgetButtons));
    await pressIn('st-forget-yes');
    check('Yes, forget them calls forgetDevices once', (await calls()).forgot === 1, JSON.stringify(await calls()));
    now = await look();
    check('while the room waits the button reads Stop waiting', now.agents.forgetNote === 'Asking the bridge. One moment.' && JSON.stringify(now.agents.forgetButtons) === '["Stop waiting"]', JSON.stringify(now.agents));
    await pressIn('st-forget');
    now = await look();
    check('Stop waiting says that the bridge did not answer', now.agents.forgetNote === 'The bridge did not answer, so it is not known whether the devices were forgotten. If the bridge window shows a new pairing code, they were.' && JSON.stringify(now.agents.forgetButtons) === '["Forget all devices"]' && (await calls()).forgot === 1, JSON.stringify([now.agents, await calls()]));
    await page.evaluate(() => window.room._test.settings.forgetAnswer(true));
    check('the answer shows that all devices are forgotten', (await look()).agents.forgetNote === 'All devices are forgotten. To pair again, type the new code from the bridge window.', (await look()).agents.forgetNote);

    await pressIn('st-forget');
    await pressIn('st-forget-yes', { hold: 800 });
    check('a trigger held 800 ms on Yes calls forgetDevices once more, not twice', (await calls()).forgot === 2, JSON.stringify(await calls()));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async oldbridge() {
    const { browser, page, errors, pressIn, look, space } = await enterRoom({ inject: oldBridge, beforeVR: async (page) => { check('the page is paired with the bridge', await pair(page)); } });
    const said = () => page.evaluate((line) => window.room.chat.entries.filter((e) => e.author === 'Room' && e.text === line).length, RESTART_BRIDGE);
    const logged = () => page.evaluate((line) => document.getElementById('log').textContent.split(line).length - 1, RESTART_BRIDGE);
    await sleep(500);
    check('the chat holds the sentence once', (await said()) === 1, String(await said()));
    check('and so does the page\'s log', (await logged()) === 1, String(await logged()));
    await page.evaluate(() => window.room.settings.open());
    await sleep(500);
    const now = await look();
    check('Settings has no voice rows', now.voices.length === 0, JSON.stringify(now.voices));
    check('and its note is that sentence', now.note === RESTART_BRIDGE, now.note);
    await pressIn('st-space-' + (spaceNames.indexOf('ocean') + 1));
    check('a press on Ocean changes the space', (await space()) === 'ocean', await space());

    await page.evaluate(() => { const sockets = window.__sockets; sockets[sockets.length - 1].close(); });
    check('the room connects again by itself', await page.waitForFunction(() => window.__sockets.length > 1 && window.room._test.panel.statusText() === 'Connected', { timeout: 10000 }).then(() => true, () => false), await page.evaluate(() => window.room._test.panel.statusText()));
    await sleep(500);
    check('the chat still holds the sentence once', (await said()) === 1, String(await said()));
    check('and so does the page\'s log', (await logged()) === 1, String(await logged()));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },
};

await runModes('settings', modes, BRIDGE);
