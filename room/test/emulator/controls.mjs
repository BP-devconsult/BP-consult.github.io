// Emulator tests for the controller buttons and the mic test in the built room. Build first (npm run build), then:
//   node test/emulator/controls.mjs [mode ...]      (no mode: all of them)
// Modes:
//   buttons     B and Y switch to the next space, once per press; the other buttons and the sticks change nothing,
//               and no stick moves or turns the person
//   scroll      the right thumbstick scrolls the chat, one entry per push
//   mic         A starts the mic test and the orb pulses with the sound of the microphone (Chrome plays a sound
//               file as the microphone here); X stops it; room.toggleMic() does the same
//   micrefused  a browser that does not give the microphone: the page and the panel say so
//   stale       the session ends in the very frame in which B went down: afterwards nothing keeps switching
//   grab        the panel is dragged by the grab bar under it (trigger held on the bar), turns with the controller
//               but stays upright, and stays where it is let go; the orb is dragged the same way; a trigger held
//               on the message bar or on the orb's halo drags nothing
//   hands       with tracked hands instead of controllers: pointing and pinching drags the panel and the orb
import { openBrowser, loadRoom, enterVR, controllers, voiceFile, chatText, runModes, check, pixel, sleep } from './harness.mjs';

const near = (a, b, tol = 1e-4) => Array.isArray(a) && a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tol);

/** Runs in the page before its own code: counts the audio contexts the page makes. */
function countAudio() {
  if (window.top !== window || !window.AudioContext) return;
  window.__audio = [];
  const Real = window.AudioContext;
  window.AudioContext = class extends Real { constructor(...a) { super(...a); window.__audio.push(this); } };
}

/** Opens the room and enters VR with a real tap on the helper frame's button, as on the headset. */
async function enterRoom(options = {}) {
  const opened = await openBrowser(options);
  const { page } = opened;
  check('the room reports ready', await loadRoom(page));
  const frame = await enterVR(page);
  return { ...opened, frame, ...controllers(page), chat: () => chatText(page) };
}

