// Emulator tests for the built room. Build first (npm run build), then:
//   node test/emulator/room.mjs [mode ...]      (no mode: all of them)
// This suite loads the real world (loadRealRoom): it starts no agent and checks the room's own first words.
// Modes:
//   load     the built page loads from the bridge with no errors and reports that it is ready
//   spaces   changing the space changes the sky that is drawn
//   orb      the orb is in its place and grows with the level it is given or with a source it follows
//   agentorb the orb shows each of the six agent states by its ring color, motion and icon, the words under it, the red label for No prompts, and a chime that never plays while the person talks
//   floor    the floor is drawn in the colour of the space and can be switched off
//   panel    the chat panel shows what is said, the status and the message bar, and knows when a ray is on the bar
//   enter    three quick presses of Enter VR start one session, and the panel then tells once how the room is
//            used; leaving; passthrough hides the sky and the floor
//   refused  a start tapped in the helper frame and refused by the browser says so, the page shows its own
//            Enter buttons, and a press there works at once
//   nolayers with ?layers=0 the session is asked for without the "layers" feature
//   sharp    the session draws with no foveation at render scale 1.5; ?sharp=0 gives three.js's defaults back,
//            ?scale= tunes the scale; each session start leaves a line in the keyboard log with what was asked and
//            the layer the browser gave
//   blocked  the browser answers no outside address: a number and a name are refused at once, and the harness notes both
//   fps      with ?fps=1 the panel's title shows the frame rate and the slowest frame, and the keyboard log gets a
//            line about the frames when the session ends; without the switch the title stays and no line comes
//   link     pairing with the bridge's code, a chat there and back, the stored token after a reload, and a bridge
//            that goes away and comes back (this run must have started the bridge: its output shows the code)
import { startBridge, stopBridge, pairingCode, openBrowser, loadRealRoom, keyboardFrame, chatText, runModes, check, pixel, brightest, sleep, kbLogLength, kbLogSince } from './harness.mjs';
import { HOW_TO as HOW_TO_LINES } from '../../src/controls-list.js';
import { domeFor } from '../../src/spaces.js';
import { AGENT_STATES, STATE_LOOK } from '../../src/agents/state-look.js';

const near = (a, b, tol = 1e-4) => Array.isArray(a) && a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tol);