const modes = {
  async buttons() {
    const { browser, page, errors, set, press, stick, chat } = await enterRoom();
    const space = () => page.evaluate(() => window.room.space);
    check('the room starts in the dusk space', (await space()) === 'dusk', await space());
    await press('right', 'b-button');
    check('B switches to the next space, dawn', (await space()) === 'dawn', await space());
    await press('left', 'y-button');
    check('Y on the left controller switches on, to ocean', (await space()) === 'ocean', await space());
    await set('right', 'b-button', 1);
    await sleep(1200);
    check('a B that is held down switches once only', (await space()) === 'white', await space());
    await set('right', 'b-button', 0);
    await sleep(250);
    await press('right', 'b-button');
    await press('right', 'b-button');
    check('after the last space the first one comes again', (await space()) === 'dusk', await space());

    // What must change nothing: the grips, a click of a stick, the left trigger, and the sticks pushed around.
    const where = () => page.evaluate(() => {
      const p = window.room._test.world.player;
      return [...p.position.toArray(), ...p.quaternion.toArray()];
    });
    const start = await where();
    const talk = await chat();
    await press('right', 'squeeze');
    await press('left', 'squeeze');
    await press('left', 'thumbstick');
    await press('right', 'thumbstick');
    await press('left', 'trigger');
    await stick('left', 0, -1); await sleep(600);
    await stick('left', 1, 0); await sleep(400);
    await stick('left', 0, 0);
    await stick('right', 1, 0); await sleep(400);
    await stick('right', -1, 0); await sleep(400);
    await stick('right', 0, 0); await sleep(300);
    check('grips, stick clicks and the left trigger change nothing', (await space()) === 'dusk' && (await chat()) === talk, (await space()) + ' / ' + (await chat()));
    check('no stick moves or turns the person: the room has no walking', near(await where(), start, 1e-6), JSON.stringify(await where()));
    check('the mic test is still off', (await page.evaluate(() => window.room._test.mic.on)) === false);
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async scroll() {
    const { browser, page, errors, stick } = await enterRoom();
    // On entering, the room has said how it is used: those lines stand above the messages.
    const above = await page.evaluate(() => window.room.chat.entries.length);
    await page.evaluate(() => { for (let i = 1; i <= 10; i++) window.room.say('Claude', 'message ' + i); });
    const rows = () => page.evaluate(() => window.room._test.panel.rows().map((r) => r.text));
    const ends = async () => { const r = await rows(); return r[0] + ' .. ' + r[r.length - 1]; };
    check('ten messages: the panel shows the newest eight', (await ends()) === 'message 3 .. message 10', await ends());
    await stick('right', 0, -1);
    await sleep(400);
    check('the right stick pushed up brings one older message into view', (await ends()) === 'message 2 .. message 9', await ends());
    await sleep(1000);
    check('holding the stick up scrolls no further', (await ends()) === 'message 2 .. message 9', await ends());
    await stick('right', 0, 0); await sleep(300);
    await stick('right', 0, -1); await sleep(300);
    check('a second push goes one more back', (await ends()) === 'message 1 .. message 8', await ends());
    await stick('right', 0, 0); await sleep(300);
    await stick('right', 0, 1); await sleep(300);
    check('the stick pulled down goes one forward again', (await ends()) === 'message 2 .. message 9', await ends());
    await stick('right', 0, 0); await sleep(300);
    await stick('left', 0, -1); await sleep(400);
    await stick('left', 0, 0); await sleep(300);
    check('the left stick does not scroll', (await ends()) === 'message 2 .. message 9', await ends());
    // Up to the very first line of the conversation, one push for each row that is still out of sight.
    for (let i = 0; i < above + 1; i++) { await stick('right', 0, -1); await sleep(250); await stick('right', 0, 0); await sleep(250); }
    const top = await ends();
    check('pushed on, the stick reaches the first line: what the room said on entering', top.startsWith('To type: '), top);
    await stick('right', 0, -1); await sleep(300);
    check('at the first line another push changes nothing', (await ends()) === top, await ends());
    await stick('right', 0, 0); await sleep(300);
    await page.evaluate(() => window.room.say('Claude', 'message 11'));
    await sleep(300);
    check('a new message brings the panel back to the newest', (await ends()) === 'message 4 .. message 11', await ends());
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async mic() {
    const { browser, page, errors, press, chat } = await enterRoom({ media: voiceFile(), inject: countAudio });
    const audio = () => page.evaluate(() => (window.__audio || []).map((a) => a.state).join(','));
    check('after the tap on Enter VR the page\'s audio context runs (the SDK makes and wakes it)', (await audio()) === 'running', await audio());
    // The size of the orb's ball, looked at every 20 ms for a while: the largest and the smallest.
    const orbSizes = (ms) => page.evaluate((ms) => new Promise((resolve) => {
      const core = window.room._test.orb.core();
      let most = 0, least = 9;
      const timer = setInterval(() => { most = Math.max(most, core.scale.x); least = Math.min(least, core.scale.x); }, 20);
      setTimeout(() => { clearInterval(timer); resolve({ most, least }); }, ms);
    }), ms);
    const quiet = await orbSizes(800);
    check('before the mic test the orb keeps its size', quiet.most < 1.1, JSON.stringify(quiet));
    check('room.toggleMic is there for the page and the bridge', (await page.evaluate(() => typeof window.room.toggleMic)) === 'function');

    await press('right', 'a-button');
    await page.waitForFunction(() => window.room._test.mic.on, { timeout: 5000 }).catch(() => {});
    check('A switches the mic test on', (await page.evaluate(() => window.room._test.mic.on)) === true);
    check('the panel says so', (await chat()).includes('Room: Mic on: Talk and watch the orb pulse. Press A or X again to stop.'), await chat());
    check('and so does the page', (await page.evaluate(() => document.getElementById('status').textContent)) === 'Mic on: talk and watch the orb');
    const loud = await orbSizes(3000);
    check('the orb grows with the sound of the microphone', loud.most > 1.2, JSON.stringify(loud));
    check('and shrinks again in the pauses', loud.least < 1.1, JSON.stringify(loud));
    check('the mic test listens through that same audio context: no second one', (await audio()) === 'running', await audio());

    await press('left', 'x-button');
    await page.waitForFunction(() => !window.room._test.mic.on, { timeout: 3000 }).catch(() => {});
    check('X on the left controller switches it off', (await page.evaluate(() => window.room._test.mic.on)) === false);
    check('the panel says how to start it again', (await chat()).includes('Room: Mic off: Press A or X to test it again.'), await chat());
    await sleep(300);
    const after = await orbSizes(800);
    check('with the mic test off the orb keeps its size again', after.most < 1.1, JSON.stringify(after));

    const viaApi = await page.evaluate(async () => { const on = await window.room.toggleMic(); const off = await window.room.toggleMic(); return [on, off]; });
    check('room.toggleMic() switches it on and off as well', viaApi[0] === true && viaApi[1] === false, JSON.stringify(viaApi));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async micrefused() {
    // No stand-in microphone here: this Chrome has none to give.
    const { browser, page, press, chat } = await enterRoom();
    await press('right', 'a-button');
    await page.waitForFunction(() => window.room.chat.entries.some((e) => e.text.startsWith('Mic problem')), { timeout: 8000 }).catch(() => {});
    const talk = await chat();
    const status = await page.evaluate(() => document.getElementById('status').textContent);
    check('the panel says that the browser did not give the microphone', talk.includes('Room: Mic problem: The browser did not give microphone access: '), talk);
    check('and the page says so too', status.startsWith('Mic failed: ') && status.length > 'Mic failed: '.length, status);
    check('the mic test is off', (await page.evaluate(() => window.room._test.mic.on)) === false);
    await press('right', 'a-button');
    await sleep(1500);
    const again = (await chat()).split('Mic problem').length - 1;
    check('a second press asks again and reports again', again === 2, await chat());
    return browser;
  },

  async stale() {
    const { browser, page, errors, set } = await enterRoom();
    // End the session in the frame in which B is seen going down. The SDK then keeps that controller as it was.
    await page.evaluate(() => {
      const world = window.room._test.world;
      window.__ended = false;
      world.onXRFrame(() => {
        const pad = world.input.gamepads.right;
        if (!window.__ended && pad && pad.getButtonDown('b-button')) { window.__ended = true; world.session.end(); }
      });
    });
    await set('right', 'b-button', 1);
    await page.waitForFunction(() => window.room.mode === null, { timeout: 5000 }).catch(() => {});
    check('the session ended in the frame of the press', await page.evaluate(() => window.__ended && window.room.mode === null));
    const frozen = await page.evaluate(() => { const pad = window.room._test.world.input.gamepads.right; return !!pad && pad.getButtonDown('b-button'); });
    check('the SDK still shows that controller with B just pressed', frozen === true);
    const seen = new Set();
    for (let i = 0; i < 12; i++) { seen.add(await page.evaluate(() => window.room.space)); await sleep(80); }
    check('on the flat page the space does not keep switching', seen.size === 1, [...seen].join(','));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async grab() {
    const { browser, page, errors, set } = await enterRoom();
    const r3 = (a) => a.map((v) => Math.round(v * 1000) / 1000);
    const read = async () => {
      const now = await page.evaluate(() => {
        const t = window.room._test;
        const orb = [...t.orb.queries.orbs.entities][0].object3D;
        return {
          bar: t.handle.bar.position.toArray(), barTurn: t.handle.bar.quaternion.toArray(),
          panel: t.panel.panel.position.toArray(), panelTurn: t.panel.panel.quaternion.toArray(),
          orb: orb.position.toArray(), state: t.handle.state(), message: t.panel.barWorld(),
        };
      });
      for (const key of ['bar', 'barTurn', 'panel', 'panelTurn', 'orb', 'message']) now[key] = r3(now[key]);
      return now;
    };
    // Where a controller is and where it points: turn (left is positive), tilt up and roll, in degrees.
    const place = (hand, at, { turn = 0, up = 0, roll = 0 } = {}) => page.evaluate((hand, at, turn, up, roll) => {
      const c = window.__dev.controllers[hand];
      const half = (deg) => (deg * Math.PI) / 360;
      // yaw, then pitch, then roll, each about the controller's own axis
      const [cy, sy, cx, sx, cz, sz] = [Math.cos(half(turn)), Math.sin(half(turn)), Math.cos(half(up)), Math.sin(half(up)), Math.cos(half(roll)), Math.sin(half(roll))];
      const q = { x: cy * sx * cz + sy * cx * sz, y: sy * cx * cz - cy * sx * sz, z: cy * cx * sz - sy * sx * cz, w: cy * cx * cz + sy * sx * sz };
      c.position.set(at[0], at[1], at[2]);
      c.quaternion.set(q.x, q.y, q.z, q.w);
    }, hand, at, turn, up, roll);
    const glide = async (hand, from, to, steps = 6) => {
      for (let i = 1; i <= steps; i++) { await place(hand, from.map((v, k) => v + ((to[k] - v) * i) / steps)); await sleep(140); }
      await sleep(250);
    };
    const AWAY = [-0.6, 0.8, -0.2];

    const start = await read();
    check('the grab bar hangs under the panel', near(start.bar, [0, 1.11, -1.5], 0.002) && near(start.panel, [0, 1.45, -1.5], 0.002), JSON.stringify(start));
    check('nothing points at the grab bar yet', start.state === 'idle', start.state);
    const spot = await page.evaluate(() => { const t = window.room._test; const v = t.handle.bar.position.clone().project(t.world.camera); return { x: (v.x + 1) / 2, y: (1 - v.y) / 2 }; });
    await place('left', AWAY); await place('right', AWAY);
    await sleep(400);
    const drawn = await pixel(page, spot.x, spot.y);
    check('in the headset view the grab bar is drawn, in grey', near(drawn, [154, 160, 170], 14), drawn.join(','));

    // ---- drag the panel 0.3 m to the right ----
    await place('right', [0, 1.11, -0.5]);
    await sleep(500);
    check('pointing at the grab bar is noticed', (await read()).state === 'hover', (await read()).state);
    const lit = await pixel(page, spot.x + 0.03, spot.y);
    check('and the bar lights up', lit.every((v) => v > 215), lit.join(','));
    await set('right', 'trigger', 1);
    await sleep(400);
    check('holding the trigger on it holds the bar', (await read()).state === 'held', (await read()).state);
    await glide('right', [0, 1.11, -0.5], [0.3, 1.11, -0.5]);
    let now = await read();
    check('the bar goes along with the controller, 0.3 m to the right', near(now.bar, [0.3, 1.11, -1.5], 0.01), JSON.stringify(now.bar));
    check('and the panel with it', near(now.panel, [0.3, 1.45, -1.5], 0.01), JSON.stringify(now.panel));
    check('the message bar is part of the panel that moved', near(now.message, [start.message[0] + 0.3, start.message[1], start.message[2]], 0.01), JSON.stringify(now.message));
    await set('right', 'trigger', 0);
    await sleep(400);
    await place('right', AWAY);
    await sleep(400);
    now = await read();
    check('let go, the panel stays where it was put', near(now.panel, [0.3, 1.45, -1.5], 0.01) && now.state === 'idle', JSON.stringify(now));

    // ---- a trigger held on the message bar drags nothing ----
    await place('right', [now.message[0], now.message[1], now.message[2] + 1]);
    await sleep(400);
    await set('right', 'trigger', 1);
    await sleep(300);
    await glide('right', [now.message[0], now.message[1], now.message[2] + 1], [now.message[0] + 0.2, now.message[1] + 0.1, now.message[2] + 1], 4);
    const pulled = await read();
    check('a trigger held on the message bar does not drag the panel', near(pulled.panel, now.panel, 0.001) && near(pulled.bar, now.bar, 0.001), JSON.stringify(pulled));
    await place('right', AWAY); // let go away from the message bar, so that no keyboard is asked for here
    await sleep(300);
    await set('right', 'trigger', 0);
    await sleep(400);

    // ---- turning the controller swings the panel around it; the panel turns along but stays upright ----
    await place('right', [0.3, 1.11, -0.5]);
    await sleep(400);
    await set('right', 'trigger', 1);
    await sleep(400);
    for (const turn of [10, 20, 30]) { await place('right', [0.3, 1.11, -0.5], { turn }); await sleep(160); }
    await sleep(300);
    now = await read();
    const swung = [0.3 - Math.sin(Math.PI / 6), 1.11, -0.5 - Math.cos(Math.PI / 6)];
    const turned = [0, Math.sin(Math.PI / 12), 0, Math.cos(Math.PI / 12)];
    check('a controller turned 30 degrees to the left swings the bar around it', near(now.bar, swung, 0.015), JSON.stringify(now.bar) + ' for ' + JSON.stringify(r3(swung)));
    check('the bar turns with it, so the panel keeps facing the controller', near(now.barTurn, turned, 0.01) && near(now.panelTurn, turned, 0.01), JSON.stringify(now.barTurn));
    check('the panel still hangs 0.34 m above its bar', near(now.panel, [now.bar[0], now.bar[1] + 0.34, now.bar[2]], 0.005), JSON.stringify(now.panel));
    await place('right', [0.3, 1.11, -0.5], { turn: 30, up: 12, roll: 25 });
    await sleep(500);
    now = await read();
    check('tilting and rolling the controller lifts the panel but does not tip it', now.bar[1] > 1.25 && Math.abs(now.barTurn[0]) < 0.003 && Math.abs(now.barTurn[2]) < 0.003, JSON.stringify(now));
    await set('right', 'trigger', 0);
    await sleep(400);
    await place('right', AWAY);
    await sleep(300);
    const parked = await read();

    // ---- the left controller can drag too ----
    const back = (from, turnQ) => { const s = 2 * turnQ[1] * turnQ[3], c = 1 - 2 * turnQ[1] * turnQ[1]; return [from[0] + s, from[1], from[2] + c]; }; // 1 m in front of a turned bar
    const leftAt = back(parked.bar, parked.barTurn);
    await place('left', leftAt, { turn: 30 });
    await sleep(500);
    check('the left controller points at the bar', (await read()).state === 'hover', (await read()).state);
    await set('left', 'trigger', 1);
    await sleep(400);
    for (let i = 1; i <= 4; i++) { await place('left', [leftAt[0], leftAt[1] - 0.05 * i, leftAt[2]], { turn: 30 }); await sleep(140); }
    await sleep(300);
    now = await read();
    check('and drags the panel 0.2 m down', near(now.bar, [parked.bar[0], parked.bar[1] - 0.2, parked.bar[2]], 0.012), JSON.stringify(now.bar));
    await set('left', 'trigger', 0);
    await sleep(300);
    await place('left', AWAY);
    await sleep(300);

    // ---- the orb ----
    const orbAt = (await read()).orb;
    await place('right', [orbAt[0], orbAt[1], orbAt[2] + 1]);
    await sleep(400);
    await set('right', 'trigger', 1);
    await sleep(400);
    await glide('right', [orbAt[0], orbAt[1], orbAt[2] + 1], [orbAt[0], orbAt[1] + 0.3, orbAt[2] + 1]);
    now = await read();
    check('the orb is dragged the same way, 0.3 m up', near(now.orb, [orbAt[0], orbAt[1] + 0.3, orbAt[2]], 0.012), JSON.stringify(now.orb));
    await set('right', 'trigger', 0);
    await sleep(300);
    await place('right', AWAY);
    await sleep(300);
    const orbUp = (await read()).orb;
    check('and stays where it is let go', near(orbUp, [orbAt[0], orbAt[1] + 0.3, orbAt[2]], 0.012), JSON.stringify(orbUp));
    // The halo around the orb is only light: a ray through it, 15 cm beside the ball, must not take hold of the orb.
    await place('right', [orbUp[0] - 0.15, orbUp[1], orbUp[2] + 1]);
    await sleep(400);
    await set('right', 'trigger', 1);
    await sleep(400);
    await glide('right', [orbUp[0] - 0.15, orbUp[1], orbUp[2] + 1], [orbUp[0] - 0.15, orbUp[1] - 0.2, orbUp[2] + 1], 4);
    now = await read();
    check('a trigger held on the orb\'s halo, beside the ball, drags nothing', near(now.orb, orbUp, 0.001), JSON.stringify(now.orb));
    await set('right', 'trigger', 0);
    await sleep(300);
    check('the orb still breathes: its ball is in the scene and near its size', await page.evaluate(() => { const c = window.room._test.orb.core(); return !!c && c.scale.x > 0.9 && c.scale.x < 1.1; }));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async hands() {
    const { browser, page, errors } = await enterRoom();
    await page.evaluate(() => { window.__dev.primaryInputMode = 'hand'; });
    await sleep(600);
    const sources = await page.evaluate(() => [...window.room._test.world.session.inputSources].map((s) => (s.hand ? 'hand' : 'controller')).join(','));
    check('the session works with tracked hands', sources === 'hand,hand', sources);
    const r3 = (a) => a.map((v) => Math.round(v * 1000) / 1000);
    const read = () => page.evaluate(() => {
      const t = window.room._test;
      const orb = [...t.orb.queries.orbs.entities][0].object3D;
      return { bar: t.handle.bar.position.toArray(), panel: t.panel.panel.position.toArray(), orb: orb.position.toArray(), state: t.handle.state() };
    });
    const hand = (side, at) => page.evaluate((side, at) => { const h = window.__dev.hands[side]; h.position.set(at[0], at[1], at[2]); h.quaternion.set(0, 0, 0, 1); }, side, at);
    const pinch = (side, on) => page.evaluate((side, on) => { window.__dev.hands[side].updatePinchValue(on ? 1 : 0); }, side, on);
    const glide = async (side, from, to, steps = 6) => {
      for (let i = 1; i <= steps; i++) { await hand(side, from.map((v, k) => v + ((to[k] - v) * i) / steps)); await sleep(140); }
      await sleep(250);
    };
    await hand('left', [-0.6, 0.8, -0.2]);
    await hand('right', [0, 1.11, -0.5]);
    await sleep(500);
    check('a hand that points at the grab bar is noticed', (await read()).state === 'hover', (await read()).state);
    await pinch('right', true);
    await sleep(400);
    check('a pinch holds the bar', (await read()).state === 'held', (await read()).state);
    await glide('right', [0, 1.11, -0.5], [-0.3, 1.31, -0.5]);
    let now = await read();
    check('the pinching hand drags the panel 0.3 m to the left and 0.2 m up', near(r3(now.bar), [-0.3, 1.31, -1.5], 0.012) && near(r3(now.panel), [-0.3, 1.65, -1.5], 0.012), JSON.stringify(now));
    await pinch('right', false);
    await sleep(400);
    now = await read();
    check('opening the fingers lets go: the panel stays, the bar is only pointed at', near(r3(now.bar), [-0.3, 1.31, -1.5], 0.012) && now.state === 'hover', JSON.stringify(now));
    check('and no keyboard was asked for', (await page.evaluate(() => window.room._test.keyboard.typing)) === false);

    const orbAt = now.orb;
    await hand('right', [orbAt[0], orbAt[1], orbAt[2] + 1]);
    await sleep(400);
    await pinch('right', true);
    await sleep(400);
    await glide('right', [orbAt[0], orbAt[1], orbAt[2] + 1], [orbAt[0] + 0.2, orbAt[1], orbAt[2] + 1], 4);
    now = await read();
    check('a pinch on the orb drags it 0.2 m to the right', near(r3(now.orb), [orbAt[0] + 0.2, orbAt[1], orbAt[2]], 0.012), JSON.stringify(now.orb));
    await pinch('right', false);
    await sleep(300);
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },
};

await runModes('controls', modes);