const modes = {
  async load() {
    const { browser, page, errors } = await openBrowser();
    const ready = await loadRealRoom(page);
    check('the room reports ready', ready);
    check('this suite runs in the real world', await page.evaluate(() => window.room._test.link.agent === null));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async spaces() {
    const { browser, page, errors } = await openBrowser();
    check('the room reports ready', await loadRealRoom(page));
    check('the room starts in the dusk space', (await page.evaluate(() => window.room.space)) === 'dusk');
    const set = await page.evaluate(() => window.room.setEnvironment('ocean'));
    check('setEnvironment("ocean") says yes', set === true, String(set));
    check('the room is now in the ocean space', (await page.evaluate(() => window.room.space)) === 'ocean');
    const dome = await page.evaluate(() => window.room._test.dome());
    const want = domeFor('ocean');
    check('the sky holds the ocean colours', near(dome.sky, want.sky) && near(dome.equator, want.equator) && near(dome.ground, want.ground), JSON.stringify(dome));
    const bad = await page.evaluate(() => window.room.setEnvironment('nope'));
    check('an unknown space is refused and nothing changes', bad === false && (await page.evaluate(() => window.room.space)) === 'ocean');
    await page.evaluate(() => window.room.setEnvironment('white'));
    await sleep(500);
    // The page's toolbar lies over the top of the picture, so the sky is read under it (y = 96 of 800), above the chat.
    const white = await pixel(page, 0.5, 0.12);
    check('the white space draws a light sky', white.every((v) => v > 225), white.join(','));
    await page.evaluate(() => window.room.setEnvironment('night'));
    await sleep(500);
    const night = await pixel(page, 0.5, 0.12);
    check('the night space draws a dark sky', night.every((v) => v < 70), night.join(','));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async orb() {
    const { browser, page, errors } = await openBrowser();
    check('the room reports ready', await loadRealRoom(page));
    const orb = () => page.evaluate(() => {
      const o = window.room._test.orb.core();
      if (!o) return null;
      const p = o.getWorldPosition(o.position.clone());
      return { scale: o.scale.x, at: [p.x, p.y, p.z] };
    });
    const idle = await orb();
    check('the orb is in the scene', idle !== null);
    check('the orb floats to the right of the panel place', !!idle && near(idle.at, [0.55, 1.45, -1.3], 0.01), JSON.stringify(idle));
    check('a quiet orb keeps close to its own size', !!idle && idle.scale > 0.9 && idle.scale < 1.1, JSON.stringify(idle));
    await page.evaluate(() => { window.room._test.orb.level = 1; });
    await sleep(400);
    const loud = await orb();
    check('a level of 1 makes the orb grow past 1.5 times', !!loud && loud.scale > 1.5, JSON.stringify(loud));
    await page.evaluate(() => { window.room._test.orb.level = 0; });
    await sleep(400);
    const quiet = await orb();
    check('back at level 0 the orb shrinks again', !!quiet && quiet.scale < 1.1, JSON.stringify(quiet));
    // The orb can also follow a source that it asks in every frame (the voice loop gives it one).
    await page.evaluate(() => { window.room._test.orb.source = () => 1; });
    await sleep(400);
    const following = await orb();
    check('a source that says 1 makes the orb grow as well', !!following && following.scale > 1.5, JSON.stringify(following));
    await page.evaluate(() => { window.room._test.orb.source = () => 'loud'; });
    await sleep(400);
    const nonsense = await orb();
    check('a source that says nonsense counts as silence', !!nonsense && nonsense.scale < 1.1, JSON.stringify(nonsense));
    await page.evaluate(() => { window.room._test.orb.source = null; });
    await sleep(400);
    const alone = await orb();
    check('without a source the orb is quiet again', !!alone && alone.scale < 1.1, JSON.stringify(alone));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async agentorb() {
    const { browser, page, errors } = await openBrowser();
    check('the room reports ready', await loadRealRoom(page));
    const look = () => page.evaluate(() => window.room._test.orb.agentLookNow());
    const show = (state, permission = 'ask') => page.evaluate((s, p) => window.room._test.orb.showAgent('ss_aaaaaaaaaa', s, p), state, permission);
    await sleep(300);
    check('before any agent the orb shows no ring', (await look()).shown === false);
    for (const state of AGENT_STATES) {
      await show(state);
      await sleep(200);
      const a = await look();
      const want = STATE_LOOK[state];
      check(`${state}: ring, icon and words`, a.shown && a.ring === want.ring && a.icon === (want.icon === 'none' ? '' : want.icon) && a.words === want.words, JSON.stringify(a));
      const b = await (async () => { await sleep(300); return look(); })();
      if (state === 'working') check('working: the ring turns', a.turn !== b.turn, `${a.turn} ${b.turn}`);
      else if (state === 'blocked') {
        const scales = new Set();
        for (let i = 0; i < 12; i++) { scales.add(Math.round((await look()).scale * 100)); await sleep(50); }
        check('blocked: the ring pulses', Math.max(...scales) - Math.min(...scales) >= 1, [...scales].join(','));
      } else check(`${state}: the ring stands still`, a.turn === 0 && a.scale === 1 && b.turn === 0 && b.scale === 1, JSON.stringify([a, b]));
    }
    check('showing never chimes', (await page.evaluate(() => window.room._test.orb.chimed)).length === 0);
    await show('idle', 'none');
    await sleep(200);
    check('No prompts wears the red label', (await look()).label === 'No prompts');
    await show('idle', 'ask');
    await sleep(200);
    check('the label goes with the level', (await look()).label === '');
    const chime = (name) => page.evaluate((n) => window.room._test.orb.chime(n), name);
    check('a chime plays', (await chime('blocked')) === 'played');
    check('a second chime at once is busy', (await chime('done')) === 'busy');
    await sleep(700);
    await page.evaluate(() => { const o = window.room._test.orb; o._savedSource = o.stateSource; o.stateSource = () => 'listening'; });
    check('no chime while the person talks', (await chime('trouble')) === 'talking');
    await page.evaluate(() => { const o = window.room._test.orb; o.stateSource = o._savedSource; });
    check('after the talk the chime plays', (await chime('trouble')) === 'played');
    check('what played is noted', JSON.stringify(await page.evaluate(() => window.room._test.orb.chimed)) === '["blocked","trouble"]');
    await show('working');
    await page.evaluate(() => { window.room._test.orb.level = 1; });
    await sleep(500);
    const loud = await page.evaluate(() => { const c = window.room._test.orb.core(); return c ? c.scale.x : 0; });
    check('the talk look stays on top', loud > 1.5, String(loud));
    await page.evaluate(() => { window.room._test.orb.level = 0; window.room._test.orb.showAgent(null, 'idle', 'ask'); });
    await sleep(200);
    check('no session hides the parts', (await look()).shown === false);
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async floor() {
    const { browser, page, errors } = await openBrowser();
    check('the room reports ready', await loadRealRoom(page));
    await sleep(500);
    // Straight down at the bottom of the picture is floor (about 2 m ahead); the dusk sky there would be orange.
    const dusk = await pixel(page, 0.5, 0.98);
    check('in the dusk space the floor is dark indigo', dusk[0] < 110 && dusk[2] > dusk[0], dusk.join(','));
    await page.evaluate(() => window.room.setEnvironment('ocean'));
    await sleep(500);
    const ocean = await pixel(page, 0.5, 0.98);
    check('in the ocean space the floor turns deep blue', ocean[2] > ocean[1] && ocean[1] > ocean[0] && ocean[0] < 60, ocean.join(','));
    await page.evaluate(() => { window.room.setEnvironment('dusk'); window.room.setFloor(false); });
    await sleep(500);
    const none = await pixel(page, 0.5, 0.98);
    check('with the floor switched off the sky shows there', none[0] > 170, none.join(','));
    check('the room says the floor is off', (await page.evaluate(() => window.room.floor)) === false);
    await page.evaluate(() => window.room.setFloor(true));
    await sleep(500);
    const back = await pixel(page, 0.5, 0.98);
    check('switched on again the floor is back', back[0] < 110, back.join(','));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async panel() {
    const { browser, page, errors } = await openBrowser();
    check('the room reports ready', await loadRealRoom(page));
    const rows = () => page.evaluate(() => window.room._test.panel.rows());
    const filled = (list) => list.filter((r) => r.text !== '' || r.who !== '');
    check('the panel has eight rows, empty at first', (await rows()).length === 8 && filled(await rows()).length === 0, JSON.stringify(await rows()));
    await sleep(500);
    const where = (id) => page.evaluate((id) => window.room._test.panel.onScreen(id), id);
    const title = await brightest(page, await where('title'));
    check('the title is drawn on the panel', title > 150, String(title));
    const blank = await brightest(page, await where('text-8'));
    check('the bottom row is blank at first', blank < 70, String(blank));
    await page.evaluate(() => window.room.say('Claude', 'hello'));
    await sleep(500);
    let shown = await rows();
    check('what Claude says is the newest row', shown[7].who === 'Claude' && shown[7].text === 'hello', JSON.stringify(shown[7]));
    const drawn = await brightest(page, await where('text-8'));
    check('and it is drawn there', drawn > 150, String(drawn));
    const name = await brightest(page, await where('who-8'));
    check('with the name in front', name > 100, String(name));
    const oneLine = (await where('text-8')).h;
    await page.evaluate(() => { for (let i = 1; i <= 9; i++) window.room.say('You', 'line ' + i); });
    await sleep(200);
    shown = await rows();
    check('nine more lines leave eight rows filled, the newest last', filled(shown).length === 8 && shown[7].text === 'line 9' && shown[0].text === 'line 2', JSON.stringify(shown.map((r) => r.text)));
    await page.evaluate(() => window.room.chat.scroll(-2, 8));
    await sleep(200);
    shown = await rows();
    check('scrolled back two, the hello line is on top', shown[0].text === 'hello' && shown[7].text === 'line 7', JSON.stringify(shown.map((r) => r.text)));
    await page.evaluate(() => window.room.notice('Keyboard closed', 'Nothing was typed.'));
    await sleep(200);
    shown = await rows();
    check('a notice is a line by the room', shown[7].who === 'Room' && shown[7].text === 'Keyboard closed: Nothing was typed.', JSON.stringify(shown[7]));
    await page.evaluate(() => window.room.say('Claude', 'A long answer that does not fit on one line of the panel, so it has to go on below.'));
    await sleep(200);
    shown = await rows();
    check('a long text runs over two rows, the second without a name', shown[6].who === 'Claude' && shown[7].who === '' && shown[7].text.length > 0, JSON.stringify(shown.slice(6)));
    await page.evaluate(() => window.room.say('Claude', 'Many words WWW MMM and more words that fill the rows of the panel one after the other, with wide letters like W and M in between, WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW and then on to the end of this long text.'));
    await sleep(400);
    const heights = [];
    for (let i = 1; i <= 8; i++) heights.push((await where('text-' + i)).h);
    check('every row keeps to one line of text, however wide the letters', heights.every((h) => h < oneLine * 1.3), heights.map((h) => (h / oneLine).toFixed(2)).join(' '));
    await page.evaluate(() => window.room.say('Claude', 'Odd: \u201cquotes\u201d \u2014 dash \u2026 \ud83d\ude42 \u65e5\u672c'));
    await sleep(300);
    shown = await rows();
    check('characters the panel font lacks are shown in their plain form', shown[7].text === 'Odd: "quotes" - dash ... ??', JSON.stringify(shown[7]));

    const bar = () => page.evaluate(() => window.room._test.panel.barText());
    check('the message bar invites typing', (await bar()) === 'Type a message', await bar());
    await page.evaluate(() => window.room._test.panel.typing('abc', true));
    check('while typing the bar shows the text and a caret', (await bar()) === 'abc|', await bar());
    await page.evaluate(() => window.room._test.panel.typing('x'.repeat(100), true));
    const long = await bar();
    check('a long text shows its end in the bar', long.length < 60 && long.endsWith('xxx|') && long.startsWith('...'), long);
    await page.evaluate(() => window.room._test.panel.typing('caf\u00e9 \u2014 ok', true));
    check('the bar shows typed text in its plain form too', (await bar()) === 'cafe - ok|', await bar());
    await page.evaluate(() => window.room._test.panel.typing('', false));
    check('after typing the bar invites again', (await bar()) === 'Type a message', await bar());
    await page.evaluate(() => window.room._test.panel.status('Connected'));
    check('the status line shows the status', (await page.evaluate(() => window.room._test.panel.statusText())) === 'Connected');

    // The mouse stands in for a controller ray on the flat page.
    const at = await page.evaluate(() => window.room._test.panel.barOnScreen());
    check('the message bar is on the screen', !!at && at.x > 0 && at.x < 1280 && at.y > 0 && at.y < 800, JSON.stringify(at));
    check('no ray on the bar at first', (await page.evaluate(() => window.room._test.panel.barHovered())) === false);
    await page.mouse.move(at.x, at.y);
    await sleep(400);
    check('a ray on the bar is noticed', (await page.evaluate(() => window.room._test.panel.barHovered())) === true);
    await page.mouse.move(at.x, 20);
    await sleep(400);
    check('and so is its leaving', (await page.evaluate(() => window.room._test.panel.barHovered())) === false);
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async enter() {
    const { browser, page, errors } = await openBrowser({ slowStart: 600 });
    check('the room reports ready', await loadRealRoom(page));
    await page.waitForFunction(() => !document.getElementById('enterVR').disabled, { timeout: 5000 }).catch(() => {});
    const state = () => page.evaluate(() => ({
      requests: window.__requests, mode: window.room.mode, session: !!window.room._test.world.session,
      status: document.getElementById('status').textContent,
    }));
    const backdrop = () => page.evaluate(() => {
      const scene = window.room._test.world.scene;
      const dome = scene.children.find((o) => o.renderOrder === -1e9);
      const disc = scene.getObjectByName('disc');
      return { dome: dome ? dome.visible : null, floor: disc ? disc.visible : null };
    });
    check('before a session the sky and the floor are shown', JSON.stringify(await backdrop()) === '{"dome":true,"floor":true}', JSON.stringify(await backdrop()));
    check('and the panel has nothing to say yet', (await chatText(page)) === '', await chatText(page));
    // In a session the emulator's headset view covers the page, as a headset does, so the presses are made by script.
    const press = (id) => page.evaluate((id) => document.getElementById(id).click(), id);
    for (let i = 0; i < 3; i++) { await press('enterVR'); await sleep(120); }
    await sleep(1500);
    let now = await state();
    check('three quick presses make one request', now.requests === 1, JSON.stringify(now));
    check('and one VR session', now.mode === 'vr' && now.session, JSON.stringify(now));
    const drawn = await page.evaluate(() => window.room._test.world.renderer.xr.getFoveation());
    check('the session draws with no foveation (three.js would start at 1)', drawn === 0, String(drawn));
    const HOW_TO = HOW_TO_LINES.map((line) => 'Room: ' + line).join(' | ');
    check('on entering, the panel tells how to type, how to move things and what the buttons do', (await chatText(page)) === HOW_TO, await chatText(page));
    const init = await page.evaluate(() => ({ mode: window.__lastMode, optional: window.__lastInit.optionalFeatures }));
    check('the session is asked for with hand tracking', init.mode === 'immersive-vr' && init.optional.includes('hand-tracking'), JSON.stringify(init));
    check('in VR the sky and the floor stay', JSON.stringify(await backdrop()) === '{"dome":true,"floor":true}', JSON.stringify(await backdrop()));
    await press('enterVR');
    await sleep(400);
    now = await state();
    check('a press right after the start does not leave', now.mode === 'vr' && now.session, JSON.stringify(now));
    // What the headset shows: the panel whole, down to its message bar, and the floor in the colour of the space.
    const bar = await page.evaluate(() => window.room._test.panel.onScreen('bar'));
    const onBar = await pixel(page, (bar.x + bar.w * 0.9) / 1280, (bar.y + bar.h / 2) / 800);
    check('in the headset view the message bar is drawn', near(onBar, [35, 36, 39], 12), onBar.join(','));
    const onFloor = await pixel(page, 0.5, 0.95);
    const floorColour = domeFor('dusk').floor.slice(0, 3).map((v) => Math.round(v * 255));
    check('and the floor has the colour of the space', near(onFloor, floorColour, 25), onFloor.join(',') + ' for ' + floorColour.join(','));
    await sleep(2300);
    await press('enterVR');
    await sleep(800);
    now = await state();
    check('a later press leaves the session', now.mode === null && !now.session, JSON.stringify(now));
    await press('enterAR');
    await sleep(1500);
    now = await state();
    check('Enter passthrough starts a passthrough session', now.mode === 'ar' && now.session && now.requests === 2, JSON.stringify(now));
    check('in passthrough the sky and the floor are hidden', JSON.stringify(await backdrop()) === '{"dome":false,"floor":false}', JSON.stringify(await backdrop()));
    check('a second session does not say again how the room is used', (await chatText(page)) === HOW_TO, await chatText(page));
    await sleep(1500);
    await page.evaluate(() => window.room._test.world.session.end());
    await sleep(800);
    now = await state();
    check('when the headset ends the session the room notices', now.mode === null && !now.session, JSON.stringify(now));
    check('afterwards the sky and the floor are back', JSON.stringify(await backdrop()) === '{"dome":true,"floor":true}', JSON.stringify(await backdrop()));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async refused() {
    const { browser, page, errors } = await openBrowser({ failStarts: 1 });
    check('the room reports ready', await loadRealRoom(page));
    const frame = await keyboardFrame(page);
    const own = () => page.evaluate(() => !document.getElementById('enterVR').hidden && !document.getElementById('enterAR').hidden);
    check('with the helper frame the page hides its own Enter buttons', (await own()) === false);
    await frame.click('#vr'); // the tap happens in the frame; the browser refuses the start
    await sleep(700);
    const after = await page.evaluate(() => ({ mode: window.room.mode, status: document.getElementById('status').textContent }));
    check('a refused start leaves the room out of VR', after.mode === null, JSON.stringify(after));
    check('the page says that VR did not start', /did not start/i.test(after.status), after.status);
    check('the page shows its own Enter buttons', (await own()) === true);
    await page.click('#enterVR');
    await sleep(1200);
    const second = await page.evaluate(() => ({ mode: window.room.mode, requests: window.__requests }));
    check('a press on the page\'s own button works at once', second.mode === 'vr' && second.requests === 2, JSON.stringify(second));
    // The SDK reports the refusal on the console; nothing else may go wrong.
    const other = errors.filter((e) => !/Failed to start XR session/.test(e));
    check('no other page errors', other.length === 0, other.slice(0, 5).join(' | '));
    return browser;
  },

  async nolayers() {
    const { browser, page, errors } = await openBrowser();
    check('the room reports ready', await loadRealRoom(page, '?layers=0'));
    await (await keyboardFrame(page)).click('#vr');
    await sleep(1200);
    const got = await page.evaluate(() => ({ mode: window.room.mode, optional: window.__lastInit && window.__lastInit.optionalFeatures }));
    check('the session starts', got.mode === 'vr', JSON.stringify(got));
    check('and was asked for without "layers"', Array.isArray(got.optional) && !got.optional.includes('layers') && got.optional.includes('hand-tracking'), JSON.stringify(got.optional));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async sharp() {
    // The emulator draws at the page's own size whatever scale it is asked for, so the test notes the scale that
    // three.js asks the browser for: the layer of each session, or its projection layer when "layers" is used.
    const { browser, page, errors } = await openBrowser({
      inject: () => {
        window.__scales = [];
        const Layer = window.XRWebGLLayer;
        window.XRWebGLLayer = class extends Layer {
          constructor(session, gl, init = {}) { window.__scales.push(init.framebufferScaleFactor); super(session, gl, init); }
        };
        const Binding = window.XRWebGLBinding;
        if (Binding && Binding.prototype.createProjectionLayer) {
          const make = Binding.prototype.createProjectionLayer;
          Binding.prototype.createProjectionLayer = function (init = {}) { window.__scales.push(init.scaleFactor); return make.call(this, init); };
        }
      },
    });
    const enter = async (query) => {
      check(`the room reports ready (${query || 'no switch'})`, await loadRealRoom(page, query));
      const logFrom = kbLogLength();
      await (await keyboardFrame(page)).click('#vr');
      await sleep(1200);
      const drawn = (await kbLogSince(logFrom, /Drawing: /)).filter((line) => line.includes('Drawing: '));
      return { drawn, ...(await page.evaluate(() => ({ mode: window.room.mode, foveation: window.room._test.world.renderer.xr.getFoveation(), scales: window.__scales }))) };
    };
    // The line in the keyboard log: what was asked, and the layer the emulator gave (it draws at the page's size).
    const logged = (got, asked) => got.drawn.length === 1 && new RegExp('\\] Drawing: ' + asked + '\\. Got (projection|WebGL) layer \\d+ x \\d+, foveation ').test(got.drawn[0]);
    const plain = await enter('?sharp=0');
    check('with ?sharp=0 the session starts with three.js\'s own foveation, 1, and scale, 1', plain.mode === 'vr' && plain.foveation === 1 && JSON.stringify(plain.scales) === '[1]', JSON.stringify(plain));
    check('and the keyboard log says what was asked and what the browser gave', logged(plain, 'asked foveation 1, scale 1 \\(\\?sharp=0\\)'), plain.drawn.join(' | '));
    const sharp = await enter('');
    check('without it, foveation 0 and scale 1.5', sharp.mode === 'vr' && sharp.foveation === 0 && JSON.stringify(sharp.scales) === '[1.5]', JSON.stringify(sharp));
    check('and the log says so (no switch)', logged(sharp, 'asked foveation 0, scale 1.5 \\(no switch\\)'), sharp.drawn.join(' | '));
    const tuned = await enter('?scale=1.2');
    check('?scale=1.2 asks for scale 1.2, with no foveation', tuned.mode === 'vr' && tuned.foveation === 0 && JSON.stringify(tuned.scales) === '[1.2]', JSON.stringify(tuned));
    check('and the log says so (?scale=1.2)', logged(tuned, 'asked foveation 0, scale 1.2 \\(\\?scale=1\\.2\\)'), tuned.drawn.join(' | '));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async blocked() {
    const { browser, page, errors } = await openBrowser();
    check('the room reports ready', await loadRealRoom(page));
    // Each address is asked for by a page script and raced against a timer of 3 s: refused means within 1 s.
    const ask = (address) => page.evaluate(async (address) => {
      const start = performance.now();
      const outcome = await Promise.race([
        fetch(address, { mode: 'no-cors' }).then(() => 'answered', () => 'refused'),
        new Promise((resolve) => setTimeout(() => resolve('waiting'), 3000)),
      ]);
      return { outcome, ms: Math.round(performance.now() - start) };
    }, address);
    for (const address of ['http://192.0.2.1/', 'http://outside.invalid/']) {
      const got = await ask(address);
      check(`a request to ${address} is refused within a second`, got.outcome === 'refused' && got.ms < 1000, JSON.stringify(got));
      const noted = errors.filter((e) => e.startsWith(`request failed: ${address} net::ERR_NAME_NOT_RESOLVED`));
      check(`and the harness noted it as a failed request`, noted.length === 1, errors.join(' | '));
    }
    const other = errors.filter((e) => !e.startsWith('request failed: http://192.0.2.1/ net::ERR_NAME_NOT_RESOLVED')
      && !e.startsWith('request failed: http://outside.invalid/ net::ERR_NAME_NOT_RESOLVED') && !e.includes('ERR_NAME_NOT_RESOLVED'));
    check('no other page errors', other.length === 0, other.slice(0, 5).join(' | '));
    return browser;
  },

  async fps() {
    const { browser, page, errors } = await openBrowser();
    const title = () => page.evaluate(() => window.room._test.panel.titleText());
    // With the switch: the title shows the numbers, and the end of the session leaves a line in the log.
    check('the room reports ready (?fps=1)', await loadRealRoom(page, '?fps=1'));
    check('the meter is there', await page.evaluate(() => window.room._test.meter != null));
    let logFrom = kbLogLength();
    await (await keyboardFrame(page)).click('#vr');
    await page.waitForFunction(() => window.room.mode === 'vr', { timeout: 5000 }).catch(() => {});
    await page.waitForFunction(() => /^\d+ fps, slowest \d+ ms$/.test(window.room._test.panel.titleText()), { timeout: 4000 }).catch(() => {});
    const shown = await title();
    const fps = Number((shown.match(/^(\d+) fps/) || [])[1]);
    check('within 4 s the title shows the frames a second and the slowest frame', /^\d+ fps, slowest \d+ ms$/.test(shown), shown);
    check('the frame rate is plausible (5 to 120)', fps >= 5 && fps <= 120, shown);
    await page.evaluate(() => window.room._test.world.exitXR());
    const lines = await kbLogSince(logFrom, /frames: /);
    check('leaving leaves a line about the frames in the keyboard log', lines.some((l) => /frames: \d+ a second, slowest \d+ ms, longest slow run \d+\.\d\d s$/.test(l)), lines.join(' | '));
    // Without the switch: nothing of this happens.
    check('the room reports ready (no switch)', await loadRealRoom(page));
    check('there is no meter', await page.evaluate(() => window.room._test.meter === null));
    logFrom = kbLogLength();
    await (await keyboardFrame(page)).click('#vr');
    await page.waitForFunction(() => window.room.mode === 'vr', { timeout: 5000 }).catch(() => {});
    await sleep(3000);
    check('the title stays Claude room', (await title()) === 'Claude room', await title());
    await page.evaluate(() => window.room._test.world.exitXR());
    await sleep(1500);
    const later = (await kbLogSince(logFrom, /frames: /, 100)).filter((l) => l.includes('frames: '));
    check('and the log gets no line about frames', later.length === 0, later.join(' | '));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async link() {
    const { browser, page, errors } = await openBrowser();
    if (!check('this run started the bridge itself, so its pairing code can be read', !!pairingCode())) return browser;
    check('the room reports ready', await loadRealRoom(page));
    const ui = () => page.evaluate(() => ({
      status: document.getElementById('status').textContent,
      pair: !document.getElementById('pair').hidden, chat: !document.getElementById('chat').hidden,
      panel: window.room._test.panel.statusText(), log: document.getElementById('log').textContent,
    }));
    const lines = () => page.evaluate(() => window.room.chat.entries.map((e) => e.author + ': ' + e.text).join(' | '));
    await page.waitForFunction(() => !document.getElementById('pair').hidden, { timeout: 5000 }).catch(() => {});
    let now = await ui();
    check('without a token the page asks for the pairing code', now.pair && !now.chat && /pairing code/i.test(now.status), JSON.stringify(now));
    check('and the panel says that the room is not paired', now.panel === 'Not paired', now.panel);

    await page.type('#code', 'WRONG234'); await page.keyboard.press('Enter');
    await sleep(800);
    now = await ui();
    check('a wrong code is refused and asked for again', now.pair && !now.chat && /did not work/.test(now.status), JSON.stringify(now));
    check('the code box is emptied for the next try', (await page.evaluate(() => document.getElementById('code').value)) === '');

    await page.type('#code', pairingCode()); await page.keyboard.press('Enter');
    await sleep(800);
    now = await ui();
    check('the right code connects', !now.pair && now.chat && now.status === 'Connected to bridge' && now.panel === 'Connected', JSON.stringify(now));
    check('the bridge greets in the panel', (await lines()).includes('Room: Connected: The bridge on your'), await lines());

    await page.type('#msg', 'ping me'); await page.keyboard.press('Enter');
    await sleep(600);
    const talk = await lines();
    check('a message typed on the page shows as yours, and the bridge answers', talk.includes('You: ping me') && talk.includes('bridge: I heard: ping me'), talk);
    now = await ui();
    check('the page log has both lines', now.log.includes('You: ping me') && now.log.includes('bridge: I heard: ping me'), now.log);

    check('after a reload the room is ready again', await loadRealRoom(page));
    await page.waitForFunction(() => !document.getElementById('chat').hidden, { timeout: 5000 }).catch(() => {});
    now = await ui();
    check('the stored token connects without a code', now.chat && !now.pair && now.status === 'Connected to bridge', JSON.stringify(now));

    stopBridge();
    await page.waitForFunction(() => /offline/.test(document.getElementById('status').textContent), { timeout: 5000 }).catch(() => {});
    now = await ui();
    check('when the bridge goes away the page says so', /^Bridge offline, retrying in \d+s$/.test(now.status) && !now.chat && now.panel === 'Bridge offline', JSON.stringify(now));
    const sent = await page.evaluate(() => window.room._test.deliver('typed while offline'));
    const lost = await lines();
    check('a message typed meanwhile is shown as not sent, with its text', sent === false && lost.includes('Room: Not connected: You typed: typed while offline'), lost.slice(-300));

    await startBridge(); // a bridge that starts again has forgotten its tokens
    await page.waitForFunction(() => !document.getElementById('pair').hidden, { timeout: 12000 }).catch(() => {});
    now = await ui();
    check('back again, the bridge no longer knows the token: the page says the pairing has run out', now.pair && /pairing has run out/.test(now.status) && now.panel === 'Not paired', JSON.stringify(now));
    await page.type('#code', pairingCode()); await page.keyboard.press('Enter');
    await sleep(800);
    now = await ui();
    check('and the new code connects again', now.chat && now.status === 'Connected to bridge', JSON.stringify(now));
    // While the bridge was away the browser reports the failed connections; nothing else may go wrong.
    const other = errors.filter((e) => !/WebSocket connection to|ERR_CONNECTION_REFUSED|\/ws/.test(e));
    check('no other page errors', other.length === 0, other.slice(0, 5).join(' | '));
    return browser;
  },
};

await runModes('room', modes);
